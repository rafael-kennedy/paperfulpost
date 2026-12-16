// Synthetic PDFs with embedded fonts, for the analysis copy (verify-09):
// a TrueType program (/FontFile2) and a CFF program (/FontFile3) built
// byte by byte, each glyph a plain box, so a test can show that text and
// positions do not depend on the program the copy drops. The programs
// give every glyph an advance of 1000, unlike /Widths, so a position
// taken from a program would show. Also makeRawPDF, for hostile font
// tables. Never a real font or document.
import { deflate } from 'pako';

export type RawObject = string | { readonly dictionary: string; readonly data: Uint8Array; readonly afterKeyword?: string };

const encodeLatin1 = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0));

function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

// A PDF of these objects, numbered from 1, the first the catalog. A
// stream is written with its /Length, then "stream" and afterKeyword
// (a line feed by default).
export function makeRawPDF(objects: readonly RawObject[]): Uint8Array {
  const parts: Uint8Array[] = [encodeLatin1('%PDF-1.4\n')];
  let length = parts[0]?.length ?? 0;
  const push = (part: Uint8Array): void => {
    parts.push(part);
    length += part.length;
  };
  const offsets = objects.map((object, index) => {
    const offset = length;
    if (typeof object === 'string') {
      push(encodeLatin1(`${String(index + 1)} 0 obj\n${object}\nendobj\n`));
      return offset;
    }
    push(encodeLatin1(`${String(index + 1)} 0 obj\n<< ${object.dictionary} /Length ${String(object.data.length)} >>\nstream${object.afterKeyword ?? '\n'}`));
    push(object.data);
    push(encodeLatin1('\nendstream\nendobj\n'));
    return offset;
  });
  const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  push(encodeLatin1(`xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(length)}\n%%EOF\n`));
  return joinBytes(parts);
}

// A one-page PDF drawing content with font object 5 as /F1; extra objects
// follow from number 6.
export function makeOneFontPDF(font: string, content: string, extra: readonly RawObject[] = []): Uint8Array {
  return makeRawPDF([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    { dictionary: '', data: encodeLatin1(content) },
    font,
    ...extra,
  ]);
}

// Printable ASCII, 32 to 126: glyph 1 is the space. Its CFF standard
// strings are 1 to 95 in the same order, and these are their names.
const FIRST_CHAR = 32;
const GLYPH_COUNT = 95;
const GLYPH_NAMES = [
  'space', 'exclam', 'quotedbl', 'numbersign', 'dollar', 'percent', 'ampersand', 'quoteright', 'parenleft', 'parenright', 'asterisk', 'plus', 'comma', 'hyphen', 'period', 'slash',
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'colon', 'semicolon', 'less', 'equal', 'greater', 'question', 'at',
  ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(0x41 + index)), 'bracketleft', 'backslash', 'bracketright', 'asciicircum', 'underscore', 'quoteleft',
  ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(0x61 + index)), 'braceleft', 'bar', 'braceright', 'asciitilde',
];
const PROGRAM_ADVANCE = 1000;

// The /Widths of both fonts for a character: 400 to 700, so a field placed
// after text lands somewhere Helvetica and the programs would not put it.
export function readSyntheticWidth(character: string): number {
  return 400 + ((character.charCodeAt(0) * 37) % 11) * 30;
}

function packBytes(format: string, values: readonly number[]): Uint8Array {
  const sizes: Readonly<Record<string, number>> = { B: 1, H: 2, h: 2, I: 4, i: 4 };
  const bytes = new Uint8Array(Array.from(format).reduce((sum, code) => sum + (sizes[code] ?? 0), 0));
  const view = new DataView(bytes.buffer);
  let offset = 0;
  Array.from(format).forEach((code, index) => {
    const value = values[index] ?? 0;
    if (code === 'B') view.setUint8(offset, value);
    if (code === 'H' || code === 'h') view.setUint16(offset, value & 0xffff);
    if (code === 'I' || code === 'i') view.setUint32(offset, value >>> 0);
    offset += sizes[code] ?? 0;
  });
  return bytes;
}

// A box from (100, 0) to (500, 700), the same for every glyph.
const BOX_GLYPH = joinBytes([packBytes('hhhhhHH', [1, 100, 0, 500, 700, 3, 0]), new Uint8Array([1, 1, 1, 1]), packBytes('hhhhhhhhH', [100, 400, 0, -400, 0, 0, 700, 0, 0])]);

function checksumTable(table: Uint8Array): number {
  const padded = new Uint8Array(Math.ceil(table.length / 4) * 4);
  padded.set(table);
  const view = new DataView(padded.buffer);
  let sum = 0;
  for (let offset = 0; offset < padded.length; offset += 4) sum = (sum + view.getUint32(offset)) >>> 0;
  return sum;
}

function buildTrueTypeTables(): Record<string, Uint8Array> {
  const glyphs = GLYPH_COUNT + 1;
  const glyphOffsets = Array.from({ length: glyphs + 1 }, (_, index) => (index * BOX_GLYPH.length) / 2);
  return {
    cmap: joinBytes([packBytes('HHHHI', [0, 1, 3, 1, 12]), packBytes('HHHHHHHHHHHHHHHH', [4, 32, 0, 4, 4, 1, 0, FIRST_CHAR + GLYPH_COUNT - 1, 0xffff, 0, FIRST_CHAR, 0xffff, 1 - FIRST_CHAR, 1, 0, 0])]),
    glyf: joinBytes(Array.from({ length: glyphs }, () => BOX_GLYPH)),
    head: packBytes('IIIIHHIIIIhhhhHHhhh', [0x00010000, 0x00010000, 0, 0x5f0f3cf5, 3, 1000, 0, 0, 0, 0, 0, -200, 1000, 800, 0, 8, 2, 0, 0]),
    hhea: packBytes('IhhhHhhhhhhhhhhhH', [0x00010000, 800, -200, 0, PROGRAM_ADVANCE, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, glyphs]),
    hmtx: joinBytes(Array.from({ length: glyphs }, () => packBytes('Hh', [PROGRAM_ADVANCE, 100]))),
    loca: packBytes('H'.repeat(glyphOffsets.length), glyphOffsets),
    maxp: packBytes('IHHHHHHHHHHHHHH', [0x00010000, glyphs, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]),
    name: packBytes('HHH', [0, 0, 6]),
    post: packBytes('IIhhIIIII', [0x00030000, 0, -100, 50, 0, 0, 0, 0, 0]),
  };
}

// A TrueType program for printable ASCII, mapped by a (3, 1) cmap.
export function makeTrueTypeProgram(): Uint8Array {
  const tables = Object.entries(buildTrueTypeTables());
  const directoryLength = 12 + 16 * tables.length;
  let offset = directoryLength;
  const records: Uint8Array[] = [];
  const bodies: Uint8Array[] = [];
  for (const [tag, table] of tables) {
    records.push(joinBytes([encodeLatin1(tag), packBytes('III', [checksumTable(table), offset, table.length])]));
    const padded = new Uint8Array(Math.ceil(table.length / 4) * 4);
    padded.set(table);
    bodies.push(padded);
    offset += padded.length;
  }
  return joinBytes([packBytes('IHHHH', [0x00010000, tables.length, 128, 3, tables.length * 16 - 128]), ...records, ...bodies]);
}

function writeCFFIndex(entries: readonly Uint8Array[]): Uint8Array {
  if (entries.length === 0) return new Uint8Array(2);
  const offsets = [1];
  for (const entry of entries) offsets.push((offsets.at(-1) ?? 1) + entry.length);
  return joinBytes([packBytes('HB', [entries.length, 4]), packBytes('I'.repeat(offsets.length), offsets), ...entries]);
}

// A CFF dict operand in five bytes, so offsets can be worked out first.
const writeCFFNumber = (value: number): Uint8Array => joinBytes([new Uint8Array([29]), packBytes('i', [value])]);

// A Type2 charstring number from 108 to 1131.
function writeCharstringNumber(value: number): Uint8Array {
  return new Uint8Array([((value - 108) >> 8) + 247, (value - 108) & 0xff]);
}

// A CFF program whose built-in encoding puts glyph n at code n (space at
// 1), a custom encoding no standard one matches.
export function makeCFFProgram(): Uint8Array {
  const header = new Uint8Array([1, 0, 4, 4]);
  const names = writeCFFIndex([encodeLatin1('SynthCFF')]);
  const strings = writeCFFIndex([]);
  const subroutines = writeCFFIndex([]);
  const glyph = joinBytes([writeCharstringNumber(PROGRAM_ADVANCE), new Uint8Array([14])]);
  const charStrings = writeCFFIndex(Array.from({ length: GLYPH_COUNT + 1 }, () => glyph));
  const charset = joinBytes([new Uint8Array([0]), packBytes('H'.repeat(GLYPH_COUNT), Array.from({ length: GLYPH_COUNT }, (_, index) => index + 1))]);
  const encoding = new Uint8Array([0, GLYPH_COUNT, ...Array.from({ length: GLYPH_COUNT }, (_, index) => index + 1)]);
  const privateDict = new Uint8Array([139, 20, 139, 21]);
  const topLength = writeCFFIndex([new Uint8Array(4 * 5 + 5 + 4)]).length;
  const charsetAt = header.length + names.length + topLength + strings.length + subroutines.length;
  const encodingAt = charsetAt + charset.length;
  const charStringsAt = encodingAt + encoding.length;
  const privateAt = charStringsAt + charStrings.length;
  const top = joinBytes([
    writeCFFNumber(charsetAt), new Uint8Array([15]), writeCFFNumber(encodingAt), new Uint8Array([16]), writeCFFNumber(charStringsAt), new Uint8Array([17]),
    writeCFFNumber(privateDict.length), writeCFFNumber(privateAt), new Uint8Array([18]),
  ]);
  return joinBytes([header, names, writeCFFIndex([top]), strings, subroutines, charset, encoding, charStrings, privateDict]);
}

export type EmbeddedFontKind = 'truetype' | 'cff';

export type EmbeddedText = { readonly text: string; readonly x: number; readonly y: number; readonly size: number };

const DESCRIPTOR = '/Type /FontDescriptor /FontName /AAAAAA+Synth /Flags 32 /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80';

function writeWidths(): string {
  return Array.from({ length: GLYPH_COUNT }, (_, index) => String(readSyntheticWidth(String.fromCharCode(FIRST_CHAR + index)))).join(' ');
}

// TrueType: WinAnsiEncoding, codes as ASCII. CFF: the program's codes
// (ASCII minus 31), named by /Differences in the PDF, as subsetting
// producers write them.
function writeFont(kind: EmbeddedFontKind): { readonly font: string; readonly program: RawObject; readonly encode: (text: string) => string } {
  if (kind === 'truetype') {
    return {
      font: `<< /Type /Font /Subtype /TrueType /BaseFont /AAAAAA+Synth /FirstChar ${String(FIRST_CHAR)} /LastChar ${String(FIRST_CHAR + GLYPH_COUNT - 1)} /Widths [${writeWidths()}] /Encoding /WinAnsiEncoding /FontDescriptor 6 0 R >>`,
      program: { dictionary: '/Filter /FlateDecode', data: deflate(makeTrueTypeProgram()) },
      encode: (text) => `<${Array.from(text, (character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('')}>`,
    };
  }
  return {
    font: `<< /Type /Font /Subtype /Type1 /BaseFont /AAAAAA+Synth /FirstChar 1 /LastChar ${String(GLYPH_COUNT)} /Widths [${writeWidths()}] /Encoding << /Type /Encoding /Differences [1 ${GLYPH_NAMES.map((name) => `/${name}`).join(' ')}] >> /FontDescriptor 6 0 R >>`,
    program: { dictionary: '/Subtype /Type1C /Filter /FlateDecode', data: deflate(makeCFFProgram()) },
    encode: (text) => `<${Array.from(text, (character) => (character.charCodeAt(0) - FIRST_CHAR + 1).toString(16).padStart(2, '0')).join('')}>`,
  };
}

// A one-page PDF of text runs in one embedded font.
export function makeFontPDF(kind: EmbeddedFontKind, texts: readonly EmbeddedText[]): Uint8Array {
  const { font, program, encode } = writeFont(kind);
  const content = texts.map((run) => `BT /F1 ${String(run.size)} Tf ${String(run.x)} ${String(run.y)} Td ${encode(run.text)} Tj ET`).join('\n');
  const programKey = kind === 'truetype' ? 'FontFile2' : 'FontFile3';
  return makeOneFontPDF(font, content, [`<< ${DESCRIPTOR} /${programKey} 7 0 R >>`, program]);
}

// A CFF program of glyphCount glyphs, each calling a chain of ten global
// subroutines, each of which calls the next ten times (verify-09, V9-2):
// a few hundred bytes that cost pdfjs seconds a glyph to validate.
export function makeNestedSubroutineCFF(glyphCount: number): Uint8Array {
  const subroutines = Array.from({ length: 10 }, (_, index) => (index === 9 ? new Uint8Array([11]) : new Uint8Array([...Array.from({ length: 10 }, () => [index + 33, 29]).flat(), 11])));
  const header = new Uint8Array([1, 0, 4, 4]);
  const names = writeCFFIndex([encodeLatin1('X')]);
  const top = (charStringsAt: number, privateAt: number): Uint8Array => joinBytes([writeCFFNumber(charStringsAt), new Uint8Array([17, 139]), writeCFFNumber(privateAt), new Uint8Array([18])]);
  const strings = writeCFFIndex([]);
  const globals = writeCFFIndex(subroutines);
  const charStrings = writeCFFIndex(Array.from({ length: glyphCount }, () => new Uint8Array([32, 29, 14])));
  const charStringsAt = header.length + names.length + writeCFFIndex([top(0, 0)]).length + strings.length + globals.length;
  return joinBytes([header, names, writeCFFIndex([top(charStringsAt, charStringsAt + charStrings.length)]), strings, globals, charStrings, new Uint8Array(8)]);
}
