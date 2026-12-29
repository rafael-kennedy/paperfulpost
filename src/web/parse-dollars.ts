// A typed dollar amount as cents, or null when it is not one.
const DOLLARS = /^\$?(\d{1,7})(?:\.(\d{2}))?$/u;

export function parseDollars(text: string): number | null {
  const match = DOLLARS.exec(text.trim().replaceAll(',', ''));
  if (match === null) return null;
  return Number(match[1]) * 100 + Number(match[2] ?? '0');
}
