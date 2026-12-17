// The roles the skeleton walk gives the caller's objects (plan 0002,
// Revision: streaming upload and incremental stamping, Security analysis,
// "One role per object"). A role says how a viewer uses an object: drawn
// as content, drawn as an image, read as a map of names, or read as plain
// data. The walk gives every dict, array and stream it reaches exactly one
// role, and an object reached in two roles goes to the rewrite
// (verify-23, V23-1), so the skeleton never stubs or drops an object that
// a viewer draws some other way. A role's children get their roles from
// this schema alone, never from the object's own /Type or /Subtype.

export type SkeletonRole =
  | 'catalog' | 'page_tree' | 'page' | 'kids'
  | 'contents' | 'content'
  | 'resources' | 'font_map' | 'font' | 'font_array' | 'charprocs_map' | 'glyph'
  | 'xobject_map' | 'xobject'
  | 'state_map' | 'graphics_state' | 'state_font' | 'soft_mask' | 'mask_group'
  | 'pattern_map' | 'pattern' | 'shading_map' | 'shading'
  | 'value';

export type ValueShape = 'dict' | 'stream' | 'array' | 'scalar';

// Keys analysis never reads: font programs and anything a page, font or
// form carries besides drawing. Never walked, never written.
const DROPPED_KEYS: ReadonlySet<string> = new Set([
  'FontFile', 'FontFile2', 'FontFile3', 'CIDToGIDMap', 'Parent', 'Annots', 'AA', 'Thumb', 'Metadata', 'PieceInfo', 'B', 'SMask', 'Mask', 'OC', 'Group',
]);

// Name maps: every entry takes the map's entry role, whatever its name.
const MAP_ENTRIES: Readonly<Partial<Record<SkeletonRole, SkeletonRole>>> = {
  font_map: 'font', xobject_map: 'xobject', charprocs_map: 'glyph', state_map: 'graphics_state', pattern_map: 'pattern', shading_map: 'shading',
};

// The keys through which a viewer draws something: each walked in the
// role it is drawn in. Checked before DROPPED_KEYS, since an ExtGState's
// /SMask is a soft mask whose /G group is drawn.
const DRAWN_KEYS: Readonly<Partial<Record<SkeletonRole, Readonly<Record<string, SkeletonRole>>>>> = {
  resources: { Font: 'font_map', XObject: 'xobject_map', ExtGState: 'state_map', Pattern: 'pattern_map', Shading: 'shading_map' },
  font: { CharProcs: 'charprocs_map', Resources: 'resources', DescendantFonts: 'font_array' },
  xobject: { Resources: 'resources' },
  mask_group: { Resources: 'resources' },
  pattern: { Resources: 'resources', Shading: 'shading', ExtGState: 'graphics_state' },
  graphics_state: { Type: 'value', Font: 'state_font', SMask: 'soft_mask' },
  soft_mask: { Type: 'value', S: 'value', BC: 'value', G: 'mask_group' },
};

// Roles that keep only their drawn keys: a resources dict keeps only what
// analysis or the side-content charge reads (colour spaces, properties
// and procedure sets are not drawn), a graphics state only its font and
// soft mask.
const CLOSED_ROLES: ReadonlySet<SkeletonRole> = new Set(['resources', 'graphics_state', 'soft_mask']);

// The role a viewer draws the value under key in, in a dict of this
// role: any entry of a name map, or a drawn key. Null for the rest, which
// is never drawn as content (the stamp probe, build-stamp-probe.ts, walks
// the same schema).
export function assignDrawnRole(role: SkeletonRole, key: string): SkeletonRole | null {
  return MAP_ENTRIES[role] ?? DRAWN_KEYS[role]?.[key] ?? null;
}

// Whether a dict of this role keeps only its drawn keys.
export function isClosedRole(role: SkeletonRole): boolean {
  return CLOSED_ROLES.has(role);
}

// The role of the value under key in a dict of this role, or null when
// the skeleton drops it unwalked.
export function assignChildRole(role: SkeletonRole, key: string): SkeletonRole | null {
  const drawn = assignDrawnRole(role, key);
  if (drawn !== null) return drawn;
  if (DROPPED_KEYS.has(key) || CLOSED_ROLES.has(role)) return null;
  return 'value';
}

// The role of an array element, or null when an array has no place in
// this role.
export function assignElementRole(role: SkeletonRole, index: number): SkeletonRole | null {
  if (role === 'contents') return 'content';
  if (role === 'font_array') return 'font';
  if (role === 'state_font') return index === 0 ? 'font' : 'value';
  if (role === 'value' || role === 'kids') return 'value';
  return null;
}

const STREAM_ROLES: ReadonlySet<SkeletonRole> = new Set(['content', 'glyph', 'xobject', 'mask_group']);
const ARRAY_ROLES: ReadonlySet<SkeletonRole> = new Set(['contents', 'font_array', 'state_font', 'kids']);
const DICT_OR_STREAM_ROLES: ReadonlySet<SkeletonRole> = new Set(['pattern', 'shading']);

// Whether a viewer could use a value of this shape in this role. Any other
// shape is a file viewers repair or skip in ways we do not follow.
export function acceptsShape(role: SkeletonRole, shape: ValueShape): boolean {
  if (role === 'value') return true;
  // A soft mask may be the name /None.
  if (role === 'soft_mask') return shape === 'dict' || shape === 'scalar';
  if (STREAM_ROLES.has(role)) return shape === 'stream';
  if (ARRAY_ROLES.has(role)) return shape === 'array';
  if (DICT_OR_STREAM_ROLES.has(role)) return shape === 'dict' || shape === 'stream';
  return shape === 'dict';
}
