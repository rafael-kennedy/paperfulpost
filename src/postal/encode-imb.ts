// The Intelligent Mail barcode encoder of USPS-B-3200: the 20-digit tracking
// code and the routing ZIP become one binary number, an 11-bit CRC is taken
// over its 102 bits, the number is split into ten codewords, each codeword
// into a 13-bit character, and the characters' bits are spread over 65 bars.
import { createAppError } from '@/errors/app-error';

export type ImbInput = {
  // Barcode ID (2 digits, the second 0 to 4), service type (3), Mailer ID
  // (6 or 9) and serial (9 or 6).
  readonly trackingCode: string;
  // Empty, or a ZIP, ZIP+4 or ZIP+4 and delivery point: 0, 5, 9 or 11 digits.
  readonly routingCode: string;
};

const TRACKING_CODE = /^\d[0-4]\d{18}$/u;
const ROUTING_CODE = /^(?:\d{5}(?:\d{4}(?:\d{2})?)?)?$/u;

// Each routing length starts where the shorter ones end.
const ROUTING_OFFSETS: Readonly<Record<number, bigint>> = { 0: 0n, 5: 1n, 9: 100_001n, 11: 1_000_100_001n };

function readBinaryValue({ trackingCode, routingCode }: ImbInput): bigint {
  let value = BigInt(routingCode) + (ROUTING_OFFSETS[routingCode.length] ?? 0n);
  value = value * 10n + BigInt(trackingCode.charAt(0));
  value = value * 5n + BigInt(trackingCode.charAt(1));
  for (const digit of trackingCode.slice(2)) value = value * 10n + BigInt(digit);
  return value;
}

const BINARY_BITS = 102;
const CRC_POLYNOMIAL = 0x0f35;

function computeCRC11(value: bigint): number {
  let crc = 0x07ff;
  for (let bit = BINARY_BITS - 1; bit >= 0; bit -= 1) {
    const feedback = ((crc >> 10) ^ Number((value >> BigInt(bit)) & 1n)) & 1;
    crc = ((crc << 1) ^ (feedback * CRC_POLYNOMIAL)) & 0x07ff;
  }
  return crc;
}

// Codewords A to J. J is base 636 and the rest base 1365; J is doubled to
// carry the barcode's orientation and A carries the CRC's eleventh bit.
function readCodewords(value: bigint, crc: number): number[] {
  const codewords = [Number(value % 636n) * 2];
  let rest = value / 636n;
  for (let index = 0; index < 8; index += 1) {
    codewords.unshift(Number(rest % 1365n));
    rest /= 1365n;
  }
  codewords.unshift(Number(rest) + ((crc >> 10) & 1) * 659);
  return codewords;
}

const CHARACTER_BITS = 13;

function reverseCharacter(character: number): number {
  let reversed = 0;
  for (let bit = 0; bit < CHARACTER_BITS; bit += 1) reversed |= ((character >> bit) & 1) << (CHARACTER_BITS - 1 - bit);
  return reversed;
}

function countBits(character: number): number {
  return character.toString(2).replaceAll('0', '').length;
}

// The 13-bit characters with bitCount bits set, in the specification's
// order: each with its mirror image from the front, palindromes from the back.
function buildCharacterTable(bitCount: number): number[] {
  const pairs: number[] = [];
  const palindromes: number[] = [];
  for (let character = 0; character < 1 << CHARACTER_BITS; character += 1) {
    const reversed = reverseCharacter(character);
    if (countBits(character) !== bitCount || reversed < character) continue;
    if (reversed === character) palindromes.unshift(character);
    else pairs.push(character, reversed);
  }
  return [...pairs, ...palindromes];
}

// Codewords 0 to 1286 take the 5-of-13 characters, 1287 to 1364 the 2-of-13.
const CHARACTER_TABLE: readonly number[] = [...buildCharacterTable(5), ...buildCharacterTable(2)];

// The specification's bar table: for each of the 65 bars, the character
// (A to J as 0 to 9) and bit that draw its ascender and its descender.
const ASCENDER_CHARACTERS = [
  4, 0, 2, 6, 3, 5, 1, 9, 8, 7, 1, 2, 0, 6, 4, 8, 2, 9, 5, 3, 0, 1, 3, 7, 4, 6, 8, 9, 2, 0, 5, 1, 9,
  4, 3, 8, 6, 7, 1, 2, 4, 3, 9, 5, 7, 8, 3, 0, 2, 1, 4, 0, 9, 1, 7, 0, 2, 4, 6, 3, 7, 1, 9, 5, 8,
];
const ASCENDER_BITS = [
  3, 0, 8, 11, 1, 12, 8, 11, 10, 6, 4, 12, 2, 7, 9, 6, 7, 9, 2, 8, 4, 0, 12, 7, 10, 9, 0, 7, 10, 5, 7, 9, 6,
  8, 2, 12, 1, 4, 2, 0, 1, 5, 4, 6, 12, 1, 0, 9, 4, 7, 5, 10, 2, 6, 9, 11, 2, 12, 6, 7, 5, 11, 0, 3, 2,
];
const DESCENDER_CHARACTERS = [
  7, 1, 9, 5, 8, 0, 2, 4, 6, 3, 5, 8, 9, 7, 3, 0, 6, 1, 7, 4, 6, 8, 9, 2, 5, 1, 7, 5, 4, 3, 8, 7, 6,
  0, 2, 5, 4, 9, 3, 0, 1, 6, 8, 2, 0, 4, 5, 9, 6, 7, 5, 2, 6, 3, 8, 5, 1, 9, 8, 7, 4, 0, 2, 6, 3,
];
const DESCENDER_BITS = [
  2, 10, 12, 5, 9, 1, 5, 4, 3, 9, 11, 5, 10, 1, 6, 3, 4, 1, 10, 0, 2, 11, 8, 6, 1, 12, 3, 8, 6, 4, 4, 11, 0,
  6, 1, 9, 11, 5, 3, 7, 3, 10, 7, 11, 8, 2, 10, 3, 5, 8, 0, 3, 12, 11, 8, 4, 5, 1, 3, 0, 7, 12, 9, 8, 10,
];

function readBar(characters: readonly number[], bar: number): string {
  const isSet = (from: readonly number[], bits: readonly number[]): boolean => (((characters[from[bar] ?? 0] ?? 0) >> (bits[bar] ?? 0)) & 1) === 1;
  const ascends = isSet(ASCENDER_CHARACTERS, ASCENDER_BITS);
  if (isSet(DESCENDER_CHARACTERS, DESCENDER_BITS)) return ascends ? 'F' : 'D';
  return ascends ? 'A' : 'T';
}

// The 65 bars, left to right: T tracker only, A ascender, D descender,
// F full height.
export function encodeImb(input: ImbInput): string {
  if (!TRACKING_CODE.test(input.trackingCode) || !ROUTING_CODE.test(input.routingCode)) throw createAppError('ERR_INTERNAL');
  const value = readBinaryValue(input);
  const crc = computeCRC11(value);
  const characters = readCodewords(value, crc).map((codeword, index) => (CHARACTER_TABLE[codeword] ?? 0) ^ (((crc >> index) & 1) * 0x1fff));
  return ASCENDER_CHARACTERS.map((_, bar) => readBar(characters, bar)).join('');
}
