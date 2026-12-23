import { createScene, createSection, type Scene, type Section } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { composeShifts } from './compose';

const scene = (over: Partial<Scene>): Scene => ({
  ...createScene('product_turntable', 'Test'),
  ...over,
});
const text = (style?: Section['style']): Section => ({ ...createSection('text'), style });

describe('automatic composition', () => {
  const behind = { desktop: 'backdrop', mobile: 'backdrop' } as const;

  it('moves the subject to the side the text leaves free', () => {
    const x = (style?: Section['style']) =>
      composeShifts(scene({ display: behind }), [text(style)]).wide[0]![0];
    expect(x()).toBeGreaterThan(0);
    expect(x({ align: 'end' })).toBeLessThan(0);
    expect(x({ textAlign: 'center' })).toBe(0);
    expect(x({ align: 'center' })).toBe(0);
  });

  it('keeps the subject in the middle when it has a place of its own', () => {
    const shifts = composeShifts(scene({ display: { desktop: 'banner', mobile: 'banner' } }), [
      text(),
    ]);
    expect(shifts).toEqual({ wide: [[0, 0]], narrow: [0, 0], rooms: {} });
  });

  it('raises the subject on phones, where the text stands at the lower edge', () => {
    expect(composeShifts(scene({ display: behind }), [text()]).narrow[1]).toBeGreaterThan(0);
  });

  it('moves the subject away from text in the middle of a wide screen', () => {
    const y = (valign: 'start' | 'center' | 'end') =>
      composeShifts(scene({ display: behind }), [text({ textAlign: 'center', valign })])
        .wide[0]![1];
    expect(y('start')).toBeLessThan(0);
    expect(y('center')).toBe(0);
    expect(y('end')).toBeGreaterThan(0);
  });

  it('follows the text from side to side through a story, by section ID', () => {
    const [left, right] = [text(), text({ align: 'end' })];
    const story = createScene('scroll_explainer', 'Test');
    const steps = story.steps!.slice(0, 2);
    const shifts = composeShifts(
      {
        ...story,
        display: { desktop: 'story', mobile: 'backdrop' },
        steps: [
          { ...steps[0]!, sectionId: right.id },
          { ...steps[1]!, sectionId: left.id },
        ],
      },
      [left, right],
    );
    expect(shifts.wide.map((s) => Math.sign(s[0]))).toEqual([-1, 1]);
  });
});
