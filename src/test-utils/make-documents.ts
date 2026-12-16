// Synthetic PDFs for tests, written byte by byte so a test controls every
// box, rotation and text run: text tags, anchors, /Rotate and CropBox.
// Never a real document. Text is ASCII in Helvetica, placed in the page's
// own (unrotated) user space.
import { deflate } from 'pako';
import { PDFDict, PDFDocument, PDFName, PDFString, rgb, StandardFonts, type PDFObject, type PDFPage } from 'pdf-lib';

// angle turns the text counterclockwise about (x, y), as a generator does
// to keep text upright on a page with /Rotate.
export type SyntheticText = { readonly text: string; readonly x: number; readonly y: number; readonly size?: number; readonly angle?: 0 | 90 | 180 | 270 };

export type SyntheticPage = {
  readonly texts?: readonly SyntheticText[];
  // Text in a form XObject (/Fm0) that the page draws this many times.
  // drawWith is the text written for each draw, for spellings of
  // "/Fm0 Do" a hostile file might use; splitDraws instead writes each
  // name and its Do in two content streams of a /Contents array.
  readonly form?: { readonly texts: readonly SyntheticText[]; readonly draws: number; readonly drawWith?: string; readonly splitDraws?: boolean };
  // [x0 y0 x1 y1] in points; US Letter by default.
  readonly mediaBox?: readonly [number, number, number, number];
  readonly cropBox?: readonly [number, number, number, number];
  readonly rotate?: 0 | 90 | 180 | 270;
  // Operators written before the text as given, for content a careful
  // generator would not write, such as unbalanced q and Q.
  readonly rawOperators?: string;
};

function escapePDFString(text: string): string {
  if (!/^[\x20-\x7e]*$/u.test(text)) throw new TypeError('makePDF writes printable ASCII only');
  return text.replace(/[()\\]/gu, (character) => `\\${character}`);
}

function formatBox(box: readonly [number, number, number, number]): string {
  return `[${box.join(' ')}]`;
}

function buildPageDictionary(page: SyntheticPage, contents: string, formID: number | null): string {
  const xObjects = formID === null ? '' : ` /XObject << /Fm0 ${String(formID)} 0 R >>`;
  const entries = [
    '/Type /Page /Parent 2 0 R',
    `/MediaBox ${formatBox(page.mediaBox ?? [0, 0, 612, 792])}`,
    page.cropBox === undefined ? '' : `/CropBox ${formatBox(page.cropBox)}`,
    page.rotate === undefined ? '' : `/Rotate ${String(page.rotate)}`,
    `/Resources << /Font << /F1 3 0 R >>${xObjects} >>`,
    `/Contents ${contents}`,
  ];
  return `<< ${entries.filter((entry) => entry !== '').join(' ')} >>`;
}

const TURNS = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] } as const;

function buildTextOperators(texts: readonly SyntheticText[]): string {
  return texts.map((run) => {
    const [cos, sin] = TURNS[run.angle ?? 0];
    const matrix = [cos, sin, -sin, cos, run.x, run.y].map(String).join(' ');
    return `BT /F1 ${String(run.size ?? 12)} Tf ${matrix} Tm (${escapePDFString(run.text)}) Tj ET`;
  }).join('\n');
}

// A stream object, Flate-compressed when asked so a large hostile page
// still fits under the upload cap.
function buildStream(dictionary: string, content: string, compress: boolean): string {
  if (!compress) return `<< ${dictionary} /Length ${String(content.length)} >>\nstream\n${content}\nendstream`;
  const packed = Array.from(deflate(content), (byte) => String.fromCharCode(byte)).join('');
  return `<< ${dictionary} /Filter /FlateDecode /Length ${String(packed.length)} >>\nstream\n${packed}\nendstream`;
}

// The page's content streams: its text, then its form draws.
function listContents(page: SyntheticPage): string[] {
  const text = `${page.rawOperators ?? ''}${buildTextOperators(page.texts ?? [])}`;
  const draws = page.form?.draws ?? 0;
  if (page.form?.splitDraws !== true) return [`${text}\n${(page.form?.drawWith ?? '/Fm0 Do\n').repeat(draws)}`];
  return [`${text}\n/Fm0`, ...Array.from({ length: draws }, (_, index) => (index === draws - 1 ? ' Do' : ' Do\n/Fm0'))];
}

// compress Flate-encodes every content stream. The body is written as
// Latin-1, one byte a character.
export function makePDF(pages: readonly SyntheticPage[], options: { readonly compress?: boolean } = {}): Uint8Array {
  const compress = options.compress ?? false;
  const objects: string[] = [];
  const pageIDs = pages.map((_, index) => 4 + index);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIDs.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const addObject = (body: string): number => objects.push(body) - 1;
  objects.length = 4 + pages.length;
  pages.forEach((page, index) => {
    const formID = page.form === undefined ? null : addObject(buildStream('/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >>', buildTextOperators(page.form.texts), compress));
    const contentIDs = listContents(page).map((content) => addObject(buildStream('', content, compress)));
    const contents = contentIDs.length === 1 ? `${String(contentIDs[0])} 0 R` : `[${contentIDs.map((id) => `${String(id)} 0 R`).join(' ')}]`;
    objects[pageIDs[index] ?? 0] = buildPageDictionary(page, contents, formID);
  });
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = body.length;
    body += `${String(id)} 0 obj\n${objects[id] ?? 'null'}\nendobj\n`;
  }
  const xrefAt = body.length;
  body += `xref\n0 ${String(objects.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) body += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\nstartxref\n${String(xrefAt)}\n%%EOF\n`;
  return Uint8Array.from(body, (character) => character.charCodeAt(0));
}

// Letter pages with one line of placeholder text and no tags.
export function makePlainPDF(pageCount: number): Uint8Array {
  return makePDF(Array.from({ length: pageCount }, (_, index) => ({ texts: [{ text: `Synthetic test page ${String(index + 1)}`, x: 72, y: 720 }] })));
}

export function pdfBlob(bytes: Uint8Array): Blob {
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}

// A PDF with every hostile part the stamped document must leave behind
// (plan 0001, Sanitizing): a JavaScript open action, a link annotation
// with a JavaScript action, a page action, an embedded file and a form
// field on the catalog and the page; and, since the copier copies only the
// page's resources, the same kinds of object inside them (verify-13,
// V13-1): a form XObject with a reference XObject, /OPI, /Alternates,
// external stream data and action dicts, a nested form inside its own
// resources, a font, a graphics state, a color space and marked content
// properties, and two objects only the hostile check catches (verify-14);
// and forms whose resources put an action or a file spec where a name map
// goes, or a script stream or action where a font goes (verify-15, V15-1).
// Built with pdf-lib, since hand-writing these parts adds nothing. Every URL is on the reserved example domain.
export const HOSTILE_STRINGS = ['tracker.example', 'synthetic-launch', 'synthetic-script'] as const;

function addHostileResources(document: PDFDocument, page: PDFPage): void {
  const context = document.context;
  const action = (kind: 'JavaScript' | 'Launch' | 'URI' | 'GoToR') => context.register(({
    JavaScript: context.obj({ Type: 'Action', S: 'JavaScript', JS: PDFString.of('app.alert("synthetic-script")') }),
    Launch: context.obj({ S: 'Launch', F: PDFString.of('synthetic-launch.exe') }),
    URI: context.obj({ S: 'URI', URI: PDFString.of('https://tracker.example/uri') }),
    GoToR: context.obj({ S: 'GoToR', D: [0, 'Fit'], F: context.obj({ FS: 'URL', F: PDFString.of('https://tracker.example/remote.pdf') }) }),
  })[kind]);
  const hostileKeys = () => ({
    Ref: context.obj({ F: context.obj({ FS: 'URL', F: PDFString.of('https://tracker.example/ref.pdf') }), Page: 0 }),
    OPI: context.obj({ '1.3': context.obj({ Type: 'OPI', F: PDFString.of('https://tracker.example/opi.tif') }) }),
    Alternates: [context.obj({ Image: action('URI'), DefaultForPrinting: true })],
    F: PDFString.of('https://tracker.example/external.bin'), FFilter: 'FlateDecode', FDecodeParms: context.obj({ Predictor: 1 }),
    OC: context.obj({ Type: 'OCG', Name: PDFString.of('Synthetic layer'), Usage: context.obj({ Extra: action('JavaScript') }) }),
    Extra: action('JavaScript'), Launcher: action('Launch'), Remote: action('GoToR'),
  });
  const form = (resources: Record<string, unknown>) => context.register(context.stream('0 0 m 1 1 l S', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], ...hostileKeys(), Resources: context.obj(resources as never),
  }));
  const nested = form({});
  const fontFile = context.register(context.stream('synthetic font program', { Length1: 22, F: PDFString.of('https://tracker.example/font.bin'), Metadata: action('URI') }));
  const font = context.register(context.obj({
    Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Extra: action('URI'), AA: context.obj({ O: action('JavaScript') }),
    FontDescriptor: context.obj({ Type: 'FontDescriptor', FontName: 'Helvetica', Flags: 32, FontFile: fontFile, A: action('Launch') }),
  }));
  // Caught only by the hostile check, not the key allowlist: an action
  // whose /S sits under a soft mask's allowed /S, and a file spec where a
  // font goes, whose /Type is an allowed font key.
  const scriptMask = context.obj({ Type: 'ExtGState', SMask: context.obj({ S: 'JavaScript', JS: PDFString.of('synthetic-script'), G: nested }) });
  const fileFont = context.obj({ Type: 'Filespec', F: PDFString.of('synthetic-launch.exe'), UF: PDFString.of('synthetic-launch.exe') });
  const outer = form({ XObject: context.obj({ Nested: nested }), Font: context.obj({ Hf: font, Hl: context.register(fileFont) }), ExtGState: context.obj({ Hs: scriptMask }) });
  const graphics = context.obj({ Type: 'ExtGState', CA: 1, AA: context.obj({ O: action('GoToR') }), SMask: context.obj({ S: 'Luminosity', G: nested, Extra: action('URI') }) });
  const separation = [PDFName.of('Separation'), PDFName.of('Spot'), PDFName.of('DeviceGray'),
    context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0], C1: [1], N: 1, Next: action('JavaScript') })];
  const properties = context.obj({ Type: 'OCG', Name: PDFString.of('Synthetic layer'), A: action('Launch'), Usage: context.obj({ Extra: action('URI') }) });
  // Each a form whose own resources hold one name map in a hostile shape.
  const plainForm = (resources: Record<string, unknown>) => context.register(context.stream('0 0 m 1 1 l S', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], Resources: context.obj(resources as never),
  }));
  const scriptStream = context.register(context.stream('app.alert("synthetic-script")', {}));
  const mapShapes = {
    Ha: plainForm({ Font: context.obj({ S: 'JavaScript', JS: PDFString.of('synthetic-script') }) }),
    Hb: plainForm({ Font: [context.obj({ S: 'JavaScript', JS: PDFString.of('synthetic-script') }), PDFString.of('https://tracker.example/array')] }),
    Hu: plainForm({ XObject: context.obj({ S: 'URI', URI: PDFString.of('https://tracker.example/map') }) }),
    Ht: plainForm({ Font: context.obj({ T3: context.obj({
      Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 1, 1], FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
      CharProcs: context.obj({ S: 'Launch', F: PDFString.of('synthetic-launch.exe') }),
    }) }) }),
    Hd: plainForm({ Font: context.obj({ Type: 'Filespec', F: PDFString.of('synthetic-launch.exe') }) }),
    Hj: plainForm({ Font: context.obj({ JS: scriptStream, URI: action('URI') }) }),
  };
  const resources = page.node.Resources() ?? context.obj({});
  const addResource = (category: string, name: string, value: PDFObject) => {
    const existing = resources.lookup(PDFName.of(category));
    const map = existing instanceof PDFDict ? existing : context.obj({});
    map.set(PDFName.of(name), value);
    resources.set(PDFName.of(category), map);
  };
  addResource('XObject', 'Hx', outer);
  for (const [name, shape] of Object.entries(mapShapes)) addResource('XObject', name, shape);
  addResource('Font', 'Hf', font);
  addResource('ExtGState', 'Hg', context.register(graphics));
  addResource('ColorSpace', 'Hc', context.obj(separation));
  addResource('Properties', 'Hp', context.register(properties));
  page.node.set(PDFName.of('Resources'), resources);
}

export async function makeHostilePDF(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([612, 792]);
  page.drawText('Synthetic hostile page', { x: 72, y: 720, font, size: 12 });
  const context = document.context;
  const script = context.obj({ Type: 'Action', S: 'JavaScript', JS: PDFString.of('app.alert("synthetic")') });
  document.catalog.set(PDFName.of('OpenAction'), context.register(script));
  const annotation = context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 600, 300, 620], A: context.register(context.obj({ S: 'JavaScript', JS: PDFString.of('this.print()') })) });
  page.node.set(PDFName.of('Annots'), context.obj([context.register(annotation)]));
  page.node.set(PDFName.of('AA'), context.obj({ O: context.register(context.obj({ S: 'URI', URI: PDFString.of('https://example.com/tracker') })) }));
  await document.attach(new TextEncoder().encode('synthetic attachment'), 'attachment.txt', { mimeType: 'text/plain' });
  document.getForm().createTextField('synthetic.field').addToPage(page, { x: 72, y: 500, width: 200, height: 20 });
  addHostileResources(document, page);
  return document.save({ useObjectStreams: false });
}

// A benign page whose resource and glyph names are the keys the hostile
// check looks for (verify-14, V14-1): Helvetica fonts named /F, /S, /JS,
// /URI, /FS, /EF and /UF, form XObjects named /F and /S, and a Type 3 font
// /T3 whose glyphs are named /S and /F, and color spaces named /F, /S, /JS
// and /URI given as a device name, the pattern family, a direct array and a
// referenced array (verify-15, V15-1). The content draws with each.
export const COLLIDING_NAMES = ['F', 'S', 'JS', 'URI', 'FS', 'EF', 'UF'] as const;

export async function makeCollidingNamesPDF(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const context = document.context;
  const page = document.addPage([612, 792]);
  const fonts = context.obj({});
  for (const name of COLLIDING_NAMES) fonts.set(PDFName.of(name), context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' })));
  const glyph = (path: string) => context.register(context.stream(`500 0 0 0 500 700 d1 ${path} f`, {}));
  fonts.set(PDFName.of('T3'), context.register(context.obj({
    Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 500, 700], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], FirstChar: 70, LastChar: 83,
    Widths: Array.from({ length: 14 }, () => 500),
    Encoding: context.obj({ Type: 'Encoding', Differences: [70, PDFName.of('F'), 83, PDFName.of('S')] }),
    CharProcs: context.obj({ S: glyph('0 0 500 700 re'), F: glyph('0 0 100 700 re') }),
  })));
  const xobjects = context.obj({});
  for (const name of ['F', 'S']) {
    xobjects.set(PDFName.of(name), context.register(context.stream('0 0 m 10 10 l S', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10] })));
  }
  const separation = () => [PDFName.of('Separation'), PDFName.of('Spot'), PDFName.of('DeviceGray'), context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0], C1: [1], N: 1 })];
  const colorSpaces = context.obj({ F: PDFName.of('DeviceRGB'), S: PDFName.of('Pattern'), JS: context.obj(separation()), URI: context.register(context.obj(separation())) });
  page.node.set(PDFName.of('Resources'), context.obj({ Font: fonts, XObject: xobjects, ColorSpace: colorSpaces }));
  const runs = COLLIDING_NAMES.map((name, index) => `BT /${name} 12 Tf 72 ${700 - index * 20} Td (Synthetic ${name}) Tj ET`);
  const content = [...runs, 'BT /T3 12 Tf 300 700 Td (SF) Tj ET', 'q 1 0 0 1 300 600 cm /F Do Q', 'q 1 0 0 1 300 560 cm /S Do Q',
    '/F cs 0 0 1 sc 300 500 10 10 re f', '/JS cs 1 sc 320 500 10 10 re f', '/URI cs 1 sc 340 500 10 10 re f'].join('\n');
  page.node.set(PDFName.of('Contents'), context.register(context.stream(content, {})));
  return document.save({ useObjectStreams: false });
}

// Letter pages drawn with pdf-lib: text in the given corners, and a filled
// rectangle over the given areas, for the stamp's corner choice.
export async function makeCornerPDF(pages: readonly { readonly texts?: readonly SyntheticText[]; readonly fills?: readonly (readonly [number, number, number, number])[] }[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const spec of pages) {
    const page = document.addPage([612, 792]);
    for (const run of spec.texts ?? []) page.drawText(run.text, { x: run.x, y: run.y, font, size: run.size ?? 12 });
    for (const [x, y, width, height] of spec.fills ?? []) page.drawRectangle({ x, y, width, height, color: rgb(0.2, 0.2, 0.2) });
  }
  return document.save({ useObjectStreams: false });
}
