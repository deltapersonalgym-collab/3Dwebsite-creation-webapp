/**
 * 試験用の GLB を組み立てる（外部ツールなし）。形状と色が異なる2種類を作れ、
 * 回転アニメーション（クリップ名 spin）を付けられる。単体試験と E2E の両方で使う。
 */
export interface TestGlbOptions {
  shape?: 'box' | 'pyramid' | 'torus';
  /** torus の分割数（管の周・輪の周）。性能の計測で実際の製品モデルに近い頂点数・容量にする */
  segments?: [number, number];
  /** 0〜1 の RGB */
  color?: [number, number, number];
  animation?: boolean;
  /** 試験用：外部ファイルを参照する（拒否されることの確認） */
  externalImage?: boolean;
  /** 試験用：未対応の必須拡張 */
  requiredExtension?: string;
}

function boxGeometry() {
  const p: number[] = [];
  const n: number[] = [];
  const idx: number[] = [];
  const faces: [number[], number[], number[]][] = [
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    [
      [-1, 0, 0],
      [0, 1, 0],
      [0, 0, -1],
    ],
    [
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ],
    [
      [0, -1, 0],
      [0, 0, -1],
      [1, 0, 0],
    ],
    [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, -1],
      [-1, 0, 0],
      [0, 1, 0],
    ],
  ];
  for (const [normal, u, v] of faces) {
    const base = p.length / 3;
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      for (let k = 0; k < 3; k++) p.push((normal[k]! + a * u[k]! + b * v[k]!) * 0.5);
      n.push(...normal);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { p, n, idx };
}

function pyramidGeometry() {
  const apex = [0, 0.8, 0];
  const base = [
    [-0.5, -0.4, -0.5],
    [0.5, -0.4, -0.5],
    [0.5, -0.4, 0.5],
    [-0.5, -0.4, 0.5],
  ];
  const p: number[] = [];
  const n: number[] = [];
  const idx: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => {
    const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
    const v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
    const nx = u[1]! * v[2]! - u[2]! * v[1]!;
    const ny = u[2]! * v[0]! - u[0]! * v[2]!;
    const nz = u[0]! * v[1]! - u[1]! * v[0]!;
    const len = Math.hypot(nx, ny, nz) || 1;
    const start = p.length / 3;
    for (const q of [a, b, c]) {
      p.push(...q);
      n.push(nx / len, ny / len, nz / len);
    }
    idx.push(start, start + 1, start + 2);
  };
  for (let i = 0; i < 4; i++) tri(base[i]!, apex, base[(i + 1) % 4]!);
  tri(base[0]!, base[1]!, base[2]!);
  tri(base[0]!, base[2]!, base[3]!);
  return { p, n, idx };
}

/** 輪（リング照明の形）。分割を細かくすると頂点数・容量が増える（[96, 384] で約3.7万頂点・約1.3MB） */
function torusGeometry([tube, ring]: [number, number]) {
  const p: number[] = [];
  const n: number[] = [];
  const idx: number[] = [];
  const R = 0.8;
  const r = 0.15;
  for (let j = 0; j <= ring; j++) {
    const u = (j / ring) * Math.PI * 2;
    for (let i = 0; i <= tube; i++) {
      const v = (i / tube) * Math.PI * 2;
      const cx = Math.cos(u);
      const cz = Math.sin(u);
      n.push(Math.cos(v) * cx, Math.sin(v), Math.cos(v) * cz);
      p.push((R + r * Math.cos(v)) * cx, r * Math.sin(v), (R + r * Math.cos(v)) * cz);
    }
  }
  for (let j = 0; j < ring; j++)
    for (let i = 0; i < tube; i++) {
      const a = j * (tube + 1) + i;
      const b = a + tube + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  return { p, n, idx };
}

const pad4 = (b: Buffer, fill: number) =>
  b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]);

export function buildTestGlb(opts: TestGlbOptions = {}): Buffer {
  const { p, n, idx } =
    opts.shape === 'pyramid'
      ? pyramidGeometry()
      : opts.shape === 'torus'
        ? torusGeometry(opts.segments ?? [24, 64])
        : boxGeometry();
  // 頂点が 65,536 個以上なら 32bit の添字にする
  const wide = p.length / 3 > 0xffff;
  const views: Buffer[] = [];
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  let offset = 0;
  const addView = (data: Buffer, target?: number) => {
    const padded = pad4(data, 0);
    bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: data.length,
      ...(target ? { target } : {}),
    });
    views.push(padded);
    offset += padded.length;
    return bufferViews.length - 1;
  };
  const f32 = (a: number[]) => Buffer.from(new Float32Array(a).buffer);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  p.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3]!, v);
    max[i % 3] = Math.max(max[i % 3]!, v);
  });
  accessors.push({
    bufferView: addView(f32(p), 34962),
    componentType: 5126,
    count: p.length / 3,
    type: 'VEC3',
    min,
    max,
  });
  accessors.push({
    bufferView: addView(f32(n), 34962),
    componentType: 5126,
    count: n.length / 3,
    type: 'VEC3',
  });
  accessors.push({
    bufferView: addView(
      Buffer.from((wide ? new Uint32Array(idx) : new Uint16Array(idx)).buffer),
      34963,
    ),
    componentType: wide ? 5125 : 5123,
    count: idx.length,
    type: 'SCALAR',
  });

  const gltf: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'mirai-cms test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'product' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorFactor: [...(opts.color ?? [0.85, 0.55, 0.2]), 1],
          metallicFactor: 0.1,
          roughnessFactor: 0.6,
        },
      },
    ],
    accessors,
    bufferViews,
  };
  if (opts.animation) {
    const times = [0, 1, 2];
    // Y軸まわりに 0°・180°・360° の四元数 [x, y, z, w]
    const rotations = [0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, -1];
    accessors.push({
      bufferView: addView(f32(times)),
      componentType: 5126,
      count: 3,
      type: 'SCALAR',
      min: [0],
      max: [2],
    });
    accessors.push({
      bufferView: addView(f32(rotations)),
      componentType: 5126,
      count: 3,
      type: 'VEC4',
    });
    gltf.animations = [
      {
        name: 'spin',
        samplers: [
          { input: accessors.length - 2, output: accessors.length - 1, interpolation: 'LINEAR' },
        ],
        channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }],
      },
    ];
  }
  if (opts.externalImage) gltf.images = [{ uri: 'https://example.com/texture.png' }];
  if (opts.requiredExtension) {
    gltf.extensionsUsed = [opts.requiredExtension];
    gltf.extensionsRequired = [opts.requiredExtension];
  }
  const bin = Buffer.concat(views);
  gltf.buffers = [{ byteLength: bin.length }];
  const json = pad4(Buffer.from(JSON.stringify(gltf)), 0x20);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(json.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, json, binHeader, bin]);
}
