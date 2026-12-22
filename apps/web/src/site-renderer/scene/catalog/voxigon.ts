/**
 * The voxigon solid: the logo turned into an object.
 *
 * The logo is a circle with a bent channel cut through it. Extruding that channel through a ball of
 * radius 1 leaves two parts, a large one that wraps around the corner and a small one inside it.
 * The surface is built from exact pieces instead of a scanned mesh, so there is nothing to download
 * and the reflections have no facets:
 *
 *   shell   the ball's surface
 *   cut     the flat faces of the channel, plus the rounded edges where they meet the ball
 *
 * Edges are rolling-ball fillets of radius EDGE: a ball of that radius that touches the flat face
 * and the big ball from inside. That gives closed formulas for every point and normal.
 *
 * Corner points and angles were measured from the logo (docs/brand/redraw.py).
 */
import { BufferGeometry, Float32BufferAttribute } from 'three';

type V2 = [number, number];
type V3 = [number, number, number];

const DEG = Math.PI / 180;
const EDGE = 0.021;

interface Channel {
  corner: V2;
  /** Directions of the two edges of the cut, in degrees, seen from the corner. */
  rays: [number, number];
}
const OUTER: Channel = { corner: [-0.515, 0.2035], rays: [23.445, -67.277] };
const INNER: Channel = { corner: [-0.1126, 0.1331], rays: [29.324, -61.855] };

const dir = (deg: number): V2 => [Math.cos(deg * DEG), Math.sin(deg * DEG)];
const dot2 = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => scale(a, 1 / Math.hypot(...a));
function slerp(a: V3, b: V3, t: number): V3 {
  const w = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  if (w < 1e-6) return a;
  return add(scale(a, Math.sin((1 - t) * w) / Math.sin(w)), b, Math.sin(t * w) / Math.sin(w));
}
/** The point (x, y) with n1·p = c1 and n2·p = c2. */
function meet(n1: V2, c1: number, n2: V2, c2: number): V2 {
  const det = n1[0] * n2[1] - n1[1] * n2[0];
  return [(c1 * n2[1] - c2 * n1[1]) / det, (n1[0] * c2 - n2[0] * c1) / det];
}

class Surface {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  readonly index: number[] = [];

  /** Adds a grid of (rows + 1) × (cols + 1) points; triangles face along the normals. */
  grid(rows: number, cols: number, at: (r: number, c: number) => { p: V3; n: V3 }) {
    const base = this.position.length / 3;
    for (let r = 0; r <= rows; r++)
      for (let c = 0; c <= cols; c++) {
        const { p, n } = at(r / rows, c / cols);
        this.position.push(...p);
        this.normal.push(...n);
        this.uv.push(p[0] * 0.5 + 0.5, p[1] * 0.5 + 0.5 + p[2] * 0.35);
      }
    const w = cols + 1;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const [a, b, d, e] = [r * w + c, r * w + c + 1, (r + 1) * w + c, (r + 1) * w + c + 1].map(
          (k) => base + k,
        ) as [number, number, number, number];
        this.face(a, b, e);
        this.face(a, e, d);
      }
  }

  private at(list: number[], i: number): V3 {
    return [list[i * 3]!, list[i * 3 + 1]!, list[i * 3 + 2]!];
  }

  private face(a: number, b: number, c: number) {
    const [pa, pb, pc] = [a, b, c].map((i) => this.at(this.position, i)) as [V3, V3, V3];
    const f = cross(add(pb, pa, -1), add(pc, pa, -1));
    if (Math.hypot(...f) < 1e-12) return; // collapsed where a grid closes to a point
    const n = add(add(this.at(this.normal, a), this.at(this.normal, b)), this.at(this.normal, c));
    if (dot(f, n) >= 0) this.index.push(a, b, c);
    else this.index.push(a, c, b);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.index);
    return g;
  }
}

interface Rim {
  /** Outward normal of the flat face and direction of its edge, away from the corner. */
  n: V2;
  a: V2;
  /** Center of the rolling ball at angle t around the rim. */
  center(t: number): V3;
  /** Point and normal on the fillet: f = 0 touches the flat face, f = 1 touches the ball. */
  fillet(t: number, f: number): { p: V3; n: V3 };
  radius: number;
  /** How far the fillet sinks below the flat face at f. */
  sink(f: number): number;
  offset: number;
}

function rim(corner: V2, ray: number, outward: 1 | -1): Rim {
  const a = dir(ray);
  const n = dir(ray + 90 * outward);
  const offset = dot2(n, corner);
  const inner = offset - EDGE;
  const radius = Math.sqrt((1 - EDGE) ** 2 - inner ** 2);
  const n3: V3 = [n[0], n[1], 0];
  const opening = Math.acos(inner / (1 - EDGE));
  const center = (t: number): V3 => [
    inner * n[0] + radius * Math.cos(t) * a[0],
    inner * n[1] + radius * Math.cos(t) * a[1],
    radius * Math.sin(t),
  ];
  return {
    n,
    a,
    offset,
    radius,
    center,
    sink: (f) => EDGE * (Math.cos(f * opening) - 1),
    fillet(t, f) {
      const c = center(t);
      const nn = slerp(n3, unit(c), f);
      return { p: add(c, nn, EDGE), n: nn };
    },
  };
}

const RIM_STEPS = 5;

/** The flat face behind a rim: strips between the rim's front half and its mirror image at the back. */
function flatFace(s: Surface, r: Rim, end: number, steps: number) {
  const n: V3 = [r.n[0], r.n[1], 0];
  s.grid(Math.ceil(steps / 2), 1, (u, v) => {
    const t = end * (1 - u);
    const along = r.radius * Math.cos(t);
    return {
      p: [
        r.offset * r.n[0] + along * r.a[0],
        r.offset * r.n[1] + along * r.a[1],
        r.radius * Math.sin(t) * (1 - 2 * v),
      ],
      n,
    };
  });
}

/** Flat faces and fillets of the small part, whose corner points outward. */
function innerCut(steps: number): Surface {
  const s = new Surface();
  const { corner, rays } = INNER;
  const rims = [rim(corner, rays[0], 1), rim(corner, rays[1], -1)] as const;
  const c2 = meet(rims[0].n, rims[0].offset - EDGE, rims[1].n, rims[1].offset - EDGE);
  const depth = Math.sqrt((1 - EDGE) ** 2 - dot2(c2, c2));
  for (const r of rims) {
    const end = Math.acos(dot2(r.a, c2) / r.radius);
    s.grid(steps, RIM_STEPS, (u, f) => r.fillet(end * (1 - 2 * u), f));
    flatFace(s, r, end, steps);
  }
  const [n1, n2] = rims.map((r): V3 => [r.n[0], r.n[1], 0]) as [V3, V3];
  // The outward edge between the two faces, and the ball at each of its ends
  s.grid(1, RIM_STEPS, (u, f) => {
    const n = slerp(n1, n2, f);
    return { p: add([c2[0], c2[1], depth * (1 - 2 * u)], n, EDGE), n };
  });
  for (const side of [1, -1]) {
    const c: V3 = [c2[0], c2[1], depth * side];
    s.grid(RIM_STEPS, RIM_STEPS, (u, f) => {
      const n = slerp(slerp(n1, n2, f), unit(c), u);
      return { p: add(c, n, EDGE), n };
    });
  }
  return s;
}

/** Flat faces and fillets of the large part, whose corner points inward: the fillets meet in a miter. */
function outerCut(steps: number): Surface {
  const s = new Surface();
  const { corner, rays } = OUTER;
  const rims = [rim(corner, rays[0], -1), rim(corner, rays[1], 1)] as const;
  const joints = Array.from({ length: RIM_STEPS + 1 }, (_, i) => {
    const f = i / RIM_STEPS;
    const xy = meet(
      rims[0].n,
      rims[0].offset + rims[0].sink(f),
      rims[1].n,
      rims[1].offset + rims[1].sink(f),
    );
    // Angle at which each fillet reaches the miter
    const ends = rims.map((r) => {
      const want = dot2(r.a, xy);
      let [lo, hi] = [0, Math.PI];
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        const p = r.fillet(mid, f).p;
        if (r.a[0] * p[0] + r.a[1] * p[1] > want) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    }) as [number, number];
    const z = (rims[0].fillet(ends[0], f).p[2] + rims[1].fillet(ends[1], f).p[2]) / 2;
    return { xy, ends, z };
  });
  rims.forEach((r, k) => {
    s.grid(steps, RIM_STEPS, (u, f) => {
      const j = joints[Math.round(f * RIM_STEPS)]!;
      const at = r.fillet(j.ends[k]! * (1 - 2 * u), f);
      if (u === 0 || u === 1) at.p = [j.xy[0], j.xy[1], j.z * (u === 0 ? 1 : -1)];
      return at;
    });
    flatFace(s, r, joints[0]!.ends[k]!, steps);
  });
  return s;
}

/** Where the fillets touch the ball: the edge of the shell, from the front corner to the back one. */
function shellEdges(ch: Channel, outward: [1 | -1, 1 | -1]) {
  const rims = [rim(ch.corner, ch.rays[0], outward[0]), rim(ch.corner, ch.rays[1], outward[1])];
  const level = rims.map((r) => (r!.offset - EDGE) / (1 - EDGE)) as [number, number];
  const xy = meet(rims[0]!.n, level[0], rims[1]!.n, level[1]);
  return {
    corner: xy,
    edges: rims.map((r, k) => {
      const radius = Math.sqrt(1 - level[k]! ** 2);
      const end = Math.acos(dot2(r!.a, xy) / radius);
      return (u: number): V3 => {
        const t = end * (1 - 2 * u);
        return [
          level[k]! * r!.n[0] + radius * Math.cos(t) * r!.a[0],
          level[k]! * r!.n[1] + radius * Math.cos(t) * r!.a[1],
          radius * Math.sin(t),
        ];
      };
    }) as [(u: number) => V3, (u: number) => V3],
  };
}

function innerShell(rows: number, cols: number): Surface {
  const s = new Surface();
  const { edges } = shellEdges(INNER, [1, -1]);
  s.grid(rows, cols, (u, v) => {
    const p = unit(slerp(edges[0](u), edges[1](u), v));
    return { p, n: p };
  });
  return s;
}

/** Circle on the unit ball from a through m to b. */
function arcThrough(a: V3, m: V3, b: V3): (v: number) => V3 {
  const normal = cross(add(m, a, -1), add(b, a, -1));
  if (Math.hypot(...normal) < 1e-9) return () => a;
  const axis = unit(normal);
  const center = scale(axis, dot(axis, a));
  const e1 = add(a, center, -1);
  const radius = Math.hypot(...e1);
  const x = scale(e1, 1 / radius);
  const y = cross(axis, x);
  const angle = (p: V3) => {
    const q = add(p, center, -1);
    const t = Math.atan2(dot(q, y), dot(q, x));
    return t < 0 ? t + 2 * Math.PI : t;
  };
  const end = angle(b);
  const sweep = angle(m) < end ? end : end - 2 * Math.PI;
  return (v) =>
    unit(add(add(center, x, radius * Math.cos(sweep * v)), y, radius * Math.sin(sweep * v)));
}

function outerShell(rows: number, cols: number): Surface {
  const s = new Surface();
  const { corner, edges } = shellEdges(OUTER, [-1, 1]);
  const reach = Math.hypot(...corner);
  const [cx, cy] = [corner[0] / reach, corner[1] / reach];
  const start = Math.acos(reach);
  const arcs = Array.from({ length: rows + 1 }, (_, r) => {
    const u = r / rows;
    const t = start * (1 - 2 * u);
    return arcThrough(edges[0](u), [Math.cos(t) * cx, Math.cos(t) * cy, Math.sin(t)], edges[1](u));
  });
  s.grid(rows, cols, (u, v) => {
    const p = arcs[Math.round(u * rows)]!(v);
    return { p, n: p };
  });
  return s;
}

export interface VoxigonGeometry {
  largeShell: BufferGeometry;
  largeCut: BufferGeometry;
  smallShell: BufferGeometry;
  smallCut: BufferGeometry;
}

/** Direction the small part travels when the solid opens. */
export const VOXIGON_OPEN: V3 = [0.6, -0.45, 0.4];

/** detail 1 is about 14,000 triangles; 0.6 is enough for a small object on a phone. */
export function voxigonGeometry(detail = 1): VoxigonGeometry {
  // Even counts: the flat faces reuse every rim point of the front half
  const n = (k: number) => Math.max(8, 2 * Math.round((k * detail) / 2));
  return {
    largeShell: outerShell(n(56), n(72)).build(),
    largeCut: outerCut(n(56)).build(),
    smallShell: innerShell(n(56), n(36)).build(),
    smallCut: innerCut(n(56)).build(),
  };
}
