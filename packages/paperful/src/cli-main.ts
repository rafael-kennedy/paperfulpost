#!/usr/bin/env node
// The `paperfulpost` binary (npx paperfulpost): wires the real process to runCLI.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { resolveConfigDirectory } from './cli-config.ts';
import type { CLIEnvironment } from './cli-environment.ts';
import { runCLI } from './run-cli.ts';

// Reads a line without echoing it on a terminal.
async function readSecretLine(prompt: string): Promise<string | null> {
  process.stderr.write(prompt);
  let muted = false;
  const sink = new Writable({ write: (chunk, _encoding, done) => { if (!muted) process.stderr.write(chunk as Uint8Array); done(); } });
  const lines = createInterface({ input: process.stdin, output: sink, terminal: process.stdin.isTTY });
  muted = true;
  const line = await new Promise<string | null>((resolve) => {
    lines.once('line', resolve);
    lines.once('close', () => { resolve(null); });
  });
  lines.close();
  process.stderr.write('\n');
  return line;
}

const controller = new AbortController();
process.once('SIGINT', () => { controller.abort(); });
process.once('SIGTERM', () => { controller.abort(); });

const environment: CLIEnvironment = {
  env: process.env,
  configDirectory: resolveConfigDirectory(process.env),
  fetch: (input, init) => fetch(input, init),
  forwardFetch: (input, init) => fetch(input, init),
  sleep: async (milliseconds, signal) => new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  }),
  nowMilliseconds: () => Date.now(),
  out: (line) => { process.stdout.write(`${line}\n`); },
  err: (line) => { process.stderr.write(`${line}\n`); },
  readSecretLine,
  signal: controller.signal,
};

process.exitCode = await runCLI(process.argv.slice(2), environment);
