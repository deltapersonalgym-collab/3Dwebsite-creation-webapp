export interface CssRule {
  /** The at-rules around it, the outermost first. */
  around: string[];
  selector: string;
  body: string;
}

/** The rules of one of our own style sheets, which have no braces in their strings. */
export function cssRules(css: string): CssRule[] {
  const found: CssRule[] = [];
  const open: { selector: string; start: number }[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== ';' && c !== '{' && c !== '}') continue;
    if (c === '{') open.push({ selector: text.slice(from, i).trim(), start: i + 1 });
    if (c === '}') {
      const { selector, start } = open.pop()!;
      if (!selector.startsWith('@'))
        found.push({ around: open.map((o) => o.selector), selector, body: text.slice(start, i) });
    }
    from = i + 1;
  }
  return found;
}
