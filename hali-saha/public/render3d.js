'use strict';
/* ============================================================================
 * HALI SAHA - hafif 3D gorunum (Three.js r147, CDN)
 * Yalnizca cizer: konum, animasyon durumu ve efektler game.js'ten "api" ile gelir.
 * Eksenler: X = saha x, Z = saha y, Y = yukseklik (birimler oyunla ayni).
 * Agir hicbir sey yok: golge haritasi yok, 2 isik, oyuncular tek dortgen sprite.
 * ========================================================================== */
window.createRender3D = function (api) {
  const T3 = window.THREE;
  if (!T3) return null;

  const canvas = document.createElement('canvas');
  canvas.id = 'c3';
  let gl;
  const isPC = matchMedia('(pointer: fine)').matches;  // bilgisayarda daha yuksek kalite
  try {
    gl = new T3.WebGLRenderer({ canvas, antialias: isPC, alpha: false, powerPreference: 'high-performance' });
  } catch (_) { return null; }                       // WebGL yok
  document.getElementById('c').after(canvas);

  const { CW, CH, AX, AY, U, GH, GD, TOPD, BR, BOX_HALF } = api;
  const TAU = Math.PI * 2;
  let ratio = isPC ? 2 : 1.5, W = 0, H = 0, lost = false, frameNo = 0;

  gl.setClearColor('#1c3450');
  gl.shadowMap.enabled = false;
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (!lost) { lost = true; api.onLost(); } });

  const scene = new T3.Scene(), camera = new T3.PerspectiveCamera(36, 2, 60, 4200);
  scene.add(new T3.AmbientLight('#ffffff', 0.72));
  const sun = new T3.DirectionalLight('#fff4dc', 0.42);
  sun.position.set(-300, 700, 350);
  scene.add(sun);

  /* ------------------------------------------------------------ Yardimcilar */
  const tex = (c, mip) => {
    const t = new T3.CanvasTexture(c);
    t.generateMipmaps = !!mip;
    t.minFilter = mip ? T3.LinearMipmapLinearFilter : T3.LinearFilter;
    return t;
  };
  const cnv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  // Bir grubun tum GPU kaynaklarini birakir (paylasilan "shared" olanlar haric)
  const shared = new Set();
  const free = o => o.traverse(m => {
    if (m.geometry && !shared.has(m.geometry) && !m.isSprite) m.geometry.dispose();
    if (m.material && !shared.has(m.material)) { if (m.material.map) m.material.map.dispose(); m.material.dispose(); }
  });

  // Yumusak daire: golge ve top izi icin
  const blobC = cnv(64, 64);
  {
    const g = blobC.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.62, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }
  const blobT = tex(blobC);
  const flat = new T3.PlaneGeometry(2, 2); flat.rotateX(-Math.PI / 2);
  // Zemin golgesi: ortasi koyu, kenari yumusak (ShadowMap yok)
  const shadeC = cnv(64, 64);
  {
    const g = shadeC.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.88)'); gr.addColorStop(0.75, 'rgba(255,255,255,.42)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }
  const shadeT = tex(shadeC);
  const blobM = new T3.MeshBasicMaterial({ map: shadeT, color: '#03140a', transparent: true, opacity: 0.56, depthWrite: false });
  shared.add(flat).add(blobM);
  const blob = r => { const m = new T3.Mesh(flat, blobM); m.scale.set(r, 1, r); m.renderOrder = 2; return m; };

  /* ------------------------------------------------- Saha (boyuta gore kurulur) */
  let field = null, led = null, ledC = null, ledG = null, crowd = null, nets = [], flags = [];
  const M = 150;                                     // cizgi disi cim payi

  function buildField() {
    if (field) { scene.remove(field); free(field); }
    W = api.W; H = api.H;
    field = new T3.Group(); nets = []; flags = [];
    const fx = x => x - W / 2, fz = y => y - H / 2;

    // Cim: tek duzlem, seritler ve cizgiler dokuda
    const pw = 2048, k = pw / (W + 2 * M), c = cnv(pw, Math.round((H + 2 * M) * k)), g = c.getContext('2d', { alpha: false });
    g.setTransform(k, 0, 0, k, M * k, M * k);
    api.drawTurf(g, -M, -M, W + M, H + M, 1);
    let sd = 7; const rs = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    g.lineWidth = 1.4;
    for (const col of ['rgba(20,90,40,.25)', 'rgba(220,255,190,.2)']) {
      g.strokeStyle = col; g.beginPath();
      for (let i = 0; i < 700; i++) { const x = -M + rs() * (W + 2 * M), y = -M + rs() * (H + 2 * M); g.moveTo(x, y); g.lineTo(x + 2, y - 7); }
      g.stroke();
    }
    api.drawLight(g, -M, -M, W + 2 * M, H + 2 * M);
    api.drawLines(g);
    const gt = tex(c, true); gt.anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy());
    const grass = new T3.Mesh(new T3.PlaneGeometry(W + 2 * M, H + 2 * M), new T3.MeshLambertMaterial({ map: gt, depthWrite: false }));
    grass.rotation.x = -Math.PI / 2; grass.renderOrder = 0;
    // Dis zemin
    const outer = new T3.Mesh(new T3.PlaneGeometry(W + 2400, H + 2400), new T3.MeshBasicMaterial({ color: '#2c7a3f', depthWrite: false }));
    outer.rotation.x = -Math.PI / 2; outer.renderOrder = -1;
    field.add(outer, grass);

    // LED pano: arkaya yatik 3B bant
    const bw = W + 2 * M, bh = 66, bz = fz(-74);
    ledC = cnv(2048, Math.round(2048 * bh / bw)); ledG = ledC.getContext('2d', { alpha: false });
    const lt = tex(ledC);
    led = new T3.Mesh(new T3.PlaneGeometry(bw, bh), new T3.MeshBasicMaterial({ map: lt }));
    led.position.set(0, bh / 2 + 4, bz); led.rotation.x = -0.22;
    const box = new T3.Mesh(new T3.BoxGeometry(bw + 12, bh + 10, 10), new T3.MeshLambertMaterial({ color: '#16283d' }));
    box.position.set(0, bh / 2 + 4, bz - 7); box.rotation.x = -0.22;
    field.add(box, led);

    // Tribun: egimli tek duzlem
    const cc = cnv(1024, 160), cg = cc.getContext('2d');
    cg.fillStyle = '#24405a'; cg.fillRect(0, 0, 1024, 160);
    const shirts = ['#f0473e', '#2f78ee', '#fff6dd', '#ffc632', '#ff8a5c', '#8fd3ff'], skins = ['#ffd9b3', '#f2bd8c', '#c98a5a', '#8d5a3a'], hairs = ['#2b1d17', '#5a3420', '#b8641f', '#1c1c26'];
    for (let r = 0; r < 5; r++) {
      cg.fillStyle = 'rgba(0,0,0,.18)'; cg.fillRect(0, r * 32, 1024, 4);
      for (let x = 13 + (r & 1) * 13; x < 1024; x += 25.6) {
        if (rs() < 0.1) continue;
        const y = r * 32 + 13;
        cg.fillStyle = shirts[(rs() * 6) | 0]; cg.beginPath(); cg.arc(x, y + 17, 10, Math.PI, TAU); cg.rect(x - 10, y + 16, 20, 10); cg.fill();
        cg.fillStyle = skins[(rs() * 4) | 0]; cg.beginPath(); cg.arc(x, y, 7.5, 0, TAU); cg.fill();
        cg.fillStyle = hairs[(rs() * 4) | 0]; cg.beginPath(); cg.arc(x, y - 1.5, 7.7, Math.PI, TAU); cg.fill();
      }
    }
    const ct = tex(cc, true); ct.wrapS = T3.RepeatWrapping; ct.repeat.x = (bw + 900) / 1024;
    crowd = new T3.Mesh(new T3.PlaneGeometry(bw + 900, 190), new T3.MeshBasicMaterial({ map: ct }));
    crowd.rotation.x = -0.75; crowd.position.set(0, 138, bz - 92); crowd.userData.y = 138;
    field.add(crowd);

    // Alcak yan panolar
    for (const s of [-1, 1]) {
      const b = new T3.Mesh(new T3.BoxGeometry(12, 30, H + 150), new T3.MeshLambertMaterial({ color: '#35587a' }));
      b.position.set(s * (W / 2 + M), 15, 0); field.add(b);
    }

    // Kose bayraklari
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const pole = new T3.Mesh(new T3.CylinderGeometry(1.5, 1.5, 48, 6), new T3.MeshLambertMaterial({ color: '#fff6dd', emissive: '#443f33' }));
      pole.position.set(sx * W / 2, 24, sz * H / 2);
      const geo = new T3.PlaneGeometry(26, 17, 5, 1); geo.translate(-sx * 13, 0, 0);
      const fl = new T3.Mesh(geo, new T3.MeshBasicMaterial({ color: '#ffc632', side: T3.DoubleSide }));
      fl.position.set(sx * W / 2, 39, sz * H / 2);
      field.add(pole, fl); flags.push({ geo, base: Float32Array.from(geo.attributes.position.array), p: sx + sz * 2 });
    }

    // Kaleler
    const white = new T3.MeshLambertMaterial({ color: '#ffffff', emissive: '#333333' }), grey = new T3.MeshLambertMaterial({ color: '#c3ced8' });
    const rod = (a, b, r, m) => {
      const d = new T3.Vector3().subVectors(b, a), o = new T3.Mesh(new T3.CylinderGeometry(r, r, d.length(), 8), m);
      o.position.addVectors(a, b).multiplyScalar(0.5);
      o.quaternion.setFromUnitVectors(new T3.Vector3(0, 1, 0), d.normalize());
      field.add(o);
    };
    const { GY1, GY2 } = api;
    for (const side of [0, 1]) {
      const s = side ? 1 : -1, P = (o, y, h) => new T3.Vector3(fx(side ? W : 0) + s * o, h, fz(y));
      for (const y of [GY1, GY2]) {
        rod(P(0, y, 0), P(0, y, GH), 4.2, white);
        rod(P(0, y, 1), P(GD, y, 1), 1.8, grey);
        rod(P(GD, y, 1), P(TOPD, y, GH), 1.8, grey);
        rod(P(0, y, GH), P(TOPD, y, GH), 1.8, grey);
        const sh = blob(9); sh.position.set(fx(side ? W : 0), 0.5, fz(y)); field.add(sh);
      }
      rod(P(0, GY1 - 4, GH), P(0, GY2 + 4, GH), 4.2, white);
      rod(P(GD, GY1, 1), P(GD, GY2, 1), 1.8, grey);
      rod(P(TOPD, GY1, GH), P(TOPD, GY2, GH), 1.8, grey);

      // Ag: tek LineSegments; yalnizca dalgalanirken guncellenir
      const pts = [];                                // [disa mesafe, y, yukseklik]
      const panel = (nu, nv, fn) => {
        for (let i = 0; i <= nu; i++) for (let j = 0; j < nv; j++) pts.push(fn(i / nu, j / nv), fn(i / nu, (j + 1) / nv));
        for (let j = 0; j <= nv; j++) for (let i = 0; i < nu; i++) pts.push(fn(i / nu, j / nv), fn((i + 1) / nu, j / nv));
      };
      const mix = (a, b, t) => a + (b - a) * t;
      panel(18, 7, (u, v) => [mix(GD, TOPD, v), mix(GY1, GY2, u), GH * v]);
      panel(3, 18, (u, v) => [TOPD * u, mix(GY1, GY2, v), GH]);
      for (const y of [GY1, GY2]) panel(5, 7, (u, v) => [mix(GD, TOPD, v) * u, y, GH * v]);
      const geo = new T3.BufferGeometry();
      geo.setAttribute('position', new T3.BufferAttribute(new Float32Array(pts.length * 3), 3));
      const ln = new T3.LineSegments(geo, new T3.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5, depthWrite: false }));
      ln.frustumCulled = false; ln.renderOrder = 3;
      field.add(ln);
      nets.push({ pts, geo, s, gx: fx(side ? W : 0), live: true });
    }
    scene.add(field);
  }

  function waveNets() {
    nets.forEach((n, i) => {
      const on = api.net[i].on;
      if (!on && !n.live) return;
      n.live = on;                                   // durunca bir kez daha duz hale yaz
      const a = n.geo.attributes.position.array;
      n.pts.forEach((q, k) => {
        a[k * 3] = n.gx + n.s * (q[0] + api.netAt(i, q)); a[k * 3 + 1] = q[2]; a[k * 3 + 2] = q[1] - H / 2;
      });
      n.geo.attributes.position.needsUpdate = true;
    });
  }
  // Kose bayraklari: 5 noktali serit ruzgarda dalgalanir
  function waveFlags(now) {
    for (const f of flags) {
      const a = f.geo.attributes.position;
      for (let i = 0; i < a.count; i++) { const x = f.base[i * 3], u = Math.abs(x) / 26; a.array[i * 3 + 2] = Math.sin(now / 170 + u * 3.2 + f.p) * 5 * u; a.array[i * 3 + 1] = f.base[i * 3 + 1] * (1 - u * 0.75) - u * 3; }
      a.needsUpdate = true;
    }
  }

  /* ----------------------------------------------------------------- Top */
  const ballG = new T3.SphereGeometry(BR, 22, 16);
  const ballT = tex(ballTexture(), true);
  const ball = new T3.Mesh(ballG, new T3.MeshLambertMaterial({ map: ballT, emissive: '#2a2a2a' }));
  // Oyuncunun arkasinda kalinca da secilsin: derinlik testsiz soluk kopya
  const ghost = new T3.Mesh(ballG, new T3.MeshBasicMaterial({ map: ballT, transparent: true, opacity: 0.38, depthTest: false, depthWrite: false }));
  ghost.renderOrder = 8;
  const ballSh = blob(BR);
  scene.add(ball, ghost, ballSh);

  function ballTexture() {                           // futbol topu deseni, kure acilimi
    const w = 256, h = 128, c = cnv(w, h), g = c.getContext('2d'), im = g.createImageData(w, h);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const pent = api.PENT.map(f => {
      const e = f.p.map((p, i) => cross(p, f.p[(i + 1) % 5]));
      const sg = Math.sign(dot(e[0], f.c));
      return { c: f.c, e: e.map(v => v.map(x => x * sg)) };
    });
    const seam = api.SEAM.map(([a, b]) => { const n = cross(a, b), l = Math.hypot(...n); return { n: n.map(x => x / l), m: a.map((x, i) => x + b[i]), a, b }; });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const th = (y + 0.5) / h * Math.PI, ph = (x + 0.5) / w * TAU;
      const d = [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)];
      let v = 255;
      for (const s of seam) if (Math.abs(dot(s.n, d)) < 0.028 && dot(s.m, d) > 0 && dot(d, s.a) > dot(s.a, s.b) - 0.02 && dot(d, s.b) > dot(s.a, s.b) - 0.02) v = 165;
      for (const p of pent) if (dot(p.c, d) > 0.85 && p.e.every(n => dot(n, d) >= 0)) v = 32;
      const k = (y * w + x) * 4;
      im.data[k] = v; im.data[k + 1] = v; im.data[k + 2] = v === 32 ? 46 : v; im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    return c;
  }

  /* ------------------------------------------------------------- Oyuncular
   * Her karakter+takim icin bir kez kare atlasi hazirlanir (8 kosu, durus,
   * 2 sut, kapma). Oyun sirasinda yalnizca dokunun UV kaymasi degisir. */
  const CELL_W = 300, PADX = 21, COLS = 8, ROWS = 2, atlases = new Map();
  function atlas(char, team) {
    const key = char * 2 + team, have = atlases.get(key);
    if (have) return have;
    const sp = api.sprites[char] && api.sprites[char][team];
    if (!sp) return null;                            // gorsel daha inmedi
    const k = 128 / CELL_W, c = cnv(1024, Math.round(CH * k) * ROWS), g = c.getContext('2d'), ch = c.height / ROWS;
    const src = api.shrink(sp.full, 0.5);
    g.imageSmoothingQuality = 'high';
    const cell = (i, v, kick) => {
      const x = i % COLS * 128, y = (i / COLS | 0) * ch;
      g.save();
      g.beginPath(); g.rect(x + 1, y + 1, 126, ch - 2); g.clip();
      g.translate(x + (AX + PADX) * k, y + AY * k); g.scale(k, k);
      api.drawSprite(g, src, 0.5, v, kick);
      g.restore();
    };
    for (let i = 0; i < 8; i++) cell(i, { run: 1, phase: i / 8 * TAU }, 0);
    cell(8, { run: 0, phase: 0 }, 0);
    cell(9, { run: 0.2, phase: 0 }, 0.5);
    cell(10, { run: 0.2, phase: 0 }, 1);
    cell(11, { run: 0, phase: 0 }, -0.6);            // sut gerilmesi
    const a = { t: tex(c, true), n: 0 };
    atlases.set(key, a);
    return a;
  }

  const players = new Map();
  const SW = CELL_W * U, SH = CH * U, CY = (CH - AY) / CH, CX = (AX + PADX) / CELL_W;

  function label(text, me) {
    const c = cnv(256, 48), g = c.getContext('2d');
    g.font = '800 30px ' + api.FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = 8; g.strokeStyle = 'rgba(12,38,25,.8)'; g.strokeText(text, 128, 25, 244);
    g.fillStyle = me ? '#ffe07a' : '#fff'; g.fillText(text, 128, 25, 244);
    const s = new T3.Sprite(new T3.SpriteMaterial({ map: tex(c), transparent: true, depthTest: false, depthWrite: false }));
    s.scale.set(132, 24.75, 1); s.center.set(0.5, 1); s.renderOrder = 10;
    return s;
  }
  function dropPlayer(id) {
    const o = players.get(id);
    for (const g of o.gh) { scene.remove(g.s); g.map.dispose(); g.s.material.dispose(); }
    scene.remove(o.spr, o.sh, o.nm);
    o.spr.material.map.dispose(); o.spr.material.dispose();
    o.nm.material.map.dispose(); o.nm.material.dispose();
    if (--o.at.n === 0) { o.at.t.dispose(); atlases.delete(o.akey); }
    players.delete(id);
  }
  function getPlayer(p) {
    const me = p.id === api.myId, name = api.tag(p), key = p.r.char + '|' + p.r.team + '|' + name + '|' + me;
    let o = players.get(p.id);
    if (o && o.key === key) return o;
    if (o) dropPlayer(p.id);
    const at = atlas(p.r.char, p.r.team);
    if (!at) return null;
    at.n++;
    const map = at.t.clone();                        // ayni goruntu, ayri UV (GPU'da tek kopya)
    map.needsUpdate = true;
    const spr = new T3.Sprite(new T3.SpriteMaterial({ map, transparent: true, alphaTest: 0.35 }));
    spr.renderOrder = 5;
    o = { key, akey: p.r.char * 2 + p.r.team, at, spr, map, sh: blob(24), nm: label(name, me), gh: [] };
    scene.add(spr, o.sh, o.nm);
    players.set(p.id, o);
    return o;
  }

  // Atlas karesini sec; w < 0 ise aynali
  function setFrame(map, spr, f, w) {
    const c = f % COLS, row = f / COLS | 0, s = w < 0 ? -1 : 1;
    map.repeat.set(s / COLS, 1 / ROWS);
    map.offset.set((c + (s < 0 ? 1 : 0)) / COLS, 1 - (row + 1) / ROWS);
    spr.center.set(s < 0 ? 1 - CX : CX, CY);
  }
  // Calim izi: oyuncu basina en fazla 3 silik kopya, ilk calimda olusturulur
  function drawGhosts(o, v) {
    while (o.gh.length < v.ghosts.length) {
      const map = o.at.t.clone(); map.needsUpdate = true;
      const s = new T3.Sprite(new T3.SpriteMaterial({ map, transparent: true, depthWrite: false, color: '#e6dcff' }));
      s.renderOrder = 4; scene.add(s); o.gh.push({ s, map });
    }
    o.gh.forEach((g, i) => {
      const q = v.ghosts[i];
      g.s.visible = !!q;
      if (!q) return;
      setFrame(g.map, g.s, ((q.phase / TAU * 8 | 0) % 8 + 8) % 8, q.w);
      g.s.scale.set(SW * Math.abs(q.w), SH, 1);
      g.s.position.set(q.x - W / 2, 1, q.y - H / 2 - 1);
      g.s.material.rotation = -Math.sign(q.w) * 0.2;
      g.s.material.opacity = 0.42 * (1 - q.age / api.GHOST_LIFE);
    });
  }

  function drawPlayers() {
    for (const o of players.values()) o.seen = false;
    for (const p of api.ents) {
      const o = p.v && getPlayer(p);
      if (!o) continue;
      o.seen = true;
      const v = p.v, run = v.run, kick = v.kick > 0 ? Math.sin((1 - v.kick / 0.24) * Math.PI) : 0, act = Math.max(kick, v.slide, v.dive * 0.5);
      const x = p.x - W / 2, z = p.y - H / 2, hop = Math.abs(Math.sin(v.phase)) * run;
      const f = act > 0.66 ? 10 : act > 0.25 ? 9 : v.wind > 0.35 && run < 0.4 ? 11 : run > 0.25 ? ((v.phase / TAU * 8 + 0.5 | 0) % 8 + 8) % 8 : 8;
      setFrame(o.map, o.spr, f, v.dir * v.turn);     // saga normal, sola aynali; rulette doner
      if (v.ghosts.length || o.gh.length) drawGhosts(o, v);
      const br = (1 - run) * Math.sin(v.idle * 1.3) * 0.014;
      o.spr.scale.set(SW * Math.abs(v.turn) * (1 - hop * 0.045 + (run - hop) * 0.035), SH * (1 + br + hop * 0.06 - (run - hop) * 0.05), 1);
      o.spr.position.set(x - v.dir * v.dive * 26, 1 + hop * 6 + v.slide * 9 + v.dive * 13 + v.air * 24, z);
      o.spr.material.rotation = -v.dir * (Math.sin(v.phase) * 0.045 * run + (v.sprint ? 0.1 : 0.035) * run - kick * 0.14 - v.slide * 1.2 - v.wind * 0.11 + v.lean * 0.32 + v.dive * v.tilt) + (v.stun && v.slide < 0.3 && v.dive < 0.3 ? Math.sin(v.idle * 9) * 0.09 : 0);
      o.sh.position.set(x - v.dir * v.slide * 16, 0.6, z); o.sh.scale.set(25 - hop * 4 + (v.slide + v.dive) * 14, 1, 17 - hop * 3);
      o.nm.position.set(x, 0, z + 14); o.nm.visible = api.inGame;
    }
    for (const [id, o] of players) if (!o.seen) dropPlayer(id);
  }

  /* ----------------------------------- Kendi oyuncunun isareti + sut gucu */
  const mark = new T3.Group();
  {
    const m = new T3.MeshBasicMaterial({ color: '#ffe07a', transparent: true, opacity: 0.92, depthWrite: false, side: T3.DoubleSide });
    const r = new T3.Mesh(new T3.RingGeometry(27, 30.5, 36), m); r.rotation.x = -Math.PI / 2;
    const s = new T3.Shape(); s.moveTo(51, 0); s.lineTo(37, 8.5); s.lineTo(37, -8.5);
    const a = new T3.Mesh(new T3.ShapeGeometry(s), m); a.rotation.x = -Math.PI / 2;
    r.renderOrder = a.renderOrder = 3;
    mark.add(r, a); scene.add(mark);
  }
  const ac = cnv(64, 48);
  { const g = ac.getContext('2d'); g.lineJoin = 'round'; g.lineWidth = 7; g.strokeStyle = '#17324a'; g.fillStyle = '#ffc632'; g.beginPath(); g.moveTo(8, 7); g.lineTo(56, 7); g.lineTo(32, 41); g.closePath(); g.stroke(); g.fill(); }
  const over = (o, map) => { const s = new T3.Sprite(new T3.SpriteMaterial({ map: map || null, color: '#ffffff', transparent: true, depthTest: false, depthWrite: false })); s.renderOrder = o; scene.add(s); return s; };
  const arrow = over(11, tex(ac)); arrow.scale.set(20, 15, 1);
  const pbg = over(11), pfg = over(12);
  pbg.material.color.set('#17324a'); pbg.scale.set(58, 11, 1); pbg.center.set(0.5, 0); pfg.center.set(0, 0);

  const sc = cnv(48, 48);
  { const g = sc.getContext('2d'); g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = '#17324a'; g.fillStyle = '#ffd23e'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, q = i & 1 ? 9 : 20; g.lineTo(24 + Math.cos(a) * q, 24 + Math.sin(a) * q); } g.closePath(); g.stroke(); g.fill(); }
  const starT = tex(sc), stars = Array.from({ length: 8 }, () => { const s = over(11, starT); s.scale.set(15, 15, 1); s.visible = false; return s; });

  // Fare nisani: zeminde kesikli cizgi + ok ucu
  const aimG = new T3.Group(), aimM = new T3.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false, side: T3.DoubleSide }), dots = [];
  {
    const dot = new T3.CircleGeometry(2.8, 10); dot.rotateX(-Math.PI / 2);
    for (let i = 0; i < 17; i++) { const d = new T3.Mesh(dot, aimM); d.renderOrder = 3; dots.push(d); aimG.add(d); }
    const sh = new T3.Shape(); sh.moveTo(20, 0); sh.lineTo(0, 10); sh.lineTo(0, -10);
    const tip = new T3.Mesh(new T3.ShapeGeometry(sh), aimM); tip.rotation.x = -Math.PI / 2; tip.renderOrder = 3;
    dots.push(tip); aimG.add(tip); scene.add(aimG);
  }
  function drawAim(me, now) {
    const a = api.aim;
    aimG.visible = !!me && a.show;
    if (!aimG.visible) return;
    const k = api.chargeK(now);
    aimM.opacity = api.inp.kick ? 0.95 : 0.55;
    aimM.color.set(k > 0.8 ? '#ff6a5e' : k > 0.45 ? '#ffc632' : '#ffffff');
    aimG.position.set(me.x - W / 2, 1, me.y - H / 2); aimG.rotation.y = -Math.atan2(a.y, a.x);
    dots.forEach((d, i) => { if (i === 17) d.position.x = a.len + 4; else { d.position.x = 38 + i * 12; d.visible = d.position.x < a.len; } });
  }
  // Ekran noktasi -> saha koordinati (zemin duzlemi)
  const pk = new T3.Vector3();
  function pick(px, py) {
    pk.set(px / innerWidth * 2 - 1, 1 - py / innerHeight * 2, 0.5).unproject(camera).sub(camera.position);
    if (pk.y > -1e-3) return [camera.position.x + pk.x * 9 + W / 2, -200];   // ufkun ustu: sahanin ust tarafi
    const t = -camera.position.y / pk.y;
    return [camera.position.x + pk.x * t + W / 2, camera.position.z + pk.z * t + H / 2];
  }

  const right = new T3.Vector3();
  function drawSelf(me, now) {
    mark.visible = arrow.visible = !!me;
    pbg.visible = pfg.visible = !!me && api.inp.kick;
    if (!me) return;
    const x = me.x - W / 2, z = me.y - H / 2;
    mark.position.set(x, 0.9, z); mark.rotation.y = -me.v.a;
    arrow.position.set(x, SH + 27 + Math.sin(now / 220) * 2.5, z);
    if (!api.inp.kick) return;
    const k = Math.min(1, Math.max(0.06, api.chargeK(now)));
    pbg.position.set(x, SH + 40, z);
    pfg.position.set(x, SH + 43, z).addScaledVector(right.setFromMatrixColumn(camera.matrixWorld, 0), -26);
    pfg.scale.set(52 * k, 7, 1);
    pfg.material.color.set(k > 0.8 ? '#f0473e' : k > 0.45 ? '#ffc632' : '#fff6dd');
  }

  /* --------------------------------------------------------------- Efektler */
  const MAXP = 260, pg = new T3.BufferGeometry(), pp = new Float32Array(MAXP * 3), pc = new Float32Array(MAXP * 3);
  pg.setAttribute('position', new T3.BufferAttribute(pp, 3)); pg.setAttribute('color', new T3.BufferAttribute(pc, 3));
  const cloud = new T3.Points(pg, new T3.PointsMaterial({ size: 11, vertexColors: true }));
  cloud.frustumCulled = false; scene.add(cloud);
  const colors = new Map();
  const col = s => { let c = colors.get(s); if (!c) colors.set(s, c = new T3.Color(s[0] === '#' ? s : '#efe9c4')); return c; };
  const rings = [0, 1, 2, 3, 4, 5].map(() => {
    const m = new T3.Mesh(new T3.RingGeometry(0.84, 1, 28), new T3.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.renderOrder = 3; m.visible = false; scene.add(m); return m;
  });
  // Alevler + aura: yumusak doku, renk + saydamlik nokta basina
  const MAXF = 110, fg = new T3.BufferGeometry(), fp = new Float32Array(MAXF * 3), fc = new Float32Array(MAXF * 4);
  fg.setAttribute('position', new T3.BufferAttribute(fp, 3)); fg.setAttribute('color', new T3.BufferAttribute(fc, 4));
  const fire = new T3.Points(fg, new T3.PointsMaterial({ size: 40, map: blobT, vertexColors: true, transparent: true, depthWrite: false }));
  fire.frustumCulled = false; fire.renderOrder = 6; scene.add(fire);
  const gc = cnv(64, 64);
  { const g = gc.getContext('2d'), gr = g.createRadialGradient(32, 32, 3, 32, 32, 32); gr.addColorStop(0, 'rgba(255,150,30,.8)'); gr.addColorStop(0.5, 'rgba(250,85,20,.42)'); gr.addColorStop(1, 'rgba(230,50,20,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }
  const aura = over(4, tex(gc)); aura.material.depthTest = true; aura.visible = false;

  // Top izi: incelen tek serit (12 sprite yerine 1 cizim)
  const TN = 13, tg = new T3.BufferGeometry(), tp = new Float32Array(TN * 6), tc = new Float32Array(TN * 8), ti = [];
  for (let i = 0; i < TN - 1; i++) ti.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  tg.setAttribute('position', new T3.BufferAttribute(tp, 3)); tg.setAttribute('color', new T3.BufferAttribute(tc, 4)); tg.setIndex(ti);
  const tail = new T3.Mesh(tg, new T3.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T3.DoubleSide }));
  tail.frustumCulled = false; tail.renderOrder = 4; tail.visible = false; scene.add(tail);

  function drawEffects() {
    let n = 0, r = 0, fl = 0;
    const put = (x, y, z, c) => { if (n >= MAXP) return; pp[n * 3] = x; pp[n * 3 + 1] = y; pp[n * 3 + 2] = z; pc[n * 3] = c.r; pc[n * 3 + 1] = c.g; pc[n * 3 + 2] = c.b; n++; };
    for (const p of api.parts) {
      if (p.k === 2) {
        if (r > 5) continue;
        const m = rings[r++], f = 1 - p.age / p.life, s = p.r * (1.3 - f);
        m.visible = true; m.position.set(p.x - W / 2, 1.2, p.y - H / 2); m.scale.set(s, s, 1); m.material.opacity = f * 0.85; m.material.color.set(p.c);
      } else if (p.k === 3) {
        if (fl >= MAXF) continue;
        const f = 1 - p.age / p.life, c = col(api.flameCol(p));
        fp[fl * 3] = p.x - W / 2; fp[fl * 3 + 1] = p.z * 0.73 + 4; fp[fl * 3 + 2] = p.y - H / 2 - p.z * 0.68 - 8;   // sprite kameraya yatik: alev hep arkasinda
        fc[fl * 4] = c.r; fc[fl * 4 + 1] = c.g; fc[fl * 4 + 2] = c.b; fc[fl * 4 + 3] = 0.8 * Math.min(1, f * 1.6); fl++;
      } else if (p.k === 0 ? p.age < p.life * 0.85 : true) put(p.x - W / 2, p.z + 2, p.y - H / 2, col(p.c));
    }
    for (; r < 6; r++) rings[r].visible = false;
    fg.setDrawRange(0, fl); fire.visible = fl > 0;
    if (fl) fg.attributes.position.needsUpdate = fg.attributes.color.needsUpdate = true;
    const hot = api.fireId && api.ents.find(p => p.v && p.id === api.fireId);
    aura.visible = !!hot;
    if (hot) { const q = 1 + Math.sin(performance.now() / 90) * 0.07; aura.position.set(hot.x - W / 2, 38, hot.y - H / 2 - 6); aura.scale.set(112 * q, 140 * q, 1); }
    let s = 0;                                       // topu kaptiranin basinda donen yildizlar
    for (const p of api.ents) if (p.v && p.v.lock) for (let i = 0; i < 4 && s < stars.length; i++) {
      const a = p.v.idle * 3 + i * TAU / 4, m = stars[s++];
      m.visible = true; m.position.set(p.x - W / 2 + Math.cos(a) * 21, SH + 8, p.y - H / 2 + Math.sin(a) * 14); m.material.rotation = p.v.idle * 2;
    }
    for (; s < stars.length; s++) stars[s].visible = false;
    pg.setDrawRange(0, n);
    pg.attributes.position.needsUpdate = pg.attributes.color.needsUpdate = true;

    const tr = api.trail, N = tr.length, k = Math.min(1, api.trailT / 0.25), pwr = api.trailPow, tcol = col(pwr ? '#ff9628' : api.trailHot ? '#ffcf6b' : '#ffffff');
    tail.visible = N > 2;
    if (!tail.visible) return;
    for (let i = 0; i < N; i++) {
      const q = tr[i], a = tr[Math.max(0, i - 1)], b = tr[Math.min(N - 1, i + 1)], f = i / (N - 1);
      // Genislik ekranda harekete dik: kamera egimi icin derinlik ve yukseklik birlikte
      const dx = b[2] - a[2], dy = (b[3] - a[3]) * 0.72 - (b[4] - a[4]) * 0.7, d = Math.hypot(dx, dy) || 1, w = BR * (pwr ? 1.35 : 0.95) * f, ox = -dy / d * w, oy = -dx / d * w;
      const x = q[2] - W / 2, y = q[4] + BR, z = q[3] - H / 2;
      tp.set([x + ox, y + oy * 0.7, z - oy * 0.72, x - ox, y - oy * 0.7, z + oy * 0.72], i * 6);
      const h = pwr ? f * f * 0.7 : 0, al = (pwr ? 0.95 * f : 0.55 * f * f) * k;   // guclu sutta topa dogru sariya parlar
      for (const e of [0, 4]) tc.set([tcol.r + (1 - tcol.r) * h, tcol.g + (0.95 - tcol.g) * h, tcol.b + (0.6 - tcol.b) * h, al], i * 8 + e);
    }
    tg.setDrawRange(0, (N - 1) * 6);
    tg.attributes.position.needsUpdate = tg.attributes.color.needsUpdate = true;
  }

  /* ------------------------- Zemin isaretleri: bariyer, kayma izi, bulut, kart */
  const wall = new T3.Group();
  const wc = cnv(64, 4);
  { const g = wc.getContext('2d'), q = g.createLinearGradient(0, 0, 64, 0); q.addColorStop(0, 'rgba(255,255,255,.95)'); q.addColorStop(0.07, 'rgba(255,255,255,.5)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 4); }
  const wallT = tex(wc), mkWall = () => new T3.MeshBasicMaterial({ map: wallT, color: '#8feaff', transparent: true, depthWrite: false, side: T3.DoubleSide });
  const wFloor = new T3.Mesh(new T3.PlaneGeometry(1, 1), mkWall()), wUp = new T3.Mesh(new T3.PlaneGeometry(1, 1), mkWall());
  wFloor.rotation.x = -Math.PI / 2;
  wUp.geometry.applyMatrix4(new T3.Matrix4().makeBasis(new T3.Vector3(0, 1, 0), new T3.Vector3(0, 0, 1), new T3.Vector3(1, 0, 0)));   // dik perde: parlak kenar yerde
  wFloor.renderOrder = 2; wUp.renderOrder = 7;
  wall.add(wFloor, wUp); wall.visible = false; scene.add(wall);
  // Kaleci topu tutarken ceza sahasi perdesi: on yuz + zemin isigi
  const hBox = new T3.Group(), hF = new T3.Mesh(wFloor.geometry, mkWall()), hU = new T3.Mesh(wUp.geometry, mkWall());
  const hL = new T3.LineSegments(new T3.EdgesGeometry(new T3.PlaneGeometry(210, 2 * BOX_HALF)), new T3.LineBasicMaterial({ color: '#d6faff' }));
  hF.rotation.x = hL.rotation.x = -Math.PI / 2; hF.renderOrder = 2; hU.renderOrder = 7;
  hF.scale.set(210, 2 * BOX_HALF, 1); hF.position.y = 1.3; hU.scale.set(1, 46, 2 * BOX_HALF); hU.position.y = 23; hL.position.y = 1.8;
  hBox.add(hF, hU, hL); hBox.visible = false; scene.add(hBox);

  const skc = cnv(64, 32);
  { const g = skc.getContext('2d'); g.fillStyle = 'rgba(92,74,38,.8)'; g.fillRect(2, 4, 60, 9); g.fillRect(2, 19, 60, 7); g.fillStyle = 'rgba(24,84,40,.7)'; g.fillRect(2, 14, 60, 3); }
  const skT = tex(skc), skidM = Array.from({ length: 8 }, () => { const m = new T3.Mesh(flat, new T3.MeshBasicMaterial({ map: skT, transparent: true, depthWrite: false })); m.renderOrder = 1; m.visible = false; scene.add(m); return m; });
  const clouds = [0, 1].map(() => { const m = new T3.Mesh(flat, new T3.MeshBasicMaterial({ map: blobT, color: '#08281e', transparent: true, opacity: 0.13, depthWrite: false })); m.renderOrder = 1; scene.add(m); return m; });
  const cardS = over(12); cardS.visible = false;

  function drawGround(now) {
    const st = api.view.set;
    wall.visible = !!st && st[1] >= 0;
    const hb = api.holdBy;
    hBox.visible = !!hb;
    if (hb) {
      const t = hb.r.team, k = 0.75 + Math.sin(now / 180) * 0.25;
      hBox.position.set(t ? W / 2 - 105 : 105 - W / 2, 0, 0); hU.position.x = t ? -105 : 105;
      hF.scale.x = t ? -210 : 210; hF.material.opacity = 0.5 * k; hU.material.opacity = 0.45 * k;
    }
    if (wall.visible) {
      const s = st[2], k = 0.75 + Math.sin(now / 180) * 0.25;
      wall.position.set(st[1] - W / 2, 0, 0);
      wFloor.scale.set(s * 64, H, 1); wFloor.position.set(s * 32, 1.4, 0); wFloor.material.opacity = 0.75 * k;
      wUp.scale.set(1, 58, H); wUp.position.set(0, 29, 0); wUp.material.opacity = 0.5 * k;
    }
    skidM.forEach((m, i) => {
      const q = api.skids[i], d = q ? Math.hypot(q.x1 - q.x0, q.y1 - q.y0) : 0;
      m.visible = d > 6;
      if (!m.visible) return;
      m.position.set((q.x0 + q.x1) / 2 - W / 2, 0.4, (q.y0 + q.y1) / 2 - H / 2);
      m.scale.set(d / 2 + 6, 1, 11); m.rotation.y = -Math.atan2(q.y1 - q.y0, q.x1 - q.x0);
      m.material.opacity = 0.75 * Math.min(1, (api.SKID_LIFE - q.age) / 2);
    });
    clouds.forEach((m, i) => { m.visible = api.rich; if (!m.visible) return; const c = api.cloudPos(now, i); m.position.set(c.x - W / 2, 0.3, c.y - H / 2); m.scale.set(c.w / 2, 1, c.h / 2); });
    const cp = api.ents.find(p => p.v && p.v.card > 0);
    cardS.visible = !!cp;
    if (cp) {
      const u = Math.min(1, (1.8 - cp.v.card) * 5);
      cardS.material.color.set(cp.v.blue ? '#2f78ee' : '#ffd21f'); cardS.material.rotation = -0.12;
      cardS.position.set(cp.x - W / 2, SH + 34 + u * 10, cp.y - H / 2); cardS.scale.set(19 * Math.max(0.1, Math.abs(Math.cos((1 - u) * 6))), 27, 1);
    }
  }

  /* --------------------------------------------------------------- Kamera */
  // Telefonda kamera daha yuksek ve geride, hedef hafif asagida: tuslar sahayi ortmesin
  const PITCH = isPC ? 0.75 : 0.86, BACK = isPC ? 1.04 : 1.13, DOWN = isPC ? 0 : -26, look = new T3.Vector3(0, 0, 0);
  let snap = true;
  function moveCamera(dt, me) {
    // Genislik ~1200 birim gorunecek kadar uzakta: saha boyu ekrana sigar
    const vt = Math.tan(camera.fov * Math.PI / 360), need = Math.min(W + 120, 1180 + (W - 1400) * 0.25);
    const D = Math.max(need / (2 * vt * camera.aspect), (H * 0.8 + 40) / (2 * vt)) * BACK;
    const half = D * vt * camera.aspect, v = api.view;
    const free = me && v.phase !== 4 && v.phase !== 1;
    let tx = (free ? me.x * 0.55 + v.bx * 0.45 : v.bx) - W / 2, tz = (free ? me.y * 0.5 + v.by * 0.5 : v.by) - H / 2;
    const lim = Math.max(0, W / 2 + (isPC ? 270 : 420) - half);
    tx = Math.min(lim, Math.max(-lim, tx));
    tz = tz * 0.42 - 74 - (api.cheerT > 0 ? 40 : 0);
    // Telefonda kenarlara yaklasinca saha biraz daha yukari cikar: oyuncu tuslarin altinda kalmaz
    const edge = isPC ? 0 : Math.max(0, Math.abs((free ? me.x : v.bx) / W - 0.5) * 2 - 0.35) * 260;
    // Kendi oyuncun (yoksa top) alt kenardan tasmasin
    tz = Math.max(tz, (free ? me.y : v.by) - H / 2 - (D * 0.354 - 105 - edge));
    const e = snap ? 1 : 1 - Math.exp(-4.5 * dt); snap = false;
    look.x += (tx - look.x) * e; look.z += (tz - look.z) * e;
    const s = api.shake * 0.8, jx = s * (Math.random() * 2 - 1), jy = s * (Math.random() * 2 - 1);
    camera.position.set(look.x * 0.94 + jx, D * Math.sin(PITCH) + jy, look.z + D * Math.cos(PITCH));
    camera.lookAt(look.x + jx, jy + DOWN, look.z);
    camera.updateMatrixWorld();
  }

  // Top ekran disinda mi? (kenar oku game.js'teki DOM isaretiyle gosterilir)
  const pr = new T3.Vector3();
  function ballOnScreen() {
    pr.copy(ball.position).project(camera);
    api.pointer(pr.x, pr.y, Math.abs(pr.x) > 1.02 || Math.abs(pr.y) > 1.02);
  }

  const mat = new T3.Matrix4();
  function render(dt, now, me) {
    if (lost) return;
    if (W !== api.W || H !== api.H) { buildField(); snap = true; }
    frameNo++;
    if (frameNo % 2) { api.paintBoard(ledG, ledC.width, ledC.height); led.material.map.needsUpdate = true; }   // 30 FPS yeter
    crowd.position.y = crowd.userData.y + (api.cheerT > 0 ? Math.abs(Math.sin(now / 95)) * 9 * Math.min(1, api.cheerT) : 0);
    waveNets(); waveFlags(now);

    const v = api.view, m = api.ballMatrix();
    ball.position.set(v.bx - W / 2, v.bz + BR, v.by - H / 2);
    // Oyun ekseni (x, y, yukari) -> Three ekseni (x, yukari, z)
    mat.set(m[0], m[2], m[1], 0, m[6], m[8], m[7], 0, m[3], m[5], m[4], 0, 0, 0, 0, 1);
    ball.quaternion.setFromRotationMatrix(mat);
    ghost.position.copy(ball.position); ghost.quaternion.copy(ball.quaternion);
    const bs = BR * (1.15 + v.bz / 110);
    ballSh.position.set(ball.position.x, 0.7, ball.position.z); ballSh.scale.set(bs, 1, bs * 0.85);

    moveCamera(dt, me);
    drawPlayers(); drawSelf(me, now); drawAim(me, now); drawEffects(); drawGround(now); ballOnScreen();
    gl.render(scene, camera);
  }

  function resize(w, h) {
    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio));
    gl.setSize(w, h, false);
    camera.aspect = w / h;
    camera.setViewOffset(w, h, 0, -22, w, h);        // ustteki skor tabelasi panoyu ortmesin
    snap = true;
  }

  return {
    render, resize, pick,
    info: () => ({ calls: gl.info.render.calls, tri: gl.info.render.triangles, tex: gl.info.memory.textures, geo: gl.info.memory.geometries }),
    // Zorlanan telefonda cozunurluk dusur; daha dusemiyorsa false
    lower() { if (ratio <= 1) return false; ratio = ratio > 1.5 ? 1.5 : ratio > 1.25 ? 1.25 : 1; resize(innerWidth, innerHeight); return true; },
    dispose() {
      lost = true;
      for (const id of [...players.keys()]) dropPlayer(id);
      free(scene); flat.dispose(); blobM.dispose(); blobT.dispose(); ballT.dispose(); shadeT.dispose();
      gl.dispose(); gl.forceContextLoss(); canvas.remove();
    }
  };
};
