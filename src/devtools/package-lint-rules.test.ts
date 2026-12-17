// The lint rules that hold the SDK, CLI and MCP packages (verify-33,
// V33-5). Breaks when the package exception lets classes outside the SDK's
// error module, lets the console or process.stdout and process.stderr
// into SDK library code (it ships to integrators and holds keys and webhook
// secrets; verify-34, V34-6), or when Workers code
// under src/ may import packages/ or scripts/.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cruise, type IForbiddenRuleType } from 'dependency-cruiser';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

// Syntax rules only: the probes are not files in a TypeScript project.
const eslint = new ESLint({ overrideConfig: [tseslint.configs.disableTypeChecked] });

async function ruleIDs(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((message) => `${message.ruleId ?? 'parse'}: ${message.message.slice(0, 40)}`);
}

const CLASS = 'export class ProbeError extends Error {}\n';
const CONSOLE = 'export function reportProbe(secret: string): void {\n  console.log(secret);\n}\n';
const PROCESS_WRITES = 'export function reportProbe(secret: string): void {\n  process.stdout.write(secret);\n  process.stderr.write(secret);\n}\n';

describe('package lint rules', () => {
  it('allows classes only in the SDK error module', async () => {
    expect(await ruleIDs(CLASS, 'packages/paperful/src/paperful-error.ts')).toEqual([]);
    for (const file of ['packages/paperful/src/probe-module.ts', 'packages/paperful-mcp/src/probe-module.ts']) {
      expect(await ruleIDs(CLASS, file), file).toEqual([expect.stringMatching(/^no-restricted-syntax: Classes only/u)]);
    }
  });

  it('bans the console and process.stdout and process.stderr in package code except the two binaries', async () => {
    for (const file of ['packages/paperful/src/cli-main.ts', 'packages/paperful-mcp/src/mcp-main.ts']) {
      expect(await ruleIDs(CONSOLE, file), file).toEqual([]);
      expect(await ruleIDs(PROCESS_WRITES, file), file).toEqual([]);
    }
    for (const file of ['packages/paperful/src/verify-webhook.ts', 'packages/paperful/src/probe-module.ts', 'packages/paperful-mcp/src/create-mcp-server.ts']) {
      expect(await ruleIDs(CONSOLE, file), file).toEqual([expect.stringMatching(/^no-restricted-properties: /u)]);
      expect(await ruleIDs(PROCESS_WRITES, file), file).toEqual([expect.stringMatching(/^no-restricted-properties: 'process.stdout' is restricted/u), expect.stringMatching(/^no-restricted-properties: 'process.stderr' is restricted/u)]);
    }
  });

  it('lets only devtools tests under src/ import packages/ and scripts/', async () => {
    const config = createRequire(import.meta.url)('../../.dependency-cruiser.cjs') as { forbidden: IForbiddenRuleType[] };
    const rule = config.forbidden.filter((forbidden) => forbidden.name === 'packages-and-scripts-stay-out-of-src');
    expect(rule).toHaveLength(1);
    const base = await mkdtemp(join(tmpdir(), 'paperful-depcruise-'));
    for (const folder of ['src/server', 'src/devtools', 'packages/paperful/src', 'scripts']) await mkdir(join(base, folder), { recursive: true });
    await writeFile(join(base, 'packages/paperful/src/paperful-client.ts'), 'export const PROBE = 1;\n');
    await writeFile(join(base, 'scripts/emit-probe.ts'), 'export const SCRIPT_PROBE = 1;\n');
    const imports = "import { PROBE } from '../../packages/paperful/src/paperful-client.ts';\nimport { SCRIPT_PROBE } from '../../scripts/emit-probe.ts';\nexport const PROBES = [PROBE, SCRIPT_PROBE];\n";
    await writeFile(join(base, 'src/server/probe-route.ts'), imports);
    await writeFile(join(base, 'src/devtools/probe-sdk.test.ts'), imports);
    await writeFile(join(base, 'src/devtools/probe-tool.ts'), imports);
    const result = await cruise(['src'], { validate: true, ruleSet: { forbidden: rule }, baseDir: base });
    const output = result.output;
    if (typeof output === 'string') throw new TypeError('expected a cruise result');
    const violations = output.summary.violations.map((violation) => `${violation.from} -> ${violation.to}`).sort();
    expect(violations).toEqual(['src/server/probe-route.ts -> packages/paperful/src/paperful-client.ts', 'src/server/probe-route.ts -> scripts/emit-probe.ts']);
  });
});
