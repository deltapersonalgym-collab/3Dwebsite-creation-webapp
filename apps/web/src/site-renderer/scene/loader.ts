/** Loads models and pictures once per URL, however many objects use them. */
import {
  SRGBColorSpace,
  TextureLoader,
  type AnimationClip,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { EarlyModels } from './ahead';
import type { ModelFiles } from './model-files';

export interface LoadedModel {
  root: Object3D;
  clips: AnimationClip[];
}

export class AssetLoader {
  private files: Promise<ModelFiles> | null = null;
  private readonly textures = new TextureLoader();
  private readonly models = new Map<string, Promise<LoadedModel>>();
  private readonly pictures = new Map<string, Promise<Texture>>();
  private gone = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly early?: EarlyModels,
  ) {}

  /** What reads model files weighs more than the engine, and most scenes have none. */
  private reader(): Promise<ModelFiles> {
    if (!this.files) {
      this.files = import('./model-files').then((m) => new m.ModelFiles(this.renderer));
      this.files.catch(() => (this.files = null)); // a later attempt may succeed
    }
    return this.files;
  }

  async model(url: string): Promise<LoadedModel> {
    const files = await this.reader();
    // Nobody would free it any more
    if (this.gone) throw new Error('The 3D is gone');
    let loading = this.models.get(url);
    if (!loading) {
      loading = files.load(url, this.early?.get(url));
      this.early?.delete(url);
      loading.catch(() => this.models.delete(url)); // a later attempt may succeed
      this.models.set(url, loading);
    }
    const { root, clips } = await loading;
    // Skinned meshes need their own bones; geometry and textures stay shared
    return { root: files.copy(root), clips };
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
    this.gone = true;
    this.models.forEach((m) => void m.then((v) => disposeTree(v.root, true)).catch(() => {}));
    this.pictures.forEach((p) => void p.then((t) => t.dispose()).catch(() => {}));
    this.models.clear();
    this.pictures.clear();
    this.early?.clear();
    void this.files?.then((f) => f.dispose()).catch(() => {});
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
