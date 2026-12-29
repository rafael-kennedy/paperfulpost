// ~/.config/paperful/config.json (mode 0600, in a 0700 directory), where
// `paperfulpost login` keeps a test key, as the GitHub CLI does without a
// keychain helper. The file is the only place the CLI writes a secret. The
// MCP server shares it, through the paperfulpost/cli-config export.
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CLIFailure } from './cli-environment.ts';

export type CLIConfig = { readonly apiKey: string; readonly apiURL?: string };

export function resolveConfigDirectory(env: Readonly<Record<string, string | undefined>>): string {
  const override = env['PAPERFUL_CONFIG_DIR'];
  if (override !== undefined && override !== '') return override;
  // homedir() where HOME is unset, as on Windows: never the working
  // directory, which can be a project that gets committed.
  const base = env['XDG_CONFIG_HOME'] ?? join(env['HOME'] ?? homedir(), '.config');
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

// The key goes in every request, so it is sent over https only, or plain
// http to this machine (a local API under wrangler dev).
export function checkAPIURL(apiURL: string): CLIFailure | null {
  let url: URL;
  try {
    url = new URL(apiURL);
  } catch {
    return { kind: 'usage', message: 'The API URL is not a URL.' };
  }
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && isLoopbackURL(apiURL)) return null;
  return { kind: 'usage', message: 'The API URL must be https, or http to localhost: the key is not sent in the clear.' };
}

// An http or https URL whose host is this machine, as the URL parser
// reads the host (so LOCALHOST and 127.1 count, and userinfo does not).
export function isLoopbackURL(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  return (url.protocol === 'http:' || url.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}
