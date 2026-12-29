// Breakage alarms for the barcode encoder: a wrong table, CRC or codeword
// step prints barcodes that look right and never scan. The four cases are
// the examples of USPS-B-3200.
import { describe, expect, it } from 'vitest';
import { encodeImb } from '@/postal/encode-imb';

const TRACKING_CODE = '01234567094987654321';

const EXAMPLES: readonly (readonly [string, string])[] = [
  ['', 'ATTFATTDTTADTAATTDTDTATTDAFDDFADFDFTFFFFFTATFAAAATDFFTDAADFTFDTDT'],
  ['01234', 'DTTAFADDTTFTDTFTFDTDDADADAFADFATDDFTAAAFDTTADFAAATDFDTDFADDDTDFFT'],
  ['012345678', 'ADFTTAFDTTTTFATTADTAAATFTFTATDAAAFDDADATATDTDTTDFDTDATADADTDFFTFA'],
  ['01234567891', 'AADTFFDFTDADTAADAATFDTDDAAADDTDTTDAFADADDDTFFFDDTTTADFAAADFTDAADA'],
];

describe('encodeImb', () => {
  it.each(EXAMPLES)('encodes the specification example with routing code "%s"', (routingCode, bars) => {
    expect(encodeImb({ trackingCode: TRACKING_CODE, routingCode })).toBe(bars);
  });
});
