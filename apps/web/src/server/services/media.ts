/** ストレージキーに使えるファイル名へ変換する（元の名前はDBに保存）。 */
export function safeFilename(name: string, extension: string): string {
  const base = name
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return `${base || 'file'}.${extension}`;
}
