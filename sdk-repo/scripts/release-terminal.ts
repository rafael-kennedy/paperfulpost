// What the two release scripts share on the owner's machine: the refusal to
// run anywhere else, child commands, questions (a pasted secret is never
// echoed), read-only HTTP, and the checks on the clone they run from.
//
// Self-contained Node with type stripping, like everything in this public
// repository: no dependency, no alias. Nothing here writes to a registry;
// the callers do, and only after every check here has passed.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export const SDKS_OWNER = 'rafael-kennedy';
export const SDKS_REPOSITORY = `${SDKS_OWNER}/paperfulpost-sdks`;

// Ends a script with a message for the owner's terminal. The message never
// holds a secret: it names the step and quotes a tool's own error text.
export function stop(message: string): never {
  throw new Error(message);
}

export type RunOptions = {
  readonly cwd?: string;
  // Added to this shell's environment for the one command. A secret goes
  // here or in `input`, never in an argument, so it stays out of the
  // process list.
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: string;
  // On the terminal: the owner sees the output and answers the tool's own
  // prompts (npm's 2FA code, `cargo login`'s token). Nothing is captured.
  readonly visible?: boolean;
};

export type RunResult = { readonly code: number; readonly stdout: string; readonly stderr: string };

export type Runner = (command: string, args: readonly string[], options?: RunOptions) => Promise<RunResult>;

// A missing program answers code 127, as a shell would.
export const runCommand: Runner = async (command, args, options = {}) => new Promise((resolve) => {
  const env = { ...process.env, ...options.env };
  const visible = options.visible === true;
  const child = spawn(command, [...args], { cwd: options.cwd, env, stdio: visible ? 'inherit' : ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
  child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
  child.on('error', (error) => { resolve({ code: 127, stdout, stderr: error.message }); });
  child.on('close', (code) => { resolve({ code: code ?? 1, stdout, stderr }); });
  child.stdin?.end(options.input ?? '');
});

export type Question = { readonly text: string; readonly hidden: boolean };

export type Asker = (question: Question) => Promise<string>;

// Reads one line from the terminal. A hidden answer is not echoed, so a
// pasted secret never shows on screen or in the scrollback. Ctrl-C ends the
// question with an error, so the caller's cleanup runs.
export const askOnTerminal: Asker = async ({ text, hidden }) => {
  let muted = false;
  const output = new Writable({
    write: (chunk: Buffer, _encoding, done) => {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  const interrupt = new AbortController();
  terminal.on('SIGINT', () => { interrupt.abort(); });
  try {
    const answer = terminal.question(text, { signal: interrupt.signal });
    muted = hidden;
    const line = await answer.catch(() => stop('Interrupted.'));
    if (hidden) process.stdout.write('\n');
    return line.trim();
  } finally {
    terminal.close();
  }
};

// Anything but a typed `y` is a no.
export async function confirm(ask: Asker, text: string): Promise<boolean> {
  return (await ask({ text: `${text} [y/N] `, hidden: false })) === 'y';
}

export type HTTPAnswer = { readonly status: number; readonly body: unknown };

// A GET with no credential. The scripts read registries, GitHub and the MCP
// registry this way and never write through it.
export type HTTPReader = (url: string) => Promise<HTTPAnswer>;

// A generic client name: no person or machine detail leaves.
const USER_AGENT = 'paperfulpost-sdks-release-script';

export const readHTTP: HTTPReader = async (url) => {
  const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: null };
  }
};

// Reads a nested field of an untyped JSON answer; undefined when any step
// is missing.
export function readPath(value: unknown, path: readonly (string | number)[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

export const readArray = (value: unknown, path: readonly (string | number)[]): unknown[] => {
  const found = readPath(value, path);
  return Array.isArray(found) ? found : [];
};

export const sha256File = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

// CI, an agent session (Claude Code sets CLAUDECODE) or a GitHub runner must
// never hold a registry login or the MCP signing key.
const OUTSIDE_OWNER_MACHINE = ['CI', 'GITHUB_ACTIONS', 'CLAUDECODE'];

export function refuseOutsideOwnerMachine(script: string, env: Readonly<Record<string, string | undefined>>): void {
  const marker = OUTSIDE_OWNER_MACHINE.find((name) => (env[name] ?? '') !== '');
  if (marker !== undefined) stop(`${script} runs only on the owner's own machine (${marker} is set here).`);
}

// Each tool answers `--version` (or the given arguments), or the script
// stops naming it before doing anything.
export async function checkTools(run: Runner, script: string, tools: readonly (readonly [string, readonly string[]])[]): Promise<void> {
  for (const [tool, args] of tools) {
    const found = await run(tool, args);
    if (found.code !== 0) stop(`${script} needs ${tool}. Install it (see "Releasing" in README.md) and run again.`);
  }
}

export async function git(run: Runner, root: string, args: readonly string[]): Promise<string> {
  const result = await run('git', ['-C', root, ...args]);
  if (result.code !== 0) stop(`git ${args[0] ?? ''} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

const PUBLIC_REMOTE = new RegExp(`^(https://github\\.com/|git@github\\.com:|ssh://git@github\\.com/)${SDKS_REPOSITORY}(\\.git)?/?$`, 'u');

// The clone is of the public SDK repository, and `origin/main` is fresh.
export async function checkPublicClone(run: Runner, root: string): Promise<void> {
  const origin = await git(run, root, ['remote', 'get-url', 'origin']);
  if (!PUBLIC_REMOTE.test(origin)) stop(`Run this in a clone of github.com/${SDKS_REPOSITORY}; origin here is ${origin}.`);
  await git(run, root, ['fetch', '--quiet', '--tags', 'origin', 'main']);
}

// No tracked file differs from the commit (untracked build output may
// exist). Run again after a build, so a build that edits a source file
// stops the script.
export async function checkTrackedClean(run: Runner, root: string): Promise<void> {
  const changed = await git(run, root, ['status', '--porcelain', '--untracked-files=no']);
  if (changed !== '') stop(`Tracked files differ from the commit:\n${changed}\nUse a fresh clone.`);
}

// Ctrl-C reaches the running tool, which exits, and the script's `finally`
// still logs out. After it, no other command or request starts except a
// logout or cleanup, so the script stops at its next step.
export function stopOnInterrupt({ run, readHTTP: read }: { run: Runner; readHTTP: HTTPReader }): { run: Runner; readHTTP: HTTPReader } {
  let interrupted = false;
  process.on('SIGINT', () => {
    interrupted = true;
    console.error('\nInterrupted: stopping at the next step, after logging out.');
  });
  const isCleanup = (command: string, args: readonly string[]): boolean => args[0] === 'logout' || (command === 'go' && args[0] === 'clean');
  return {
    run: async (command, args, options) => (interrupted && !isCleanup(command, args) ? { code: 130, stdout: '', stderr: 'interrupted' } : run(command, args, options)),
    readHTTP: async (url) => (interrupted ? stop('Interrupted.') : read(url)),
  };
}
