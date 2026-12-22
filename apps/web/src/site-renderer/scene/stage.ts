/** Everything around the subject: backdrop, floor and shadow. */
import type { Scene, SceneStage } from '@mirai/site-schema';
import {
  BufferGeometry,
  CircleGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  MeshStandardMaterial,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  ShadowMaterial,
  Vector2,
  WebGLRenderTarget,
  type Box3,
  type DirectionalLight,
  type Object3D,
  type PerspectiveCamera,
  type Scene as ThreeScene,
  type WebGLRenderer,
} from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { HorizontalBlurShader } from 'three/examples/jsm/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/examples/jsm/shaders/VerticalBlurShader.js';
import { revolve } from './catalog/geometry';
import type { Quality } from './materials';

/** Relative luminance of a color, 0 to 1. */
function luminance(hex: string): number {
  const c = new Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}
/** Mixes two colors the way a design tool does (in sRGB). */
export function mixHex(a: string, b: string, t: number): string {
  const part = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * t))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}
/** Light color for a backdrop when the document names none: a step brighter than the background. */
export function derivedGlow(background: string): string {
  const l = luminance(background);
  return l > 0.6 ? '#ffffff' : mixHex(background, '#ffffff', l < 0.02 ? 0.17 : 0.24);
}
const srgb = (hex: string) => new Color().setStyle(hex, '');

const DITHER = `float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5; }`;

/**
 * Tall views show more above and below the subject, and their light reaches further. 1 for all others.
 */
const reachOf = (aspect: number) => Math.max(1, 0.82 / aspect) ** 0.6;

/**
 * Fills the view behind everything. Colors mix in sRGB and are dithered, so gradients never band.
 * The material counts as opaque on purpose: transparent ones are drawn after the subject.
 *
 * Distances are measured from the subject, in halves of the height that the camera's angle covers, and
 * not from the edges of the view. So a wider or shifted view shows the same light around the subject.
 */
class Backdrop {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  constructor() {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          mode: { value: 0 },
          base: { value: new Color() },
          glow: { value: new Color() },
          scale: { value: new Vector2(1, 1) },
          offset: { value: new Vector2() },
          horizon: { value: 0 },
          reach: { value: 1 },
          clear: { value: 0 },
        },
        vertexShader:
          'varying vec2 vNdc; void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 1.0, 1.0); }',
        fragmentShader: `varying vec2 vNdc;
          uniform int mode; uniform vec3 base; uniform vec3 glow; uniform vec2 scale;
          uniform vec2 offset; uniform float horizon; uniform float reach; uniform float clear;
          ${DITHER}
          void main() {
            vec3 c; float a = 1.0;
            vec2 p = vNdc * scale + offset;
            if (mode == 1) {
              vec2 d = p / (1.15 * reach);
              float f = exp(-dot(d, d) * 1.7);
              c = mix(base, glow, f);
              if (clear > 0.5) { c = glow; a = f; }
            } else {
              float y = (p.y - horizon) / reach;
              vec3 wall = mix(base, glow, 0.85 * exp(-max(y, 0.0) * 1.5));
              vec3 ground = mix(mix(base, glow, 0.7), base, smoothstep(0.0, -1.5, y));
              c = mix(ground, wall, smoothstep(-0.16, 0.16, y));
            }
            gl_FragColor = sRGBTransferEOTF(vec4(c, a));
            #include <colorspace_fragment>
            gl_FragColor.rgb = (gl_FragColor.rgb + grain(gl_FragCoord.xy) / 255.0) * a;
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/**
 * Soft shadow where things touch the floor: the scene seen from below, darkest where it is closest,
 * then blurred. Costs one small depth pass, and only when something moved.
 */
class ContactShadow {
  readonly group = new Group();
  private readonly plane: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly blurPlane: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly camera = new OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1);
  private readonly depth: MeshDepthMaterial;
  private readonly target: WebGLRenderTarget;
  private readonly swap: WebGLRenderTarget;
  private readonly horizontal: ShaderMaterial;
  private readonly vertical: ShaderMaterial;

  constructor(size: number) {
    this.target = new WebGLRenderTarget(size, size, { depthBuffer: true });
    this.swap = new WebGLRenderTarget(size, size, { depthBuffer: false });
    const geometry = new PlaneGeometry(1, 1).rotateX(Math.PI / 2);
    this.plane = new Mesh(
      geometry,
      new MeshBasicMaterial({ map: this.target.texture, transparent: true, depthWrite: false }),
    );
    this.plane.scale.y = -1; // the picture is taken from below
    this.plane.renderOrder = -10;
    this.horizontal = new ShaderMaterial({ ...HorizontalBlurShader, depthTest: false });
    this.vertical = new ShaderMaterial({ ...VerticalBlurShader, depthTest: false });
    this.blurPlane = new Mesh(geometry, this.horizontal);
    this.blurPlane.visible = false;
    this.camera.rotation.x = Math.PI / 2;
    this.depth = new MeshDepthMaterial({ blending: NoBlending });
    this.depth.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        /gl_FragColor = vec4\( vec3\( 1\.0 - fragCoordZ \), opacity \);/,
        'gl_FragColor = vec4( vec3( 0.0 ), pow( clamp( 1.0 - fragCoordZ, 0.0, 1.0 ), 2.4 ) );',
      );
    };
    this.group.add(this.plane, this.blurPlane, this.camera);
  }

  place(level: number, bounds: Box3, opacity: number) {
    const [w, d] = [bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z];
    const reach = Math.max(w, d) * 0.7 + 1.1;
    this.group.position.set(
      (bounds.max.x + bounds.min.x) / 2,
      level + 0.002,
      (bounds.max.z + bounds.min.z) / 2,
    );
    this.plane.scale.set(reach * 2, -1, reach * 2);
    this.blurPlane.scale.set(reach * 2, 1, reach * 2);
    Object.assign(this.camera, {
      left: -reach,
      right: reach,
      top: reach,
      bottom: -reach,
      near: -0.01,
      far: Math.max(0.6, Math.min(1.8, (bounds.max.y - level) * 0.8)),
    });
    this.camera.updateProjectionMatrix();
    this.plane.material.opacity = opacity;
  }

  private blur(renderer: WebGLRenderer, scene: ThreeScene, amount: number) {
    this.blurPlane.visible = true;
    this.blurPlane.material = this.horizontal;
    this.horizontal.uniforms.tDiffuse!.value = this.target.texture;
    this.horizontal.uniforms.h!.value = amount / 256;
    renderer.setRenderTarget(this.swap);
    renderer.render(this.blurPlane, this.camera);
    this.blurPlane.material = this.vertical;
    this.vertical.uniforms.tDiffuse!.value = this.swap.texture;
    this.vertical.uniforms.v!.value = amount / 256;
    renderer.setRenderTarget(this.target);
    renderer.render(this.blurPlane, this.camera);
    this.blurPlane.visible = false;
  }

  render(renderer: WebGLRenderer, scene: ThreeScene, hide: Object3D[]) {
    const was = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    this.plane.visible = false;
    const background = scene.background;
    const environment = scene.environment;
    const alpha = renderer.getClearAlpha();
    const auto = renderer.shadowMap.autoUpdate;
    scene.background = null;
    scene.environment = null;
    scene.overrideMaterial = this.depth;
    renderer.shadowMap.autoUpdate = false;
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, this.camera);
    scene.overrideMaterial = null;
    this.blur(renderer, scene, 3.2);
    this.blur(renderer, scene, 1.3);
    renderer.setRenderTarget(null);
    renderer.setClearAlpha(alpha);
    renderer.shadowMap.autoUpdate = auto;
    scene.background = background;
    scene.environment = environment;
    this.plane.visible = true;
    hide.forEach((o, i) => (o.visible = was[i]!));
  }

  dispose() {
    this.target.dispose();
    this.swap.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
    this.horizontal.dispose();
    this.vertical.dispose();
    this.depth.dispose();
  }
}

/** Drawn shadow for small devices: no extra passes. */
function drawnShadow(): Mesh<PlaneGeometry, ShaderMaterial> {
  const m = new Mesh(
    new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { strength: { value: 0.4 } },
      vertexShader:
        'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vUv; uniform float strength; ${DITHER}
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          float f = 1.0 - smoothstep(0.0, 1.0, r);
          gl_FragColor = vec4(0.0, 0.0, 0.0, f * f * strength + grain(gl_FragCoord.xy) / 255.0);
        }`,
    }),
  );
  m.renderOrder = -10;
  return m;
}

const FLOOR_RADIUS = 9;

const MIRROR_SHADER = {
  name: 'VoxigonMirror',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    strength: { value: 0.5 },
    radius: { value: FLOOR_RADIUS },
  },
  vertexShader: `uniform mat4 textureMatrix; varying vec4 vProj; varying vec3 vWorld; varying vec2 vLocal;
    void main() {
      vProj = textureMatrix * vec4(position, 1.0);
      vLocal = position.xy;
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float strength; uniform float radius;
    varying vec4 vProj; varying vec3 vWorld; varying vec2 vLocal; ${DITHER}
    void main() {
      vec2 uv = vProj.xy / vProj.w;
      float spin = grain(gl_FragCoord.xy) * 6.2831;
      vec4 sum = vec4(0.0);
      for (int i = 0; i < 6; i++) {
        float t = spin + float(i) * 2.39996;
        float r = 0.0022 * sqrt(float(i) + 0.5);
        sum += textureLod(tDiffuse, uv + vec2(cos(t), sin(t)) * r, 1.6);
      }
      sum /= 6.0;
      vec3 v = normalize(cameraPosition - vWorld);
      float grazing = mix(0.55, 1.0, pow(1.0 - clamp(v.y, 0.0, 1.0), 2.0));
      float fade = 1.0 - smoothstep(radius * 0.12, radius * 0.5, length(vLocal));
      gl_FragColor = vec4(sum.rgb / max(sum.a, 0.0001), sum.a * strength * grazing * fade);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

function gridFloor(): Mesh<CircleGeometry, ShaderMaterial> {
  const m = new Mesh(
    new CircleGeometry(FLOOR_RADIUS * 2, 64).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { line: { value: new Color() }, radius: { value: FLOOR_RADIUS } },
      vertexShader:
        'varying vec2 vXz; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vXz = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec2 vXz; uniform vec3 line; uniform float radius;
        float lines(vec2 p) {
          vec2 w = fwidth(p);
          vec2 g = abs(fract(p - 0.5) - 0.5) / w;
          return (1.0 - min(min(g.x, g.y), 1.0)) * clamp(1.0 - max(w.x, w.y) * 1.4, 0.0, 1.0);
        }
        void main() {
          float a = max(lines(vXz * 2.0) * 0.35, lines(vXz * 0.5) * 0.7);
          a *= 1.0 - smoothstep(radius * 0.1, radius * 0.72, length(vXz));
          gl_FragColor = sRGBTransferEOTF(vec4(line, a * 0.55));
          #include <colorspace_fragment>
        }`,
    }),
  );
  m.renderOrder = -20;
  return m;
}

const COVE_RADIUS = 7.5;
/** Exhibition room: floor and wall meet in one long curve, lit from above the plinth. */
function cove(): Mesh<BufferGeometry, ShaderMaterial> {
  const geometry = revolve(
    [
      { r: 0, y: 0 },
      { r: COVE_RADIUS, y: 0, round: 3 },
      { r: COVE_RADIUS, y: 9 },
    ],
    96,
  );
  // revolve() faces outward; the room is seen from inside
  const index = geometry.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, a);
  }
  const m = new Mesh(
    geometry,
    new ShaderMaterial({
      uniforms: { wall: { value: new Color() }, glow: { value: new Color() } },
      vertexShader:
        'varying vec3 vLocal; void main() { vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vLocal; uniform vec3 wall; uniform vec3 glow; ${DITHER}
        void main() {
          float r = length(vLocal.xz);
          float pool = exp(-r * r * 0.055) * (1.0 - smoothstep(0.0, 2.0, vLocal.y));
          float wash = smoothstep(5.0, 7.5, r) * exp(-pow((vLocal.y - 2.6) * 0.42, 2.0));
          float corner = smoothstep(3.2, 6.4, r) * (1.0 - smoothstep(0.2, 2.4, vLocal.y));
          vec3 c = mix(wall, glow, clamp(pool * 0.9 + wash * 0.55, 0.0, 1.0));
          c *= 1.0 - corner * 0.09;
          gl_FragColor = sRGBTransferEOTF(vec4(c, 1.0));
          #include <colorspace_fragment>
          gl_FragColor.rgb += grain(gl_FragCoord.xy) / 255.0;
        }`,
    }),
  );
  m.renderOrder = -900;
  return m;
}

export interface StageOptions {
  stage?: SceneStage;
  background: Scene['background'];
  /** The exhibition preset brings its own room. */
  room: boolean;
  text: string;
  quality: Quality;
}

interface Parts {
  mirror: Reflector;
  matte: Mesh<CircleGeometry, MeshStandardMaterial>;
  grid: Mesh<CircleGeometry, ShaderMaterial>;
  cove: Mesh<BufferGeometry, ShaderMaterial>;
  contact: ContactShadow;
  drawn: Mesh<PlaneGeometry, ShaderMaterial>;
  catcher: Mesh<PlaneGeometry, ShadowMaterial>;
}

export class Stage {
  readonly root = new Group();
  private readonly backdrop = new Backdrop();
  private readonly parts: Partial<Parts> = {};
  private options!: StageOptions;
  private stale = true;
  level = -1;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: ThreeScene,
    private readonly key: DirectionalLight,
  ) {
    this.root.name = 'stage';
    this.root.add(this.backdrop.mesh);
  }

  get casts(): boolean {
    return this.options.stage?.shadow === 'cast' && this.options.quality !== 'low';
  }

  /** Whether anything in the picture tells where the floor is. */
  get floorShows(): boolean {
    const { mirror, matte, grid, cove, contact, drawn, catcher } = this.parts;
    return (
      !!(mirror || matte || grid || cove || contact || drawn || catcher) ||
      this.options.stage?.backdrop === 'horizon'
    );
  }

  configure(o: StageOptions) {
    this.options = o;
    const { background: bg, stage, quality } = o;
    const glow = stage?.glow ?? derivedGlow(bg.color);
    const backdrop = o.room ? 'flat' : (stage?.backdrop ?? 'flat');
    this.scene.background = bg.transparent ? null : new Color(bg.color);
    const u = this.backdrop.mesh.material.uniforms;
    this.backdrop.mesh.visible = backdrop === 'spot' || (backdrop === 'horizon' && !bg.transparent);
    u.mode!.value = backdrop === 'spot' ? 1 : 2;
    u.base!.value = srgb(bg.color);
    u.glow!.value = srgb(glow);
    u.clear!.value = bg.transparent ? 1 : 0;

    const floor = stage?.floor ?? 'none';
    this.toggle('mirror', floor === 'mirror' && quality !== 'low', () => this.makeMirror());
    this.toggle('matte', floor === 'matte' || (floor === 'mirror' && quality === 'low'), () => {
      const m = new Mesh(
        new CircleGeometry(FLOOR_RADIUS, 96).rotateX(-Math.PI / 2),
        new MeshStandardMaterial({ roughness: 0.95, transparent: true, depthWrite: false }),
      );
      m.material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vFloor;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloor = position.xz;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vFloor;')
          .replace(
            '#include <dithering_fragment>',
            `gl_FragColor.a *= 1.0 - smoothstep(${(FLOOR_RADIUS * 0.22).toFixed(2)}, ${(FLOOR_RADIUS * 0.8).toFixed(2)}, length(vFloor));`,
          );
      };
      m.renderOrder = -30;
      m.receiveShadow = true;
      return m;
    });
    if (this.parts.matte) {
      const dark = luminance(bg.color) < 0.2;
      this.parts.matte.material.color.set(
        mixHex(bg.color, dark ? '#ffffff' : '#000000', dark ? 0.12 : 0.04),
      );
    }
    this.toggle('grid', floor === 'grid', gridFloor);
    if (this.parts.grid)
      this.parts.grid.material.uniforms.line!.value = srgb(
        luminance(bg.color) < 0.25 ? '#ffffff' : '#000000',
      );
    this.toggle('cove', o.room, cove);
    if (this.parts.cove) {
      this.parts.cove.material.uniforms.wall!.value = srgb(bg.color);
      this.parts.cove.material.uniforms.glow!.value = srgb(glow);
    }

    const wanted = stage?.shadow ?? 'contact';
    // Black on black shows nothing, so it is not drawn
    const visible = bg.transparent || luminance(bg.color) > 0.004 || floor !== 'none' || o.room;
    const contact = wanted !== 'none' && visible;
    this.toggle(
      'contact',
      contact && quality !== 'low',
      () => new ContactShadow(quality === 'high' ? 512 : 256),
    );
    this.toggle('drawn', contact && quality === 'low', drawnShadow);
    this.toggle('catcher', this.casts, () => {
      const m = new Mesh(
        new PlaneGeometry(FLOOR_RADIUS * 2, FLOOR_RADIUS * 2).rotateX(-Math.PI / 2),
        new ShadowMaterial({ opacity: 0.3 }),
      );
      m.receiveShadow = true;
      m.renderOrder = -11;
      return m;
    });
    this.renderer.shadowMap.enabled = this.casts;
    this.key.castShadow = this.casts;
    this.stale = true;
  }

  private toggle<K extends keyof Parts>(name: K, on: boolean, make: () => Parts[K]) {
    const current = this.parts[name];
    if (on && !current) {
      const made = make();
      this.parts[name] = made;
      this.root.add(made instanceof ContactShadow ? made.group : made);
    } else if (!on && current) {
      if (current instanceof ContactShadow) {
        this.root.remove(current.group);
        current.dispose();
      } else {
        this.root.remove(current);
        current.geometry.dispose();
        if (current instanceof Reflector) current.dispose();
        else (current.material as ShaderMaterial).dispose();
      }
      delete this.parts[name];
    }
  }

  private makeMirror(): Reflector {
    const size = this.options.quality === 'high' ? 1024 : 512;
    const m = new Reflector(new CircleGeometry(FLOOR_RADIUS, 64), {
      textureWidth: size,
      textureHeight: size,
      multisample: 4,
      clipBias: 0.002,
      shader: MIRROR_SHADER,
    });
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = -15;
    const material = m.material as ShaderMaterial;
    material.transparent = true;
    material.depthWrite = false;
    const target = m.getRenderTarget();
    target.texture.type = HalfFloatType;
    target.texture.generateMipmaps = true;
    target.texture.minFilter = LinearMipmapLinearFilter;
    target.texture.magFilter = LinearFilter;
    const reflect = m.onBeforeRender as (...args: unknown[]) => void;
    m.onBeforeRender = (...args: unknown[]) => {
      const [renderer, scene] = args as [WebGLRenderer, ThreeScene];
      // Only the subject is reflected; the backdrop is already the floor's color
      const background = scene.background;
      const alpha = renderer.getClearAlpha();
      const others = this.root.children.filter((o) => o !== m && o.visible);
      scene.background = null;
      others.forEach((o) => (o.visible = false));
      renderer.setClearAlpha(0);
      reflect.apply(m, args);
      renderer.setClearAlpha(alpha);
      others.forEach((o) => (o.visible = true));
      scene.background = background;
    };
    return m;
  }

  /** Fits floor and shadow to what stands in the scene. `bounds` is the content at rest. */
  fit(bounds: Box3, level: number) {
    this.level = level;
    const { mirror, matte, grid, cove: walls } = this.parts;
    for (const o of [mirror, matte, grid, walls]) if (o) o.position.y = level;
    if (this.parts.catcher) this.parts.catcher.position.y = level + 0.001;
    if (this.parts.grid) this.parts.grid.position.y = level + 0.0005;
    const soft = this.casts ? 0.4 : 0.62;
    this.parts.contact?.place(level, bounds, soft);
    if (this.parts.drawn) {
      const w = Math.max(0.6, bounds.max.x - bounds.min.x) * 1.5;
      const d = Math.max(0.6, bounds.max.z - bounds.min.z) * 1.5;
      this.parts.drawn.scale.set(w, 1, d);
      this.parts.drawn.position.set(
        (bounds.max.x + bounds.min.x) / 2,
        level + 0.002,
        (bounds.max.z + bounds.min.z) / 2,
      );
    }
    if (this.casts) {
      const reach = Math.max(2, bounds.max.distanceTo(bounds.min) * 0.75);
      const s = this.key.shadow;
      Object.assign(s.camera, { left: -reach, right: reach, top: reach, bottom: -reach });
      s.camera.near = 0.1;
      s.camera.far = 24;
      s.camera.updateProjectionMatrix();
      const size = this.options.quality === 'high' ? 2048 : 1024;
      if (s.mapSize.x !== size) {
        s.mapSize.set(size, size);
        s.map?.dispose();
        s.map = null;
      }
      s.radius = 7;
      s.bias = -0.0004;
      s.normalBias = 0.02;
    }
    this.stale = true;
  }

  /** Something in the scene moved: the contact shadow has to be redrawn. */
  invalidate() {
    this.stale = true;
  }

  /**
   * Call right before rendering a frame. `half` is the tangent of half the camera's own angle, and
   * `aspect` the proportions of the view that the picture stands for.
   */
  update(camera: PerspectiveCamera, half: number, aspect: number) {
    if (this.parts.cove) {
      // The camera never steps outside the room, however far back it goes
      const back = Math.hypot(camera.position.x, camera.position.z) + 1.5;
      this.parts.cove.scale.setScalar(Math.max(1, back / COVE_RADIUS));
    }
    if (this.backdrop.mesh.visible) {
      const u = this.backdrop.mesh.material.uniforms;
      const p = camera.projectionMatrix.elements;
      (u.scale!.value as Vector2).set(1 / (p[0]! * half), 1 / (p[5]! * half));
      (u.offset!.value as Vector2).set(p[8]! / (p[0]! * half), p[9]! / (p[5]! * half));
      u.reach!.value = reachOf(aspect);
      // The horizon is where a level view ray leaves the picture
      const pitch = Math.asin(Math.max(-1, Math.min(1, camera.matrixWorld.elements[9]!)));
      u.horizon!.value = Math.max(-1.3, Math.min(1.3, Math.tan(pitch) / half));
    }
    if (this.parts.contact && this.stale) {
      this.parts.contact.render(
        this.renderer,
        this.scene,
        this.root.children.filter((o) => o !== this.parts.contact!.group),
      );
    }
    this.stale = false;
  }

  dispose() {
    for (const k of Object.keys(this.parts) as (keyof Parts)[])
      this.toggle(k, false, () => {
        throw new Error('unreachable');
      });
    this.backdrop.dispose();
  }
}
