import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  Scene as ThreeScene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Object3D,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';

const LAYER = 7;

/** A line around the silhouette of an object, also where something stands in front of it. */
export class Outline {
  private readonly target = new WebGLRenderTarget(1, 1, { samples: 4 });
  private readonly mask = new MeshBasicMaterial({ side: DoubleSide, toneMapped: false });
  private readonly line = new ShaderMaterial({
    uniforms: {
      mask: { value: this.target.texture },
      reach: { value: new Vector2() },
      color: { value: new Vector3() },
      alpha: { value: 1 },
    },
    vertexShader: `
      varying vec2 at;
      void main() {
        at = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D mask;
      uniform vec2 reach;
      uniform vec3 color;
      uniform float alpha;
      varying vec2 at;
      void main() {
        float inside = texture2D(mask, at).r;
        float near = 0.0;
        for (int i = 0; i < 12; i++) {
          float a = float(i) * 0.5235988;
          near = max(near, texture2D(mask, at + vec2(cos(a), sin(a)) * reach).r);
        }
        gl_FragColor = vec4(color, max(0.0, near - inside) * alpha);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  private readonly flat = new ThreeScene();
  private readonly eye = new Camera();
  private readonly size = new Vector2();
  private readonly clear = new Color();

  constructor() {
    const one = new BufferGeometry();
    // One triangle that covers the view
    one.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    one.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    const mesh = new Mesh(one, this.line);
    mesh.frustumCulled = false;
    this.flat.add(mesh);
  }

  set color(c: Color) {
    const { r, g, b } = c.clone().convertLinearToSRGB();
    (this.line.uniforms.color!.value as Vector3).set(r, g, b);
  }

  draw(
    renderer: WebGLRenderer,
    scene: ThreeScene,
    camera: PerspectiveCamera,
    node: Object3D,
    width: number,
    alpha: number,
  ) {
    const { x: w, y: h } = renderer.getDrawingBufferSize(this.size);
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
    const saved = {
      background: scene.background,
      override: scene.overrideMaterial,
      layers: camera.layers.mask,
      clearAlpha: renderer.getClearAlpha(),
    };
    renderer.getClearColor(this.clear);
    node.traverse((o) => o.layers.enable(LAYER));
    scene.background = null;
    scene.overrideMaterial = this.mask;
    camera.layers.set(LAYER);
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clear, saved.clearAlpha);
    scene.background = saved.background;
    scene.overrideMaterial = saved.override;
    camera.layers.mask = saved.layers;
    node.traverse((o) => o.layers.disable(LAYER));

    const dot = renderer.getPixelRatio() * width;
    (this.line.uniforms.reach!.value as Vector2).set(dot / w, dot / h);
    this.line.uniforms.alpha!.value = alpha;
    renderer.autoClear = false;
    renderer.render(this.flat, this.eye);
    renderer.autoClear = true;
  }

  dispose() {
    this.target.dispose();
    this.mask.dispose();
    this.line.dispose();
    (this.flat.children[0] as Mesh).geometry.dispose();
  }
}
