import { cleanKey, textureKey, thumbnailKey } from '../publish/images';

/**
 * Every file that the private storage holds for one version of an asset: the original and what was made from it.
 * Whoever makes another one adds it here, so that it goes when the version goes.
 */
export const filesOfVersion = (storageKey: string): string[] => [
  storageKey,
  // Deleting a key that does not exist is not an error, and most images have a thumbnail
  thumbnailKey(storageKey),
  cleanKey(storageKey),
  textureKey(storageKey),
];
