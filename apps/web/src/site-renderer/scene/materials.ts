/** Surface finishes. One spec in the document, one physically based material here. */
import { OBJECT_CATALOG, type ObjectKey, type SceneMaterial } from '@mirai/site-schema';
import {
  CanvasTexture,
  Color,
  DoubleSide,
  MeshPhysicalMaterial,
  RepeatWrapping,
  type Texture,
} from 'three';
import { finishRoughness, FINISHES } from './finishes';

export type Quality = 'low' | 'medium' | 'high';

let weave: Texture | null = null;
/** Woven surface as a normal map, drawn once. */
function weaveTexture(): Texture | null {
  if (weave || typeof document === 'undefined') return weave;
  const n = 64;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const height = (x: number, y: number) => {
    const [u, v] = [(x / n) * 4, (y / n) * 4];
    const over = (Math.floor(u) + Math.floor(v)) % 2 === 0;
    const [a, b] = [Math.sin((u % 1) * Math.PI), Math.sin((v % 1) * Math.PI)];
    return over ? a * 0.7 + b * 0.3 : b * 0.7 + a * 0.3;
  };
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const dx = height((x + 1) % n, y) - height((x + n - 1) % n, y);
      const dy = height(x, (y + 1) % n) - height(x, (y + n - 1) % n);
      const k = 1 / Math.hypot(dx * 1.6, dy * 1.6, 1);
      img.data.set(
        [128 - dx * 1.6 * k * 127, 128 + dy * 1.6 * k * 127, 128 + k * 127, 255],
        (y * n + x) * 4,
      );
    }
  ctx.putImageData(img, 0, 0);
  weave = new CanvasTexture(c);
  weave.wrapS = weave.wrapT = RepeatWrapping;
  weave.repeat.set(48, 32);
  weave.anisotropy = 8;
  return weave;
}

export function createMaterial(spec: SceneMaterial, quality: Quality): MeshPhysicalMaterial {
  const { color: fallback, ...base } = FINISHES[spec.kind];
  const color = new Color(spec.color ?? fallback);
  const m = new MeshPhysicalMaterial({ ...base, color });
  m.name = spec.kind;
  if (spec.roughness !== undefined) {
    m.roughness = spec.roughness;
    if (m.clearcoat > 0) m.clearcoatRoughness = Math.min(1, spec.roughness * 0.35);
  }
  switch (spec.kind) {
    case 'fabric':
      m.side = DoubleSide;
      m.sheenColor = color.clone().lerp(new Color(1, 1, 1), 0.35);
      if (quality !== 'low') {
        m.normalMap = weaveTexture();
        m.normalScale.set(0.35, 0.35);
      }
      break;
    case 'glow':
      m.color.setScalar(0);
      m.emissive = color;
      m.emissiveIntensity = 1.5;
      break;
    case 'glass':
    case 'frosted': {
      // The tint lives in the depth of the glass, so thin parts stay clear
      m.attenuationColor = color.clone();
      m.color = color.clone().lerp(new Color(1, 1, 1), 0.6);
      m.side = DoubleSide;
      if (quality === 'low') {
        // Refraction needs a second render of the scene. Small devices get a plain transparent surface.
        m.transmission = 0;
        m.transparent = true;
        m.opacity = spec.kind === 'glass' ? 0.28 : 0.62;
        m.depthWrite = false;
      }
      break;
    }
  }
  return m;
}

/** The second finish of an object: cut faces of the voxigon solid, a laptop's trackpad. */
export function accentOf(spec: SceneMaterial): SceneMaterial {
  switch (spec.kind) {
    case 'obsidian':
      return { kind: 'steel' };
    case 'chrome':
    case 'steel':
      return { kind: 'obsidian' };
    case 'gold':
    case 'copper':
      return { kind: 'steel', color: '#8f9094' };
    case 'glass':
    case 'frosted':
      return { kind: 'chrome' };
    default:
      return {
        ...spec,
        roughness: Math.max(0.2, (spec.roughness ?? finishRoughness(spec.kind)) * 0.6),
      };
  }
}

export function catalogMaterial(key: ObjectKey, override?: SceneMaterial): SceneMaterial {
  const base = OBJECT_CATALOG[key].material;
  if (!override) return base;
  // Changing only the finish keeps the object's own color where the finish has none of its own
  const own = ['steel', 'chrome', 'gold', 'copper', 'obsidian', 'glass', 'frosted'];
  if (!override.color && !own.includes(override.kind) && base.color)
    return { ...override, color: base.color };
  return override;
}
