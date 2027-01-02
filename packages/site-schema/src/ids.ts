/** 要素IDの接頭辞。IDは保存後に変えない（差分・取り消し・AI編集の対象指定に使う）。 */
export const ID_PREFIXES = {
  page: 'pg',
  section: 'sec',
  item: 'itm',
  nav: 'nav',
  scene: 'scn',
  field: 'fld',
  object: 'obj',
} as const;
export type IdKind = keyof typeof ID_PREFIXES;

export const ID_PATTERN = /^[a-z]{2,4}_[a-z0-9]{6,24}$/;

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newId(kind: IdKind, length = 10): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `${ID_PREFIXES[kind]}_${out}`;
}
