import { compress, decompress } from 'wawoff2';

/**
 * WOFF2, the format in which browsers get typefaces.
 *
 * Google's encoder answers with a view into its own memory, and the next call writes over it. So there is
 * one call at a time, and its result is copied before the next one starts. Without that, two sites that
 * are published at the same moment would damage each other's files.
 */
let last: Promise<unknown> = Promise.resolve();

function inTurn(work: () => Promise<Uint8Array>): Promise<Buffer> {
  const copy = last.then(async () => Buffer.from(await work()));
  last = copy.catch(() => undefined);
  return copy;
}

export const packWoff2 = (font: Uint8Array): Promise<Buffer> => inTurn(() => compress(font));
export const unpackWoff2 = (font: Uint8Array): Promise<Buffer> => inTurn(() => decompress(font));
