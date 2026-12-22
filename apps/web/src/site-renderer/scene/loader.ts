/** Loads models and pictures once per URL, however many objects use them. */
import {
  SRGBColorSpace,
  TextureLoader,
  type AnimationClip,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface LoadedModel {
  root: Object3D;
  clips: AnimationClip[];
}

export class AssetLoader {
  private readonly draco: DRACOLoader;
  private readonly ktx2: KTX2Loader;
  private readonly gltf: GLTFLoader;
  private readonly textures = new TextureLoader();
  private readonly models = new Map<string, Promise<LoadedModel>>();
  private readonly pictures = new Map<string, Promise<Texture>>();

  constructor(renderer: WebGLRenderer) {
    // A published page names its own decoders through <html data-mirai-vendor>, so it keeps the
    // three.js version it was published with after the app moves on.
    const vendor = document.documentElement.dataset.miraiVendor ?? '/vendor/three/';
    this.draco = new DRACOLoader().setDecoderPath(`${vendor}draco/`);
    this.ktx2 = new KTX2Loader().setTranscoderPath(`${vendor}basis/`).detectSupport(renderer);
    this.gltf = new GLTFLoader()
      .setDRACOLoader(this.draco)
      .setKTX2Loader(this.ktx2)
      .setMeshoptDecoder(MeshoptDecoder);
  }

  async model(url: string): Promise<LoadedModel> {
    let loading = this.models.get(url);
    if (!loading) {
      loading = this.gltf
        .loadAsync(url)
        .then((g) => ({ root: g.scene as Object3D, clips: g.animations }));
      loading.catch(() => this.models.delete(url)); // a later attempt may succeed
      this.models.set(url, loading);
    }
    const { root, clips } = await loading;
    // Skinned meshes need their own bones; geometry and textures stay shared
    return { root: clone(root), clips };
  }

  picture(url: string): Promise<Texture> {
    let loading = this.pictures.get(url);
    if (!loading) {
      loading = this.textures.loadAsync(url).then((t) => {
        t.colorSpace = SRGBColorSpace;
        t.anisotropy = 8;
        return t;
      });
      loading.catch(() => this.pictures.delete(url));
      this.pictures.set(url, loading);
    }
    return loading;
  }

  dispose() {
    this.models.forEach((m) => void m.then((v) => disposeTree(v.root, true)).catch(() => {}));
    this.pictures.forEach((p) => void p.then((t) => t.dispose()).catch(() => {}));
    this.models.clear();
    this.pictures.clear();
    this.draco.dispose();
    this.ktx2.dispose();
  }
}

/** Frees geometry and materials; `textures` too when the tree owns them. */
export function disposeTree(root: Object3D, textures = false) {
  root.traverse((o) => {
    const mesh = o as Object3D & {
      isMesh?: boolean;
      geometry?: { dispose(): void };
      material?: unknown;
    };
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list as ({ dispose(): void } & Record<string, unknown>)[]) {
      if (textures)
        for (const v of Object.values(m))
          if (v && typeof v === 'object' && (v as { isTexture?: boolean }).isTexture)
            (v as Texture).dispose();
      m.dispose();
    }
  });
}
