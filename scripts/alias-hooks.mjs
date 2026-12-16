// Node module hooks: maps @/x to src/x.ts, and serves JSON files as modules
// so src can import them without import attributes, as Vite allows.
import { readFile } from 'node:fs/promises';

const SOURCE_ROOT = new URL('../src/', import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  if (!specifier.startsWith('@/')) return nextResolve(specifier, context);
  const target = new URL(specifier.slice(2), SOURCE_ROOT).href;
  return nextResolve(/\.(ts|tsx|mjs|js|json)$/u.test(target) ? target : `${target}.ts`, context);
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith(SOURCE_ROOT.href) || !url.endsWith('.json')) return nextLoad(url, context);
  const text = await readFile(new URL(url), 'utf8');
  return { format: 'module', source: `export default ${text};`, shortCircuit: true };
}
