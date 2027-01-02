import * as T from './three.js';
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches,
  small = innerWidth < 760;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  mix = (a, b, t) => a + (b - a) * t,
  ease = (t) => t * t * (3 - 2 * t),
  step = (a, b, x) => ease(clamp((x - a) / (b - a)));
let seed = 7;
const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  },
  rr = (a, b) => a + (b - a) * rnd();
await Promise.race([
  Promise.all(
    ['400 40px "Zen Antique"', '700 20px "Zen Kaku Gothic New"'].map((f) =>
      document.fonts.load(f, '請求書済'),
    ),
  ),
  new Promise((r) => setTimeout(r, 2500)),
]);

/* ---- paper: four kinds of documents on one picture ---- */
const canvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
};
function papers() {
  const W = 512,
    H = 724,
    [c, g] = canvas(W * 4, H),
    G = '"Zen Kaku Gothic New",sans-serif';
  const line = (x, y, w, h = 2) => g.fillRect(x, y, w, h),
    names = ['請求書', '領収書', '給与明細書', '見積書'];
  names.forEach((n, k) => {
    g.save();
    g.translate(k * W, 0);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    const e = g.createLinearGradient(0, 0, 0, H);
    e.addColorStop(0, 'rgba(30,50,90,.10)');
    e.addColorStop(0.06, 'rgba(30,50,90,0)');
    e.addColorStop(0.94, 'rgba(30,50,90,0)');
    e.addColorStop(1, 'rgba(30,50,90,.16)');
    g.fillStyle = e;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(40,60,100,.30)';
    g.lineWidth = 5;
    g.strokeRect(0, 0, W, H);
    g.fillStyle = '#16305e';
    g.textAlign = 'center';
    g.font = `700 54px ${G}`;
    g.fillText(n.split('').join(n.length > 3 ? ' ' : '　'), W / 2, 104);
    line(70, 126, W - 140, 5);
    g.fillStyle = '#51698f';
    for (let i = 0; i < 4; i++) {
      line(50, 168 + i * 22, 130 + ((i * 53 + k * 31) % 70), 7);
      line(318, 168 + i * 22, 90 + ((i * 37 + k * 17) % 50), 6);
    }
    if (k === 1) {
      g.fillStyle = '#16305e';
      g.font = `700 62px ${G}`;
      g.fillText('￥　　　　　 －', W / 2, 352);
      line(60, 372, W - 120, 5);
      g.fillStyle = '#51698f';
      for (let i = 0; i < 6; i++) line(70, 430 + i * 34, 370 - ((i * 61) % 150), 7);
    } else {
      g.fillStyle = '#dfe7f1';
      line(50, 282, W - 100, 36);
      g.fillStyle = '#8aa0c0';
      for (let i = 0; i < 10; i++) {
        line(50, 318 + i * 30, W - 100, 2);
        if (i < 9) {
          g.fillStyle = '#51698f';
          line(62, 329 + i * 30, 90 + ((i * 47 + k * 23) % 90), 7);
          line(330 + ((i * 29) % 40), 329 + i * 30, 90 - ((i * 29) % 40), 7);
          g.fillStyle = '#8aa0c0';
        }
      }
      for (const x of [50, 250, 310, W - 52]) line(x, 282, 2, 306);
      g.fillStyle = '#16305e';
      line(250, 606, W - 302, 4);
      g.font = `700 32px ${G}`;
      g.textAlign = 'left';
      g.fillText('合計', 258, 650);
      g.textAlign = 'center';
    }
    g.strokeStyle = '#d5331f';
    g.lineWidth = 5;
    g.globalAlpha = 0.9;
    g.beginPath();
    if (k % 2) g.rect(392, 196, 62, 62);
    else g.arc(424, 226, 31, 0, 7);
    g.stroke();
    g.fillStyle = '#d5331f';
    for (const [x, y, w, h] of [
      [408, 212, 30, 5],
      [420, 212, 5, 32],
      [408, 238, 30, 5],
    ])
      line(x, y, w, h);
    g.restore();
  });
  return c;
}
/* the seal: a red disc with the character for "done" cut out of it, and worn ink */
function seal(c, g, s) {
  seed = 11;
  g.clearRect(0, 0, s, s);
  g.fillStyle = '#d5331f';
  g.beginPath();
  g.arc(s / 2, s / 2, s * 0.485, 0, 7);
  g.fill();
  g.globalCompositeOperation = 'destination-out';
  g.font = `400 ${s * 0.64}px "Zen Antique",serif`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const m = g.measureText('済');
  g.fillText('済', s / 2, s / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  for (let i = 0; i < 900; i++) {
    g.globalAlpha = rnd() * 0.55;
    const a = rnd() * 6.28,
      r = s * 0.49 * Math.sqrt(rnd());
    g.beginPath();
    g.arc(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, rnd() * s * 0.0042, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  return c;
}
const stamp = $('#stamp');
seal(stamp, stamp.getContext('2d'), 520);
seed = 7;

/* ---- stage ---- */
const cv = $('#c'),
  gl = new T.WebGLRenderer({
    canvas: cv,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
gl.setClearColor(0, 0);
gl.toneMapping = T.NoToneMapping;
gl.shadowMap.enabled = true;
gl.shadowMap.type = T.PCFSoftShadowMap;
const scene = new T.Scene(),
  cam = new T.PerspectiveCamera(30, 1, 0.5, 120),
  WASHI = new T.Color('#f1e6cb');
scene.add(new T.HemisphereLight('#cfe0ff', '#f0d9b0', 1.75));
const sun = new T.DirectionalLight('#fff3dc', 2.5);
sun.position.set(-9, 13, 10);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(small ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -9, near: 1, far: 40 });
sun.shadow.bias = -0.0012;
sun.shadow.normalBias = 0.03;
scene.add(sun);
const tex = (c, o = {}) => {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  Object.assign(t, o);
  return t;
};

/* ground: paper colour that runs out into the horizon */
{
  const [c, g] = canvas(512, 512),
    r = g.createRadialGradient(256, 256, 40, 256, 256, 256);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.55, 'rgba(255,255,255,1)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 512, 512);
  const m = new T.Mesh(
    new T.PlaneGeometry(64, 64),
    new T.MeshBasicMaterial({
      color: '#f1e6cb',
      map: tex(c),
      transparent: true,
      depthWrite: false,
    }),
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = -1;
  scene.add(m);
  const sh = new T.Mesh(
    new T.PlaneGeometry(40, 40),
    new T.ShadowMaterial({ color: '#24406e', opacity: 0.34 }),
  );
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.004;
  sh.receiveShadow = true;
  scene.add(sh);
}
const [sc, sg] = canvas(640, 640),
  red = new T.Mesh(
    new T.PlaneGeometry(5.6, 5.6),
    new T.MeshBasicMaterial({ map: tex(seal(sc, sg, 640)), transparent: true, depthWrite: false }),
  );
red.renderOrder = -3;
scene.add(red);
/* bands of mist, as in a woodblock print */
function band(w, color, rows) {
  const h = 0.34,
    r = h / 2,
    S = rows.map(([a, b], i) => {
      const s = new T.Shape(),
        y = i * h * 0.97,
        l = a * w + r,
        e = b * w - r;
      s.moveTo(l, y);
      s.lineTo(e, y);
      s.absarc(e, y + r, r, -Math.PI / 2, Math.PI / 2, false);
      s.lineTo(l, y + h);
      s.absarc(l, y + r, r, Math.PI / 2, Math.PI * 1.5, false);
      return s;
    });
  const m = new T.Mesh(
    new T.ShapeGeometry(S, 12),
    new T.MeshBasicMaterial({ color, depthWrite: false }),
  );
  m.renderOrder = -2;
  return m;
}
const mist = [
  [
    -10.5,
    4.2,
    -7,
    9,
    '#f7f0df',
    [
      [-0.5, 0.32],
      [-0.22, 0.5],
      [-0.36, 0.1],
    ],
  ],
  [
    9.6,
    1.25,
    -6,
    10,
    '#e6ecea',
    [
      [-0.42, 0.5],
      [-0.5, 0.2],
      [-0.1, 0.42],
    ],
  ],
  [
    -8.2,
    1.2,
    -3,
    8,
    '#f7f0df',
    [
      [-0.5, 0.5],
      [-0.3, 0.36],
    ],
  ],
  [
    7.6,
    7.2,
    -9,
    7,
    '#dfe8ec',
    [
      [-0.5, 0.3],
      [-0.2, 0.5],
    ],
  ],
].map(([x, y, z, w, c, r]) => {
  const m = band(w, c, r);
  m.position.set(x, y, z);
  m.home = x;
  scene.add(m);
  return m;
});

/* ---- the mountain ---- */
const R = 7.4,
  H = 6.7,
  prof = (r) =>
    r < 0.55
      ? H * Math.pow(1 - 0.55 / R, 2.15) - (0.55 - r) * 0.25
      : H * Math.pow(clamp(1 - r / R), 2.15),
  rAt = (y) => R * (1 - Math.pow(clamp(y / H, 0.0001), 1 / 2.15)),
  TOP = prof(0.55);
const N = small ? 2600 : 5200,
  S = 0.74,
  P = new T.PlaneGeometry(1, 1.414, 4, 6),
  geo = new T.InstancedBufferGeometry();
geo.index = P.index;
geo.attributes.position = P.attributes.position;
geo.attributes.normal = P.attributes.normal;
geo.attributes.uv = P.attributes.uv;
geo.instanceCount = N;
const A = { aHome: 3, aQ: 4, aTo: 3, aR: 4, aD: 4, aTint: 3 },
  buf = Object.fromEntries(Object.entries(A).map(([k, n]) => [k, new Float32Array(N * n)]));
const TRAY = [
    [-2.5, '請求書'],
    [0.35, '領収書'],
    [3.2, '給与'],
  ],
  stack = [0, 0, 0],
  TZ = 1.6,
  per = N / 3,
  thick = 1.25 / per;
{
  const q = new T.Quaternion(),
    q2 = new T.Quaternion(),
    n = new T.Vector3(),
    up = new T.Vector3(0, 0, 1),
    v = new T.Vector3(),
    flat = new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0)),
    snow = (a) =>
      0.5 + 0.07 * Math.sin(a * 5 + 1) + 0.05 * Math.sin(a * 11) + 0.03 * Math.sin(a * 23),
    list = [];
  for (let i = 0; i < N; i++) {
    const inner = i % 7 === 0,
      a = rnd() * Math.PI * 2,
      u = Math.sqrt(rnd()),
      r0 = 0.2 + (R - 0.35) * u,
      y = prof(r0),
      r = inner ? r0 * rnd() * 0.9 : r0;
    list.push({ a, r, y: inner ? Math.max(0.05, y - 0.03) : y + rr(-0.02, 0.17), r0, inner });
  }
  list
    .sort((p, s) => p.y - s.y)
    .forEach((o, i) => {
      // the top sheets leave first
      const { a, r, y, r0, inner } = o,
        d = 0.05,
        sl = (prof(Math.max(0.6, r0) + d) - prof(Math.max(0.6, r0) - d)) / (2 * d);
      n.set(-sl * Math.cos(a), 1, -sl * Math.sin(a));
      if (inner) n.set(rr(-0.1, 0.1), 1, rr(-0.1, 0.1));
      n.x += rr(-0.11, 0.11);
      n.z += rr(-0.11, 0.11);
      n.normalize();
      q.setFromUnitVectors(up, n).multiply(
        q2.setFromAxisAngle(
          up,
          rr(-0.9, 0.9) + (rnd() < 0.2 ? 1.5 : 0) + Math.atan2(Math.sin(a), Math.cos(a)) * 0,
        ),
      );
      // sheets lie with their head up the slope
      v.set(-Math.cos(a), 0, -Math.sin(a)).applyQuaternion(q.clone().invert());
      q.multiply(q2.setFromAxisAngle(up, Math.atan2(v.y, v.x) - Math.PI / 2 + rr(-0.7, 0.7)));
      buf.aHome.set([r * Math.cos(a), y, r * Math.sin(a)], i * 3);
      buf.aQ.set([q.x, q.y, q.z, q.w], i * 4);
      const k = Math.floor(rnd() * 3),
        kind = k === 2 ? 2 : k === 1 ? 1 : rnd() < 0.75 ? 0 : 3,
        h = y / TOP,
        white = h > snow(a) || rnd() < 0.035;
      let c = white
        ? new T.Color().setHSL(0.11, 0.25, rr(0.94, 1))
        : new T.Color(
            ['#2f5c9e', '#234b8a', '#3f74b5', '#5b8fc6', '#1b3c75'][Math.floor(rnd() * 5)],
          );
      if (!white && rnd() < 0.009) c = new T.Color('#e0563d');
      buf.aTint.set([c.r, c.g, c.b], i * 3);
      buf.aTo.set(
        [
          TRAY[k][0] + rr(-0.05, 0.05),
          0.16 + (per * 1.06 - stack[k]++) * 0 + 0,
          TZ + rr(-0.06, 0.06),
        ],
        i * 3,
      );
      q.copy(flat).multiply(q2.setFromAxisAngle(up, rr(-0.05, 0.05)));
      buf.aR.set([q.x, q.y, q.z, q.w], i * 4);
      buf.aD.set([(1 - i / N) * 0.8 + rnd() * 0.05, rnd(), kind, k], i * 4);
    });
  const cnt = [0, 0, 0];
  for (let i = N - 1; i >= 0; i--) {
    const k = buf.aD[i * 4 + 3];
    buf.aTo[i * 3 + 1] = 0.14 + cnt[k]++ * thick;
  }
  for (const k in A) geo.setAttribute(k, new T.InstancedBufferAttribute(buf[k], A[k]));
}
const U = {
  uP: { value: 0 },
  uT: { value: 0 },
  uM: { value: new T.Vector3(0, -50, 0) },
  uW: { value: 0 },
  uS: { value: S },
  uIn: { value: 1 },
};
const HEAD = `attribute vec3 aHome,aTo,aTint;attribute vec4 aQ,aR,aD;uniform float uP,uT,uW,uS,uIn;uniform vec3 uM;varying vec3 vT;varying vec2 vU;varying float vA;
vec3 qr(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}vec3 ax(vec3 v,vec3 k,float a){return v*cos(a)+cross(k,v)*sin(a)+k*dot(k,v)*(1.-cos(a));}
void sheet(in vec3 p,in vec3 n,out vec3 P,out vec3 Nn){float l=clamp((uP-aD.x)/.15,0.,1.),f=l*l*(3.-2.*l),y=sin(3.14159*f);vec3 v=p*uS*mix(1.,.94,f);
float w=uW*exp(-dot(aHome-uM,aHome-uM)/1.1)*(1.-f);float c=mix(.10+aD.y*.14,.0,f)+y*.35*sin(aD.y*40.+uT*2.);v.z+=c*p.x*p.x*1.2+c*.5*p.y*p.y+(y*.10+w*.16)*sin(p.y*4.+uT*(6.+aD.y*3.)+aD.y*30.);vec3 m=normalize(n+vec3(-2.4*c*p.x,-c*p.y-(y*.10+w*.16)*4.*cos(p.y*4.+uT*(6.+aD.y*3.)+aD.y*30.),0.));
float t=w*(.9+.5*sin(uT*5.+aD.y*20.));v=vec3(v.x,(v.y+.5*uS)*cos(t)-v.z*sin(t)-.5*uS,(v.y+.5*uS)*sin(t)+v.z*cos(t));m=vec3(m.x,m.y*cos(t)-m.z*sin(t),m.y*sin(t)+m.z*cos(t));
vec4 q=aQ*sign(dot(aQ,aR)+.0001);q=normalize(mix(q,aR,f));v=qr(q,v);m=qr(q,m);float k=6.28318*floor(1.+aD.y*2.99)*f;vec3 a=normalize(vec3(sin(aD.y*50.),.45,cos(aD.y*31.)));v=ax(v,a,k);m=ax(m,a,k);
vec3 b=aHome;b.y*=uIn;vec3 c1=b+vec3(b.x*.5+2.5*sin(aD.y*17.),3.2+aD.y*3.,b.z*.5+3.),c2=aTo+vec3(0.,5.+aD.y*1.5,-.6);float g=1.-f;vec3 o=g*g*g*b+3.*g*g*f*c1+3.*g*f*f*c2+f*f*f*aTo;float s=y*1.1*(aD.y-.3);o.xz=mat2(cos(s),sin(s),-sin(s),cos(s))*o.xz;P=o+v;Nn=m;vA=mix(.80+.20*smoothstep(-.3,.6,p.y),1.,f);}`;
function patch(m, depth) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${HEAD}`);
    if (depth)
      s.vertexShader = s.vertexShader.replace(
        '#include <begin_vertex>',
        'vec3 transformed,nn;sheet(position,vec3(0.,0.,1.),transformed,nn);',
      );
    else {
      s.vertexShader = s.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          'vec3 PP,objectNormal;sheet(position,normal,PP,objectNormal);vT=mix(aTint,vec3(1.,.985,.955)*(.93+.07*aD.y),smoothstep(.05,.6,clamp((uP-aD.x)/.15,0.,1.))*step(.14,fract(aD.y*7.3)));vU=vec2((uv.x+aD.z)*.25,uv.y);',
        )
        .replace('#include <begin_vertex>', 'vec3 transformed=PP;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D uTex;varying vec3 vT;varying vec2 vU;varying float vA;',
        )
        .replace(
          '#include <map_fragment>',
          'vec3 tx=gl_FrontFacing?texture2D(uTex,vU).rgb:vec3(.93);diffuseColor.rgb*=tx*vT*vA;',
        );
      s.uniforms.uTex = { value: atlas };
    }
  };
  return m;
}
const atlas = tex(papers(), { minFilter: T.LinearMipmapLinearFilter }),
  sheets = new T.Mesh(geo, patch(new T.MeshLambertMaterial({ side: T.DoubleSide })));
sheets.customDepthMaterial = patch(
  new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide }),
  true,
);
sheets.frustumCulled = false;
sheets.castShadow = sheets.receiveShadow = true;
scene.add(sheets);
/* the core: keeps the mountain from being hollow, and sinks with it */
const core = new T.Mesh(
    new T.LatheGeometry(
      [...Array(40)].map((_, i) => {
        const r = R * 0.965 * (i / 39);
        return new T.Vector2(r + 0.0001, Math.max(0, prof(r / 0.965) - 0.12));
      }),
      72,
    ),
    new T.MeshLambertMaterial({ color: '#8fa8c8' }),
  ),
  coreY = core.geometry.attributes.position.array.slice();
core.receiveShadow = true;
scene.add(core);
let was = -1;
function sink(h) {
  if (Math.abs(h - was) < 0.004) return;
  was = h;
  const a = core.geometry.attributes.position;
  for (let i = 1; i < a.array.length; i += 3) a.array[i] = Math.min(coreY[i], Math.max(0, h));
  a.needsUpdate = true;
  core.visible = h > 0.03;
}

/* ---- three trays ---- */
for (const [x, name] of TRAY) {
  const g = new T.Group(),
    wood = new T.MeshLambertMaterial({ color: '#c22f1d' }),
    dark = new T.MeshLambertMaterial({ color: '#a52515' }),
    w = 0.98,
    d = 1.32,
    h = 0.62,
    t = 0.06;
  for (const [sx, sy, sz, px, py, pz, m] of [
    [w, t, d, 0, 0.07, 0, dark],
    [t, h, d, -w / 2, h / 2, 0, wood],
    [t, h, d, w / 2, h / 2, 0, wood],
    [w + t, h, t, 0, h / 2, -d / 2, wood],
    [w + t, h * 0.66, t, 0, h * 0.33, d / 2, wood],
  ]) {
    const b = new T.Mesh(new T.BoxGeometry(sx, sy, sz), m);
    b.position.set(px, py, pz);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
  }
  const [c, q] = canvas(384, 128);
  q.fillStyle = '#fff';
  q.fillRect(0, 0, 384, 128);
  q.fillStyle = '#0d2f66';
  q.font = '400 84px "Zen Antique",serif';
  q.textAlign = 'center';
  q.textBaseline = 'middle';
  q.fillText(name, 192, 68);
  const l = new T.Mesh(new T.PlaneGeometry(0.72, 0.24), new T.MeshLambertMaterial({ map: tex(c) }));
  l.position.set(0, 0.215, d / 2 + t / 2 + 0.004);
  g.add(l);
  g.position.set(x, 0, TZ);
  g.home = x;
  scene.add(g);
  TRAY[TRAY.findIndex((r) => r[0] === x)].g = g;
}

/* ---- the owner of the company, with a white flag ---- */
const man = new T.Group(),
  M = (c) => new T.MeshLambertMaterial({ color: c }),
  suit = M('#14233f'),
  skin = M('#f3c9a5'),
  hair = M('#1c1a1c'),
  add = (g, m, x, y, z, p = man) => {
    const o = new T.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = true;
    p.add(o);
    return o;
  };
const legs = [-0.085, 0.085].map((x) =>
    add(new T.CapsuleGeometry(0.062, 0.24, 4, 12), suit, x, 0.17, 0),
  ),
  body = add(new T.CapsuleGeometry(0.155, 0.24, 6, 18), suit, 0, 0.52, 0);
add(new T.CapsuleGeometry(0.075, 0.16, 4, 12), M('#ffffff'), 0, 0.58, 0.105);
const tie = add(new T.BoxGeometry(0.045, 0.2, 0.02), M('#d5331f'), 0, 0.55, 0.185);
const head = new T.Group();
head.position.set(0, 0.88, 0);
man.add(head);
add(new T.SphereGeometry(0.155, 24, 18), skin, 0, 0, 0, head);
add(new T.SphereGeometry(0.163, 24, 12, 0, 6.3, 0, 1.45), hair, 0, 0.012, -0.018, head).rotation.x =
  -0.35;
for (const x of [-0.055, 0.055]) add(new T.SphereGeometry(0.014, 8, 8), hair, x, 0.005, 0.15, head);
add(new T.SphereGeometry(0.018, 8, 8), skin, 0, -0.028, 0.158, head);
const armL = new T.Group(),
  armR = new T.Group();
armL.position.set(0.165, 0.66, 0);
armR.position.set(-0.165, 0.66, 0);
man.add(armL, armR);
for (const a of [armL, armR]) {
  add(new T.CapsuleGeometry(0.048, 0.2, 4, 10), suit, 0, -0.13, 0, a);
  add(new T.SphereGeometry(0.052, 12, 10), skin, 0, -0.29, 0, a);
}
const pole = new T.Group();
pole.position.set(0, -0.29, 0);
armL.add(pole);
add(new T.CylinderGeometry(0.012, 0.012, 1.25, 8), M('#8a5a2b'), 0, -0.35, 0, pole);
const fg = new T.PlaneGeometry(0.66, 0.46, 14, 4);
fg.translate(0.33, 0, 0);
const flag = add(
  fg,
  new T.MeshLambertMaterial({ color: '#ffffff', side: T.DoubleSide }),
  0,
  -0.73,
  0,
  pole,
);
const fy = fg.attributes.position.array.slice();
const cup = new T.Group();
cup.position.set(0, -0.33, 0.06);
armR.add(cup);
add(new T.CylinderGeometry(0.062, 0.052, 0.1, 18), M('#ffffff'), 0, 0, 0, cup);
man.scale.setScalar(1.25);
scene.add(man);

const leaf = new T.Mesh(
  new T.PlaneGeometry(1.15, 1.626),
  new T.MeshLambertMaterial({
    map: (() => {
      const [c, q] = canvas(256, 362);
      q.fillStyle = '#fffdf6';
      q.fillRect(0, 0, 256, 362);
      q.fillStyle = '#0d2f66';
      q.font = '400 24px "Zen Antique",serif';
      q.textAlign = 'center';
      q.fillText('経理のご相談', 128, 52);
      q.fillRect(28, 72, 200, 2);
      q.globalAlpha = 0.35;
      for (let y = 112; y < 320; y += 34) q.fillRect(28, y, 200, 1);
      return tex(c);
    })(),
    side: T.DoubleSide,
  }),
);
leaf.castShadow = true;
scene.add(leaf);

/* ---- camera and clock ---- */
const KEY = [
  [0, 2.8, 1.75, 20.5, 2.5, 3.95, 0],
  [0.16, 1.0, 2.6, 18.5, 0.8, 3.6, 0],
  [0.36, -8.5, 6.4, 15.5, 0.6, 3.2, 0],
  [0.58, 6.0, 7.6, 15.5, -0.2, 2.3, 0.4],
  [0.8, -0.5, 3.9, 15.2, -0.5, 1.25, 0.6],
  [1, -0.5, 2.7, 13.4, -0.5, 1.05, 0.9],
];
function shot(p, up) {
  let i = 0;
  while (i < KEY.length - 2 && p > KEY[i + 1][0]) i++;
  const a = KEY[i],
    b = KEY[i + 1],
    t = ease(clamp((p - a[0]) / (b[0] - a[0]))),
    v = a.map((x, k) => mix(x, b[k], t));
  if (up) {
    const z = mix(1.5, 2.45, ease(clamp((p - 0.55) / 0.3)));
    v[1] *= mix(0.45, 1, p);
    v[4] = mix(v[4] * 0.12 - 0.2, -0.55, p);
    v[3] *= z;
    v[2] = v[2] * 1.05 + 0.3;
    v[5] += mix(2.35, 6.0, ease(clamp((p - 0.5) / 0.35)));
  }
  cam.position.set(v[1], v[2], v[3]);
  cam.lookAt(v[4], v[5], v[6]);
}
const sec = $('.story'),
  beats = $$('.beat'),
  bar = $('.bar'),
  mouse = new T.Vector2(9, 9),
  ray = { o: new T.Vector3(), d: new T.Vector3() };
let wind = 0,
  pos = 0,
  last = 0,
  drop = calm ? 1 : 0,
  W = 0,
  HH = 0;
addEventListener(
  'pointermove',
  (e) => {
    mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
    wind = Math.min(1, wind + 0.16);
  },
  { passive: true },
);
addEventListener(
  'pointerdown',
  (e) => {
    mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
    wind = 1;
  },
  { passive: true },
);
function aim() {
  ray.o.copy(cam.position);
  ray.d.set(mouse.x, mouse.y, 0.5).unproject(cam).sub(cam.position).normalize();
  for (let s = 6; s < 34; s += 0.22) {
    const x = ray.o.x + ray.d.x * s,
      y = ray.o.y + ray.d.y * s,
      z = ray.o.z + ray.d.z * s;
    if (y < prof(Math.hypot(x, z))) {
      U.uM.value.lerp(new T.Vector3(x, y, z), U.uM.value.y < -9 ? 1 : 0.3);
      return;
    }
  }
  wind *= 0.9;
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
  last = now;
  const b = sec.getBoundingClientRect();
  bar.classList.toggle('past', b.bottom < 120);
  bar.classList.toggle('ink', b.bottom < innerHeight * 0.46);
  if (b.bottom < 0) return;
  const w = cv.clientWidth,
    h = cv.clientHeight;
  if (w !== W || h !== HH) {
    W = w;
    HH = h;
    gl.setPixelRatio(Math.min(devicePixelRatio, small ? 1.75 : 2));
    gl.setSize(w, h, false);
    cam.aspect = w / h;
    cam.fov = w < h ? 36 : 30;
    cam.updateProjectionMatrix();
  }
  const p = clamp(-b.top / (b.height - innerHeight)),
    tt = now / 1000;
  pos += (p - pos) * (calm ? 1 : Math.min(1, dt * 7));
  shot(pos, w < h);
  const go = clamp((pos - 0.1) / 0.66);
  U.uP.value = go;
  U.uT.value = tt;
  wind *= Math.pow(0.25, dt);
  U.uW.value = wind;
  if (pos < 0.5) aim();
  for (const e of beats) {
    const a = +e.dataset.a,
      z = +e.dataset.z;
    e.style.opacity = clamp((pos - a) / 0.035) * clamp((z - pos) / 0.035);
  }
  // the height at which the mountain now ends
  const i = clamp(Math.floor((1 - clamp((go - 0.04) / 0.8)) * N), 0, N - 1),
    top = go >= 0.86 ? 0 : buf.aHome[i * 3 + 1];
  sink(top - 0.1);
  const stand = step(0.7, 0.86, go);
  man.position.set(
    mix(0, w < h ? -3.9 : -5.1, stand),
    mix(Math.max(top, 0) + 0.04, 0, stand) + Math.sin(stand * Math.PI) * 1.2,
    mix(0, 1.7, stand),
  );
  man.rotation.y = mix(0.15, 0.62, stand);
  man.scale.setScalar(mix(1.25, 1.75, stand));
  const wave = calm ? 0 : Math.sin(tt * 3.4);
  armL.rotation.set(0, 0, mix(2.75 + wave * 0.2, 0.12, stand));
  pole.visible = stand < 0.9;
  pole.scale.setScalar(1 - stand);
  armR.rotation.set(mix(0, -1.45, stand), 0, mix(-0.35, 0, stand));
  cup.visible = stand > 0.5;
  cup.rotation.x = 1.45;
  head.rotation.set(mix(0.1, 0, stand), wave * 0.08, wave * 0.06 * (1 - stand));
  body.scale.y = 1 + Math.sin(tt * 2) * 0.01;
  const fp = fg.attributes.position;
  for (let k = 0; k < fp.count; k++)
    fp.array[k * 3 + 2] = Math.sin(fy[k * 3] * 9 - tt * 7) * 0.07 * fy[k * 3] * 1.6;
  fp.needsUpdate = true;
  fg.computeVertexNormals();
  const late = step(0.66, 1, pos);
  red.position.set(
    w < h ? mix(0.4, 0, late) : mix(-4.6, 0, late),
    mix(w < h ? 9.4 : 6.1, 4.6, late),
    -12,
  );
  red.scale.setScalar(mix(w < h ? 1.15 : 1.25, 1.5, late));
  red.quaternion.copy(cam.quaternion);
  red.rotateZ(0.12);
  for (const [k, m] of mist.entries()) {
    m.position.x = m.home + Math.sin(tt * 0.1 + k) * 0.5 + (k % 2 ? 1 : -1) * late * 5;
    m.quaternion.copy(cam.quaternion);
  }
  for (const t of TRAY) {
    const s = step(0.1, 0.24, pos);
    t.g.position.y = mix(-1.2, 0, s);
    t.g.visible = s > 0;
  }
  // one sheet is still on its way down: it lands as the enquiry form
  const t = clamp((pos - 0.76) / 0.24),
    sw = Math.sin(t * 10 + 1);
  leaf.visible = t > 0;
  leaf.position.set(
    (w < h ? mix(-0.6, 0.9, t) : mix(1.6, 4.6, t)) + sw * 0.7 * (1 - t * 0.5),
    mix(w < h ? 12 : 7.4, w < h ? -3.4 : -1.6, t),
    4.6,
  );
  leaf.rotation.set(-0.55 + Math.cos(t * 10 + 1) * 0.45, sw * 0.35, sw * 0.5);
  gl.render(scene, cam);
}
requestAnimationFrame(frame);

/* ---- the last sheet ---- */
const form = $('#form'),
  note = $('#note');
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = [$('#co'), $('#name'), $('#mail')],
    bad = f.filter((i) => {
      const no = !i.value.trim() || !i.checkValidity();
      i.setAttribute('aria-invalid', no);
      return no;
    });
  if (bad.length) {
    note.textContent =
      bad[0] === f[2] && f[2].value
        ? 'メールアドレスの形を確かめてください。'
        : '赤い欄を書いてください。';
    bad[0].focus();
    return;
  }
  form.querySelector('button').disabled = true;
  stamp.classList.add('on');
  form.classList.add('hit');
  note.textContent = '見本のページなので、送信はされていません。';
});
window.demo = {
  get pos() {
    return pos;
  },
  set pos(v) {
    pos = v;
  },
};
