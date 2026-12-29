// The CLI's command table. runCLI returns the exit code: 0; 1 for an API
// refusal, no answer from the API, or any other failure at run time; 2 for
// a usage mistake.
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';
import { runEventsResend } from './events-command.ts';
import { runListen } from './listen-command.ts';
import { runLogsTail } from './logs-command.ts';
import { runLogin } from './login-command.ts';
import { runTrigger } from './trigger-command.ts';

const CLI_USAGE = `paperfulpost: the command line (test mode)

  paperfulpost login [--key pfp_test_...] [--api-url URL]     store a test key (mode 0600)
  paperfulpost listen --forward-to http://localhost:PORT/path replay events to your handler, signed with a local secret
  paperfulpost trigger EVENT [--request sr_...] [--outcome signed|refused|rejected]
                                                               make a test request and fire EVENT
  paperfulpost logs tail [--follow] [--limit N]                recent API calls
  paperfulpost events resend evt_...                           send an event again

Every command takes --api-key and --api-url; PAPERFUL_KEY and PAPERFUL_API_URL also work.`;

type Command = (args: readonly string[], environment: CLIEnvironment) => Promise<CLIFailure | null>;

const COMMANDS: Readonly<Record<string, Command>> = {
  login: runLogin,
  listen: runListen,
  trigger: runTrigger,
  'logs tail': runLogsTail,
  'events resend': runEventsResend,
};

function pickCommand(argv: readonly string[]): { readonly command: Command; readonly rest: readonly string[] } | null {
  const pair = argv.slice(0, 2).join(' ');
  const twoWords = COMMANDS[pair];
  if (twoWords !== undefined) return { command: twoWords, rest: argv.slice(2) };
  const oneWord = COMMANDS[argv[0] ?? ''];
  return oneWord === undefined ? null : { command: oneWord, rest: argv.slice(1) };
}

function isHelpRequest(argv: readonly string[]): boolean {
  return argv.length === 0 || ['--help', '-h', 'help'].includes(argv[0] ?? '');
}

export async function runCLI(argv: readonly string[], environment: CLIEnvironment): Promise<number> {
  const picked = pickCommand(argv);
  if (picked === null) {
    const asked = isHelpRequest(argv);
    (asked ? environment.out : environment.err)(CLI_USAGE);
    return asked ? 0 : 2;
  }
  try {
    const failure = await picked.command(picked.rest, environment);
    if (failure === null) return 0;
    environment.err(failure.message);
    return failure.kind === 'usage' ? 2 : 1;
  } catch (error) {
    if (isParseError(error)) {
      environment.err(describeParseError(error));
      return 2;
    }
    environment.err(error instanceof Error ? hideKeys(error.message) : 'The command failed.');
    return 1;
  }
}

type ParseError = Error & { readonly code: string };

// node:util parseArgs throws with a code; its message quotes the argument,
// which may be a key typed in the wrong place, so a key is never printed.
function isParseError(error: unknown): error is ParseError {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' && error.code.startsWith('ERR_PARSE_ARGS');
}

function describeParseError(error: ParseError): string {
  if (error.code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL') return 'Unexpected argument. Run `paperfulpost --help`.';
  return hideKeys(error.message);
}

function hideKeys(text: string): string {
  return text.replace(/pfp_(test|live)_\S*/gu, '[a key, not shown]');
}
