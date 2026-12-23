/** Reads GLB files with every compression they may use. Fetched by loader.ts when a scene has a model. */
import type { Object3D, WebGLRenderer } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { LoadedModel } from './loader';

export class ModelFiles {
  private readonly draco: DRACOLoader;
  private readonly ktx2: KTX2Loader;
  private readonly gltf: GLTFLoader;
  readonly copy = clone;

  constructor(renderer: WebGLRenderer) {
    // A published page names its own decoders through <html data-voxigon-vendor>, so it keeps the
    // three.js version it was published with after the app moves on.
    const vendor = document.documentElement.dataset.voxigonVendor ?? '/vendor/three/';
    this.draco = new DRACOLoader().setDecoderPath(`${vendor}draco/`);
    this.ktx2 = new KTX2Loader().setTranscoderPath(`${vendor}basis/`).detectSupport(renderer);
    this.gltf = new GLTFLoader()
      .setDRACOLoader(this.draco)
      .setKTX2Loader(this.ktx2)
      .setMeshoptDecoder(MeshoptDecoder);
  }

  async load(url: string): Promise<LoadedModel> {
    const file = await this.gltf.loadAsync(url);
    return { root: file.scene as Object3D, clips: file.animations };
  }

  dispose() {
    this.draco.dispose();
    this.ktx2.dispose();
  }
}
