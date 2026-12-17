// Plan 0002, Revision: streaming upload and incremental stamping, Security
// analysis, item 4 (verify-31, V31-1): the inline image dictionaries the
// stamp probe lets pdf.js read, and those it refuses because pdf.js may
// decode their data at maxImageSize 0.
import { describe, expect, it } from 'vitest';
import { findDecodableImage } from '@/pdf-worker/find-decodable-image';

const check = (content: string): boolean => findDecodableImage(Uint8Array.from(content, (character) => character.charCodeAt(0)), 0);

describe('findDecodableImage', () => {
  it('lets real inline images through and refuses every dictionary that could pass maxImageSize 0, reading only the dictionaries pdf.js reads', () => {
    const image = (dictionary: string) => `q BI ${dictionary} ID \x00\xff-1 R EI Q`;
    const harmless = {
      gray: image('/W 8 /H 2 /CS /G /BPC 8'),
      fax: image('/IM true /W 1728 /H 2 /F /CCF /DP << /K -1 /Columns 1728 /BlackIs1 true >> /D [1 0]'),
      filters: image('/W 4 /H 4 /BPC 8 /CS /RGB /F [/AHx /Fl]'),
      // "BI" inside data or later text, followed by no name: pdf.js would
      // refuse the first key.
      textAfter: `${image('/W 1 /H 1 /BPC 8')} BT (FBI 2 -1) Tj ET`,
      // The 1 x 1 V30-2 shape (the walk refuses it in a glyph).
      pixel: image('/W 1 /H 1 /CS /G /BPC 8'),
      // Codecs at a positive size: pdf.js drops them unread (V32-1).
      dct: image('/W 1 /H 1 /F /DCT'),
      escapedJPX: image('/W 1 /H 1 /F /JP#58Decode'),
      // V32-2: "BI" pairs inside image data, skipped as pdf.js skips them.
      reportLab: `q BI /W 120 /H 60 /BPC 8 /CS /DeviceRGB /F [/A85 /DCT] ID\ns4IA0BI/K^^[M=Q\`0EI BI/X~>\nEI\nQ BT (x) Tj ET`,
      binary: image('/W 4 /H 4 /BPC 8 /F /Fl').replace('\x00', '\x00BI /W [ EI Z BI/x'),
    };
    const refused = {
      negativeWidth: image('/IM true /W -1 /H 1 /F /Fl'),
      negativeSplit: image('/IM true /W -\n1 /H 1'),
      tinyWidth: image(`/IM true /W 0.${'0'.repeat(200)}1 /H 0.${'0'.repeat(200)}1`),
      escapedKey: image('/IM true /#57 -1 /H 1'),
      referencedWidth: image('/IM true /W 7 0 R /H 1'),
      referencedFilter: image('/W 1 /H 1 /F [7 0 R]'),
      // pdf.js reads a BI value as a nested inline image, then more keys.
      nestedImage: image('/X BI /Y 1 ID x EI /IM true /W -1 /H 1'),
      idInArray: image('/X [ID] /IM true /W -1 /H 1'),
      unbalanced: image('/X [1 >> /W -1'),
      // pdf.js resumes at the first "EI" whose next bytes lex as a known
      // command and its operands; for ASCII85 and DCT, one byte after the
      // first "EI" past "~" or the JPEG end: an image there is read, not
      // skipped as data.
      afterDefaultEnd: `q BI /W 1 /H 1 ID \x01EI Q BI /IM true /W -1 /H 1 ID x EI Q`,
      afterA85End: `q BI /W 1 /H 1 /F /A85 ID ab~>EI\x01BI /IM true /W -1 /H 1 ID x EI Q`,
      afterDCTEnd: `q BI /W 1 /H 1 /F /DCT ID \xff\xd8\xff\xd9EI\x01BI /IM true /W -1 /H 1 ID x EI Q`,
      // A run pdf.js splits ("qBI" is q, then BI) is read as a dictionary.
      splitRun: 'qBI /IM true /W -1 /H 1 ID x EI Q',
    };
    // Data that only looks like an end: an unknown command after "EI".
    expect(check(`q BI /W 1 /H 1 ID \x01EI xyz BI /IM true /W -1 /H 1 ID x EI Q`)).toBe(false);
    expect(Object.fromEntries(Object.entries(harmless).map(([name, content]) => [name, check(content)]))).toEqual(Object.fromEntries(Object.keys(harmless).map((name) => [name, false])));
    expect(Object.fromEntries(Object.entries(refused).map(([name, content]) => [name, check(content)]))).toEqual(Object.fromEntries(Object.keys(refused).map((name) => [name, true])));
  });
});
