// The API client a command uses: key and URL from a flag, then the
// environment, then the config file `paperfulpost login` wrote.
import { createPaperful, type Paperful } from './paperful-client.ts';
import { DEFAULT_BASE_URL } from './http-transport.ts';
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';
import { PaperfulConnectionError, PaperfulError } from './paperful-error.ts';
import { checkAPIURL, readConfig } from './cli-config.ts';

export type ConnectionFlags = { readonly 'api-key'?: string | undefined; readonly 'api-url'?: string | undefined };

export const CONNECTION_OPTIONS = {
  'api-key': { type: 'string' },
  'api-url': { type: 'string' },
} as const;

function pickAPIURL(environment: CLIEnvironment, flags: ConnectionFlags, configured: string | undefined): string {
  return flags['api-url'] ?? environment.env['PAPERFUL_API_URL'] ?? configured ?? DEFAULT_BASE_URL;
}

export async function resolveClient(environment: CLIEnvironment, flags: ConnectionFlags): Promise<{ readonly client: Paperful; readonly apiURL: string } | CLIFailure> {
  const config = await readConfig(environment.configDirectory);
  const apiKey = flags['api-key'] ?? environment.env['PAPERFUL_KEY'] ?? config?.apiKey;
  if (apiKey === undefined || apiKey === '') return { kind: 'usage', message: 'No API key. Run `paperfulpost login`, set PAPERFUL_KEY, or pass --api-key.' };
  const apiURL = pickAPIURL(environment, flags, config?.apiURL);
  const refusal = checkAPIURL(apiURL);
  if (refusal !== null) return refusal;
  return { client: createPaperful(apiKey, { baseURL: apiURL, fetch: environment.fetch, maxRetries: 2, sleep: async (milliseconds) => environment.sleep(milliseconds, environment.signal) }), apiURL };
}

export function isFailure(value: object): value is CLIFailure {
  return 'kind' in value && 'message' in value;
}

// Runs an API action; an API refusal or no answer from the API becomes a
// printed failure (exit 1).
export async function guardAPI(action: () => Promise<void>): Promise<CLIFailure | null> {
  try {
    await action();
    return null;
  } catch (error) {
    if (error instanceof PaperfulError) return { kind: 'api', message: `${error.code}: ${error.message}` };
    if (error instanceof PaperfulConnectionError) return { kind: 'api', message: 'No response from the API. Check --api-url and your connection.' };
    throw error;
  }
}
