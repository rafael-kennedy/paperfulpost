// The copy store's text for end-to-end locators, so a wording change in
// src/copy/copy-drafts.json never breaks a test. Playwright's loader can't
// import JSON without an import attribute, so this reads the file and
// fills {name} values the same way readCopy does.
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { CopyKey } from '@/copy/copy-shared';

const drafts = z.object({ en: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync('src/copy/copy-drafts.json', 'utf8'))).en;

export function readE2ECopy(key: CopyKey, values: Readonly<Record<string, string | number>> = {}): string {
  return (drafts[key] ?? key).replace(/\{([a-z]+)\}/gu, (whole, name: string) => (name in values ? String(values[name]) : whole));
}
