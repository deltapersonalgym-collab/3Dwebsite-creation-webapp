/** WOFF2 by Google's reference encoder, as WebAssembly. Use it through ./woff2, which says why. */
declare module 'wawoff2' {
  export function compress(font: Uint8Array): Promise<Uint8Array>;
  export function decompress(font: Uint8Array): Promise<Uint8Array>;
}
