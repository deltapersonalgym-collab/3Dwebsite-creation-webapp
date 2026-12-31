import { createScene, createSection, type Scene, type Section } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { placement, roomSides, storyLength, widePlace } from './placement';

const scene = (preset: Scene['preset'], over: Partial<Scene> = {}): Scene => ({
  ...createScene(preset, 'Test'),
  ...over,
});
const sections = (...styles: Section['style'][]): Section[] =>
  styles.map((style) => ({ ...createSection('text'), style }));

describe('place of the 3D', () => {
  const at = (
    preset: Scene['preset'],
    desktop: Scene['display']['desktop'],
    mobile: Scene['display']['mobile'] = 'banner',
    on = sections({}, {}, {}),
  ) => placement(scene(preset, { display: { desktop, mobile } }), on);

  it.each([
    ['product_turntable', 'banner', 'top'],
    ['product_turntable', 'split', 'split'],
    ['product_turntable', 'backdrop', 'backdrop'],
    ['scroll_explainer', 'banner', 'after'],
    ['scroll_explainer', 'split', 'after'],
    ['scroll_explainer', 'story', 'story'],
    ['spatial_exhibit', 'banner', 'after'],
    ['spatial_exhibit', 'split', 'split'],
  ] as const)('%s as %s goes to %s', (preset, desktop, place) => {
    expect(at(preset, desktop)).toBe(place);
  });

  it('is the same in the document for phones and desktops', () => {
    expect(at('product_turntable', 'split', 'backdrop')).toBe('backdrop');
  });

  it('is below the first text for an explainer that is no story, so that its steps can be seen', () => {
    for (const desktop of ['banner', 'split', 'backdrop'] as const)
      for (const mobile of ['banner', 'backdrop', 'poster'] as const)
        expect([desktop, mobile, at('scroll_explainer', desktop, mobile)]).toEqual([
          desktop,
          mobile,
          'after',
        ]);
  });

  it('is where the desktop has it on wide screens, if only phones have it behind the text', () => {
    const wide = (...[preset, desktop, mobile, on = sections({})]: Parameters<typeof at>) =>
      widePlace(scene(preset, { display: { desktop, mobile: mobile ?? 'backdrop' } }), on);
    expect(wide('product_turntable', 'split')).toBe('split');
    expect(wide('product_turntable', 'banner')).toBe('top');
    expect(wide('spatial_exhibit', 'split')).toBe('split');
    expect(wide('spatial_exhibit', 'banner')).toBe('after');
    // Both have it behind the text, or none
    expect(wide('product_turntable', 'backdrop')).toBeUndefined();
    expect(wide('product_turntable', 'split', 'banner')).toBeUndefined();
    // These are drawn in one way everywhere
    expect(wide('scroll_explainer', 'banner')).toBeUndefined();
    expect(wide('scroll_explainer', 'story')).toBeUndefined();
    expect(wide('product_turntable', 'split', 'backdrop', [])).toBeUndefined();
  });

  it('is above everything on a page without sections', () => {
    expect(at('product_turntable', 'backdrop', 'backdrop', [])).toBe('top');
    expect(at('scroll_explainer', 'story', 'backdrop', [])).toBe('top');
  });

  it('ends a story at the last section that a step points at', () => {
    const on = sections({}, {}, {}, {});
    const story = scene('scroll_explainer');
    const [first, second] = story.steps!;
    const tell = (steps: Scene['steps']) => storyLength({ ...story, steps }, on);
    expect(tell([{ ...first!, sectionId: on[2]!.id }, second!])).toBe(3);
    expect(tell([first!, second!].map((s) => ({ ...s, sectionId: undefined })))).toBe(2);
    expect(tell([])).toBe(0);
  });

  it('needs steps for a story', () => {
    const none = scene('scroll_explainer', {
      display: { desktop: 'story', mobile: 'banner' },
      steps: [],
    });
    expect(placement(none, sections({}))).toBe('backdrop');
  });
});

describe('room for the subject above or below the text', () => {
  const sides = (
    style: Section['style'],
    display: Scene['display'] = { desktop: 'backdrop', mobile: 'backdrop' },
    preset: Scene['preset'] = 'product_turntable',
  ) => roomSides(scene(preset, { display }), sections(style, {}));

  it('is on the side that the text of a phone leaves', () => {
    const phone = (valign?: 'start' | 'center' | 'end') =>
      sides(valign ? { mobile: { valign } } : {}).phone;
    expect(phone()).toBe('above');
    expect(phone('end')).toBe('above');
    expect(phone('start')).toBe('below');
    expect(phone('center')).toBeUndefined();
  });

  it('is there on wide screens when the text stands in the middle at an edge', () => {
    const wide = (style: Section['style']) => sides(style).wide;
    expect(wide({ textAlign: 'center', valign: 'start' })).toBe('below');
    expect(wide({ align: 'center', valign: 'end' })).toBe('above');
    // In the middle of the screen the text is meant to be in front of the subject
    expect(wide({ textAlign: 'center' })).toBeUndefined();
    // Beside the text there is room already
    expect(wide({ valign: 'start' })).toBeUndefined();
    expect(wide({ align: 'end', textAlign: 'center', valign: 'start' })).toBeUndefined();
  });

  it('is only measured where one section stands in front of the 3D', () => {
    const style: Section['style'] = { textAlign: 'center', valign: 'start' };
    expect(sides(style, { desktop: 'backdrop', mobile: 'banner' })).toEqual({ wide: 'below' });
    expect(sides(style, { desktop: 'split', mobile: 'backdrop' })).toEqual({ phone: 'above' });
    expect(sides(style, { desktop: 'split', mobile: 'banner' })).toEqual({});
    expect(sides(style, { desktop: 'story', mobile: 'backdrop' }, 'scroll_explainer')).toEqual({});
  });
});
