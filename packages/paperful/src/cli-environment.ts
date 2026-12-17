// What the CLI touches outside itself, passed in so a test can run every
// command in process against a local API and a temporary config directory.
export type CLIEnvironment = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly configDirectory: string;
  // Calls to the API.
  readonly fetch: typeof fetch;
  // Calls to the developer's own handler (listen --forward-to).
  readonly forwardFetch: typeof fetch;
  readonly sleep: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  readonly nowMilliseconds: () => number;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  // One line typed by the person, without echo; null when there is no input.
  readonly readSecretLine: (prompt: string) => Promise<string | null>;
  // Ends long-running commands (listen, logs tail --follow).
  readonly signal: AbortSignal;
};

// A failure the command reports: printed; exit code 2 for a usage
// mistake, 1 for an API refusal or no answer from the API.
export type CLIFailure = { readonly kind: 'usage' | 'api'; readonly message: string };
