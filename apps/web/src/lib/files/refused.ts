export type GlbProblem =
  | 'format'
  | 'version'
  | 'cut'
  | 'broken'
  | 'external'
  | 'image'
  | 'extension';
/** Why a file cannot be used. The text for each is in `errors` of the dictionary. */
export type FileProblem = 'file_empty' | 'file_too_large' | 'file_type' | `file_glb_${GlbProblem}`;

export class FileRefused extends Error {
  constructor(
    readonly code: FileProblem,
    /** What the text needs. */
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
    this.name = 'FileRefused';
  }
  get status() {
    return this.code === 'file_too_large' ? 413 : 400;
  }
}

export const tooLarge = (max: number) =>
  new FileRefused('file_too_large', { max: Math.floor(max / 1024 / 1024) });
