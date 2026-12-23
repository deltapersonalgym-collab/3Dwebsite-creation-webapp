import { FileRefused, type GlbProblem } from './refused';

/** GLB の検査結果。素材の詳細として保存し、管理画面で容量・アニメーションの目安を示す。 */
export interface GlbInfo {
  meshes: number;
  triangles: number;
  animations: string[];
  extensionsUsed: string[];
}

/** 描画側（three.js の GLTFLoader と同梱デコーダー）が扱える必須拡張 */
const SUPPORTED_REQUIRED = new Set([
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_mesh_quantization',
  'KHR_texture_basisu',
  'KHR_texture_transform',
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_materials_transmission',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_clearcoat',
  'KHR_materials_sheen',
  'KHR_materials_volume',
  'EXT_texture_webp',
]);

/** Names are shown in the asset list and saved with the asset, so their number and length are limited */
const MAX_NAMES = 200;
const MAX_NAME_LENGTH = 200;
const names = (list: unknown[]) =>
  list.slice(0, MAX_NAMES).filter((n): n is string => typeof n === 'string');

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

interface Gltf {
  asset?: { version?: string };
  buffers?: {
    uri?: string;
    byteLength?: number;
    extensions?: { EXT_meshopt_compression?: { fallback?: boolean } };
  }[];
  images?: { uri?: string }[];
  meshes?: {
    primitives?: { indices?: number; attributes?: { POSITION?: number }; mode?: number }[];
  }[];
  accessors?: { count?: number }[];
  animations?: { name?: string }[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

/**
 * GLB（glTF 2.0 バイナリ）を検査する。外部ファイル参照（別URLのテクスチャ等）は配信時に解決できず、
 * 意図しない外部への読み込みにもなるため拒否する。対応していない必須拡張も拒否する。
 */
export function inspectGlb(file: Uint8Array): GlbInfo {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const uint32 = (at: number) => view.getUint32(at, true);
  if (file.length < 20 || uint32(0) !== 0x46546c67) throw refused('format');
  if (uint32(4) !== 2) throw refused('version');
  if (uint32(8) !== file.length) throw refused('cut');
  const jsonLength = uint32(12);
  if (uint32(16) !== JSON_CHUNK || 20 + jsonLength > file.length) throw refused('broken');
  const binStart = 20 + jsonLength;
  const hasBin = binStart + 8 <= file.length && uint32(binStart + 4) === BIN_CHUNK;
  try {
    return inspectGltf(
      JSON.parse(new TextDecoder().decode(file.subarray(20, binStart))) as Gltf,
      hasBin,
    );
  } catch (err) {
    if (err instanceof FileRefused) throw err;
    // Not JSON, or JSON whose values do not have the types glTF defines (a list that is a number, for example)
    throw refused('broken');
  }
}

const refused = (why: GlbProblem, params?: Record<string, string>) =>
  new FileRefused(`file_glb_${why}`, params);

function inspectGltf(gltf: Gltf, hasBin: boolean): GlbInfo {
  if (!gltf.asset?.version?.startsWith('2.')) throw refused('version');
  for (const [i, b] of (gltf.buffers ?? []).entries()) {
    if (b.uri !== undefined && !b.uri.startsWith('data:')) throw refused('external');
    // Meshopt のツール（gltfpack・glTF Transform）は、圧縮前のデータの置き場所として中身のないバッファーを書く
    if (b.uri === undefined && b.extensions?.EXT_meshopt_compression?.fallback === true) continue;
    if (b.uri === undefined && (i !== 0 || !hasBin)) throw refused('broken');
  }
  for (const img of gltf.images ?? []) {
    if (img.uri !== undefined && !img.uri.startsWith('data:')) throw refused('image');
  }
  const unsupported = (gltf.extensionsRequired ?? []).filter((e) => !SUPPORTED_REQUIRED.has(e));
  if (unsupported.length) throw refused('extension', { names: unsupported.join(', ') });

  let triangles = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if ((prim.mode ?? 4) !== 4) continue;
      const idx = prim.indices ?? prim.attributes?.POSITION;
      const count = idx !== undefined ? (gltf.accessors?.[idx]?.count ?? 0) : 0;
      triangles += Math.floor(count / 3);
    }
  }
  return {
    meshes: gltf.meshes?.length ?? 0,
    triangles,
    animations: (gltf.animations ?? [])
      .slice(0, MAX_NAMES)
      .map((a, i) =>
        typeof a.name === 'string' && a.name
          ? a.name.slice(0, MAX_NAME_LENGTH)
          : `アニメーション${i + 1}`,
      ),
    extensionsUsed: names(gltf.extensionsUsed ?? []).map((n) => n.slice(0, MAX_NAME_LENGTH)),
  };
}
