import { inspectGlb, type GlbInfo } from './glb';
import { detectMedia, type DetectedMedia } from './media';
import { FileRefused, tooLarge } from './refused';

export interface Inspected {
  media: DetectedMedia;
  details: { model: GlbInfo } | null;
}

/** Decides whether a file can be used, the same way on the server and in the browser. */
export function inspectFile(bytes: Uint8Array, max: number): Inspected {
  if (bytes.length === 0) throw new FileRefused('file_empty');
  if (bytes.length > max) throw tooLarge(max);
  const media = detectMedia(bytes);
  if (!media) throw new FileRefused('file_type');
  return { media, details: media.kind === 'model' ? { model: inspectGlb(bytes) } : null };
}
