/**
 * Automatic composition: the subject moves aside for the text that stands in front of it, so nobody has
 * to line the two up by hand. A shift in the document counts from there.
 */
import type { Scene, Section } from '@mirai/site-schema';
import { roomSides, textSide, type Rooms, type RoomSide } from '../placement';

/** Where the subject goes, in percent of the view: right and up are positive. */
export type Shift = [x: number, y: number];
export interface Shifts {
  /** Wide screens: one per step of a story, otherwise a single one. */
  wide: Shift[];
  /** Phones, where the text stands at the lower or upper edge instead of beside the subject. */
  narrow: Shift;
  /** Where the page measures the room that the text leaves. It then replaces the shift. */
  rooms: Rooms;
}

const ASIDE = 23;
const ABOVE = 17;
const lift = (side: RoomSide | undefined) => (side ? (side === 'above' ? ABOVE : -ABOVE) : 0);

/** `sections` are the ones in front of the scene, in order. `led`: see placement(). */
export function composeShifts(scene: Scene, sections: Section[], led = false): Shifts {
  const behind = scene.display.desktop === 'backdrop' || scene.display.desktop === 'story';
  const aside = (s: Section | undefined): Shift => {
    const side = behind && s ? textSide(s) : 0;
    return [side && -side * ASIDE, 0];
  };
  const steps = scene.preset === 'scroll_explainer' ? (scene.steps ?? []) : [];
  const at = sections[0]?.style?.mobile?.valign ?? 'end';
  const up = at === 'end' ? ABOVE : at === 'start' ? -ABOVE : 0;
  const rooms = roomSides(scene, sections, led);
  return {
    wide: steps.length
      ? steps.map((step, i) => aside(sections.find((s) => s.id === step.sectionId) ?? sections[i]))
      : [[aside(sections[0])[0], lift(rooms.wide)]],
    narrow: [0, scene.display.mobile === 'backdrop' ? up : 0],
    rooms,
  };
}
