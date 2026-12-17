// The CLI's command table. runCLI returns the exit code: 0, 1 for an API
// refusal, 2 for a usage mistake.
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';
import { runEventsResend } from './events-command.ts';
import { runListen } from './listen-command.ts';
import { runLogsTail } from './logs-command.ts';
import { runLogin } from './login-command.ts';
import { runTrigger } from './trigger-command.ts';

export const CLI_USAGE = `paperful: the paperfulpost command line (test mode)

  paperful login [--key pfp_test_...] [--api-url URL]     store a test key (mode 0600)
  paperful listen --forward-to http://localhost:PORT/path replay events to your handler, signed with a local secret
  paperful trigger EVENT [--request sr_...] [--outcome signed|refused|rejected]
                                                           make a test request and fire EVENT
  paperful logs tail [--follow] [--limit N]                recent API calls
  paperful events resend evt_...                           send an event again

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
    environment.err(error instanceof Error ? error.message : 'The command failed.');
    return 2;
  }
}
