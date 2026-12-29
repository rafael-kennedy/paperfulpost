// Node-only. What the production scripts share on the owner's terminal:
// the refusal to run anywhere else, child commands, and questions that
// read a pasted secret without echoing it.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { AppError, createAppError } from '@/errors/app-error';

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// Stops a production script with a message for the owner's terminal. The
// message never holds a secret: callers name the step, the resource and
// the vendor's own error text.
export function stopScript(message: string): never {
  throw createAppError('ERR_INTERNAL', message);
}

// What to print for an error that ends a script: a stop's own message, or
// for anything else its code or class name only, since a driver's message
// can quote a row's values.
export function describeStop(error: unknown): string {
  if (error instanceof AppError && typeof error.cause === 'string') return error.cause;
  if (error instanceof AppError) return error.code;
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') return `database error ${error.code}`;
  return error instanceof Error ? error.name : 'unknown error';
}

// CI, an agent session (Claude Code sets CLAUDECODE) or a GitHub runner
// must never hold the owner's credentials, so the production scripts stop
// before reading any of them.
const OUTSIDE_OWNER_MACHINE = ['CI', 'GITHUB_ACTIONS', 'CLAUDECODE'];

export function refuseOutsideOwnerMachine(script: string): void {
  const marker = OUTSIDE_OWNER_MACHINE.find((name) => (process.env[name] ?? '') !== '');
  if (marker !== undefined) fail(`${script} runs only on the owner's own machine (${marker} is set here).`);
}

export function readRequiredEnv(name: string, why: string): string {
  const value = process.env[name] ?? '';
  return value === '' ? fail(`Set ${name} in this shell: ${why}`) : value;
}

export type CommandResult = { readonly code: number; readonly stdout: string; readonly stderr: string };

// `env` adds variables to this shell's environment for the one command.
export type CommandOptions = { readonly cwd?: string; readonly input?: string; readonly env?: Readonly<Record<string, string>> };

// Runs a command with its output captured. A secret goes in as `input`
// (stdin), never as an argument, so it stays out of the process list.
export type CommandRunner = (command: string, args: readonly string[], options?: CommandOptions) => Promise<CommandResult>;

export const runCommand: CommandRunner = async (command, args, options = {}) => new Promise((resolve, reject) => {
  const env = options.env === undefined ? process.env : { ...process.env, ...options.env };
  const child = spawn(command, [...args], { cwd: options.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
  child.on('error', reject);
  child.on('close', (code) => { resolve({ code: code ?? 1, stdout, stderr }); });
  // A command may exit without reading its input; its exit code reports that.
  child.stdin.on('error', () => undefined);
  child.stdin.end(options.input ?? '');
});

// Runs a command with its output on the terminal (builds, deploys).
export async function runVisible(command: string, args: readonly string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', (code) => { resolve(code ?? 1); });
  });
}

export type Question = { readonly text: string; readonly hidden: boolean };

export type Asker = (question: Question) => Promise<string>;

// Reads one line from the terminal. A hidden answer is not echoed, so a
// pasted secret never shows on screen or in the scrollback.
export const askOnTerminal: Asker = async ({ text, hidden }) => {
  let muted = false;
  const output = new Writable({
    write: (chunk: Buffer, _encoding, done) => {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const answer = terminal.question(text);
    muted = hidden;
    const line = await answer;
    if (hidden) process.stdout.write('\n');
    return line.trim();
  } finally {
    terminal.close();
  }
};
