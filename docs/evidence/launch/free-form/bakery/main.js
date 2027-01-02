{
  const $ = (s, e = document) => e.querySelector(s),
    $$ = (s, e = document) => [...e.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    mix = (a, b, t) => a + (b - a) * t,
    ease = (t) => t * t * (3 - 2 * t);
  const pad = (n) => String(n).padStart(2, '0');

  /* frames: numbered pictures of one object, loaded in the order in which they are needed */
  function frames(name, n, { first = [0], eager = false } = {}) {
    const im = Array(n).fill(null),
      set = { n, im, ready: null, on: null };
    const load = (i) =>
      new Promise((ok) => {
        if (im[i]) return ok();
        const x = new Image();
        x.decoding = 'async';
        x.onload = () => {
          im[i] = x;
          set.on?.(i);
          ok();
        };
        x.onerror = ok;
        x.src = `img/${name(i)}.webp`;
      });
    set.start = () =>
      (set.ready ||= (async () => {
        await Promise.all(first.map(load));
        const rest = [...Array(n).keys()].filter((i) => !first.includes(i));
        const q = rest.sort((a, b) => (a % 4 ? 1 : 0) - (b % 4 ? 1 : 0) || a - b);
        await Promise.all(
          [...Array(6)].map(async () => {
            while (q.length) await load(q.shift());
          }),
        );
      })());
    set.at = (i) => {
      for (let d = 0; d < n; d++) {
        if (im[i - d]) return im[i - d];
        if (im[i + d]) return im[i + d];
      }
      return null;
    };
    if (eager) set.start();
    return set;
  }
  const paint = (c, x) => {
    if (!x || c.now === x) return;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(x, 0, 0, c.width, c.height);
    c.now = x;
  };

  /* the sky: one shader from night (0) through sunrise (1) to morning (2) */
  const FRAG = `precision highp float;uniform vec2 r;uniform float t,h,T;uniform vec2 m;
float H(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float N(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+vec2(1,1)),f.x),f.y);}
float F(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*N(p);p=p*2.03+vec2(17.,9.);a*=.5;}return s;}
vec3 tri(vec3 a,vec3 b,vec3 c,float t){return t<1.?mix(a,b,t):mix(b,c,t-1.);}
void main(){vec2 u=gl_FragCoord.xy/r;float y=clamp((u.y-h)/(1.-h),-.2,1.);float asp=r.x/r.y;vec2 p=vec2((u.x-.5)*asp,u.y);
vec3 top=tri(vec3(.035,.06,.19),vec3(.27,.26,.56),vec3(.20,.62,.90),t),mid=tri(vec3(.09,.15,.40),vec3(.86,.44,.50),vec3(.50,.82,.96),t),hor=tri(vec3(.19,.27,.58),vec3(1.,.70,.40),vec3(.93,.97,.96),t);
float yy=max(y,0.);vec3 c=mix(hor,mid,smoothstep(0.,.42,yy));c=mix(c,top,smoothstep(.34,1.,yy));
vec2 sp=vec2(.27*asp,h+mix(-.10,.30,clamp(t,0.,2.)*.5)+.02);float d=length(p-sp);float day=smoothstep(.1,1.,t);
c+=vec3(1.,.55,.22)*exp(-d*3.4)*day*(1.-.55*smoothstep(1.,2.,t))*.75;c+=vec3(1.,.86,.55)*smoothstep(.075,.068,d)*day*(1.-.2*smoothstep(1.,2.,t));
float st=step(.9972,H(floor(gl_FragCoord.xy/2.4)));c+=st*(.5+.5*sin(T*1.6+u.x*90.))*(1.-smoothstep(.1,.7,t))*smoothstep(0.,.35,y)*.85;
vec2 q=vec2(p.x*1.15+T*.006,(u.y-h)*3.6);float w=F(q*1.25+F(q*2.+T*.01)*.7);float cl=smoothstep(.50,.78,w)*smoothstep(.02,.22,y)*smoothstep(1.1,.35,y);
float li=smoothstep(.45,.9,F(q*1.25+normalize(sp-p)*.16+F(q*2.+T*.01)*.7));vec3 cc=tri(vec3(.14,.20,.46),mix(vec3(1.,.63,.46),vec3(.70,.36,.52),li),mix(vec3(1.),vec3(.80,.91,.97),li),t);
c=mix(c,cc,cl*tri(vec3(.55),vec3(.8),vec3(.92),t).x);c+=(H(gl_FragCoord.xy+T)-.5)/90.;gl_FragColor=vec4(c,1.);}`;
  function sky(c) {
    const g = c.getContext('webgl', { antialias: false, alpha: false });
    if (!g) return { draw() {} };
    const sh = (k, s) => {
      const o = g.createShader(k);
      g.shaderSource(o, s);
      g.compileShader(o);
      if (!g.getShaderParameter(o, g.COMPILE_STATUS)) console.error(g.getShaderInfoLog(o));
      return o;
    };
    const p = g.createProgram();
    g.attachShader(
      p,
      sh(g.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'),
    );
    g.attachShader(p, sh(g.FRAGMENT_SHADER, FRAG));
    g.linkProgram(p);
    g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0);
    g.bindAttribLocation(p, 0, 'a');
    g.vertexAttribPointer(g.getAttribLocation(p, 'a'), 2, g.FLOAT, false, 0, 0);
    const U = Object.fromEntries(['r', 't', 'h', 'T'].map((k) => [k, g.getUniformLocation(p, k)]));
    return {
      draw(t, h, T) {
        const k = Math.min(1, 1100 / c.clientWidth) * Math.min(devicePixelRatio, 1.25),
          w = Math.round(c.clientWidth * k),
          hh = Math.round(c.clientHeight * k);
        if (c.width !== w || c.height !== hh) {
          c.width = w;
          c.height = hh;
        }
        g.viewport(0, 0, w, hh);
        g.uniform2f(U.r, w, hh);
        g.uniform1f(U.t, t);
        g.uniform1f(U.h, h);
        g.uniform1f(U.T, T);
        g.drawArrays(g.TRIANGLES, 0, 3);
      },
    };
  }

  /* the opening: dough bakes while the night turns to sunrise, then scrolling brings the morning */
  const hero = $('#top'),
    pin = $('.pin', hero),
    skyC = $('#sky'),
    S = sky(skyC),
    harbour = $('#harbour'),
    h1 = $('#h1'),
    h2 = $('#h2'),
    lead = $('.lead'),
    crumbs = $('#crumbs');
  const L = $$('#letters canvas').map((c, i) => ({
    c,
    f: frames((k) => `l${i}-${pad(k)}`, 32, { first: [0, 31, 16], eager: true }),
    s: 0,
    v: 0,
    r: 0,
    rv: 0,
    x: 0,
    y: 0,
    bob: i * 1.7,
  }));
  let bake = calm ? 1 : 0,
    bakeGo = 0,
    pieces = [];
  Promise.all(L.map((l) => l.f.ready)).then(() => {
    bakeGo = 1;
  });
  setTimeout(() => {
    bakeGo = 1;
  }, 4500);
  function poke(l, e, power) {
    const b = l.c.getBoundingClientRect(),
      dx = (e.clientX - b.left) / b.width - 0.5;
    l.v -= power;
    l.rv += dx * power * 1.3;
    if (bake > 0.6 && power > 1) {
      const o = crumbs.getBoundingClientRect();
      for (let i = 0; i < 22; i++) {
        const a = Math.random() * 6.28,
          q = 2 + Math.random() * 7;
        pieces.push({
          x: e.clientX - o.left,
          y: e.clientY - o.top,
          vx: Math.cos(a) * q,
          vy: Math.sin(a) * q - 5,
          r: 1.5 + Math.random() * 4.5,
          a,
          c: ['#b8692a', '#e2a75a', '#8a4210', '#f6dba6'][i % 4],
          t: 0,
        });
      }
    }
  }
  for (const l of L) {
    l.c.addEventListener('pointerenter', (e) => poke(l, e, 1));
    l.c.addEventListener('pointerdown', (e) => poke(l, e, 3.4));
    paint(l.c, null);
    l.f.on = () => {
      l.c.now = 0;
    };
  }

  /* the croissant turns with the page and with the hand */
  const moon = $('#croissant'),
    cro = $('#cro'),
    C = frames((k) => `c-${pad(k)}`, 48, { first: [0, 12, 24, 36] });
  let turn = 0,
    tv = 0,
    drag = null,
    held = 0;
  cro.addEventListener('pointerdown', (e) => {
    drag = e.clientX;
    cro.setPointerCapture(e.pointerId);
    $('#spin').style.opacity = 0;
  });
  cro.addEventListener('pointermove', (e) => {
    if (drag === null) return;
    tv = (e.clientX - drag) * 0.09;
    turn += tv;
    drag = e.clientX;
  });
  for (const k of ['pointerup', 'pointercancel'])
    cro.addEventListener(k, () => {
      drag = null;
    });
  cro.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') tv -= 1.4;
    if (e.key === 'ArrowRight') tv += 1.4;
  });

  /* the loaf opens into the number of slices that was picked */
  const THICK = {
    4: ['約3cm', '厚い。外だけ焼けて、中はもちもちのまま。'],
    5: ['約2.4cm', 'まんなか。迷ったら、ここ。'],
    6: ['約2cm', 'トーストにも、サンドイッチにも。毎日の食パン。'],
    8: ['約1.5cm', '薄い。さくっと焼くか、サンドイッチに。'],
  };
  const slices = $('#slices'),
    B = Object.fromEntries(
      [4, 5, 6, 8].map((n) => [n, frames((k) => `b${n}-${pad(k)}`, 10, { first: [0, 9] })]),
    );
  let cut = 6,
    shown = 6,
    open = 0,
    want = 0;
  for (const b of $$('#cuts button'))
    b.addEventListener('click', () => {
      cut = +b.dataset.n;
      for (const x of $$('#cuts button')) x.setAttribute('aria-checked', x === b);
      const [a, t] = THICK[cut];
      $('#thick').innerHTML = `<b>${a}</b><span>${t}</span>`;
      $('#cutname').textContent = `${cut}枚切り`;
      B[cut].start();
    });
  $('#cuts').addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const a = $$('#cuts button'),
      n = a[(a.indexOf(document.activeElement) + d + 4) % 4];
    n.focus();
    n.click();
  });
  new IntersectionObserver(
    (es, o) => {
      if (es.some((e) => e.isIntersecting)) {
        o.disconnect();
        C.start();
        B[6].start().then(() => {
          B[4].start();
          B[5].start();
          B[8].start();
        });
      }
    },
    { rootMargin: '1800px' },
  ).observe(moon);
  new IntersectionObserver(
    (es) => {
      want = es[0].isIntersecting ? 1 : 0;
    },
    { threshold: 0.45 },
  ).observe($('.stage'));

  /* the paper bag: breads fall in and pile up */
  const bag = $('#bag'),
    count = { loaf: 1, cro: 2 },
    sprites = { loaf: new Image(), cro: new Image() };
  let items = [];
  const MAX = { loaf: 3, cro: 6 };
  new IntersectionObserver(
    (es, o) => {
      if (es[0].isIntersecting) {
        o.disconnect();
        sprites.loaf.src = 'img/s-loaf.webp';
        sprites.cro.src = 'img/s-cro.webp';
        setTimeout(() => {
          for (const k of ['loaf', 'cro', 'cro']) drop(k);
        }, 350);
      }
    },
    { threshold: 0.3 },
  ).observe(bag);
  let late = 0;
  function drop(k) {
    items.push({
      k,
      x: 0.5 + (Math.random() - 0.5) * 0.22,
      y: -0.12 - (late++ % 4) * 0.17,
      vx: 0,
      vy: 0,
      a: (Math.random() - 0.5) * 1.2,
      w: 0,
      r: k === 'loaf' ? 0.165 : 0.108,
      out: 0,
    });
  }
  for (const b of $$('.step button'))
    b.addEventListener('click', () => {
      const k = b.dataset.k,
        n = clamp(count[k] + +b.dataset.d, 0, MAX[k]);
      if (n === count[k]) return;
      if (n > count[k]) drop(k);
      else {
        const i = items.findLast((x) => x.k === k && !x.out);
        if (i) {
          i.out = 1;
          i.vy = -0.034;
          i.vx = (Math.random() - 0.5) * 0.02;
        }
      }
      count[k] = n;
      $(`#n-${k}`).textContent = n;
      steps();
    });
  function steps() {
    for (const b of $$('.step button')) {
      const n = count[b.dataset.k];
      b.disabled = +b.dataset.d > 0 ? n >= MAX[b.dataset.k] : n <= 0;
    }
  }
  steps();
  const WALL = (y) => [
      mix(0.2, 0.235, clamp((y - 0.3) / 0.62)),
      mix(0.8, 0.765, clamp((y - 0.3) / 0.62)),
    ],
    FLOOR = 0.9;
  function physics() {
    for (let s = 0; s < 3; s++) {
      for (const o of items) {
        o.vy += o.out ? 0.0008 : 0.0011;
        o.vx *= 0.985;
        o.w *= 0.96;
        o.x += o.vx / 1.6;
        o.y += o.vy / 1.6;
        o.a += o.w;
        if (o.out) continue;
        const [l, r] = WALL(o.y);
        if (o.y > 0.2) {
          if (o.x < l + o.r) {
            o.x = l + o.r;
            o.vx = Math.abs(o.vx) * 0.3;
          }
          if (o.x > r - o.r) {
            o.x = r - o.r;
            o.vx = -Math.abs(o.vx) * 0.3;
          }
        }
        if (o.y > FLOOR - o.r * 0.86) {
          o.y = FLOOR - o.r * 0.86;
          o.vy *= -0.22;
          o.vx *= 0.8;
          o.w = o.vx * 1.4;
        }
      }
      for (let i = 0; i < items.length; i++)
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i],
            b = items[j];
          if (a.out || b.out) continue;
          const dx = b.x - a.x,
            dy = b.y - a.y,
            d = Math.hypot(dx, dy) || 0.001,
            m = (a.r + b.r) * 0.88;
          if (d < m) {
            const k = (m - d) / 2,
              nx = dx / d,
              ny = dy / d;
            a.x -= nx * k;
            a.y -= ny * k;
            b.x += nx * k;
            b.y += ny * k;
            const q = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            if (q < 0) {
              a.vx += q * nx * 0.58;
              a.vy += q * ny * 0.58;
              b.vx -= q * nx * 0.58;
              b.vy -= q * ny * 0.58;
              a.w -= nx * 0.006;
              b.w += nx * 0.006;
            }
          }
        }
    }
    items = items.filter((o) => !(o.out && (o.y > 1.4 || o.y < -0.6)));
  }
  function drawBag() {
    const k = Math.min(devicePixelRatio, 2),
      w = Math.round(bag.clientWidth * k),
      h = Math.round(bag.clientHeight * k);
    if (bag.width !== w || bag.height !== h) {
      bag.width = w;
      bag.height = h;
    }
    const g = bag.getContext('2d');
    g.clearRect(0, 0, w, h);
    const X = (x) => x * w,
      Y = (y) => y * w;
    const poly = (...p) => {
      g.beginPath();
      p.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](X(x), Y(y)));
      g.closePath();
    };
    g.save();
    g.filter = `blur(${w * 0.016}px)`;
    g.fillStyle = 'rgba(70,10,0,.45)';
    g.beginPath();
    g.ellipse(X(0.52), Y(0.945), w * 0.36, w * 0.035, 0, 0, 7);
    g.fill();
    g.restore();
    // inside of the bag
    poly([0.185, 0.36], [0.815, 0.36], [0.79, 0.3], [0.21, 0.3]);
    g.fillStyle = '#8b5a2c';
    g.fill();
    poly([0.185, 0.36], [0.815, 0.36], [0.775, 0.92], [0.225, 0.92]);
    g.fillStyle = '#9c6a37';
    g.fill();
    for (const o of items) {
      const s = sprites[o.k];
      if (!s.complete || !s.naturalWidth) continue;
      g.save();
      g.translate(X(o.x), Y(o.y));
      g.rotate(o.a);
      const q = o.r * 2.45 * w;
      g.shadowColor = 'rgba(60,20,0,.4)';
      g.shadowBlur = w * 0.02;
      g.shadowOffsetY = w * 0.008;
      g.drawImage(
        s,
        -q / 2,
        ((-q / 2) * s.naturalHeight) / s.naturalWidth,
        q,
        (q * s.naturalHeight) / s.naturalWidth,
      );
      g.restore();
    }
    // front: a zigzag edge, folds and a stamp
    g.beginPath();
    const n = 26;
    g.moveTo(X(0.175), Y(0.56));
    for (let i = 0; i <= n; i++)
      g.lineTo(
        X(0.175 + (0.65 * i) / n),
        Y(0.56 + (i % 2 ? 0.014 : 0) + 0.016 * Math.sin((i / n) * Math.PI)),
      );
    g.lineTo(X(0.775), Y(0.945));
    g.quadraticCurveTo(X(0.5), Y(0.958), X(0.225), Y(0.945));
    g.closePath();
    const q = g.createLinearGradient(X(0.18), 0, X(0.82), 0);
    q.addColorStop(0, '#c99557');
    q.addColorStop(0.16, '#dcae70');
    q.addColorStop(0.5, '#e4b97d');
    q.addColorStop(0.84, '#d9aa6c');
    q.addColorStop(1, '#bd8848');
    g.fillStyle = q;
    g.fill();
    g.save();
    g.clip();
    g.strokeStyle = 'rgba(110,62,20,.22)';
    g.lineWidth = w * 0.004;
    for (const [a, b] of [
      [0.262, 0.3],
      [0.738, 0.7],
    ]) {
      g.beginPath();
      g.moveTo(X(a), Y(0.5));
      g.lineTo(X(b), Y(0.96));
      g.stroke();
    }
    g.fillStyle = 'rgba(255,240,205,.16)';
    poly([0.262, 0.5], [0.5, 0.5], [0.44, 0.96], [0.3, 0.96]);
    g.fill();
    g.restore();
    g.save();
    g.translate(X(0.5), Y(0.755));
    g.rotate(-0.05);
    g.fillStyle = '#a8331d';
    g.scale(w / 420, w / 420);
    g.fill(MARK);
    g.strokeStyle = '#e0b377';
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    g.stroke(CUTS);
    g.textAlign = 'center';
    g.font = '400 17px "Mochiy Pop One",sans-serif';
    g.fillText('横浜のパン屋', 0, 44);
    g.restore();
  }
  const MARK = new Path2D(
      'M-42 14C-40-14-20-28 0-28S40-14 42 14c0 6-7 8-10 4-6-14-16-20-32-20s-26 6-32 20c-3 4-10 2-10-4Z',
    ),
    CUTS = new Path2D('M-19-20l9 20M0-28V-2M19-20l-9 20M-36-3l15 12M36-3l-15 12');
  document.fonts?.ready.then(drawBag);

  /* the order */
  const day = $('#day'),
    d0 = new Date();
  d0.setDate(d0.getDate() + 1);
  const iso = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`;
  day.min = iso;
  day.value = iso;
  $('#form').addEventListener('submit', (e) => {
    e.preventDefault();
    const note = $('#note'),
      bad = [day, $('#name'), $('#tel')].filter((i) => {
        const no = !i.value.trim();
        i.setAttribute('aria-invalid', no);
        return no;
      });
    if (!count.loaf && !count.cro) {
      note.textContent = 'パンを1つ以上選んでください。';
      return;
    }
    if (bad.length) {
      note.textContent = '色のついた欄を入力してください。';
      bad[0].focus();
      return;
    }
    const p = [
        count.loaf && `食パン（${cut}枚切り）${count.loaf}つ`,
        count.cro && `クロワッサン${count.cro}個`,
      ]
        .filter(Boolean)
        .join('、'),
      dd = new Date(day.value + 'T00:00');
    note.textContent = `${dd.getMonth() + 1}月${dd.getDate()}日、${p}。見本のページなので、予約は送られていません。`;
  });

  /* one clock for everything */
  const bar = $('#bar'),
    S2 = sky($('#sky2')),
    foot = $('.foot'),
    lightAt = [['#loaf', 1]];
  let last = 0;
  function horizon(img, c) {
    const a = img.getBoundingClientRect(),
      b = c.getBoundingClientRect();
    return clamp(1 - (a.top + a.height * 0.668 - b.top) / b.height, 0.02, 0.9);
  }
  const near = (e, m = 0) => {
    const b = e.getBoundingClientRect();
    return b.bottom > -m && b.top < innerHeight + m ? b : null;
  };
  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const T = calm ? 8 : now / 1000,
      hb = near(hero);
    if (hb) {
      const p = clamp(-hb.top / (hb.height - innerHeight || 1));
      if (bakeGo && bake < 1) bake = Math.min(1, bake + dt / 5.2);
      const b = Math.max(ease(bake), clamp(p * 3)),
        t = b + ease(clamp((p - 0.12) / 0.7));
      h1.style.opacity = clamp(t * 1.15);
      h2.style.opacity = clamp((t - 1.05) / 0.8);
      harbour.style.setProperty('--hy', `${mix(7, 0, b) + p * -3}%`);
      const im = $('#h0');
      S.draw(t, horizon(im, skyC), T);
      lead.style.opacity = 1 - clamp((p - 0.55) * 4);
      L.forEach((l, i) => {
        paint(l.c, l.f.at(Math.round(b * 31)));
        l.v += (-l.s * 130 - l.v * 7.5) * dt;
        l.s += l.v * dt;
        l.rv += (-l.r * 110 - l.rv * 6.5) * dt;
        l.r += l.rv * dt;
        const out = ease(clamp((p - 0.3) / 0.7)),
          side = i - 1.5,
          bob = calm ? 0 : Math.sin(T * 0.9 + l.bob) * 7 * b,
          pop = Math.sin(clamp(b * 1.5 - i * 0.1) * Math.PI) * 0.035;
        l.c.style.transform = `translate3d(${side * out * innerWidth * 0.1}px,${bob - out * innerHeight * (0.62 + 0.1 * ((i * 7) % 3))}px,0) rotate(${l.r * 14 + side * out * 13}deg) scale(${1 - l.s * 0.55 + pop},${1 + l.s + pop})`;
      });
      if (pieces.length || crumbs.dirty) {
        const k = Math.min(devicePixelRatio, 2);
        if (crumbs.width !== Math.round(crumbs.clientWidth * k)) {
          crumbs.width = Math.round(crumbs.clientWidth * k);
          crumbs.height = Math.round(crumbs.clientHeight * k);
        }
        const g = crumbs.getContext('2d');
        g.setTransform(k, 0, 0, k, 0, 0);
        g.clearRect(0, 0, 9999, 9999);
        crumbs.dirty = pieces.length;
        for (const q of pieces) {
          q.vy += 0.55;
          q.x += q.vx;
          q.y += q.vy;
          q.a += 0.2;
          q.t += dt;
          g.save();
          g.translate(q.x, q.y);
          g.rotate(q.a);
          g.fillStyle = q.c;
          g.fillRect(-q.r, -q.r * 0.6, q.r * 2, q.r * 1.3);
          g.restore();
        }
        pieces = pieces.filter((q) => q.t < 1.6);
      }
    }
    const mb = near(moon);
    if (mb) {
      const p = clamp(-mb.top / (mb.height - innerHeight || 1)),
        q = clamp((innerHeight - mb.top) / (mb.height + innerHeight));
      if (drag === null) {
        turn += tv;
        tv *= 0.94;
      }
      const k = ((Math.round(turn + q * 62) % 48) + 48) % 48;
      paint(cro, C.at(k));
      cro.style.setProperty('--tilt', `${mix(-22, 12, q)}deg`);
      $('.huge').style.setProperty('--tx', `${innerWidth > 760 ? mix(5, -5, q) : 0}%`);
    }
    if (near($('.stage'), 200)) {
      if (shown !== cut) {
        open -= dt * 3.4;
        if (open <= 0) {
          open = 0;
          shown = cut;
        }
      } else open += (want - open) * Math.min(1, dt * 4.5);
      paint(slices, B[shown].at(Math.round(clamp(open) * 9)));
    }
    if (near(bag)) {
      physics();
      drawBag();
    }
    const fb = near(foot);
    if (fb)
      S2.draw(
        2 - 0.55 * clamp((innerHeight - fb.top) / fb.height) * 1.1,
        horizon($('img', foot), $('#sky2')),
        T,
      );
    const y = 40,
      lb = $('#loaf').getBoundingClientRect();
    const dark = lb.top < y && lb.bottom > y;
    bar.classList.toggle('dark', dark);
    bar.classList.toggle('past', hero.getBoundingClientRect().bottom < innerHeight * 0.5);
    bar.style.setProperty(
      '--cutc',
      dark
        ? '#f7c43f'
        : mb && mb.top < y && mb.bottom > y
          ? '#1e2f86'
          : lb.bottom <= y
            ? '#c9432b'
            : '#5a4f96',
    );
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  window.demo = {
    set bake(v) {
      bake = v;
      bakeGo = 1;
    },
    get bake() {
      return bake;
    },
  };
}
