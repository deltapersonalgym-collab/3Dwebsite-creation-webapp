import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const SRC = path.join(process.cwd(), 'src');

/** These never see a key that is pressed in a text field. */
const NO_TEXT = ['components/AdminNav.tsx', 'app/app/[orgSlug]/assets/AssetsClient.tsx'];

/** Handlers of Enter or Escape that do not ask first whether something is being composed. */
const unasked = (code: string) => {
  const lines = code.split('\n');
  return lines.flatMap((line, i) =>
    /\bkey === '(Enter|Escape)'/.test(line) &&
    !lines.slice(Math.max(0, i - 8), i).some((l) => l.includes('keyCode === 229'))
      ? [i + 1]
      : [],
  );
};

// Japanese and Korean input confirms with Enter and gives up with Escape. Safari says so only with the code 229
it('Enter and Escape belong to the input method while something is being composed', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
    (f) => f.endsWith('.tsx') && !NO_TEXT.includes(f),
  );
  expect(files.length).toBeGreaterThan(50);
  const wrong = files.flatMap((f) =>
    unasked(readFileSync(path.join(SRC, f), 'utf8')).map((line) => `${f}:${line}`),
  );
  expect(wrong).toEqual([]);
  expect(unasked("(e) => {\n  if (e.key === 'Enter') save();\n}")).toEqual([2]);
});
