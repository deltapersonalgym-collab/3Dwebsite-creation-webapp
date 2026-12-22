interface Rule {
  family: string;
  file: string;
  weights: [number, number];
  ranges: [number, number][];
}

/** The rules of a stylesheet that load a file. */
export function fontRules(css: string): Rule[] {
  return [...css.matchAll(/@font-face\{(.*?)\}/g)].flatMap(([, body]) => {
    const value = (name: string) => new RegExp(`(?:^|;)${name}:([^;]*)`).exec(body!)![1]!;
    const file = /url\((.*?)\)/.exec(body!)?.[1];
    if (!file) return [];
    return {
      family: value('font-family'),
      file,
      weights: value('font-weight').split(' ').map(Number) as [number, number],
      ranges: value('unicode-range')
        .split(',')
        .map((range) => {
          const [from, to] = range.slice(2).split('-');
          return [parseInt(from!, 16), parseInt(to ?? from!, 16)] as [number, number];
        }),
    };
  });
}

/**
 * Which file a browser takes for a letter. It asks the families in the order of `font-family`, takes the
 * last rule that covers the letter, and goes on to the next family if the file does not have it.
 */
export function fontReader(
  css: string,
  stack: string,
  weight: number,
  lettersOf: (file: string) => { has(code: number): boolean },
) {
  const rules = fontRules(css).filter(({ weights: [a, b] }) => weight >= a && weight <= b);
  const families = [...stack.matchAll(/'(vx-[^']*)'/g)].map(([, name]) => name!);
  return (letter: string | number): string | undefined => {
    const code = typeof letter === 'number' ? letter : letter.codePointAt(0)!;
    for (const family of families) {
      const rule = rules.findLast(
        (r) => r.family === family && r.ranges.some(([a, b]) => code >= a && code <= b),
      );
      if (rule && lettersOf(rule.file).has(code)) return rule.file;
    }
    return undefined;
  };
}
