// ~/.config/paperful/config.json (mode 0600, in a 0700 directory), where
// `paperfulpost login` keeps a test key, as the GitHub CLI does without a
// keychain helper. The file is the only place the CLI writes a secret. The
// MCP server shares it, through the paperfulpost/cli-config export.
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type CLIConfig = { readonly apiKey: string; readonly apiURL?: string };

export function resolveConfigDirectory(env: Readonly<Record<string, string | undefined>>): string {
  const override = env['PAPERFUL_CONFIG_DIR'];
  if (override !== undefined && override !== '') return override;
  const base = env['XDG_CONFIG_HOME'] ?? join(env['HOME'] ?? '.', '.config');
  return join(base, 'paperful');
}

export async function readConfig(directory: string): Promise<CLIConfig | null> {
  try {
    const parsed = JSON.parse(await readFile(join(directory, 'config.json'), 'utf8')) as { apiKey?: unknown; apiURL?: unknown };
    if (typeof parsed.apiKey !== 'string') return null;
    return typeof parsed.apiURL === 'string' ? { apiKey: parsed.apiKey, apiURL: parsed.apiURL } : { apiKey: parsed.apiKey };
  } catch {
    return null;
  }
}

export async function writeConfig(directory: string, config: CLIConfig): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'config.json');
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  // writeFile keeps the mode of a file that already exists.
  await chmod(path, 0o600);
  return path;
}
