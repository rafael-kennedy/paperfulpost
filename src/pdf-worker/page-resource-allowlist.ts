// What of a page's resources reaches the stamped document (plan 0001, The
// stamped document, Sanitizing; verify-13, V13-1): an allowlist, per kind
// of object, of the keys that drawing reads. A key not listed here is
// dropped, whatever it holds, so an action, a file specification, a
// reference XObject (/Ref), /OPI, /Alternates, a stream's external data
// (/F, /FFilter, /FDecodeParms), metadata, optional content and anything a
// later PDF version adds never reach the signer. A dict that names an
// action or a file, or an XObject that is neither a form nor an image, is
// dropped whole (isHostileObject). A name map is not judged that way, since
// its keys are resource or glyph names; its values are (verify-14, V14-1),
// and each must be a dict or a stream, or for a color space an array or a
// device name (verify-15, V15-1).
import { PDFDict, PDFName } from 'pdf-lib';

// keys: each allowed key and the schema its value is copied with (an array
// value is copied element by element with the same schema). entries: a
// name map whose every key is a resource name, such as /Font's. A schema
// with neither copies only names, numbers, booleans and strings. A name
// map's value may be a dict or a stream, an array only where entryArrays
// is set, and a name only from entryNames; any other value is dropped.
export type ResourceSchema = {
  readonly label: string;
  readonly keys: Map<PDFName, ResourceSchema>;
  entries: ResourceSchema | null;
  entryArrays: boolean;
  entryNames: ReadonlySet<PDFName>;
  accept: ((dict: PDFDict) => boolean) | null;
};

function createSchema(label: string): ResourceSchema {
  return { label, keys: new Map(), entries: null, entryArrays: false, entryNames: new Set(), accept: null };
}

function allowKeys(schema: ResourceSchema, keys: readonly string[], child: ResourceSchema): void {
  for (const key of keys) schema.keys.set(PDFName.of(key), child);
}

// Plain values only: names, numbers, booleans, strings and arrays of them.
export const PLAIN_VALUE: ResourceSchema = createSchema('plain value');

// The keys that read a stream's own bytes. /F, /FFilter and /FDecodeParms,
// which point a reader at external data, are left out.
const STREAM_KEYS = ['Length', 'Filter'];
const DECODE_PARMS = createSchema('decode parameters');
const STREAM_DATA = createSchema('stream data');
const FUNCTION = createSchema('function');
const COLOR_SPACE = createSchema('color space');
const COLORANT_PROCESS = createSchema('DeviceN process');
const FONT = createSchema('font');
const FONT_DESCRIPTOR = createSchema('font descriptor');
const FONT_FILE = createSchema('font file');
const FONT_STYLE = createSchema('font style');
const CID_SYSTEM_INFO = createSchema('CID system info');
const ENCODING = createSchema('encoding or CMap');
const XOBJECT = createSchema('XObject');
const GROUP = createSchema('transparency group');
const EXT_G_STATE = createSchema('graphics state');
const SOFT_MASK = createSchema('soft mask');
const HALFTONE = createSchema('halftone');
const PATTERN = createSchema('pattern');
const SHADING = createSchema('shading');
const OPTIONAL_CONTENT = createSchema('marked content properties');
export const PAGE_RESOURCES = createSchema('resources');

function allowStream(schema: ResourceSchema): void {
  allowKeys(schema, STREAM_KEYS, PLAIN_VALUE);
  allowKeys(schema, ['DecodeParms'], DECODE_PARMS);
}

function nameMap(label: string, entries: ResourceSchema): ResourceSchema {
  const schema = createSchema(label);
  schema.entries = entries;
  return schema;
}

// A color space is often an array, and may be a device family by name.
function colorSpaceMap(label: string, names: readonly string[]): ResourceSchema {
  const schema = nameMap(label, COLOR_SPACE);
  schema.entryArrays = true;
  schema.entryNames = new Set(names.map((name) => PDFName.of(name)));
  return schema;
}

allowKeys(DECODE_PARMS, ['Predictor', 'Colors', 'BitsPerComponent', 'Columns', 'EarlyChange', 'K', 'EndOfLine', 'EncodedByteAlign', 'Rows', 'EndOfBlock',
  'BlackIs1', 'DamagedRowsBeforeError', 'ColorTransform'], PLAIN_VALUE);
allowKeys(DECODE_PARMS, ['JBIG2Globals'], STREAM_DATA);
allowStream(STREAM_DATA);

allowKeys(FUNCTION, ['FunctionType', 'Domain', 'Range', 'Size', 'BitsPerSample', 'Order', 'Encode', 'Decode', 'C0', 'C1', 'N', 'Bounds'], PLAIN_VALUE);
allowKeys(FUNCTION, ['Functions'], FUNCTION);
allowStream(FUNCTION);

// Color space arrays hold dicts and streams of several kinds (ICC
// profiles, CIE parameters, tint transforms, DeviceN attributes), so this
// schema is their union.
allowKeys(COLOR_SPACE, ['WhitePoint', 'BlackPoint', 'Gamma', 'Matrix', 'Range', 'N', 'Subtype'], PLAIN_VALUE);
allowKeys(COLOR_SPACE, ['Alternate'], COLOR_SPACE);
allowKeys(COLOR_SPACE, ['Colorants'], colorSpaceMap('colorants', []));
allowKeys(COLOR_SPACE, ['Process'], COLORANT_PROCESS);
for (const [key, child] of FUNCTION.keys) COLOR_SPACE.keys.set(key, child);
allowKeys(COLORANT_PROCESS, ['ColorSpace'], COLOR_SPACE);
allowKeys(COLORANT_PROCESS, ['Components'], PLAIN_VALUE);

allowKeys(FONT, ['Type', 'Subtype', 'BaseFont', 'Name', 'FirstChar', 'LastChar', 'Widths', 'DW', 'W', 'DW2', 'W2', 'FontBBox', 'FontMatrix'], PLAIN_VALUE);
allowKeys(FONT, ['FontDescriptor'], FONT_DESCRIPTOR);
allowKeys(FONT, ['Encoding', 'ToUnicode'], ENCODING);
allowKeys(FONT, ['DescendantFonts'], FONT);
allowKeys(FONT, ['CIDSystemInfo'], CID_SYSTEM_INFO);
allowKeys(FONT, ['CIDToGIDMap'], STREAM_DATA);
allowKeys(FONT, ['CharProcs'], nameMap('glyph procedures', STREAM_DATA));
allowKeys(FONT, ['Resources'], PAGE_RESOURCES);
allowKeys(FONT_DESCRIPTOR, ['Type', 'FontName', 'FontFamily', 'FontStretch', 'FontWeight', 'Flags', 'FontBBox', 'ItalicAngle', 'Ascent', 'Descent',
  'Leading', 'CapHeight', 'XHeight', 'StemV', 'StemH', 'AvgWidth', 'MaxWidth', 'MissingWidth', 'CharSet', 'Lang'], PLAIN_VALUE);
allowKeys(FONT_DESCRIPTOR, ['FontFile', 'FontFile2', 'FontFile3', 'CIDSet'], FONT_FILE);
allowKeys(FONT_DESCRIPTOR, ['Style'], FONT_STYLE);
allowKeys(FONT_DESCRIPTOR, ['FD'], nameMap('font descriptor overrides', FONT_DESCRIPTOR));
allowKeys(FONT_STYLE, ['Panose'], PLAIN_VALUE);
allowKeys(FONT_FILE, ['Length1', 'Length2', 'Length3', 'Subtype'], PLAIN_VALUE);
allowStream(FONT_FILE);
allowKeys(CID_SYSTEM_INFO, ['Registry', 'Ordering', 'Supplement'], PLAIN_VALUE);
allowKeys(ENCODING, ['Type', 'BaseEncoding', 'Differences', 'CMapName', 'WMode'], PLAIN_VALUE);
allowKeys(ENCODING, ['CIDSystemInfo'], CID_SYSTEM_INFO);
allowKeys(ENCODING, ['UseCMap'], ENCODING);
allowStream(ENCODING);

// Form and image XObjects. /OC is left out: the stamped document carries
// no optional content configuration for it to name.
allowKeys(XOBJECT, ['Type', 'Subtype', 'FormType', 'BBox', 'Matrix', 'Width', 'Height', 'BitsPerComponent', 'Decode', 'Interpolate', 'ImageMask',
  'SMaskInData', 'Intent', 'Matte'], PLAIN_VALUE);
allowKeys(XOBJECT, ['Resources'], PAGE_RESOURCES);
allowKeys(XOBJECT, ['Group'], GROUP);
allowKeys(XOBJECT, ['ColorSpace'], COLOR_SPACE);
allowKeys(XOBJECT, ['Mask', 'SMask'], XOBJECT);
allowStream(XOBJECT);
XOBJECT.accept = (dict) => {
  const subtype = dict.get(PDFName.of('Subtype'));
  return subtype === PDFName.of('Form') || subtype === PDFName.of('Image');
};
allowKeys(GROUP, ['Type', 'S', 'I', 'K'], PLAIN_VALUE);
allowKeys(GROUP, ['CS'], COLOR_SPACE);

allowKeys(EXT_G_STATE, ['Type', 'LW', 'LC', 'LJ', 'ML', 'D', 'RI', 'OP', 'op', 'OPM', 'FL', 'SM', 'SA', 'BM', 'CA', 'ca', 'AIS', 'TK',
  'UseBlackPtComp'], PLAIN_VALUE);
allowKeys(EXT_G_STATE, ['Font'], FONT);
allowKeys(EXT_G_STATE, ['BG', 'BG2', 'UCR', 'UCR2', 'TR', 'TR2'], FUNCTION);
allowKeys(EXT_G_STATE, ['HT'], HALFTONE);
allowKeys(EXT_G_STATE, ['SMask'], SOFT_MASK);
allowKeys(SOFT_MASK, ['Type', 'S', 'BC'], PLAIN_VALUE);
allowKeys(SOFT_MASK, ['G'], XOBJECT);
allowKeys(SOFT_MASK, ['TR'], FUNCTION);
allowKeys(HALFTONE, ['Type', 'HalftoneType', 'HalftoneName', 'Frequency', 'Angle', 'AccurateScreens', 'Width', 'Height', 'Width2', 'Height2',
  'Xsquare', 'Ysquare'], PLAIN_VALUE);
allowKeys(HALFTONE, ['SpotFunction', 'TransferFunction'], FUNCTION);
allowKeys(HALFTONE, ['Default'], HALFTONE);
allowStream(HALFTONE);

allowKeys(PATTERN, ['Type', 'PatternType', 'PaintType', 'TilingType', 'BBox', 'XStep', 'YStep', 'Matrix'], PLAIN_VALUE);
allowKeys(PATTERN, ['Resources'], PAGE_RESOURCES);
allowKeys(PATTERN, ['Shading'], SHADING);
allowKeys(PATTERN, ['ExtGState'], EXT_G_STATE);
allowStream(PATTERN);
allowKeys(SHADING, ['ShadingType', 'Background', 'BBox', 'AntiAlias', 'Domain', 'Matrix', 'Coords', 'Extend', 'BitsPerCoordinate',
  'BitsPerComponent', 'BitsPerFlag', 'Decode', 'VerticesPerRow'], PLAIN_VALUE);
allowKeys(SHADING, ['ColorSpace'], COLOR_SPACE);
allowKeys(SHADING, ['Function'], FUNCTION);
allowStream(SHADING);

// Marked content properties: optional content groups and membership
// dicts, by name and intent only.
allowKeys(OPTIONAL_CONTENT, ['Type', 'Name', 'Intent', 'P'], PLAIN_VALUE);
allowKeys(OPTIONAL_CONTENT, ['OCGs'], OPTIONAL_CONTENT);

allowKeys(PAGE_RESOURCES, ['Font'], nameMap('fonts', FONT));
allowKeys(PAGE_RESOURCES, ['XObject'], nameMap('XObjects', XOBJECT));
allowKeys(PAGE_RESOURCES, ['ExtGState'], nameMap('graphics states', EXT_G_STATE));
allowKeys(PAGE_RESOURCES, ['ColorSpace'], colorSpaceMap('color spaces', ['DeviceGray', 'DeviceRGB', 'DeviceCMYK', 'Pattern']));
allowKeys(PAGE_RESOURCES, ['Pattern'], nameMap('patterns', PATTERN));
allowKeys(PAGE_RESOURCES, ['Shading'], nameMap('shadings', SHADING));
allowKeys(PAGE_RESOURCES, ['Properties'], nameMap('properties', OPTIONAL_CONTENT));
allowKeys(PAGE_RESOURCES, ['ProcSet'], PLAIN_VALUE);

// The page's content stream filter keys, copied onto the form.
export const CONTENT_FILTER_SCHEMA = { Filter: PLAIN_VALUE, DecodeParms: DECODE_PARMS } as const;

const HOSTILE_TYPES: ReadonlySet<PDFName> = new Set(['Action', 'Filespec', 'EmbeddedFile', 'Annot', 'Catalog', 'Pages', 'Page', 'Sig', 'Metadata']
  .map((name) => PDFName.of(name)));
// The only /S values drawing uses: soft masks and transparency groups.
const DRAWING_S_VALUES: ReadonlySet<PDFName> = new Set(['Alpha', 'Luminosity', 'Transparency'].map((name) => PDFName.of(name)));
const FILE_KEYS = ['FS', 'EF', 'JS', 'URI', 'F', 'UF'].map((name) => PDFName.of(name));

// An action, a file specification or an object of the document's own
// structure, wherever it sits: dropped whole, not stripped.
export function isHostileObject(dict: PDFDict): boolean {
  const type = dict.get(PDFName.of('Type'));
  if (type instanceof PDFName && HOSTILE_TYPES.has(type)) return true;
  const s = dict.get(PDFName.of('S'));
  if (s !== undefined && !(s instanceof PDFName && DRAWING_S_VALUES.has(s))) return true;
  return FILE_KEYS.some((key) => dict.has(key) && !(dict.has(PDFName.of('Length')) && key === PDFName.of('F')));
}
