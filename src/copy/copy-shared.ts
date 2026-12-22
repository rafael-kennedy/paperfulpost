// The copy store for plan A (conventions rule 32; plan 0002, unit 3):
// every word the signer page, the stamped PDF's cover sheet, return sheet
// and appended page show is a key here. Plan A holds drafts only, and
// every draft is a placeholder for Rafael to replace; nothing is approved
// and nothing is deployed. The approval record (OnlyHuman's copy_strings
// table and its review) is a seam for the first deploy (Deviations,
// unit 3). Keys are the closed union of the drafts file's keys, so a
// missing key fails typecheck, and scripts/check-copy.ts fails on a draft
// no code uses.
import drafts from '@/copy/copy-drafts.json';

export type CopyKey = keyof (typeof drafts)['en'];

// The draft text with each {name} replaced by its value.
export function readCopy(key: CopyKey, values: Readonly<Record<string, string | number>> = {}): string {
  return drafts.en[key].replace(/\{([a-z]+)\}/gu, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

// Every key with a draft, for checks that walk the whole store.
export function listCopyKeys(): readonly CopyKey[] {
  return Object.keys(drafts.en) as CopyKey[];
}
