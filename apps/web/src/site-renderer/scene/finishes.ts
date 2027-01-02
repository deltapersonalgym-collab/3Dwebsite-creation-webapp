/** The values behind each surface finish. Kept free of three.js, so that the editor can read them. */
import type { SceneMaterial } from '@mirai/site-schema';
import type { MeshPhysicalMaterialParameters } from 'three';

interface Finish extends MeshPhysicalMaterialParameters {
  color: string;
}

export const FINISHES: Record<SceneMaterial['kind'], Finish> = {
  matte: { color: '#e6e6e6', roughness: 0.92, metalness: 0 },
  satin: { color: '#d8d8d8', roughness: 0.46, metalness: 0.05, clearcoat: 0.15 },
  gloss: {
    color: '#e8e8e8',
    roughness: 0.32,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
  },
  ceramic: {
    color: '#f2f2f0',
    roughness: 0.42,
    metalness: 0,
    clearcoat: 0.75,
    clearcoatRoughness: 0.12,
  },
  rubber: { color: '#2a2a2c', roughness: 0.72, metalness: 0, ior: 1.35 },
  fabric: { color: '#d9d4cc', roughness: 1, metalness: 0, sheen: 1, sheenRoughness: 0.45 },
  steel: { color: '#d3d4d6', roughness: 0.3, metalness: 1 },
  chrome: { color: '#ffffff', roughness: 0.035, metalness: 1 },
  gold: { color: '#ffd083', roughness: 0.2, metalness: 1 },
  copper: { color: '#f2a57f', roughness: 0.24, metalness: 1 },
  glass: {
    color: '#ffffff',
    roughness: 0.02,
    metalness: 0,
    transmission: 1,
    thickness: 0.6,
    ior: 1.48,
    attenuationDistance: 2.4,
  },
  frosted: {
    color: '#ffffff',
    roughness: 0.42,
    metalness: 0,
    transmission: 1,
    thickness: 0.7,
    ior: 1.4,
    attenuationDistance: 1.6,
  },
  obsidian: {
    color: '#060606',
    roughness: 0.12,
    metalness: 0,
    ior: 1.6,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
  },
  glow: { color: '#ffffff', roughness: 1, metalness: 0 },
};

/** The color a finish has when the document names none. The editor shows it in the swatch. */
export function finishColor(kind: SceneMaterial['kind']): string {
  return FINISHES[kind].color;
}
export function finishRoughness(kind: SceneMaterial['kind']): number {
  return FINISHES[kind].roughness ?? 0.5;
}
