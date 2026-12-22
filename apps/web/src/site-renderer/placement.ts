import type { Scene, Section } from '@mirai/site-schema';

/** Sections that scroll over a story: up to the last one a step points at. */
export function storyLength(scene: Scene, sections: Section[]): number {
  const named = (scene.steps ?? [])
    .map((s) => sections.findIndex((x) => x.id === s.sectionId))
    .filter((i) => i >= 0);
  return named.length
    ? Math.max(...named) + 1
    : Math.min(sections.length, scene.steps?.length ?? 0);
}

/** Side of a wide screen that the text of a section takes: -1 left, 1 right, 0 the middle. */
export function textSide(section: Section | undefined): -1 | 0 | 1 {
  const s = section?.style;
  if (s?.align === 'end') return 1;
  return s?.align === 'center' || s?.textAlign === 'center' ? 0 : -1;
}

/** With the 3D behind the first section: the side of the text where the subject has room. */
export type RoomSide = 'above' | 'below';
export interface Rooms {
  /** Wide screens. Only for text in the middle: other text has the subject beside it. */
  wide?: RoomSide;
  /** Phones, where the text takes the whole width. */
  phone?: RoomSide;
}

export function roomSides(scene: Scene, sections: Section[]): Rooms {
  if (placement(scene, sections) !== 'backdrop') return {};
  const style = sections[0]?.style;
  const beside = (at: 'start' | 'center' | 'end') =>
    at === 'center' ? undefined : at === 'end' ? 'above' : 'below';
  const { desktop, mobile } = scene.display;
  const wide =
    (desktop === 'backdrop' || desktop === 'story') && textSide(sections[0]) === 0
      ? beside(style?.valign ?? 'center')
      : undefined;
  const phone = mobile === 'backdrop' ? beside(style?.mobile?.valign ?? 'end') : undefined;
  return { ...(wide && { wide }), ...(phone && { phone }) };
}

export type ScenePlace = 'top' | 'split' | 'after' | 'backdrop' | 'story';

/**
 * Where the 3D of a page goes.
 *   top       above everything
 *   split     beside the first section (below it on phones)
 *   after     below the first section, so that its heading and button stay in the first view
 *   backdrop  behind the first section
 *   story     behind several sections, which scroll over it
 */
export function placement(scene: Scene, sections: Section[]): ScenePlace {
  const { desktop, mobile } = scene.display;
  if (sections.length === 0) return 'top';
  if (desktop === 'story' && storyLength(scene, sections) > 0) return 'story';
  if (desktop === 'backdrop' || desktop === 'story' || mobile === 'backdrop') return 'backdrop';
  if (
    scene.preset === 'scroll_explainer' ||
    (scene.preset === 'spatial_exhibit' && desktop !== 'split')
  )
    return 'after';
  return desktop === 'split' ? 'split' : 'top';
}
