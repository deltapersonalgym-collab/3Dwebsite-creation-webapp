{
  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches,
    clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    ease = (t) => t * t * (3 - 2 * t),
    mix = (a, b, t) => a + (b - a) * t,
    pad = (n) => String(n).padStart(2, '0');

  /* numbered pictures: a coarse set first, then the ones between */
  function frames(k, n) {
    const im = Array(n).fill(null);
    let on = false;
    const load = (i) =>
      new Promise((ok) => {
        if (im[i]) return ok();
        const x = new Image();
        x.decoding = 'async';
        x.onload = () => {
          im[i] = x;
          ok();
        };
        x.onerror = ok;
        x.src = `img/${k}-${pad(i)}.webp`;
      });
    return {
      n,
      im,
      start() {
        if (on) return on;
        const q = [...Array(n).keys()].sort(
          (a, b) =>
            (a % 8 ? (a % 4 ? (a % 2 ? 3 : 2) : 1) : 0) -
              (b % 8 ? (b % 4 ? (b % 2 ? 3 : 2) : 1) : 0) || a - b,
        );
        return (on = Promise.all(
          [...Array(6)].map(async () => {
            while (q.length) await load(q.shift());
          }),
        ));
      },
      at(i) {
        for (let d = 0; d < n; d++) {
          if (im[i - d]) return im[i - d];
          if (im[i + d]) return im[i + d];
        }
        return null;
      },
    };
  }
  const fit = (c) => {
    const k = Math.min(devicePixelRatio, 2),
      w = Math.round(c.clientWidth * k),
      h = Math.round(c.clientHeight * k);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      c.was = null;
    }
    return [w, h];
  };
  /* a picture on black: fills wide windows, keeps the whole object in upright ones. Returns where it lies. */
  function put(c, x, dy, zoom = 1, dx = 0) {
    const [w, h] = fit(c);
    const s = (w < h ? (w * 1.36) / 16 : Math.max(w / 16, h / 9) * 0.97) * zoom,
      W = s * 16,
      H = s * 9,
      X = (w - W) / 2 + dx * w,
      Y = (h - H) / 2 + dy * h,
      key = `${x?.src}|${X | 0}|${Y | 0}|${W | 0}`;
    if (x && c.was !== key) {
      const g = c.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      g.drawImage(x, X, Y, W, H);
      c.was = key;
    }
    return [X / w, Y / h, W / w, H / h];
  }
  const near = (e) => {
    const b = e.getBoundingClientRect();
    return b.bottom > 0 && b.top < innerHeight ? b : null;
  };

  /* the film */
  const A = frames('a', 84),
    R = frames('r', 48),
    film = $('#film'),
    sec = $('.film'),
    beats = $$('.beat'),
    parts = $$('#parts li');
  A.start();
  let t0 = 0,
    pos = 0;
  function drawFilm(now, dt) {
    const b = near(sec);
    if (!b) return;
    const p = clamp(-b.top / (b.height - innerHeight || 1)),
      up = innerWidth < innerHeight;
    if (A.im[0] && A.im[8] && !t0) t0 = now;
    // the first light passes by itself; the rest follows the page
    const intro = t0 ? (calm ? 1 : clamp((now - t0) / 3400)) * 15 : 0,
      want = Math.max(intro, mix(15, 83, clamp((p - 0.04) / 0.78)));
    pos = p === 0 && want < pos ? want : pos + (want - pos) * (calm ? 1 : Math.min(1, dt * 9));
    const open = ease(clamp((p - 0.55) / 0.25)),
      dy = up ? -0.1 : mix(mix(-0.055, -0.02, clamp(p * 4)), -0.05, open),
      q = put(film, A.at(Math.round(pos)), dy, up ? 1 : mix(1, 0.93, open), up ? 0 : 0.055 * open);
    for (const e of beats) {
      const a = +e.dataset.from,
        z = +e.dataset.to,
        o = clamp((p - a) / 0.05) * clamp((z - p) / 0.05);
      e.style.opacity = o;
    }
    const o = ease(clamp((p - 0.82) / 0.08));
    parts.forEach((e, i) => {
      const y = up ? +e.dataset.y * (i === 1 ? 1.02 : 0.8) : +e.dataset.y;
      e.style.opacity = o;
      e.style.left = `${clamp(q[0] + q[2] * e.dataset.x, 0.17, 0.84) * 100}%`;
      e.style.top = `${(q[1] + q[3] * y) * 100}%`;
    });
  }

  /* sand on a plate: particles leave the places that move and gather on the still lines */
  const sand = $('#sand'),
    low = $('.low'),
    hz = $('#hz'),
    MODES = [
      [1, 4, 1],
      [2, 5, -1],
      [3, 5, 1],
      [1, 6, -1],
      [4, 6, 1],
      [3, 7, -1],
      [5, 7, 1],
      [2, 8, 1],
      [4, 8, -1],
      [6, 8, 1],
      [3, 9, 1],
      [5, 9, -1],
      [7, 9, 1],
    ];
  let burst = 0,
    far = null,
    N = innerWidth < 760 ? 9000 : 20000,
    P = null,
    gl = null,
    ready = false,
    press = false,
    tone = 0.35,
    heat = 0,
    mode = MODES[3],
    home = null,
    size = [0, 0];
  function makeHome(w, h) {
    const c = document.createElement('canvas'),
      k = 700 / Math.max(w, h),
      W = Math.round(w * k),
      H = Math.round(h * k);
    c.width = W;
    c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true }),
      f = Math.min(W * 0.46, H * 0.62);
    g.font = `300 ${f}px Hahmlet, serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    if ('letterSpacing' in g) g.letterSpacing = `${-f * 0.06}px`;
    g.fillText('온음', W / 2, H * 0.45);
    const d = g.getImageData(0, 0, W, H).data,
      pts = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (d[(y * W + x) * 4 + 3] > 120) pts.push((x / W) * 2 - 1, 1 - (y / H) * 2);
    home = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const j = (((Math.random() * pts.length) / 2) | 0) * 2;
      home[i * 2] = pts[j] + ((Math.random() - 0.5) * 2) / W;
      home[i * 2 + 1] = pts[j + 1] + ((Math.random() - 0.5) * 2) / H;
    }
  }
  function startSand() {
    gl = sand.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) return;
    const sh = (k, s) => {
        const o = gl.createShader(k);
        gl.shaderSource(o, s);
        gl.compileShader(o);
        return o;
      },
      p = gl.createProgram();
    gl.attachShader(
      p,
      sh(
        gl.VERTEX_SHADER,
        'attribute vec2 a;attribute float s;uniform float k;varying float v;void main(){v=s;gl_Position=vec4(a,0.,1.);gl_PointSize=k*(.7+s*.9);}',
      ),
    );
    gl.attachShader(
      p,
      sh(
        gl.FRAGMENT_SHADER,
        'precision mediump float;varying float v;void main(){vec2 d=gl_PointCoord-.5;float q=smoothstep(.5,.2,length(d));gl_FragColor=vec4(mix(vec3(.62,.36,.19),vec3(1.,.88,.72),v)*q*.85,q);}',
      ),
    );
    gl.linkProgram(p);
    gl.useProgram(p);
    const loc = (n) => gl.getAttribLocation(p, n),
      sb = new Float32Array(N).map(() => Math.random());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, sb, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc('s'));
    gl.vertexAttribPointer(loc('s'), 1, gl.FLOAT, false, 0, 0);
    gl.pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.pb);
    gl.enableVertexAttribArray(loc('a'));
    gl.vertexAttribPointer(loc('a'), 2, gl.FLOAT, false, 0, 0);
    gl.uk = gl.getUniformLocation(p, 'k');
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    P = new Float32Array(N * 2).map(() => Math.random() * 2 - 1);
    ready = true;
  }
  function drawSand(dt) {
    if (!near(low)) return;
    if (!ready) {
      if (gl === null) startSand();
      if (!ready) return;
    }
    const [w, h] = fit(sand);
    if (size[0] !== w || size[1] !== h) {
      size = [w, h];
      makeHome(w, h);
    }
    heat += ((press ? 1 : 0) - heat) * Math.min(1, dt * (press ? 7 : 2.2));
    const [n, m, sg] = mode,
      PI = Math.PI,
      asp = w / h,
      sx = asp > 1 ? asp : 1,
      sy = asp > 1 ? 1 : 1 / asp,
      st = dt * 60;
    burst = Math.max(0, burst - dt);
    const G = (0.028 / (n * n + m * m)) * 2;
    if (burst > 0) for (let i = 0; i < N * 2; i++) P[i] += (far[i] - P[i]) * Math.min(1, dt * 9);
    else if (press)
      for (let i = 0; i < N; i++) {
        const x = P[i * 2] * sx,
          y = P[i * 2 + 1] * sy,
          a = n * PI * x * 0.5,
          b = m * PI * y * 0.5,
          c = m * PI * x * 0.5,
          d = n * PI * y * 0.5,
          f = Math.cos(a) * Math.cos(b) + sg * Math.cos(c) * Math.cos(d),
          gx = -n * Math.sin(a) * Math.cos(b) - sg * m * Math.sin(c) * Math.cos(d),
          gy = -m * Math.cos(a) * Math.sin(b) - sg * n * Math.cos(c) * Math.sin(d),
          j = (Math.abs(f) * 0.022 + 0.006) * st;
        P[i * 2] = clamp(
          P[i * 2] + (-f * gx * G * st + (Math.random() - 0.5) * j) / sx,
          -1.02,
          1.02,
        );
        P[i * 2 + 1] = clamp(
          P[i * 2 + 1] + (-f * gy * G * st + (Math.random() - 0.5) * j) / sy,
          -1.02,
          1.02,
        );
      }
    else {
      const k = Math.min(1, dt * 4.2) * (1 - heat * 0.8),
        j = 0.0006 + heat * 0.004;
      for (let i = 0; i < N * 2; i++)
        P[i] += (home[i] - P[i]) * k * (0.4 + ((i * 7919) % 97) / 97) + (Math.random() - 0.5) * j;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(gl.uk, Math.min(devicePixelRatio, 2) * (innerWidth < 760 ? 1.3 : 1.6));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.pb);
    gl.bufferData(gl.ARRAY_BUFFER, P, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.POINTS, 0, N);
  }
  /* the tone: a sine with two soft overtones, so that small loudspeakers can play it too */
  let ac = null,
    osc = [],
    out = null;
  const pitch = () => Math.round(mix(40, 110, tone));
  function sound(on) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    if (!ac) {
      if (!on) return;
      ac = new C();
      out = ac.createGain();
      out.gain.value = 0;
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      out.connect(lp);
      lp.connect(ac.destination);
      osc = [
        [1, 0.55],
        [2, 0.22],
        [3, 0.09],
      ].map(([k, v]) => {
        const o = ac.createOscillator(),
          g = ac.createGain();
        g.gain.value = v;
        o.connect(g);
        g.connect(out);
        o.start();
        o.k = k;
        return o;
      });
    }
    ac.resume?.();
    const t = ac.currentTime;
    for (const o of osc) o.frequency.setTargetAtTime(pitch() * o.k, t, 0.04);
    out.gain.setTargetAtTime(on ? 0.5 : 0, t, on ? 0.12 : 0.35);
  }
  function tune(x) {
    tone = clamp(x);
    mode = MODES[Math.min(MODES.length - 1, Math.floor(tone * MODES.length))];
    hz.textContent = `${pitch()} Hz`;
    if (press) sound(true);
  }
  const begin = () => {
      if (!press && heat < 0.3) {
        far ||= new Float32Array(N * 2).map(() => Math.random() * 2 - 1);
        burst = 0.38;
      }
      press = true;
      low.classList.add('on');
      tune(tone);
    },
    end = () => {
      if (!press) return;
      press = false;
      low.classList.remove('on');
      sound(false);
    };
  sand.addEventListener('pointerdown', (e) => {
    sand.setPointerCapture(e.pointerId);
    const b = sand.getBoundingClientRect();
    tone = (e.clientX - b.left) / b.width;
    begin();
  });
  sand.addEventListener('pointermove', (e) => {
    if (press) {
      const b = sand.getBoundingClientRect();
      tune((e.clientX - b.left) / b.width);
    }
  });
  for (const k of ['pointerup', 'pointercancel', 'blur']) sand.addEventListener(k, end);
  sand.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('visibilitychange', () => document.hidden && end());
  sand.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) begin();
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      tune(tone + (e.key === 'ArrowRight' ? 0.08 : -0.08));
    }
  });
  sand.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') end();
  });

  /* the turntable */
  const round = $('#round'),
    dot = $('#dot');
  let ang = 5,
    av = 0,
    grab = null,
    touched = false;
  round.addEventListener('pointerdown', (e) => {
    grab = e.clientX;
    touched = true;
    round.setPointerCapture(e.pointerId);
  });
  round.addEventListener('pointermove', (e) => {
    if (grab === null) return;
    av = ((e.clientX - grab) * 48) / Math.min(innerWidth, 1100);
    ang += av;
    grab = e.clientX;
  });
  for (const k of ['pointerup', 'pointercancel'])
    round.addEventListener(k, () => {
      grab = null;
    });
  round.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      av += 0.9;
      touched = true;
    }
    if (e.key === 'ArrowLeft') {
      av -= 0.9;
      touched = true;
    }
  });
  new IntersectionObserver(
    (es, o) => {
      if (es[0].isIntersecting) {
        o.disconnect();
        R.start();
      }
    },
    { rootMargin: '2400px' },
  ).observe(round);
  function drawRound(dt) {
    if (!near(round)) return;
    if (grab === null) {
      ang += av;
      av *= Math.pow(0.02, dt);
      if (!touched && !calm) ang += dt * 3.2;
    }
    const i = ((Math.round(ang) % 48) + 48) % 48;
    put(round, R.at(i), 0, 1.02);
    dot.style.left = `${((((ang % 48) + 48) % 48) / 48) * 100}%`;
  }

  $('#form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = [$('#name'), $('#mail'), $('#text')],
      bad = f.filter((i) => {
        const no = !i.value.trim() || !i.checkValidity();
        i.setAttribute('aria-invalid', no);
        return no;
      });
    if (bad.length) {
      $('#note').textContent =
        bad[0] === f[1] && f[1].value ? '이메일 주소를 확인해 주세요.' : '빈칸을 채워 주세요.';
      bad[0].focus();
      return;
    }
    $('#note').textContent = '견본 페이지라 문의가 실제로 전송되지는 않습니다.';
  });
  let last = 0;
  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    drawFilm(now, dt);
    drawSand(dt);
    drawRound(dt);
    requestAnimationFrame(tick);
  }
  document.fonts.load('300 40px Hahmlet', '온음').finally(() => {
    size = [0, 0];
  });
  requestAnimationFrame(tick);
  window.demo = {
    begin,
    end,
    tune,
    get pos() {
      return pos;
    },
  };
}

/* on phones the name leaves the bar once the first view is past, so that it never lies over text */
{
  const bar = document.querySelector('.bar'),
    film = document.querySelector('.film'),
    f = () => bar.classList.toggle('past', film.getBoundingClientRect().bottom < innerHeight * 0.9);
  addEventListener('scroll', f, { passive: true });
  f();
}
