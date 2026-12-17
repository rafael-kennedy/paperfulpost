// What openConfinedPDF opens against a process that writes inside the
// files directory (verify-34, V34-2). Breaks when the opened handle is not
// checked against the directory (a folder swapped for a link out of it
// between realpath and open leaks the file behind it), when a hard link to
// a file outside is accepted, or when a file grown after the check sends
// more than the checked size.
import { spawn } from 'node:child_process';
import { appendFile, link, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openConfinedPDF, type ConfinedPDF } from './open-confined-pdf.ts';

async function arrangeFolders(): Promise<{ root: string; outside: string }> {
  const base = await mkdtemp(join(tmpdir(), 'paperful-confined-'));
  const root = join(base, 'allowed');
  const outside = join(base, 'outside');
  await mkdir(join(root, 'sub'), { recursive: true });
  await mkdir(join(outside, 'sub'), { recursive: true });
  return { root, outside };
}

async function readSent(opened: ConfinedPDF): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of opened.file.open()) chunks.push(chunk);
  await opened.close();
  return Buffer.concat(chunks).toString();
}

// Another process flips allowed/sub between the real folder and a link to
// outside/sub as fast as it can, until killed.
const SWAPPER = `
const { renameSync, symlinkSync, unlinkSync } = require('node:fs');
const { join } = require('node:path');
const [root, outside] = process.argv.slice(1);
const sub = join(root, 'sub');
const parked = join(root, 'sub-parked');
for (;;) {
  renameSync(sub, parked);
  symlinkSync(join(outside, 'sub'), sub);
  unlinkSync(sub);
  renameSync(parked, sub);
}
`;

describe('openConfinedPDF against a writer inside the directory', () => {
  it('never opens a file outside while a folder inside is swapped for a link out of it', async () => {
    const { root, outside } = await arrangeFolders();
    await writeFile(join(root, 'sub', 'a.pdf'), '%PDF-inside');
    await writeFile(join(outside, 'sub', 'a.pdf'), '%PDF-SECRET-OUTSIDE');
    const swapper = spawn(process.execPath, ['-e', SWAPPER, root, outside], { stdio: 'ignore' });
    const seen: Record<string, number> = {};
    try {
      for (let attempt = 0; attempt < 4000 && seen['%PDF-SECRET-OUTSIDE'] === undefined; attempt += 1) {
        const opened = await openConfinedPDF(root, 'sub/a.pdf');
        const key = typeof opened === 'string' ? 'refused' : await readSent(opened);
        seen[key] = (seen[key] ?? 0) + 1;
      }
    } finally {
      swapper.kill();
    }
    expect(seen['%PDF-SECRET-OUTSIDE']).toBeUndefined();
    expect(seen['%PDF-inside']).toBeGreaterThan(0);
  }, 30_000);

  it('refuses a hard link to a file outside the directory', async () => {
    const { root, outside } = await arrangeFolders();
    await writeFile(join(outside, 'secret.pdf'), '%PDF-SECRET-OUTSIDE');
    await link(join(outside, 'secret.pdf'), join(root, 'linked.pdf'));
    expect(await openConfinedPDF(root, 'linked.pdf')).toEqual(expect.stringContaining('more than one hard link'));
  });

  it('sends only the size checked at open when the file grows after the check', async () => {
    const { root } = await arrangeFolders();
    await writeFile(join(root, 'growing.pdf'), '%PDF-1.4 checked');
    const opened = await openConfinedPDF(root, 'growing.pdf');
    if (typeof opened === 'string') throw new TypeError(opened);
    await appendFile(join(root, 'growing.pdf'), ' SECRET_APPENDED_LATER');
    expect(await readSent(opened)).toBe('%PDF-1.4 checked');
  });
});
