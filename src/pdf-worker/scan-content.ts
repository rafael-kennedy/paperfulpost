// What one content stream asks of pdf.js, read once per stream by the
// execution graph (build-execution-graph.ts) and charged by
// measure-content-streams.ts (verify-06, V6-2; verify-28).
//
// A Do or gs is matched to its operand only when it is a token of its
// own right after a name token, with nothing but whitespace between
// (verify-29, V29-3): pdf.js then runs the resource of that name, which
// is decoded as pdf.js decodes it (#xx escapes included). Every other Do
// or gs is counted, not matched (verify-07, V7-1): one glued to other
// bytes ("qDo"), after a comment, a number or a bracket, or anywhere from
// an inline image on may take an operand pdf.js left over from an earlier
// operator, so it may run any form or soft mask group in reach. gs runs a
// soft mask group each time it sets a graphics state that has one
// (verify-28, V28-2).
import { MAX_STRING_BYTES } from '@/pdf-worker/canonicalize-content';
import { findDecodableImage } from '@/pdf-worker/find-decodable-image';
import { decodeNameBytes, readContentToken, skipWhitespace, type ContentToken } from '@/pdf-worker/read-content-token';

// strings: string operands, bounded above. draws: Do operators not
// matched to a name; namedDraws: the others, by name. states and
// namedStates: the same for gs. text: the string operands' bytes, decoded. operators: at
// most how many operators pdf.js reads. selectsPattern: scn or SCN
// anywhere. namesResource: a solidus anywhere: every operator that reads
// a resource takes a name, and pdf.js's lexer makes a name only from a
// solidus, so content without one reaches no resource. overlong: a
// string past MAX_STRING_BYTES, which building the copy refuses.
// decodesImage: an inline image pdf.js may decode even at maxImageSize 0
// (find-decodable-image.ts; verify-31, V31-1), which the stamp probe
// refuses.
export type ContentScan = {
  readonly strings: number; readonly draws: number; readonly states: number; readonly text: number; readonly operators: number;
  readonly namedDraws: ReadonlyMap<string, number>; readonly namedStates: ReadonlyMap<string, number>;
  readonly selectsPattern: boolean; readonly namesResource: boolean; readonly overlong: boolean; readonly decodesImage: boolean;
};

// Every operator of ISO 32000-1, Annex A: a run of regular bytes that is
// one of these is one operator. A run that is a number, or true, false or
// null, is none; any other run is charged one operator a byte, since
// pdf.js splits a run such as "QQQ" or "1Q" into several.
const OPERATOR_NAMES: ReadonlySet<string> = new Set([
  'b', 'B', 'b*', 'B*', 'BDC', 'BI', 'BMC', 'BT', 'BX', 'c', 'cm', 'CS', 'cs', 'd', 'd0', 'd1', 'Do', 'DP', 'EI', 'EMC', 'ET', 'EX', 'f', 'F', 'f*', 'G', 'g',
  'gs', 'h', 'i', 'ID', 'j', 'J', 'K', 'k', 'l', 'm', 'M', 'MP', 'n', 'q', 'Q', 're', 'RG', 'rg', 'ri', 's', 'S', 'SC', 'sc', 'SCN', 'scn', 'sh', 'T*', 'Tc',
  'Td', 'TD', 'Tf', 'Tj', 'TJ', 'TL', 'Tm', 'Tr', 'Ts', 'Tw', 'Tz', 'v', 'w', 'W', 'W*', 'y', "'", '"',
]);
const NO_OPERATOR_WORDS: ReadonlySet<string> = new Set(['true', 'false', 'null']);
const NUMBER_RUN = /^[0-9+\-.]+$/u;
const OPEN_PARENTHESIS = 0x28;
const SOLIDUS = 0x2f;
type BytePair = readonly [number, number];
const DO_OPERATOR: BytePair = [0x44, 0x6f];
const GS_OPERATOR: BytePair = [0x67, 0x73];
const BEGIN_INLINE_IMAGE: BytePair = [0x42, 0x49];

function countPairs(content: Uint8Array, range: { readonly start: number; readonly end: number }, pair: BytePair): number {
  let pairs = 0;
  for (let index = range.start; index + 1 < range.end; index += 1) {
    if (content[index] === pair[0] && content[index + 1] === pair[1]) pairs += 1;
  }
  return pairs;
}

// At most how many operators pdf.js reads in one run of regular bytes.
function countOperators(content: Uint8Array, token: ContentToken): number {
  const length = token.end - token.start;
  // No operator is longer than three bytes, no number worth reading
  // longer than a few dozen; a long run is charged by its length.
  if (length > 32) return length;
  const word = String.fromCharCode(...content.subarray(token.start, token.end));
  if (NUMBER_RUN.test(word) || NO_OPERATOR_WORDS.has(word)) return 0;
  return OPERATOR_NAMES.has(word) ? 1 : length;
}

// A string operand's bytes once decoded, as the copy writes it: a literal
// string's escapes count as two bytes, which can only overcharge.
function readStringBytes(token: ContentToken): number {
  if (token.kind !== 'literal_string' && token.kind !== 'hex_string') return 0;
  const length = token.end - token.start - 2;
  return Math.max(0, token.kind === 'hex_string' ? Math.ceil(length / 2) : length);
}

// Whether content may select a pattern: scn or SCN anywhere, in strings
// and comments too, which can only overcharge.
function selectsPattern(content: Uint8Array): boolean {
  for (let index = content.indexOf(0x6e, 2); index !== -1; index = content.indexOf(0x6e, index + 1)) {
    const [first, second] = [content[index - 2], content[index - 1]];
    if ((first === 0x73 && second === 0x63) || (first === 0x53 && second === 0x43)) return true;
  }
  return false;
}

type Counts = {
  strings: number; draws: number; states: number; text: number; operators: number; longest: number; decodesImage: boolean;
  readonly namedDraws: Map<string, number>; readonly namedStates: Map<string, number>;
};

// The rest of content from an inline image on: image data is skipped by
// heuristics this does not follow, so every Do and gs there counts,
// inside strings and comments too, and every byte may be an operator.
function countAfterImage(content: Uint8Array, counts: Counts, start: number): void {
  const rest = { start, end: content.length };
  counts.draws += countPairs(content, rest, DO_OPERATOR);
  counts.states += countPairs(content, rest, GS_OPERATOR);
  counts.operators += rest.end - rest.start;
  counts.decodesImage = findDecodableImage(content, start);
}

// Strings are bounded above by every "(" byte plus every hex string.
// pdf.js ends a command early once it is a known operator and the next
// byte would not extend it, so "qDo" and "DoDo" draw: every "Do" (and
// "gs") inside a run of regular bytes counts.
function isPair(content: Uint8Array, token: ContentToken, pair: BytePair): boolean {
  return token.end - token.start === 2 && content[token.start] === pair[0] && content[token.start + 1] === pair[1];
}

function addName(names: Map<string, number>, name: string): void {
  names.set(name, (names.get(name) ?? 0) + 1);
}

// A Do or gs token right after a name token: matched to the name.
function countOperator(content: Uint8Array, counts: Counts, at: { readonly token: ContentToken; readonly previous: ContentToken | undefined }): void {
  const { token, previous } = at;
  const named = previous?.kind === 'name' ? { start: previous.start + 1, end: previous.end } : undefined;
  if (named !== undefined && isPair(content, token, DO_OPERATOR)) addName(counts.namedDraws, decodeNameBytes(content, named));
  else if (named !== undefined && isPair(content, token, GS_OPERATOR)) addName(counts.namedStates, decodeNameBytes(content, named));
  else {
    counts.draws += countPairs(content, token, DO_OPERATOR);
    counts.states += countPairs(content, token, GS_OPERATOR);
  }
  counts.operators += countOperators(content, token);
}

function countTokens(content: Uint8Array): Counts {
  const counts: Counts = { strings: 0, draws: 0, states: 0, text: 0, operators: 0, longest: 0, decodesImage: false, namedDraws: new Map(), namedStates: new Map() };
  let previous: ContentToken | undefined;
  for (let index = content.indexOf(OPEN_PARENTHESIS); index !== -1; index = content.indexOf(OPEN_PARENTHESIS, index + 1)) counts.strings += 1;
  for (let index = skipWhitespace(content, 0); index < content.length;) {
    const token = readContentToken(content, index);
    if (token.kind === 'hex_string') counts.strings += 1;
    const bytes = readStringBytes(token);
    counts.text += bytes;
    counts.longest = Math.max(counts.longest, bytes);
    if (token.kind === 'regular' && countPairs(content, token, BEGIN_INLINE_IMAGE) > 0) {
      countAfterImage(content, counts, token.start);
      return counts;
    }
    if (token.kind === 'regular') countOperator(content, counts, { token, previous });
    previous = token;
    index = skipWhitespace(content, token.end);
  }
  return counts;
}

export function scanContent(content: Uint8Array): ContentScan {
  const { strings, draws, states, text, operators, longest, decodesImage, namedDraws, namedStates } = countTokens(content);
  return {
    strings, draws, states, text, operators, namedDraws, namedStates, selectsPattern: selectsPattern(content), namesResource: content.includes(SOLIDUS), overlong: longest > MAX_STRING_BYTES, decodesImage,
  };
}
