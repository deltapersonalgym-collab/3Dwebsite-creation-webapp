import { describe, expect, it } from 'vitest';
import { changedLeafPaths, partEditViolations, pathAllowed } from './leafpaths';

describe('changedLeafPaths', () => {
  it('ID の配列は要素の中のパスで表す', () => {
    const a = {
      props: {
        heading: 'A',
        items: [
          { id: 'it_1', title: 'x' },
          { id: 'it_2', title: 'y' },
        ],
      },
    };
    const b = {
      props: {
        heading: 'A',
        items: [
          { id: 'it_1', title: 'x' },
          { id: 'it_2', title: 'z' },
        ],
      },
    };
    expect(changedLeafPaths(a, b)).toEqual(['props.items[it_2].title']);
  });
  it('並べ替え・追加は [] で表す', () => {
    const a = { items: [{ id: 'a' }, { id: 'b' }] };
    expect(changedLeafPaths(a, { items: [{ id: 'b' }, { id: 'a' }] })).toEqual(['items[]']);
    expect(changedLeafPaths(a, { items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] })).toEqual([
      'items[]',
    ]);
  });
  it('入れ子のオブジェクトと削除', () => {
    expect(
      changedLeafPaths(
        { motion: { rotateSpeed: 6, autoRotate: true }, alt: 'x' },
        { motion: { rotateSpeed: 3, autoRotate: true } },
      ).sort(),
    ).toEqual(['alt', 'motion.rotateSpeed']);
  });
});

describe('pathAllowed', () => {
  it('接頭辞で許す', () => {
    expect(pathAllowed('motion.rotateSpeed', ['motion'])).toBe(true);
    expect(pathAllowed('motion.rotateSpeed', ['motion.rotateSpeed'])).toBe(true);
    expect(pathAllowed('motion.autoRotate', ['motion.rotateSpeed'])).toBe(false);
    expect(pathAllowed('props.items[it_1].title', ['props.items'])).toBe(true);
    expect(pathAllowed('props.items[]', ['props.items[it_1]'])).toBe(false);
    expect(pathAllowed('props.headingX', ['props.heading'])).toBe(false);
  });
});

describe('partEditViolations', () => {
  const doc = (heading: string, sub: string, rpm: number, other = 'o') => ({
    pages: [
      {
        id: 'pg_1',
        scene: { id: 'sc_1', motion: { rotateSpeed: rpm } },
        sections: [
          { id: 'sec_1', props: { heading, subheading: sub } },
          { id: 'sec_2', props: { heading: other } },
        ],
      },
    ],
  });
  it('許可した項目だけの変更は違反なし', () => {
    expect(
      partEditViolations(doc('A', 'x', 6), doc('B', 'x', 6), ['section:sec_1'], ['props.heading']),
    ).toEqual([]);
    expect(
      partEditViolations(doc('A', 'x', 6), doc('A', 'x', 3), ['scene:pg_1'], ['motion']),
    ).toEqual([]);
  });
  it('許可外の項目・部品の変更を返す', () => {
    expect(
      partEditViolations(doc('A', 'x', 6), doc('B', 'y', 6), ['section:sec_1'], ['props.heading']),
    ).toEqual(['pages[pg_1].sections[sec_1].props.subheading']);
    expect(
      partEditViolations(doc('A', 'x', 6), doc('A', 'x', 3, 'p'), ['scene:pg_1'], ['motion']),
    ).toEqual(['pages[pg_1].sections[sec_2].props.heading']);
  });
});
