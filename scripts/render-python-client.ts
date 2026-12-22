// The Python SDK's generated package, rendered from openapi.json by
// openapi-python-client (run through uv, the SDK's own toolchain). pnpm
// sdks:generate writes it to packages/python/src/paperfulpost/_generated; the
// SDK's generated-types test renders it again into a temporary directory
// and fails on any difference.
//
// One adjustment before generation: the generator cannot read a default
// value on a oneOf property (it drops the whole create schema), so that
// default is removed from the copy it reads. The wire spec is unchanged,
// and the Python wrapper sends no value, so the API applies the default.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const PYTHON_CLIENT_PATH = 'packages/python/src/paperfulpost/_generated';
const PYTHON_PROJECT = 'packages/python';

const objectSchema = z.record(z.string(), z.unknown());

function dropOneOfDefaults(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(dropOneOfDefaults);
  const parsed = objectSchema.safeParse(node);
  if (!parsed.success) return node;
  const entries = Object.entries(parsed.data).filter(([key]) => !(key === 'default' && 'oneOf' in parsed.data && typeof parsed.data[key] === 'object'));
  return Object.fromEntries(entries.map(([key, value]) => [key, dropOneOfDefaults(value)]));
}

export async function renderPythonClient(outputPath: string, workDirectory: string): Promise<void> {
  const spec = JSON.parse(await readFile('openapi.json', 'utf8')) as unknown;
  const specPath = join(workDirectory, 'openapi-for-python.json');
  await mkdir(dirname(specPath), { recursive: true });
  await writeFile(specPath, JSON.stringify(dropOneOfDefaults(spec), null, 2));
  await rm(outputPath, { recursive: true, force: true });
  const run = spawnSync('uv', [
    'run', '--frozen', '--project', PYTHON_PROJECT, 'openapi-python-client', 'generate',
    '--path', specPath, '--output-path', outputPath, '--config', `${PYTHON_PROJECT}/generator-config.yaml`, '--meta', 'none', '--overwrite',
  ], { encoding: 'utf8', env: { ...process.env, UV_NO_PROGRESS: '1' } });
  const warnings = `${run.stdout}${run.stderr}`.split('\n').filter((line) => /WARNING|Unable to process/u.test(line));
  if (run.status !== 0 || warnings.length > 0) {
    console.error(`openapi-python-client failed or dropped endpoints:\n${run.stdout}\n${run.stderr}`);
    process.exit(1);
  }
}
