/**
 * Makes e2e/fixtures/models/compressed.glb: one model that needs all three decoders of the viewer.
 *
 *   torus  KHR_draco_mesh_compression, base colour texture KTX2 (ETC1S)
 *   box    EXT_meshopt_compression with a fallback buffer, base colour texture KTX2 (UASTC)
 *
 * The result is committed, because the encoders are not dependencies of the product. To make it again, in an empty
 * directory outside the repository:
 *
 *   npm i --ignore-scripts draco3d@1.5.9 meshoptimizer@1.3.0 ktx2-encoder@0.6.0
 *   cp <repository>/apps/web/scripts/make-compressed-glb.mjs . && node make-compressed-glb.mjs compressed.glb
 */
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import draco3d from 'draco3d';
import { encodeToKTX2 } from 'ktx2-encoder';
import { MeshoptEncoder } from 'meshoptimizer';

function torus(tube, ring, R = 0.8, r = 0.18) {
  const p = [];
  const n = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= ring; j++)
    for (let i = 0; i <= tube; i++) {
      const u = (j / ring) * Math.PI * 2;
      const v = (i / tube) * Math.PI * 2;
      n.push(Math.cos(v) * Math.cos(u), Math.sin(v), Math.cos(v) * Math.sin(u));
      p.push(
        (R + r * Math.cos(v)) * Math.cos(u),
        r * Math.sin(v),
        (R + r * Math.cos(v)) * Math.sin(u),
      );
      uv.push((j / ring) * 4, i / tube);
    }
  for (let j = 0; j < ring; j++)
    for (let i = 0; i < tube; i++) {
      const a = j * (tube + 1) + i;
      const b = a + tube + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  return { p, n, uv, idx };
}

function box(s = 0.3) {
  const p = [];
  const n = [];
  const uv = [];
  const idx = [];
  for (const [nx, u, v] of [
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    [
      [-1, 0, 0],
      [0, 0, 1],
      [0, 1, 0],
    ],
    [
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
    [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, -1],
      [0, 1, 0],
      [1, 0, 0],
    ],
  ]) {
    const base = p.length / 3;
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      for (let k = 0; k < 3; k++) p.push((nx[k] + a * u[k] + b * v[k]) * s);
      n.push(...nx);
      uv.push((a + 1) / 2, (b + 1) / 2);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { p, n, uv, idx };
}

const checker = (a, b, size = 64) => {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      data.set([...(((x >> 3) + (y >> 3)) % 2 ? a : b), 255].flat(), (y * size + x) * 4);
  return { data, width: size, height: size };
};
const texture = (img, isUASTC) =>
  encodeToKTX2(new Uint8Array(1), { isUASTC, generateMipmap: true, imageDecoder: async () => img });

async function dracoMesh(g) {
  const m = await draco3d.createEncoderModule({});
  const encoder = new m.Encoder();
  const builder = new m.MeshBuilder();
  const mesh = new m.Mesh();
  const count = g.p.length / 3;
  builder.AddFacesToMesh(mesh, g.idx.length / 3, new Uint32Array(g.idx));
  const attributes = {
    POSITION: builder.AddFloatAttributeToMesh(mesh, m.POSITION, count, 3, new Float32Array(g.p)),
    NORMAL: builder.AddFloatAttributeToMesh(mesh, m.NORMAL, count, 3, new Float32Array(g.n)),
    TEXCOORD_0: builder.AddFloatAttributeToMesh(
      mesh,
      m.TEX_COORD,
      count,
      2,
      new Float32Array(g.uv),
    ),
  };
  encoder.SetSpeedOptions(5, 5);
  encoder.SetAttributeQuantization(m.POSITION, 12);
  encoder.SetAttributeQuantization(m.NORMAL, 8);
  encoder.SetAttributeQuantization(m.TEX_COORD, 10);
  encoder.SetEncodingMethod(m.MESH_SEQUENTIAL_ENCODING);
  const out = new m.DracoInt8Array();
  const length = encoder.EncodeMeshToDracoBuffer(mesh, out);
  if (length <= 0) throw new Error('draco');
  return {
    attributes,
    data: Buffer.from(Int8Array.from({ length }, (_, i) => out.GetValue(i)).buffer),
  };
}

const range = (values, size) => ({
  min: Array.from({ length: size }, (_, k) => Math.min(...values.filter((_, i) => i % size === k))),
  max: Array.from({ length: size }, (_, k) => Math.max(...values.filter((_, i) => i % size === k))),
});

await MeshoptEncoder.ready;
const chunks = [];
const bufferViews = [];
let length = 0;
const append = (data) => {
  const at = length;
  chunks.push(data, Buffer.alloc((4 - (data.length % 4)) % 4));
  length += Math.ceil(data.length / 4) * 4;
  return at;
};
const view = (data) =>
  bufferViews.push({ buffer: 0, byteOffset: append(data), byteLength: data.length }) - 1;

const ring = torus(10, 32);
const cube = box();
const draco = await dracoMesh(ring);
const dracoView = view(draco.data);

let fallbackLength = 0;
/** A view whose data exists only in compressed form; `buffer: 1` is the fallback buffer without data */
function meshoptView(typed, stride, mode, target) {
  const source = new Uint8Array(typed.buffer);
  const count = source.length / stride;
  const data = Buffer.from(MeshoptEncoder.encodeGltfBuffer(source, count, stride, mode));
  const byteOffset = append(data);
  bufferViews.push({
    buffer: 1,
    byteOffset: fallbackLength,
    byteLength: source.length,
    ...(mode === 'ATTRIBUTES' ? { byteStride: stride } : {}),
    target,
    extensions: {
      EXT_meshopt_compression: {
        buffer: 0,
        byteOffset,
        byteLength: data.length,
        byteStride: stride,
        count,
        mode,
      },
    },
  });
  fallbackLength += Math.ceil(source.length / 4) * 4;
  return bufferViews.length - 1;
}
const cubeViews = {
  POSITION: meshoptView(new Float32Array(cube.p), 12, 'ATTRIBUTES', 34962),
  NORMAL: meshoptView(new Float32Array(cube.n), 12, 'ATTRIBUTES', 34962),
  TEXCOORD_0: meshoptView(new Float32Array(cube.uv), 8, 'ATTRIBUTES', 34962),
  indices: meshoptView(new Uint16Array(cube.idx), 2, 'TRIANGLES', 34963),
};
const images = [
  {
    mimeType: 'image/ktx2',
    bufferView: view(Buffer.from(await texture(checker([220, 120, 40], [250, 230, 200]), false))),
  },
  {
    mimeType: 'image/ktx2',
    bufferView: view(Buffer.from(await texture(checker([40, 90, 200], [210, 225, 250]), true))),
  },
];

const vec = (type, values, size, extra) => ({
  componentType: 5126,
  count: values.length / size,
  type,
  ...extra,
});
const accessors = [
  // Data in the Draco view: no bufferView of their own
  vec('VEC3', ring.p, 3, range(ring.p, 3)),
  vec('VEC3', ring.n, 3),
  vec('VEC2', ring.uv, 2),
  { componentType: 5125, count: ring.idx.length, type: 'SCALAR' },
  vec('VEC3', cube.p, 3, { bufferView: cubeViews.POSITION, ...range(cube.p, 3) }),
  vec('VEC3', cube.n, 3, { bufferView: cubeViews.NORMAL }),
  vec('VEC2', cube.uv, 2, { bufferView: cubeViews.TEXCOORD_0 }),
  { bufferView: cubeViews.indices, componentType: 5123, count: cube.idx.length, type: 'SCALAR' },
];
const material = (index) => ({
  pbrMetallicRoughness: { baseColorTexture: { index }, metallicFactor: 0, roughnessFactor: 0.7 },
});
const required = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu'];
const gltf = {
  asset: { version: '2.0', generator: 'voxigon e2e fixture' },
  extensionsUsed: required,
  extensionsRequired: required,
  scene: 0,
  scenes: [{ nodes: [0, 1] }],
  nodes: [
    { mesh: 0, name: 'ring-draco' },
    { mesh: 1, name: 'box-meshopt' },
  ],
  meshes: [
    {
      primitives: [
        {
          attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
          indices: 3,
          material: 0,
          extensions: {
            KHR_draco_mesh_compression: { bufferView: dracoView, attributes: draco.attributes },
          },
        },
      ],
    },
    {
      primitives: [
        { attributes: { POSITION: 4, NORMAL: 5, TEXCOORD_0: 6 }, indices: 7, material: 1 },
      ],
    },
  ],
  materials: [material(0), material(1)],
  textures: [0, 1].map((source) => ({
    sampler: 0,
    extensions: { KHR_texture_basisu: { source } },
  })),
  samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
  images,
  accessors,
  bufferViews,
  buffers: [
    { byteLength: length },
    { byteLength: fallbackLength, extensions: { EXT_meshopt_compression: { fallback: true } } },
  ],
};
const json = Buffer.from(JSON.stringify(gltf));
const paddedJson = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const bin = Buffer.concat(chunks);
const u32 = (...values) => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeUInt32LE(v, i * 4));
  return b;
};
const glb = Buffer.concat([
  u32(0x46546c67, 2, 12 + 8 + paddedJson.length + 8 + bin.length),
  u32(paddedJson.length, 0x4e4f534a),
  paddedJson,
  u32(bin.length, 0x004e4942),
  bin,
]);
writeFileSync(process.argv[2] ?? 'compressed.glb', glb);
console.log(`${glb.length} bytes`);
