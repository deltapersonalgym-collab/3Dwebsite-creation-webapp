/** Geometry helpers for the catalog: exact normals on rounded edges, clean shading on large flats. */
import {
  BufferAttribute,
  BufferGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  type ExtrudeGeometryOptions,
} from 'three';

export interface ProfilePoint {
  r: number;
  y: number;
  /** Corner rounding at this point. 0 keeps a hard edge. */
  round?: number;
}

const ARC_STEPS = 6;

/**
 * Turns a profile around the Y axis. The profile runs from bottom to top on the right side; every
 * rounded corner gets exact arc normals, so flats next to it stay flat in reflections.
 */
export function revolve(profile: ProfilePoint[], segments = 64): BufferGeometry {
  const pts: { r: number; y: number; nr: number; ny: number }[] = [];
  const outward = (a: Vector2, b: Vector2) => {
    const d = b.clone().sub(a).normalize();
    return new Vector2(d.y, -d.x);
  };
  const v = profile.map((p) => new Vector2(p.r, p.y));
  for (let i = 0; i < v.length; i++) {
    const prev = i > 0 ? outward(v[i - 1]!, v[i]!) : null;
    const next = i < v.length - 1 ? outward(v[i]!, v[i + 1]!) : null;
    const round = profile[i]!.round ?? 0;
    if (!prev || !next || round === 0) {
      if (prev) pts.push({ r: v[i]!.x, y: v[i]!.y, nr: prev.x, ny: prev.y });
      if (next) pts.push({ r: v[i]!.x, y: v[i]!.y, nr: next.x, ny: next.y });
      continue;
    }
    const turn = Math.atan2(prev.x * next.y - prev.y * next.x, prev.dot(next));
    if (Math.abs(turn) < 1e-4) {
      pts.push({ r: v[i]!.x, y: v[i]!.y, nr: prev.x, ny: prev.y });
      continue;
    }
    // Center of the rounding circle: on the inside of the corner (outside of it for concave turns)
    const side = Math.sign(turn);
    const reach = round / Math.cos(turn / 2);
    const mid = prev.clone().add(next).normalize();
    const c = v[i]!.clone().addScaledVector(mid, -side * reach);
    const from = Math.atan2(prev.y, prev.x);
    for (let k = 0; k <= ARC_STEPS; k++) {
      const a = from + (turn * k) / ARC_STEPS;
      const n = new Vector2(Math.cos(a), Math.sin(a));
      pts.push({
        r: Math.max(0, c.x + n.x * round * side),
        y: c.y + n.y * round * side,
        nr: n.x,
        ny: n.y,
      });
    }
  }
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let length = 0;
  const along = pts.map((p, i) => {
    if (i) length += Math.hypot(p.r - pts[i - 1]!.r, p.y - pts[i - 1]!.y);
    return length;
  });
  for (let s = 0; s <= segments; s++) {
    const t = (s / segments) * Math.PI * 2;
    const [sin, cos] = [Math.sin(t), Math.cos(t)];
    pts.forEach((p, i) => {
      position.push(p.r * sin, p.y, p.r * cos);
      normal.push(p.nr * sin, p.ny, p.nr * cos);
      uv.push(s / segments, along[i]! / (length || 1));
    });
  }
  const w = pts.length;
  for (let s = 0; s < segments; s++)
    for (let i = 0; i < w - 1; i++) {
      if (along[i + 1]! - along[i]! < 1e-7) continue; // both sides of a hard edge
      const [a, b, c, d] = [s * w + i, (s + 1) * w + i, s * w + i + 1, (s + 1) * w + i + 1];
      if (pts[i]!.r > 1e-6) index.push(a, b, d);
      if (pts[i + 1]!.r > 1e-6) index.push(a, d, c);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/** Rectangle with round corners, centered on the origin. */
export function roundedRect(w: number, h: number, r: number): Shape {
  const s = new Shape();
  const [x, y] = [-w / 2, -h / 2];
  const k = Math.min(r, w / 2, h / 2);
  s.moveTo(x + k, y);
  s.lineTo(x + w - k, y);
  s.absarc(x + w - k, y + k, k, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - k);
  s.absarc(x + w - k, y + h - k, k, 0, Math.PI / 2, false);
  s.lineTo(x + k, y + h);
  s.absarc(x + k, y + h - k, k, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + k);
  s.absarc(x + k, y + k, k, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Closed outline through the points with every corner rounded. */
export function roundedOutline(points: [number, number][], round: number): Shape {
  const s = new Shape();
  const n = points.length;
  const v = points.map(([x, y]) => new Vector2(x, y));
  for (let i = 0; i < n; i++) {
    const p = v[i]!;
    const a = v[(i + n - 1) % n]!;
    const b = v[(i + 1) % n]!;
    const k = Math.min(round, p.distanceTo(a) * 0.45, p.distanceTo(b) * 0.45);
    const from = p.clone().add(a.clone().sub(p).setLength(k));
    const to = p.clone().add(b.clone().sub(p).setLength(k));
    if (i === 0) s.moveTo(from.x, from.y);
    else s.lineTo(from.x, from.y);
    s.quadraticCurveTo(p.x, p.y, to.x, to.y);
  }
  s.closePath();
  return s;
}

/**
 * Normals weighted by triangle area within a crease angle. Large flats keep their own normal right up
 * to a bevel; plain vertex averaging would tilt them and smear reflections across the whole face.
 */
export function weightedNormals(source: BufferGeometry, creaseDeg = 40): BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source;
  const pos = g.getAttribute('position') as BufferAttribute;
  const count = pos.count / 3;
  const crease = Math.cos((creaseDeg * Math.PI) / 180);
  const faces: Vector3[] = [];
  const areas: number[] = [];
  const at = new Map<string, number[]>();
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  const key = (v: Vector3) =>
    `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
  const keys: string[] = [];
  for (let f = 0; f < count; f++) {
    a.fromBufferAttribute(pos, f * 3);
    b.fromBufferAttribute(pos, f * 3 + 1);
    c.fromBufferAttribute(pos, f * 3 + 2);
    for (const v of [a, b, c]) {
      const k = key(v);
      keys.push(k);
      const list = at.get(k);
      if (list) list.push(f);
      else at.set(k, [f]);
    }
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const area = n.length();
    areas.push(area);
    faces.push(area > 0 ? n.divideScalar(area) : n);
  }
  const normal = new Float32Array(pos.count * 3);
  const sum = new Vector3();
  for (let f = 0; f < count; f++)
    for (let k = 0; k < 3; k++) {
      sum.set(0, 0, 0);
      for (const o of at.get(keys[f * 3 + k]!)!)
        if (faces[o]!.dot(faces[f]!) >= crease) sum.addScaledVector(faces[o]!, areas[o]!);
      sum.normalize();
      normal.set([sum.x, sum.y, sum.z], (f * 3 + k) * 3);
    }
  g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  return g;
}

/** Averages the normals of points that share a position, for surfaces that meet themselves. */
export function closeSeams(g: BufferGeometry): BufferGeometry {
  const pos = g.getAttribute('position') as BufferAttribute;
  const normal = g.getAttribute('normal') as BufferAttribute;
  const sums = new Map<string, Vector3>();
  const key = (i: number) =>
    `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  const n = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(normal, i);
    const k = key(i);
    const sum = sums.get(k);
    if (sum) sum.add(n);
    else sums.set(k, n.clone());
  }
  sums.forEach((v) => v.normalize());
  for (let i = 0; i < pos.count; i++) {
    const v = sums.get(key(i))!;
    normal.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** Extrudes a flat outline along Z, centered, with rounded edges. */
export function extrude(
  shape: Shape,
  depth: number,
  bevel: number,
  options: Partial<ExtrudeGeometryOptions> = {},
): BufferGeometry {
  const g = new ExtrudeGeometry(shape, {
    depth: Math.max(1e-4, depth - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 4,
    curveSegments: 20,
    ...options,
  });
  g.translate(0, 0, -(depth - bevel * 2) / 2);
  return weightedNormals(g);
}

/** Flat sheet with round corners and UVs from 0 to 1, for pictures. */
export function sheet(w: number, h: number, r: number): BufferGeometry {
  const g = new ShapeGeometry(roundedRect(w, h, r), 12);
  const pos = g.getAttribute('position') as BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / w + 0.5;
    uv[i * 2 + 1] = pos.getY(i) / h + 0.5;
  }
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

/**
 * Surface of a function of two parameters, with smooth normals taken from the function itself.
 * It faces the direction of (step in u) x (step in v); `flip` turns it around.
 */
export function surface(
  rows: number,
  cols: number,
  at: (u: number, v: number, out: Vector3) => void,
  flip = false,
): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const [p, pu, pv] = [new Vector3(), new Vector3(), new Vector3()];
  const e = 1e-3;
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= cols; c++) {
      const [u, v] = [r / rows, c / cols];
      at(u, v, p);
      at(u + e, v, pu);
      at(u, v + e, pv);
      const n = pu.sub(p).cross(pv.sub(p)).normalize();
      if (flip) n.negate();
      position.push(p.x, p.y, p.z);
      normal.push(n.x, n.y, n.z);
      uv.push(v, u);
    }
  const w = cols + 1;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [a, b, d, f] = [r * w + c, r * w + c + 1, (r + 1) * w + c, (r + 1) * w + c + 1];
      if (flip) index.push(a, f, d, a, b, f);
      else index.push(a, d, f, a, f, b);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/**
 * Inflates an outline into a cushion: thickest at the center, round at the edge. The outline must be
 * visible from the center in every direction (star, heart).
 */
export function cushion(outline: Shape, center: [number, number], half: number, around = 240) {
  const edge = outline.getSpacedPoints(around);
  const rings = 40;
  const power = 2 / 2.7;
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = (i / rings) * Math.PI;
    const out = Math.pow(Math.sin(t), power);
    const z = Math.sign(Math.cos(t)) * Math.pow(Math.abs(Math.cos(t)), power) * half;
    for (let k = 0; k < around; k++) {
      const p = edge[k]!;
      position.push(center[0] + (p.x - center[0]) * out, center[1] + (p.y - center[1]) * out, z);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < around; k++) {
      const n = (k + 1) % around;
      const [a, b, c, d] = [
        i * around + k,
        i * around + n,
        (i + 1) * around + k,
        (i + 1) * around + n,
      ];
      if (i > 0) index.push(a, d, b);
      if (i < rings - 1) index.push(a, c, d);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return closeSeams(g);
}
