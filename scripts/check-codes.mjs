// Rule 9: every code constant (errors, events, audit actions, rate limits,
// permissions) has a value equal to its name, defined once. Error codes the
// SQL raises must exist in the TypeScript registry.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CODE_PATTERN = /export const ([A-Z][A-Z0-9_]+) = '([^']*)'/gu;
const CODE_PREFIXES = ['ERR_', 'AUDIT_', 'EVENT_', 'RL_', 'AUTH_STATUS_', 'SUBMIT_STATUS_', 'PERMISSION_', 'FLAG_'];

function listFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

const failures = [];
const definitions = new Map();
const files = listFiles('src');
for (const file of files.filter((path) => /\.tsx?$/u.test(path) && !path.endsWith('.test.ts'))) {
  for (const [, name, value] of readFileSync(file, 'utf8').matchAll(CODE_PATTERN)) {
    if (!CODE_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    if (name !== value) failures.push(`${file}: ${name} has value '${value}'; a code's value equals its name`);
    if (definitions.has(name)) failures.push(`${file}: ${name} is already defined in ${definitions.get(name)}`);
    definitions.set(name, file);
  }
}
for (const file of files.filter((path) => path.endsWith('.sql'))) {
  for (const [, code] of readFileSync(file, 'utf8').matchAll(/app_raise\('(ERR_[A-Z0-9_]+)'/gu)) {
    if (!definitions.has(code)) failures.push(`${file}: raises ${code}, which src/errors/errors-shared.ts does not define`);
  }
  for (const [, code] of readFileSync(file, 'utf8').matchAll(/app_audit\('(AUDIT_[A-Z0-9_]+)'/gu)) {
    if (!definitions.has(code)) failures.push(`${file}: audits ${code}, which src/audit/audit-shared.ts does not define`);
  }
}

// The public error contract (plan 0002, unit 2, R1-10 and R2-15): every
// ERR_ maps to one public code, codes are unique, each type has a fitting
// status, each code has a docs anchor, and the emitted spec lists exactly
// these codes in the error schema every operation references.
const STATUSES_BY_TYPE = {
  invalid_request_error: [400, 404, 409, 413, 415],
  authentication_error: [401, 403],
  balance_error: [402],
  rate_limit_error: [429],
  api_error: [500, 502, 503],
};
const registryText = readFileSync('src/errors/errors-shared.ts', 'utf8');
const registry = [...registryText.matchAll(/^ {2}(ERR_[A-Z0-9_]+): \{ status: (\d+), type: '([a-z_]+)', code: '([a-z_]+)', message: '[^']+' \},$/gmu)]
  .map(([, name, status, type, code]) => ({ name, status: Number(status), type, code }));
const errorNames = [...definitions.keys()].filter((name) => name.startsWith('ERR_'));
const mapped = new Set(registry.map((entry) => entry.name));
for (const name of errorNames) if (!mapped.has(name)) failures.push(`src/errors/errors-shared.ts: ${name} has no PUBLIC_ERROR_CODES entry`);
for (const entry of registry) {
  if (!definitions.has(entry.name)) failures.push(`src/errors/errors-shared.ts: PUBLIC_ERROR_CODES maps ${entry.name}, which is not defined`);
  if (!(STATUSES_BY_TYPE[entry.type] ?? []).includes(entry.status)) failures.push(`src/errors/errors-shared.ts: ${entry.name} has type ${entry.type} with status ${entry.status}`);
}
const publicCodes = registry.map((entry) => entry.code);
for (const code of new Set(publicCodes)) {
  if (publicCodes.filter((other) => other === code).length > 1) failures.push(`src/errors/errors-shared.ts: public code ${code} is used twice`);
}
const docsText = readFileSync('docs/api/errors.md', 'utf8');
const anchors = new Set([...docsText.matchAll(/<a id="([a-z_]+)"><\/a>/gu)].map(([, anchor]) => anchor));
for (const code of publicCodes) if (!anchors.has(code)) failures.push(`docs/api/errors.md: no anchor for public code ${code}`);
for (const anchor of anchors) if (!publicCodes.includes(anchor)) failures.push(`docs/api/errors.md: anchor ${anchor} is not a public code`);
const spec = JSON.parse(readFileSync('openapi.json', 'utf8'));
const specCodes = spec.components?.schemas?.Error?.properties?.error?.properties?.code?.enum ?? [];
if ([...specCodes].sort().join() !== [...publicCodes].sort().join()) failures.push('openapi.json: the Error schema codes differ from PUBLIC_ERROR_CODES; run pnpm openapi:emit');
for (const [path, operations] of Object.entries(spec.paths ?? {})) {
  for (const [method, operation] of Object.entries(operations)) {
    const errorRefs = Object.entries(operation.responses ?? {})
      .filter(([status]) => /^[45]XX$/u.test(status))
      .map(([, response]) => response?.content?.['application/json']?.schema?.$ref);
    if (errorRefs.length !== 2 || errorRefs.some((ref) => ref !== '#/components/schemas/Error')) {
      failures.push(`openapi.json: ${method.toUpperCase()} ${path} does not answer 4XX and 5XX with the Error schema`);
    }
  }
}

// One event writer (plan 0002, unit 4, R3-8): only recordEvent in
// src/events/events-contract.ts inserts into events or event_outbox, so no
// later writer can skip the outbox:last_write marker the idle sweeper
// reads. Tests, generators, seed and test utilities arrange rows directly.
const EVENT_WRITER = 'src/events/events-contract.ts';
// Any schema-qualified or quoted form counts (public.events,
// "public"."event_outbox", a Drizzle table interpolated into raw SQL), so
// a later writer cannot pass by spelling the name differently (verify-17
// V17-5).
const EVENT_TABLE_NAME = String.raw`(?:"?[a-z_][a-z0-9_$]*"?\s*\.\s*)?"?(?:events|event_outbox)"?(?![a-z0-9_$])`;
const EVENT_TABLE_REF = String.raw`\$\{\s*(?:eventsTable|eventOutboxTable)\s*\}`;
const EVENT_INSERT = new RegExp(
  String.raw`insert\s+into\s+(?:${EVENT_TABLE_NAME}|${EVENT_TABLE_REF})|\.insert\(\s*(?:eventsTable|eventOutboxTable)\b|insertGeneratedRow\([^)]*\b(?:eventsTable|eventOutboxTable)\b`,
  'iu',
);
const ARRANGES_ROWS = (path) => /\.test\.tsx?$|\/generate-[^/]+\.ts$|^src\/(seed|test-utils)\//u.test(path.replaceAll('\\', '/'));
for (const file of [...files, ...listFiles('scripts')].filter((path) => /\.(tsx?|sql|mjs)$/u.test(path))) {
  const path = file.replaceAll('\\', '/');
  if (path === EVENT_WRITER || ARRANGES_ROWS(path) || path === 'scripts/check-codes.mjs') continue;
  if (EVENT_INSERT.test(readFileSync(file, 'utf8'))) failures.push(`${path}: inserts into events or event_outbox; write events only through recordEvent in ${EVENT_WRITER}`);
}

if (failures.length > 0) {
  console.error(`${failures.join('\n')}\nSee docs/architecture/conventions.md#greppability rule 9.`);
  process.exit(1);
}
console.log(`check-codes: ${definitions.size} codes, each unique and equal to its name; ${registry.length} public error codes mapped, documented and in the spec.`);
