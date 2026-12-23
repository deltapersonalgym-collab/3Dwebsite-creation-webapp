/**
 * The outline and the rings that the studio draws around an object while it is turned, for the places
 * outside the studio that show them: the pictures of the front page and its version for phones.
 */
import { Color, type Object3D } from 'three';
import type { EngineInternals } from '@/site-renderer/scene/engine';
import { Outline } from '@/site-renderer/scene/outline';
import { Rings, type AxisColors } from '@/site-renderer/scene/rings';

/** The same values as --vx-x, --vx-y, --vx-z and --vx-select in globals.css. */
const AXES: AxisColors = { x: '#ff4d4d', y: '#7ac943', z: '#2b8cff' };
const SELECT = '#2b8cff';

export function turnMarks(at: EngineInternals) {
  const rings = new Rings(at, AXES);
  const outline = new Outline();
  outline.color = new Color(SELECT);
  return {
    rings,
    /** Draws over the finished picture of the engine. */
    draw(node: Object3D) {
      outline.draw(at.renderer, at.scene, at.camera, node, 1.5, rings.opacity);
      rings.draw(node);
    },
    dispose() {
      rings.dispose();
      outline.dispose();
    },
  };
}
