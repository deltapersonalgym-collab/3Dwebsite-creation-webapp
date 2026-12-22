import { describe, expect, it } from 'vitest';
import { csvCell } from './csv';

describe('csvCell', () => {
  it('does not let text become a formula', () => {
    for (const s of ['=1+1', '+1', '-1', '@SUM(A1)', '＝１＋１', '＋1', '－1', '＠x'])
      expect(csvCell(s)).toBe(`'${s}`);
    for (const s of ['\t=1+1', '\r=1+1', '\n=1+1']) expect(csvCell(s)).toBe(`"'${s}"`);
  });

  it('keeps separators and quotes inside the cell', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('a;=1+1')).toBe('"a;=1+1"');
    expect(csvCell('","=1+1')).toBe('""",""=1+1"');
    expect(csvCell('1行目\n=2行目')).toBe('"1行目\n=2行目"');
  });

  it('leaves everything else alone', () => {
    expect([csvCell('株式会社あおば'), csvCell(12), csvCell(null), csvCell(undefined)]).toEqual([
      '株式会社あおば',
      '12',
      '',
      '',
    ]);
  });
});
