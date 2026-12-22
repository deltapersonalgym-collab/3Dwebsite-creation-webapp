/** Letters that are written without spaces between words: Japanese, and full-width forms. Not Hangul. */
const UNSPACED = '[\\u3000-\\u9fff\\uf900-\\uffef]';
const JOINT = new RegExp(`(?<=${UNSPACED})\\s*\\n\\s*|\\s*\\n\\s*(?=${UNSPACED})`, 'g');

/** A heading may be broken by hand. In a list, a name or a subject it is one line. */
export const oneLine = (text: string): string =>
  text
    .trim()
    .replace(JOINT, '')
    .replace(/\s*\n\s*/g, ' ');
