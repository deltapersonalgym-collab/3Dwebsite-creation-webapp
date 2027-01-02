import { Scene, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { Lighting } from './environment';

const DEG = Math.PI / 180;

describe('light that follows the pointer', () => {
  it('leans from the angle of the document and comes back to it', () => {
    // Leaning needs no graphics card
    const lights = new Lighting(null as unknown as WebGLRenderer);
    const scene = new Scene();
    const at = () => [scene.environmentRotation.x / DEG, scene.environmentRotation.y / DEG];
    expect(lights.lean(scene, 0, 0)).toBe(false);
    expect(lights.lean(scene, 30, 10)).toBe(true);
    expect(at()[0]).toBeCloseTo(-10);
    expect(at()[1]).toBeCloseTo(30);
    // Nothing new to draw while the pointer rests
    expect(lights.lean(scene, 30, 10)).toBe(false);
    expect(lights.lean(scene, 0, 0)).toBe(true);
    expect(at().every((v) => Math.abs(v!) < 1e-9)).toBe(true);
  });
});
