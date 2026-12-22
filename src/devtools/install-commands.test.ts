// Every command a reader may paste names our packages, and every exec of
// them pins a version. Only command lines are read, not prose or symbols.
// The built llms.txt is checked in docs-site.test.ts, which builds it.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderReferencePages } from '@scripts/render-reference-docs';
import { findInstallCommands } from '@/test-utils/find-install-commands';

// The generated pages are rendered here, not read: docs-site.test.ts
// rewrites them on disk while this runs.
function readSources(): { readonly source: string; readonly text: string }[] {
  const written = readdirSync('docs-site', { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md') && !name.startsWith('reference') && name !== 'errors.md')
    .map((name) => `docs-site/${name}`);
  const readmes = readdirSync('packages').flatMap((folder) => readdirSync(`packages/${folder}`).filter((name) => name === 'README.md').map((name) => `packages/${folder}/${name}`));
  const files = [...written, 'docs/api/errors.md', ...readmes, 'README.md', 'sdk-repo/README.md'].map((source) => ({ source, text: readFileSync(source, 'utf8') }));
  const reference = renderReferencePages(readFileSync('openapi.json', 'utf8')).map((page) => ({ source: page.path, text: page.markdown }));
  const help = spawnSync('node', ['packages/paperful/src/cli-main.ts', '--help'], { encoding: 'utf8' });
  expect(help.stdout).toContain('paperfulpost login');
  return [...files, ...reference, { source: 'paperfulpost --help', text: help.stdout }];
}

describe('install commands', () => {
  it('name our packages and pin every exec', () => {
    const commands = readSources().flatMap(({ source, text }) => findInstallCommands(text).map((found) => ({ source, ...found })));
    expect(commands.filter((found) => found.problem !== null)).toEqual([]);
    // The finder still sees each kind of command the pages use.
    for (const start of ['npm install paperfulpost', 'pip install paperfulpost', 'cargo add paperfulpost', 'npx paperfulpost@', 'npx -y paperfulpost-mcp@', 'args -y paperfulpost-mcp@']) {
      expect(commands.some((found) => found.command.startsWith(start)), start).toBe(true);
    }
  });

  it.each([
    ['npm i paperful', 'foreign_name'],
    ['`pnpm add @paperful/sdk`', 'foreign_name'],
    ['uv pip install paperful-mcp', 'foreign_name'],
    ['cargo add paperful --features x', 'foreign_name'],
    ['npx paperfulpost login', 'unpinned_exec'],
    ['claude mcp add p -- npx -y paperfulpost-mcp@latest', 'unpinned_exec'],
    ['npx -y \\\n  paperfulpost-mcp', 'unpinned_exec'],
    ['"args": [\n  "-y",\n  "paperfulpost-mcp"\n]', 'unpinned_exec'],
  ])('refuses %j', (text, problem) => {
    expect(findInstallCommands(text).map((found) => found.problem)).toContain(problem);
  });
});
