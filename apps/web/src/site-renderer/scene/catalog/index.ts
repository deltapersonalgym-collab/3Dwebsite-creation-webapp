/**
 * Built-in objects. Each builder returns a group whose meshes say, through their role, which surface
 * they are:
 *
 *   body     takes the object's material
 *   accent   takes a second finish derived from it (cut faces, trackpad)
 *   picture  printed picture, lit like the rest; hidden while there is none
 *   screen   picture that gives off its own light (devices); hidden while there is none
 *   fixed    keeps its own material (screen glass, buttons, paper)
 *
 * Objects are drawn around the origin and fit a ball of radius about 1. Props stand on y = 0.
 */
import { OBJECT_CATALOG, type ObjectKey } from '@mirai/site-schema';
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TorusKnotGeometry,
  Vector3,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  closeSeams,
  cushion,
  extrude,
  revolve,
  roundedOutline,
  roundedRect,
  sheet,
  surface,
  weightedNormals,
} from './geometry';
import { VOXIGON_OPEN, voxigonGeometry } from './voxigon';

export type SurfaceRole = 'body' | 'accent' | 'picture' | 'screen' | 'fixed';

export interface BuiltObject {
  root: Group;
  /** Width / height of the picture area, for fitting pictures without distortion. */
  pictureAspect?: number;
  /** Moves the parts of an object that opens: 0 is closed, 1 as far as it goes. */
  open?: (amount: number) => void;
}

const placeholder = new MeshStandardMaterial();

function part(
  geometry: BufferGeometry,
  role: SurfaceRole,
  material: Material = placeholder,
  at?: [number, number, number],
): Mesh {
  const m = new Mesh(geometry, material);
  m.userData.role = role;
  if (at) m.position.set(...at);
  return m;
}
const group = (...parts: Mesh[]): Group => {
  const g = new Group();
  g.add(...parts);
  return g;
};
const solid = (geometry: BufferGeometry): BuiltObject => ({
  root: group(part(geometry, 'body')),
});

/** Materials that belong to the object itself. Created per object so that disposing one is safe. */
const glassBlack = () =>
  new MeshPhysicalMaterial({ color: 0x050506, roughness: 0.12, metalness: 0, clearcoat: 1 });
const paper = () => new MeshStandardMaterial({ color: 0xf6f4ef, roughness: 0.95 });
const darkMetal = () =>
  new MeshStandardMaterial({ color: 0x6b6b70, roughness: 0.35, metalness: 1 });
const aluminum = () => new MeshStandardMaterial({ color: 0xdcdde0, roughness: 0.32, metalness: 1 });

/* ---- solids ---- */

function gem(): BufferGeometry {
  const ring = (n: number, r: number, y: number, turn = 0) =>
    Array.from({ length: n }, (_, i) => {
      const t = ((i + turn) / n) * Math.PI * 2;
      return new Vector3(Math.sin(t) * r, y, Math.cos(t) * r);
    });
  const table = ring(8, 0.56, 0.42);
  const star = ring(8, 0.8, 0.27, 0.5);
  const top = ring(16, 1, 0.05);
  const bottom = ring(16, 1, -0.02);
  const low = ring(8, 0.42, -0.56, 0.5);
  const tip = new Vector3(0, -0.92, 0);
  const crown = new Vector3(0, 0.42, 0);
  const out: number[] = [];
  const tri = (...v: Vector3[]) => v.forEach((p) => out.push(p.x, p.y, p.z));
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const h = (i + 7) % 8;
    const g = i * 2;
    const [g1, g2] = [g + 1, (g + 2) % 16];
    tri(crown, table[i]!, table[j]!);
    tri(table[i]!, star[i]!, table[j]!);
    tri(table[i]!, star[h]!, top[g]!);
    tri(table[i]!, top[g]!, star[i]!);
    tri(star[i]!, top[g]!, top[g1]!);
    tri(star[i]!, top[g1]!, top[g2]!);
    for (const [a, b] of [
      [g, g1],
      [g1, g2],
    ] as const) {
      tri(top[a]!, bottom[a]!, bottom[b]!);
      tri(top[a]!, bottom[b]!, top[b]!);
    }
    tri(bottom[g]!, low[i]!, bottom[g1]!);
    tri(bottom[g1]!, low[i]!, bottom[g2]!);
    tri(bottom[g]!, low[h]!, tip);
    tri(bottom[g]!, tip, low[i]!);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(out, 3));
  geo.computeVertexNormals();
  return geo;
}

function starShape(): Shape {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.5 : 1.04;
    const t = (i / 10) * Math.PI * 2;
    pts.push([Math.sin(t) * r, Math.cos(t) * r]);
  }
  return roundedOutline(pts, 0.16);
}

/** Taubin's heart surface, sampled along rays from its center. */
function heart(): BufferGeometry {
  const f = (x: number, y: number, z: number) => {
    const k = x * x + 2.25 * z * z + y * y - 1;
    return k * k * k - (x * x + 0.1125 * z * z) * y * y * y;
  };
  const at = (u: number, v: number, o: Vector3) => {
    const [t, p] = [u * Math.PI, v * Math.PI * 2];
    const [x, y, z] = [Math.sin(t) * Math.sin(p), Math.cos(t), Math.sin(t) * Math.cos(p)];
    let [lo, hi] = [0.2, 1.6];
    for (let i = 0; i < 40; i++) {
      const r = (lo + hi) / 2;
      if (f(x * r, y * r, z * r) < 0) lo = r;
      else hi = r;
    }
    o.set(x * lo, y * lo, z * lo * 0.92);
  };
  const g = surface(96, 144, at);
  g.scale(0.86, 0.86, 0.86);
  g.computeVertexNormals();
  return closeSeams(g);
}

function plusShape(): Shape {
  const [a, b] = [0.3, 0.92];
  return roundedOutline(
    [
      [-a, -b],
      [a, -b],
      [a, -a],
      [b, -a],
      [b, a],
      [a, a],
      [a, b],
      [-a, b],
      [-a, a],
      [-b, a],
      [-b, -a],
      [-a, -a],
    ],
    0.08,
  );
}

function archShape(): Shape {
  const s = new Shape();
  const [w, h, t] = [0.78, 0.92, 0.36];
  s.moveTo(-w, -h);
  s.lineTo(-w + t, -h);
  s.lineTo(-w + t, h - w);
  s.absarc(0, h - w, w - t, Math.PI, 0, true);
  s.lineTo(w - t, -h);
  s.lineTo(w, -h);
  s.lineTo(w, h - w);
  s.absarc(0, h - w, w, 0, Math.PI, false);
  s.lineTo(-w, -h);
  return s;
}

function stairs(): BufferGeometry {
  const n = 4;
  const [w, h] = [1.5, 1.1];
  const pts: [number, number][] = [[-w / 2, -h / 2]];
  for (let i = 0; i < n; i++) {
    const y = -h / 2 + (h * (i + 1)) / n;
    pts.push([-w / 2 + (w * i) / n, y], [-w / 2 + (w * (i + 1)) / n, y]);
  }
  pts.push([w / 2, -h / 2]);
  const s = new Shape();
  pts.reverse().forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return extrude(s, 1.2, 0.015).rotateY(Math.PI / 2);
}

/** A ribbon that rolls along X. Closed on all sides so that it casts and receives shadows. */
function wave(): BufferGeometry {
  const [w, d, t] = [1, 0.62, 0.035];
  const y = (x: number, z: number) => 0.24 * Math.sin(x * 4.2 + z * 1.1) * (1 - 0.25 * x * x);
  const shell = (side: 1 | -1) =>
    surface(24, 96, (u, v, o) => {
      const [x, z] = [(v * 2 - 1) * w, (u * 2 - 1) * d * side];
      o.set(x, y(x, z) + t * side, z);
    });
  const rim = surface(240, 1, (u, v, o) => {
    // Walk around the outline once
    const p = (((u % 1) + 1) % 1) * 4;
    const k = p - Math.floor(p);
    const [x, z] =
      p < 1
        ? [-w + 2 * w * k, d]
        : p < 2
          ? [w, d - 2 * d * k]
          : p < 3
            ? [w - 2 * w * k, -d]
            : [-w, -d + 2 * d * k];
    o.set(x, y(x, z) + (v * 2 - 1) * t, z);
  });
  return weightedNormals(mergeGeometries([shell(1), shell(-1), rim]), 50);
}

/* ---- objects with a picture ---- */

function device(o: {
  w: number;
  h: number;
  depth: number;
  round: number;
  bezel: number;
  island?: boolean;
}): BuiltObject {
  const { w, h, depth, round, bezel } = o;
  const z = depth / 2;
  const [sw, sh] = [w - bezel * 2, h - bezel * 2];
  const root = group(
    part(extrude(roundedRect(w, h, round), depth, 0.018, { curveSegments: 28 }), 'body'),
    part(sheet(w - 0.035, h - 0.035, round - 0.0175), 'fixed', glassBlack(), [0, 0, z + 0.0008]),
    part(sheet(sw, sh, Math.max(0.01, round - bezel)), 'screen', undefined, [0, 0, z + 0.0022]),
  );
  if (o.island) {
    root.add(
      part(sheet(0.25, 0.066, 0.033), 'fixed', glassBlack(), [0, sh / 2 - 0.075, z + 0.0036]),
    );
    const side = w / 2 + 0.004;
    for (const [x, y, len] of [
      [side, 0.32, 0.26],
      [-side, 0.42, 0.15],
      [-side, 0.22, 0.15],
    ] as const)
      root.add(
        part(new RoundedBoxGeometry(0.014, len, 0.034, 3, 0.006), 'body', undefined, [x, y, 0]),
      );
    // Camera block on the back
    const back = extrude(roundedRect(0.42, 0.42, 0.11), 0.035, 0.01);
    root.add(part(back, 'body', undefined, [w / 2 - 0.28, h / 2 - 0.28, -z - 0.012]));
    for (const [x, y] of [
      [-0.1, 0.1],
      [-0.1, -0.1],
      [0.09, 0],
    ] as const) {
      const lens = revolve(
        [
          { r: 0, y: 0 },
          { r: 0.075, y: 0 },
          { r: 0.075, y: 0.03, round: 0.008 },
          { r: 0.058, y: 0.03 },
          { r: 0.058, y: 0.02 },
          { r: 0, y: 0.02 },
        ],
        36,
      ).rotateX(-Math.PI / 2);
      root.add(part(lens, 'fixed', glassBlack(), [w / 2 - 0.28 + x, h / 2 - 0.28 + y, -z - 0.028]));
    }
  }
  return { root, pictureAspect: sw / sh };
}

function laptop(): BuiltObject {
  const [w, d, t] = [2.24, 1.5, 0.055];
  const root = new Group();
  const base = extrude(roundedRect(w, d, 0.09), t, 0.014).rotateX(-Math.PI / 2);
  root.add(part(base, 'body', undefined, [0, -0.62, 0]));
  const deck = -0.62 + t / 2;
  // Keys, merged into one mesh
  const keys: BufferGeometry[] = [];
  const [kw, kh, gap] = [0.118, 0.098, 0.018];
  for (let row = 0; row < 5; row++)
    for (let col = 0; col < 14; col++) {
      if (row === 4 && col > 3 && col < 10) continue;
      const k = new RoundedBoxGeometry(kw, 0.012, kh, 2, 0.005);
      k.translate((col - 6.5) * (kw + gap), 0, (row - 2) * (kh + gap));
      keys.push(k);
    }
  const space = new RoundedBoxGeometry(6 * kw + 5 * gap, 0.012, kh, 2, 0.005);
  space.translate(0, 0, 2 * (kh + gap));
  keys.push(space);
  const keyMat = new MeshStandardMaterial({ color: 0x151517, roughness: 0.62 });
  const well = new MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.9 });
  root.add(
    part(sheet(1.94, 0.61, 0.03).rotateX(-Math.PI / 2), 'fixed', well, [0, deck + 0.0008, -0.26]),
    part(mergeGeometries(keys), 'fixed', keyMat, [0, deck + 0.006, -0.26]),
    part(sheet(0.86, 0.46, 0.035).rotateX(-Math.PI / 2), 'accent', undefined, [
      0,
      deck + 0.001,
      0.41,
    ]),
  );
  // Lid: hinged at the back edge, up to 108 degrees open
  const lid = new Group();
  const h = 1.44;
  const [sw, sh] = [w - 0.1, (w - 0.1) / 1.6];
  lid.add(
    part(extrude(roundedRect(w, h, 0.09), 0.034, 0.01), 'body'),
    part(sheet(w - 0.03, h - 0.03, 0.075), 'fixed', glassBlack(), [0, 0, 0.018]),
    part(sheet(sw, sh, 0.025), 'screen', undefined, [0, (h - sh) / 2 - 0.05, 0.0195]),
  );
  const hinge = new Group();
  lid.position.y = h / 2;
  hinge.add(lid);
  root.add(hinge);
  return {
    root,
    pictureAspect: sw / sh,
    open(amount) {
      hinge.rotation.x = (90 - 108 * amount) * (Math.PI / 180);
      // A closed lid lies on the keys instead of in them
      hinge.position.set(0, deck + 0.012 + 0.022 * (1 - amount) ** 2, -d / 2 + 0.02);
    },
  };
}

function browserWindow(): BuiltObject {
  const [w, h, t, bar] = [2.3, 1.55, 0.05, 0.15];
  const z = t / 2;
  const root = group(part(extrude(roundedRect(w, h, 0.06), t, 0.012), 'body'));
  const [sw, sh] = [w - 0.024, h - bar - 0.012];
  const dot = () => new MeshStandardMaterial({ color: 0xc9c9cd, roughness: 0.8 });
  for (let i = 0; i < 3; i++)
    root.add(
      part(sheet(0.042, 0.042, 0.021), 'fixed', dot(), [
        -w / 2 + 0.085 + i * 0.068,
        h / 2 - bar / 2,
        z + 0.0015,
      ]),
    );
  root.add(
    part(sheet(1.05, 0.072, 0.036), 'fixed', dot(), [0, h / 2 - bar / 2, z + 0.0012]),
    part(sheet(sw, sh, 0.03), 'screen', undefined, [0, -bar / 2, z + 0.0015]),
  );
  return { root, pictureAspect: sw / sh };
}

function card(): BuiltObject {
  const [w, h] = [1.86, 1.86 / 1.586];
  return {
    root: group(
      part(extrude(roundedRect(w, h, 0.075), 0.022, 0.006), 'body'),
      part(sheet(w - 0.012, h - 0.012, 0.069), 'picture', undefined, [0, 0, 0.0122]),
    ),
    pictureAspect: w / h,
  };
}

/** Four bars with mitered corners. */
function mitered(w: number, h: number, bar: number, depth: number): BufferGeometry {
  const side = (length: number) => {
    const s = new Shape();
    s.moveTo(-length / 2, 0);
    s.lineTo(-length / 2 + bar, -bar);
    s.lineTo(length / 2 - bar, -bar);
    s.lineTo(length / 2, 0);
    s.closePath();
    return extrude(s, depth, 0.004, { bevelSegments: 2 });
  };
  return mergeGeometries([
    side(w).translate(0, h / 2, 0),
    side(w)
      .rotateZ(Math.PI)
      .translate(0, -h / 2, 0),
    side(h)
      .rotateZ(Math.PI / 2)
      .translate(-w / 2, 0, 0),
    side(h)
      .rotateZ(-Math.PI / 2)
      .translate(w / 2, 0, 0),
  ]);
}

function pictureFrame(): BuiltObject {
  const [w, h, b, m] = [1.6, 2, 0.085, 0.14];
  const [iw, ih] = [w / 2 - b, h / 2 - b];
  const [pw, ph] = [(iw - m) * 2, (ih - m) * 2];
  return {
    root: group(
      part(mitered(w, h, b, 0.1), 'body'),
      part(new BoxGeometry(iw * 2, ih * 2, 0.02), 'fixed', paper(), [0, 0, -0.03]),
      part(sheet(pw, ph, 0.001), 'picture', undefined, [0, 0, -0.0185]),
    ),
    pictureAspect: pw / ph,
  };
}

function posterSheet(): BuiltObject {
  const [w, h] = [Math.SQRT2 * 1.3, 2 * 1.3].map((x) => x / Math.SQRT2) as [number, number];
  return {
    root: group(
      part(new BoxGeometry(w, h, 0.012), 'body'),
      part(sheet(w, h, 0.001), 'picture', undefined, [0, 0, 0.0068]),
    ),
    pictureAspect: w / h,
  };
}

function packageBox(): BuiltObject {
  const [w, h, d] = [1.2, 1.6, 0.56];
  const seam = new MeshStandardMaterial({ color: 0x000000, transparent: true, opacity: 0.18 });
  return {
    root: group(
      part(new RoundedBoxGeometry(w, h, d, 3, 0.012), 'body'),
      part(sheet(w - 0.004, h - 0.004, 0.006), 'picture', undefined, [0, 0, d / 2 + 0.0008]),
      part(new BoxGeometry(w - 0.03, 0.001, 0.006), 'fixed', seam, [0, h / 2 + 0.0008, 0.02]),
    ),
    pictureAspect: w / h,
  };
}

/** Part of a cylinder's wall, for labels. */
function label(r: number, h: number, sweep: number, y: number): BufferGeometry {
  const at = (u: number, v: number, o: Vector3) => {
    const t = (v - 0.5) * sweep;
    o.set(Math.sin(t) * r, y + (u - 0.5) * h, Math.cos(t) * r);
  };
  return surface(1, 64, at, true);
}

function bottle(): BuiltObject {
  const body = revolve(
    [
      { r: 0, y: -0.94 },
      { r: 0.37, y: -0.94, round: 0.05 },
      { r: 0.37, y: 0.28, round: 0.18 },
      { r: 0.135, y: 0.5, round: 0.12 },
      { r: 0.135, y: 0.72 },
    ],
    72,
  );
  const cap = revolve(
    [
      { r: 0.13, y: 0.7 },
      { r: 0.155, y: 0.7, round: 0.006 },
      { r: 0.155, y: 0.94, round: 0.018 },
      { r: 0, y: 0.94 },
    ],
    64,
  );
  const [r, h, sweep] = [0.373, 0.74, (Math.PI * 2 * 140) / 360];
  return {
    root: group(
      part(body, 'body'),
      part(cap, 'fixed', darkMetal()),
      part(label(r, h, sweep, -0.36), 'picture'),
    ),
    pictureAspect: (r * sweep) / h,
  };
}

function can(): BuiltObject {
  const lid = revolve(
    [
      { r: 0, y: 0.895 },
      { r: 0.3, y: 0.895, round: 0.02 },
      { r: 0.31, y: 0.93, round: 0.008 },
      { r: 0.345, y: 0.93, round: 0.012 },
      { r: 0.345, y: 0.9, round: 0.01 },
      { r: 0.33, y: 0.88 },
    ].reverse(),
    72,
  );
  const body = revolve(
    [
      { r: 0, y: -0.9 },
      { r: 0.29, y: -0.9, round: 0.02 },
      { r: 0.31, y: -0.92, round: 0.01 },
      { r: 0.43, y: -0.76, round: 0.05 },
      { r: 0.43, y: 0.7, round: 0.05 },
      { r: 0.33, y: 0.88 },
    ],
    72,
  );
  const [r, h] = [0.4325, 1.38];
  return {
    root: group(
      part(body, 'body'),
      part(lid, 'fixed', aluminum()),
      part(label(r, h, Math.PI * 2, -0.03), 'picture'),
    ),
    pictureAspect: (r * Math.PI * 2) / h,
  };
}

function book(): BuiltObject {
  const [w, h, t] = [1.12, 1.68, 0.2];
  const board = () => new RoundedBoxGeometry(w, h, 0.024, 2, 0.006);
  const spine = new RoundedBoxGeometry(0.024, h, t, 2, 0.006);
  return {
    root: group(
      part(board(), 'body', undefined, [0, 0, t / 2]),
      part(board(), 'body', undefined, [0, 0, -t / 2]),
      part(spine, 'body', undefined, [-w / 2 + 0.012, 0, 0]),
      part(new BoxGeometry(w - 0.05, h - 0.05, t - 0.024), 'fixed', paper(), [0.005, 0, 0]),
      part(sheet(w - 0.002, h - 0.002, 0.005), 'picture', undefined, [0, 0, t / 2 + 0.0128]),
    ),
    pictureAspect: w / h,
  };
}

/* ---- props ---- */

const drum = (r: number, h: number, y = 0, round = 0.02) =>
  revolve(
    [
      { r: 0, y },
      { r, y, round: 0.006 },
      { r, y: y + h, round },
      { r: 0, y: y + h },
    ],
    96,
  );

function curtain(): BufferGeometry {
  const at = (u: number, v: number, o: Vector3) => {
    const fold = 0.1 * Math.sin(v * 74) + 0.035 * Math.sin(v * 173 + 1.2);
    o.set((v - 0.5) * 4.4, u * 3, fold * (1 - 0.35 * u));
  };
  return surface(12, 480, at, true);
}

function voxigon(): BuiltObject {
  const g = voxigonGeometry(1);
  const root = new Group();
  root.add(part(g.largeShell, 'body'), part(g.largeCut, 'accent'));
  const small = new Group();
  small.add(part(g.smallShell, 'body'), part(g.smallCut, 'accent'));
  root.add(small);
  const [x, y, z] = VOXIGON_OPEN;
  return { root, open: (k) => void small.position.set(x * k, y * k, z * k) };
}

const BUILDERS: Record<ObjectKey, () => BuiltObject> = {
  voxigon,
  sphere: () => solid(new SphereGeometry(1, 96, 64)),
  box: () => solid(new RoundedBoxGeometry(1.5, 1.5, 1.5, 6, 0.07)),
  cylinder: () =>
    solid(
      revolve(
        [
          { r: 0, y: -0.8 },
          { r: 0.72, y: -0.8, round: 0.05 },
          { r: 0.72, y: 0.8, round: 0.05 },
          { r: 0, y: 0.8 },
        ],
        96,
      ),
    ),
  capsule: () => solid(new CapsuleGeometry(0.5, 0.96, 24, 72)),
  cone: () =>
    solid(
      revolve(
        [
          { r: 0, y: -0.8 },
          { r: 0.86, y: -0.8, round: 0.05 },
          { r: 0.0, y: 0.9 },
        ],
        96,
      ),
    ),
  torus: () => solid(new TorusGeometry(0.71, 0.28, 56, 144)),
  ring: () => solid(new TorusGeometry(0.93, 0.055, 32, 192)),
  disc: () =>
    solid(
      revolve(
        [
          { r: 0, y: -0.05 },
          { r: 0.8, y: -0.05, round: 0.02 },
          { r: 0.84, y: -0.08, round: 0.02 },
          { r: 0.98, y: -0.08, round: 0.03 },
          { r: 0.98, y: 0.08, round: 0.03 },
          { r: 0.84, y: 0.08, round: 0.02 },
          { r: 0.8, y: 0.05, round: 0.02 },
          { r: 0, y: 0.05 },
        ],
        128,
      ).rotateX(Math.PI / 2),
    ),
  gem: () => solid(gem()),
  knot: () => solid(new TorusKnotGeometry(0.62, 0.2, 320, 40)),
  arch: () => solid(extrude(archShape(), 0.62, 0.02, { curveSegments: 40 })),
  stairs: () => solid(stairs()),
  wave: () => solid(wave()),
  star: () => solid(cushion(starShape(), [0, 0], 0.27)),
  heart: () => solid(heart()),
  plus: () => solid(extrude(plusShape(), 0.6, 0.06)),
  phone: () => device({ w: 0.95, h: 1.98, depth: 0.098, round: 0.15, bezel: 0.032, island: true }),
  tablet: () => device({ w: 1.52, h: 2, depth: 0.075, round: 0.085, bezel: 0.06 }),
  laptop,
  browser: browserWindow,
  card,
  frame: pictureFrame,
  poster: posterSheet,
  package: packageBox,
  bottle,
  can,
  book,
  plinth: () => solid(drum(1.1, 0.34)),
  plinth_box: () => solid(new RoundedBoxGeometry(1.9, 0.42, 1.9, 4, 0.02).translate(0, 0.21, 0)),
  steps_round: () =>
    solid(mergeGeometries([drum(1.7, 0.16), drum(1.3, 0.16, 0.16), drum(0.9, 0.16, 0.32)])),
  panel: () => {
    const s = new Shape();
    const [w, h] = [0.95, 2.5];
    s.moveTo(-w, 0);
    s.lineTo(w, 0);
    s.lineTo(w, h - w);
    s.absarc(0, h - w, w, 0, Math.PI, false);
    s.lineTo(-w, 0);
    return solid(extrude(s, 0.14, 0.012, { curveSegments: 48 }));
  },
  curtain: () => solid(curtain()),
};

export function buildObject(key: ObjectKey): BuiltObject {
  const built = BUILDERS[key]();
  built.open?.(OBJECT_CATALOG[key].opens ?? 0);
  return built;
}
