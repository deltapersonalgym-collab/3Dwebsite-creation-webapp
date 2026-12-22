/**
 * Lighting. Every preset is a small photo studio: soft boxes around the subject, rendered once into
 * an environment map, plus one key light that casts the shadow. Reflections and highlights come from
 * the boxes, which is what makes polished surfaces look like products instead of plastic.
 */
import type { Scene } from '@mirai/site-schema';
import type { Quality } from './materials';
import {
  BackSide,
  Color,
  DirectionalLight,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene as ThreeScene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Texture,
  type WebGLRenderer,
} from 'three';

const UP = new Vector3(0, 1, 0);

export type LightingPreset = Scene['lighting']['preset'];

interface SoftBox {
  size: [number, number];
  at: [number, number, number];
  power: number;
  color?: string;
}
interface Rig {
  /** Light that comes from everywhere: top color, bottom color, strength. */
  room: [string, string, number];
  boxes: SoftBox[];
  key: { at: [number, number, number]; power: number; color: string };
}

const RIGS: Record<LightingPreset, Rig> = {
  studio: {
    room: ['#ffffff', '#8d8d92', 0.5],
    boxes: [
      { size: [6, 9], at: [-8, 3, 3], power: 4.6 },
      { size: [12, 6], at: [0, 9, 1], power: 4 },
      { size: [2.4, 10], at: [8, 1.5, -3], power: 6 },
      { size: [11, 7], at: [3, 1, 11], power: 1.15 },
    ],
    key: { at: [-3.2, 6, 4], power: 1.1, color: '#ffffff' },
  },
  warm: {
    room: ['#fff2e4', '#9c8571', 0.5],
    boxes: [
      { size: [8, 7], at: [-8, 3, 3], power: 4.2, color: '#ffe2c2' },
      { size: [9, 4], at: [1, 9, -1], power: 2.8, color: '#fff8ef' },
      { size: [1.6, 9], at: [7, 1, -5], power: 6, color: '#ffbf80' },
      { size: [9, 6], at: [3, 0, 11], power: 0.8, color: '#fff0e0' },
    ],
    key: { at: [-4, 4.4, 3.4], power: 1.3, color: '#ffe6ca' },
  },
  cool: {
    room: ['#dfe9ff', '#56657f', 0.45],
    boxes: [
      { size: [6, 9], at: [-8, 2, 2], power: 3.2, color: '#dbe8ff' },
      { size: [10, 4], at: [0, 9, 0], power: 2.8, color: '#f2f7ff' },
      { size: [1.6, 10], at: [7, 0, -5], power: 6, color: '#8fb8ff' },
    ],
    key: { at: [-3, 6, 3.4], power: 1.1, color: '#e4edff' },
  },
  dramatic: {
    room: ['#2a2a2e', '#08080a', 0.25],
    boxes: [
      { size: [2.4, 10], at: [-7, 1.6, -0.6], power: 11 },
      { size: [7, 1.8], at: [1.6, 8, -4], power: 6 },
      { size: [1, 8], at: [6.4, 0, -5], power: 7 },
    ],
    key: { at: [-5, 5, 0.8], power: 1.7, color: '#ffffff' },
  },
  daylight: {
    room: ['#cfe3ff', '#b9ab90', 1.1],
    boxes: [
      { size: [5, 5], at: [-5, 8, 5], power: 9, color: '#fff3dc' },
      { size: [16, 6], at: [0, 5, -10], power: 1.4, color: '#dcebff' },
    ],
    key: { at: [-3.6, 7, 4.4], power: 2.2, color: '#fff4e2' },
  },
  noir: {
    room: ['#050505', '#020202', 0.6],
    boxes: [
      { size: [2.2, 12], at: [-7, 1, 1.2], power: 9 },
      { size: [9, 2.4], at: [0, 8, -1], power: 7 },
      { size: [1.2, 9], at: [6.5, 0, -4.5], power: 8 },
      { size: [14, 8], at: [0, -7, -4], power: 0.18 },
      { size: [3.2, 3.2], at: [4.5, 4.5, 6], power: 0.5 },
      // Just enough from the front that cloth and dark paint keep their texture
      { size: [16, 11], at: [-1, 2, 11], power: 0.34 },
    ],
    key: { at: [-4, 5, 3], power: 0.8, color: '#ffffff' },
  },
};

/** A panel with soft edges, so its reflection fades out instead of ending in a hard line. */
function softBox(box: SoftBox): Mesh {
  const material = new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      tint: { value: new Color(box.color ?? '#ffffff') },
      power: { value: box.power },
    },
    vertexShader:
      'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 vUv; uniform vec3 tint; uniform float power;
      void main() {
        vec2 d = abs(vUv - 0.5) * 2.0;
        float f = (1.0 - smoothstep(0.72, 1.0, d.x)) * (1.0 - smoothstep(0.72, 1.0, d.y));
        gl_FragColor = vec4(tint * power * f, f);
      }`,
  });
  const m = new Mesh(new PlaneGeometry(...box.size), material);
  m.position.set(...box.at);
  m.lookAt(0, 0, 0);
  return m;
}

function room(rig: Rig): Mesh {
  const [top, bottom, power] = rig.room;
  const geometry = new SphereGeometry(20, 32, 24);
  const pos = geometry.getAttribute('position');
  const [a, b, c] = [new Color(top), new Color(bottom), new Color()];
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.min(1, Math.max(0, pos.getY(i) / 40 + 0.5));
    c.lerpColors(b, a, t * t * (3 - 2 * t)).multiplyScalar(power);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', pos.clone().copyArray(colors));
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: BackSide }));
}

export class Lighting {
  readonly key = new DirectionalLight();
  private readonly maps = new Map<string, Texture>();
  private generator: PMREMGenerator | null = null;

  constructor(private readonly renderer: WebGLRenderer) {
    this.key.name = 'key';
  }

  private map(preset: LightingPreset, size: number): Texture {
    const key = `${preset}@${size}`;
    const done = this.maps.get(key);
    if (done) return done;
    this.generator ??= new PMREMGenerator(this.renderer);
    const rig = RIGS[preset];
    const studio = new ThreeScene();
    studio.add(room(rig), ...rig.boxes.map(softBox));
    const texture = this.generator.fromScene(studio, 0, 0.1, 60, { size }).texture;
    studio.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        (o.material as ShaderMaterial).dispose();
      }
    });
    this.maps.set(key, texture);
    return texture;
  }

  /** angle turns the whole studio around the subject, in degrees. */
  apply(
    scene: ThreeScene,
    preset: LightingPreset,
    intensity: number,
    angle = 0,
    quality: Quality = 'medium',
  ) {
    const rad = (angle * Math.PI) / 180;
    scene.environment = this.map(preset, quality === 'high' ? 512 : 256);
    scene.environmentIntensity = intensity;
    scene.environmentRotation.set(0, rad, 0);
    const { at, power, color } = RIGS[preset].key;
    this.key.color.set(color);
    this.key.intensity = power * intensity;
    this.key.position.set(...at).applyAxisAngle(UP, rad);
  }

  /** Forgets everything on the GPU. The next apply() renders it again. */
  reset() {
    this.maps.forEach((t) => t.dispose());
    this.maps.clear();
    this.generator?.dispose();
    this.generator = null;
  }

  dispose() {
    this.reset();
    this.key.dispose();
  }
}
