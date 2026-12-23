import { featuresOf } from './sfnt';

/**
 * HarfBuzz, which cuts a typeface down to some of its characters.
 *
 * The module is used directly and not through the package subset-font, because that one reads the whole
 * file again for every cut. Here the last file stays open, and some hundred characters take about a
 * millisecond, or a few more when it is another file.
 */

/** What the renderer uses: kerning, ligatures and marks, and figures of equal width. */
const FEATURES = ['calt', 'ccmp', 'clig', 'kern', 'liga', 'locl', 'mark', 'mkmk', 'rlig', 'tnum'];
/**
 * And tight kana and signs, for which a font moves its glyphs. LINE Seed JP exchanges them under the same
 * names: 葛 and 榊 would get a shape that nobody has asked for.
 */
const SPACING = ['chws', 'halt', 'palt'];
/** Vertical writing, signatures and screen hints: nothing here needs them. */
const UNUSED = ['BASE', 'DSIG', 'STAT', 'VORG', 'gasp', 'meta', 'vhea', 'vmtx'];
/** Copyright, family, style, unique ID, full name, version, PostScript name; licence and its address. */
const NAMES = [0, 1, 2, 3, 4, 5, 6, 13, 14];

/** Sets of hb_subset_input_t (hb_subset_sets_t). */
const SET = { droppedTables: 3, names: 4, features: 6 };
const NO_HINTING = 1;
const WRITABLE = 2;

type Pointer = number;
interface Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  malloc(size: number): Pointer;
  free(p: Pointer): void;
  hb_blob_create(data: Pointer, size: number, mode: number, user: 0, destroy: 0): Pointer;
  hb_blob_destroy(blob: Pointer): void;
  hb_blob_get_data(blob: Pointer, length: 0): Pointer;
  hb_blob_get_length(blob: Pointer): number;
  hb_face_create(blob: Pointer, index: number): Pointer;
  hb_face_destroy(face: Pointer): void;
  hb_face_reference_blob(face: Pointer): Pointer;
  hb_set_add(set: Pointer, value: number): void;
  hb_set_clear(set: Pointer): void;
  hb_set_invert(set: Pointer): void;
  hb_subset_input_create_or_fail(): Pointer;
  hb_subset_input_destroy(input: Pointer): void;
  hb_subset_input_set(input: Pointer, set: number): Pointer;
  hb_subset_input_unicode_set(input: Pointer): Pointer;
  hb_subset_input_get_flags(input: Pointer): number;
  hb_subset_input_set_flags(input: Pointer, flags: number): void;
  hb_subset_input_pin_axis_location(
    input: Pointer,
    face: Pointer,
    axis: number,
    at: number,
  ): number;
  hb_subset_or_fail(face: Pointer, input: Pointer): Pointer;
}

const tag = (s: string) => Buffer.from(s, 'latin1').readUInt32BE(0);

/** A TrueType file with some characters of another one, or with all of them at a place of its axes. */
export type Cut = (
  font: Buffer,
  letters: Iterable<number> | 'all',
  axes?: Record<string, number>,
) => Buffer;

export async function loadHarfbuzz(wasm: Buffer): Promise<Cut> {
  const compiled = await WebAssembly.compile(new Uint8Array(wasm));
  let running: Cut | undefined;
  return (...input) => {
    running ??= start(compiled);
    try {
      return running(...input);
    } catch (err) {
      // Its memory may be in any state now
      running = undefined;
      throw err;
    }
  };
}

/** The memory of an instance is 65 MB and does not grow, so there is only one font in it at a time. */
function start(compiled: WebAssembly.Module): Cut {
  const hb = new WebAssembly.Instance(compiled).exports as unknown as Exports;
  hb._initialize();
  const memory = new Uint8Array(hb.memory.buffer);
  let open: { font: Buffer; face: Pointer; features: number[]; close(): void } | undefined;

  function openFont(font: Buffer) {
    if (open?.font === font) return open;
    open?.close();
    const data = hb.malloc(font.length);
    if (!data) throw new Error('The font is too large');
    memory.set(font, data);
    const blob = hb.hb_blob_create(data, font.length, WRITABLE, 0, 0);
    const face = hb.hb_face_create(blob, 0);
    hb.hb_blob_destroy(blob);
    const close = () => {
      hb.hb_face_destroy(face);
      hb.free(data);
    };
    const exchanged = featuresOf(font, 'GSUB');
    const features = [...FEATURES, ...SPACING.filter((f) => !exchanged.has(f))].map(tag);
    open = { font, face, features, close };
    return open;
  }
  const fill = (set: Pointer, values: Iterable<number>) => {
    hb.hb_set_clear(set);
    for (const v of values) hb.hb_set_add(set, v);
  };

  return (font, letters, axes = {}) => {
    const { face, features } = openFont(font);
    const input = hb.hb_subset_input_create_or_fail();
    if (!input) throw new Error('HarfBuzz has no memory left');
    const set = (which: number) => hb.hb_subset_input_set(input, which);
    fill(set(SET.features), features);
    fill(set(SET.names), NAMES);
    for (const t of UNUSED) hb.hb_set_add(set(SET.droppedTables), tag(t));
    hb.hb_subset_input_set_flags(input, hb.hb_subset_input_get_flags(input) | NO_HINTING);
    const wanted = hb.hb_subset_input_unicode_set(input);
    fill(wanted, letters === 'all' ? [] : letters);
    if (letters === 'all') hb.hb_set_invert(wanted);
    for (const [axis, at] of Object.entries(axes))
      hb.hb_subset_input_pin_axis_location(input, face, tag(axis), at);
    const small = hb.hb_subset_or_fail(face, input);
    hb.hb_subset_input_destroy(input);
    if (!small) throw new Error('HarfBuzz could not cut the font');
    const result = hb.hb_face_reference_blob(small);
    const at = hb.hb_blob_get_data(result, 0);
    const file = Buffer.from(memory.slice(at, at + hb.hb_blob_get_length(result)));
    hb.hb_blob_destroy(result);
    hb.hb_face_destroy(small);
    return file;
  };
}
