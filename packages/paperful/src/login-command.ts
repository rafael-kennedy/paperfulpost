// paperfulpost login: stores a test key in the config file (mode 0600). The
// key is checked with one call before it is kept; live keys are refused,
// since live mode does not exist yet.
import { parseArgs } from 'node:util';
import { createPaperful } from './paperful-client.ts';
import { DEFAULT_BASE_URL } from './http-transport.ts';
import { PaperfulError } from './paperful-error.ts';
import { writeConfig } from './cli-config.ts';
import { checkAPIURL } from './cli-client.ts';
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';

const TEST_KEY = /^pfp_test_[A-Za-z0-9_-]{8,}$/u;

function checkKey(key: string | null): string | CLIFailure {
  if (key === null || key.trim() === '') return { kind: 'usage', message: 'No key given. Pass --key, set PAPERFUL_KEY, or type it when asked.' };
  const apiKey = key.trim();
  if (apiKey.startsWith('pfp_live_')) return { kind: 'usage', message: 'The CLI works with test keys (pfp_test_...) only.' };
  if (!TEST_KEY.test(apiKey)) return { kind: 'usage', message: 'That does not look like a test key (pfp_test_...).' };
  return apiKey;
}

async function verifyKey(environment: CLIEnvironment, apiKey: string, apiURL: string | undefined): Promise<CLIFailure | null> {
  try {
    await createPaperful(apiKey, { baseURL: apiURL ?? DEFAULT_BASE_URL, fetch: environment.fetch, maxRetries: 0 }).balance.retrieve();
    return null;
  } catch (error) {
    if (!(error instanceof PaperfulError)) return { kind: 'api', message: 'No response from the API, so the key was not checked. Nothing was saved.' };
    return { kind: 'api', message: `The API refused the key (${error.code}). Nothing was saved.` };
  }
}

async function readKey(environment: CLIEnvironment, flag: string | undefined): Promise<string | null> {
  return flag ?? environment.env['PAPERFUL_KEY'] ?? environment.readSecretLine('Test API key (pfp_test_...): ');
}

export async function runLogin(args: readonly string[], environment: CLIEnvironment): Promise<CLIFailure | null> {
  const { values, positionals } = parseArgs({ args: [...args], allowPositionals: true, options: { key: { type: 'string' }, 'api-url': { type: 'string' }, 'no-verify': { type: 'boolean' } } });
  if (positionals.length > 0) return { kind: 'usage', message: 'login takes no arguments. Pass the key with --key, set PAPERFUL_KEY, or type it when asked.' };
  const apiURL = values['api-url'] ?? environment.env['PAPERFUL_API_URL'];
  const urlRefusal = checkAPIURL(apiURL ?? DEFAULT_BASE_URL);
  if (urlRefusal !== null) return urlRefusal;
  const apiKey = checkKey(await readKey(environment, values.key));
  if (typeof apiKey !== 'string') return apiKey;
  const refusal = values['no-verify'] === true ? null : await verifyKey(environment, apiKey, apiURL);
  if (refusal !== null) return refusal;
  const path = await writeConfig(environment.configDirectory, { apiKey, ...(apiURL === undefined ? {} : { apiURL }) });
  environment.out(`Saved the test key to ${path} (mode 0600).`);
  return null;
}
