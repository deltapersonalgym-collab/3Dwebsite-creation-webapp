/**
 * Automatic composition: the subject moves aside for the text that stands in front of it. Applies
 * wherever the document sets no shift of its own, so nobody has to line the two up by hand.
 */
import type { Scene, Section } from '@mirai/site-schema';

/** Where the subject goes, in percent of the view: right and up are positive. */
export type Shift = [x: number, y: number];
export interface Shifts {
  /** Wide screens: one per step of a story, otherwise a single one. */
  wide: Shift[];
  /** Phones, where the text stands at the lower edge instead of beside the subject. */
  narrow: Shift;
}

const ASIDE = 23;
const ABOVE = 17;

/** Side of a wide screen that the text of a section takes: -1 left, 1 right, 0 the middle. */
function textSide(section: Section | undefined): -1 | 0 | 1 {
  const s = section?.style;
  if (s?.align === 'end') return 1;
  return s?.align === 'center' || s?.textAlign === 'center' ? 0 : -1;
}

/** `sections` are the ones in front of the scene, in order. */
export function composeShifts(scene: Scene, sections: Section[]): Shifts {
  const behind = scene.display.desktop === 'backdrop' || scene.display.desktop === 'story';
  const aside = (s: Section | undefined): Shift => {
    const side = behind && s ? textSide(s) : 0;
    return [side && -side * ASIDE, 0];
  };
  const steps = scene.preset === 'scroll_explainer' ? (scene.steps ?? []) : [];
  return {
    wide: steps.length
      ? steps.map((step, i) => aside(sections.find((s) => s.id === step.sectionId) ?? sections[i]))
      : [aside(sections[0])],
    narrow: [0, scene.display.mobile === 'backdrop' ? ABOVE : 0],
  };
}
