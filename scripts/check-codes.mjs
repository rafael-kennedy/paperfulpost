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
if (failures.length > 0) {
  console.error(`${failures.join('\n')}\nSee docs/architecture/conventions.md#greppability rule 9.`);
  process.exit(1);
}
console.log(`check-codes: ${definitions.size} codes, each unique and equal to its name.`);
