'use strict';
/* ============================================================================
 * HALI SAHA - otoriter oyun sunucusu
 * Grafik yok, veritabani yok. Yalnizca vektor matematigi + kisa diziler.
 * ========================================================================== */
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;

const app = express();
app.disable('x-powered-by');
app.get('/healthz', (_req, res) => res.type('text').send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server, {
  perMessageDeflate: false,   // CPU/RAM tasarrufu
  httpCompression: false,
  maxHttpBufferSize: 2048,    // istemci mesajlari cok kucuk; buyugu reddet
  pingInterval: 5000,         // kopan telefonu hizli fark et
  pingTimeout: 8000
});

/* ---------------------------------------------------------------- Sabitler */
const TICK = 30;              // saniyedeki sunucu adimi = gonderilen paket
const DT = 1 / TICK;
const SUB = 2;                // adim basina fizik alt adimi (60 Hz carpisma)
const SDT = DT / SUB;

const W = 1400, H = 800;      // saha (game.js ile ayni olmali)
const GOAL_HALF = 110, GOAL_DEPTH = 62;
const GY1 = H / 2 - GOAL_HALF, GY2 = H / 2 + GOAL_HALF;
const PR = 22, BR = 13, POST_R = 5;
const OUT = 36;               // oyuncu cizginin bu kadar disina cikabilir
const CIRCLE = 120;
const HEAD_H = 46;            // top bundan yuksekteyse oyuncunun ustunden gecer

const WALK = 235, SPRINT = 335, ACCEL = 9, TURN = 13;
const KICK_REACH = PR + BR + 18, DRIBBLE_REACH = PR + BR + 14;
const CHARGE_TIME = 0.8;

const MATCH_TIME = 180, GOAL_LIMIT = 5;
const GOAL_PAUSE = 2, COUNTDOWN = 3, END_PAUSE = 7, KICKOFF_MAX = 6;

const MAX_TEAM = 5, MAX_SPEC = 10, MAX_ROOMS = 25;

const WARM = 0, COUNT = 1, KICKOFF = 2, PLAY = 3, GOAL = 4, END = 5;
const EV_KICK = 1, EV_BOUNCE = 2, EV_GOAL = 3, EV_WHISTLE = 4, EV_END = 5;

// characterId: 0 Thanos, 1 Baristo, 2 Ozi, 3 Usman, 4 Sercu, 5 Misafir, 6 bot kaleci
const GUEST = 5, KEEPER = 6;
const KEEPER_HOLD = 5;        // kaleci topu en fazla bu kadar saniye tutar
const KEEPER_ZONE = 260;      // topu almak icin kaleden bu kadar uzaklasabilir
const KEEPER_REACH = 58;      // eliyle uzanabildigi top yuksekligi
const CATCH_SPEED = 640;      // bundan sert sutlari tutamaz, celer
// Kirmizi (sol) takima gore santra dizilisi; mavi icin aynalanir
const SLOTS = [[W / 2 - 145, H / 2], [430, 230], [430, 570], [190, H / 2], [540, 130]];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* --------------------------------------------------------------- Oda sinifi */
class Room {
  constructor(code) {
    this.code = code;
    this.ch = 'r:' + code;
    this.members = new Map();       // socket.id -> uye
    this.players = [];              // yalnizca sahadakiler (hizli dongu icin)
    this.nextId = 1;
    this.tick = 0;
    this.phase = WARM;
    this.timer = 0;
    this.clock = MATCH_TIME;
    this.score = [0, 0];
    this.kickTeam = 0;
    this.warmGoal = false;
    this.lastTouch = null;
    this.bounceCd = 0;
    this.queue = [];                // bu adimin olaylari
    this.keeper = null;             // eksik takimin bot kalecisi
    this.ball = { x: W / 2, y: H / 2, z: 0, vx: 0, vy: 0, vz: 0 };
  }

  count(team) {
    let n = 0;
    for (const m of this.members.values()) if (m.team === team) n++;
    return n;
  }

  // Ozel karakterler odada tektir; secilen doluysa (or. 6. oyuncu) Misafir verilir
  freeChar(id) {
    return id < GUEST && this.players.some(p => p.characterId === id) ? GUEST : id;
  }
  takenChars() {
    let mask = 0;
    for (const p of this.players) if (p.characterId < GUEST) mask |= 1 << p.characterId;
    return mask;
  }

  create(sid, name, team, characterId) {
    return {
      id: this.nextId++, sid, name, team, characterId, bot: characterId === KEEPER,
      x: 0, y: 0, vx: 0, vy: 0, a: team === 1 ? Math.PI : 0,
      ix: 0, iy: 0, sprint: false, holding: false,
      charge: 0, kickBuf: 0, kickPow: 0, kickCd: 0, kickAnim: 0,
      noDribble: 0, stamina: 100, tired: false,
      holdT: 0, passTo: null, passT: 0              // yalnizca kaleci kullanir
    };
  }

  add(socket, name, team, characterId) {
    const m = this.create(socket.id, name, team, team < 2 ? this.freeChar(characterId) : characterId);
    this.members.set(socket.id, m);
    if (team < 2) {
      this.players.push(m);
      this.place(m, this.players.filter(p => p.team === team && !p.bot).length - 1);
    }
    this.syncKeeper();
    this.roster();
    return m;
  }

  remove(sid) {
    const m = this.members.get(sid);
    if (!m) return;
    this.members.delete(sid);
    const i = this.players.indexOf(m);
    if (i >= 0) this.players.splice(i, 1);
    if (this.lastTouch === m) this.lastTouch = null;
    if (this.keeper && this.keeper.passTo === m) this.keeper.passTo = null;
    if (this.members.size) { this.syncKeeper(); this.roster(); }
  }

  // Takimlar esit degilse eksik takima 1 bot kaleci; esitlenince kaldirilir
  syncKeeper() {
    const r = this.count(0), b = this.count(1), want = r === b ? -1 : r < b ? 0 : 1;
    const k = this.keeper;
    if ((k ? k.team : -1) === want) return;
    if (k) {
      this.players.splice(this.players.indexOf(k), 1);
      if (this.lastTouch === k) this.lastTouch = null;
      this.keeper = null;
    }
    if (want >= 0) {
      this.keeper = this.create('', '', want, KEEPER);
      this.players.push(this.keeper);
      this.place(this.keeper, 0);
    }
  }

  roster() {
    const list = [];
    if (this.keeper) list.push([this.keeper.id, '', this.keeper.team, KEEPER]);
    for (const m of this.members.values()) list.push([m.id, m.name, m.team, m.characterId]);
    io.to(this.ch).emit('r', list);
  }

  event(...args) { this.queue.push([this.tick, ...args]); }

  place(p, slot) {
    const s = p.bot ? [48, H / 2] : SLOTS[slot % SLOTS.length];
    let x = s[0];
    // Santrayi kullanan takimin ilk oyuncusu topun hemen yaninda baslar
    if (slot === 0 && !p.bot && this.kickTeam === p.team && this.phase !== WARM) x = W / 2 - 60;
    p.x = p.team === 0 ? x : W - x;
    p.y = s[1];
    p.vx = p.vy = 0;
    p.a = p.team === 0 ? 0 : Math.PI;
    p.charge = p.kickBuf = p.noDribble = p.holdT = p.passT = 0;
    p.passTo = null;
  }

  resetBall() {
    const b = this.ball;
    b.x = W / 2; b.y = H / 2; b.z = b.vx = b.vy = b.vz = 0;
    this.lastTouch = null;
  }

  lineUp() {
    const n = [0, 0];
    for (const p of this.players) this.place(p, p.bot ? 0 : n[p.team]++);
    this.resetBall();
  }

  startMatch() {
    this.score = [0, 0];
    this.clock = MATCH_TIME;
    this.kickTeam = Math.random() < 0.5 ? 0 : 1;
    this.phase = COUNT;
    this.timer = COUNTDOWN;
    this.warmGoal = false;
    for (const p of this.players) { p.stamina = 100; p.tired = false; }
    this.lineUp();
  }

  kickoff() {
    this.phase = KICKOFF;
    this.timer = KICKOFF_MAX;
    this.lineUp();
    this.event(EV_WHISTLE);
  }

  endMatch() {
    this.phase = END;
    this.timer = END_PAUSE;
    const [r, b] = this.score;
    this.event(EV_END, r === b ? 2 : r > b ? 0 : 1);
  }

  /* ----------------------------------------------------------- Ana adim */
  step() {
    this.tick++;
    let red = 0, blue = 0;
    for (const p of this.players) if (!p.bot) p.team === 0 ? red++ : blue++;   // bot mac baslatmaz
    const live = red > 0 && blue > 0;

    if (this.phase === WARM && live) this.startMatch();
    else if (this.phase !== WARM && !live && !this.warmGoal) {
      // Bir takim bosaldi: serbest antrenmana don
      this.phase = WARM;
      this.score = [0, 0];
      this.clock = MATCH_TIME;
      this.resetBall();
    }

    switch (this.phase) {
      case COUNT:
        if ((this.timer -= DT) <= 0) this.kickoff();
        break;
      case KICKOFF:
        if ((this.timer -= DT) <= 0 || this.lastTouch) this.phase = PLAY;
        break;
      case PLAY:
        if ((this.clock -= DT) <= 0) { this.clock = 0; this.endMatch(); }
        break;
      case GOAL:
        if ((this.timer -= DT) <= 0) {
          if (this.warmGoal) { this.warmGoal = false; this.phase = WARM; this.resetBall(); }
          else if (this.score[0] >= GOAL_LIMIT || this.score[1] >= GOAL_LIMIT) this.endMatch();
          else this.kickoff();
        }
        break;
      case END:
        if ((this.timer -= DT) <= 0) this.startMatch();
        break;
    }

    if (this.bounceCd > 0) this.bounceCd -= DT;
    if (this.keeper) this.keeperThink(this.keeper);
    for (let i = 0; i < SUB; i++) this.physics(SDT);
    // Once konum paketi: olay once giderse soket mesgul gorunur ve volatile paket atlanir
    io.to(this.ch).volatile.emit('s', this.snapshot());
    for (const e of this.queue) io.to(this.ch).emit('e', e);
    this.queue.length = 0;
  }

  /* -------------------------------------------------------- Bot kaleci
   * Adim basina birkac vektor islemi. Normal oyuncu gibi girdi uretir. */
  keeperThink(k) {
    const b = this.ball, left = k.team === 0, s = left ? 1 : -1, gx = left ? 0 : W;
    k.ix = k.iy = 0; k.sprint = false;
    if (k.passT > 0 && (k.passT -= DT) <= 0) k.passTo = null;
    if (this.phase === COUNT || this.phase === END || this.phase === GOAL) { k.holdT = 0; k.passTo = null; return; }

    const d = Math.hypot(b.x - k.x, b.y - k.y);
    let nearest = true, foe = 1e9;                   // topa en yakin kisi kaleci mi?
    for (const p of this.players) {
      if (p === k) continue;
      const q = Math.hypot(b.x - p.x, b.y - p.y);
      if (q < d) nearest = false;
      if (p.team !== k.team && q < foe) foe = q;
    }

    // Pas istegi: top elinde ya da cok yakininda
    if (k.passTo && b.z < HEAD_H && (k.holdT > 0 || (nearest && d < KICK_REACH + 22))) { this.keeperPass(k, k.passTo); return; }
    if (k.holdT > 0) {
      if ((k.holdT -= DT) <= 0) this.keeperPass(k, null);   // kimse istemezse oyunu kilitleme
      return;
    }

    const depth = (b.x - gx) * s;                    // topun kale cizgisine uzakligi
    let tx, ty;
    if (nearest && k.noDribble <= 0 && depth < KEEPER_ZONE && b.z < HEAD_H && (d < foe - 12 || depth < 90)) {
      tx = b.x; ty = b.y;                            // sahipsiz topu al
      k.sprint = d > 70;
    } else {
      // Kale onunde dur, topun Y'sini izle; top kaleye geliyorsa varacagi Y'ye git
      const line = 34 + clamp(depth * 0.07, 0, 46);
      tx = gx + s * line;
      ty = H / 2 + (b.y - H / 2) * clamp(1 - depth / 1900, 0.35, 0.8);
      const vx = -b.vx * s;
      if (vx > 260 && depth > line) {
        ty = b.y + b.vy * Math.min(1.2, (depth - line) / vx);
        k.sprint = Math.abs(ty - k.y) > 45;
      }
      ty = clamp(ty, GY1 + 8, GY2 - 8);
    }
    const dx = tx - k.x, dy = ty - k.y, m = Math.hypot(dx, dy);
    if (m > 5) { const f = Math.min(1, m / 34) / m; k.ix = dx * f; k.iy = dy * f; }
  }

  keeperPass(k, to) {
    const b = this.ball, s = k.team === 0 ? 1 : -1;
    k.holdT = k.passT = 0; k.passTo = null;
    if (!to) {                                       // sure doldu: rakipten en uzak arkadas
      let best = -1;
      for (const p of this.players) {
        if (p === k || p.team !== k.team) continue;
        let free = 1e9;
        for (const e of this.players) if (e.team !== k.team) free = Math.min(free, Math.hypot(e.x - p.x, e.y - p.y));
        if (free > best) { best = free; to = p; }
      }
    }
    let tx = W / 2, ty = k.y < H / 2 ? 200 : 600, sp = 760;   // arkadas yoksa uzaklastir
    if (to) {
      const d0 = Math.hypot(to.x - k.x, to.y - k.y);
      sp = clamp(260 + d0 * 0.95, 380, 980);
      const lead = Math.min(0.7, d0 / sp);           // kosu yoluna
      tx = clamp(to.x + to.vx * lead, 30, W - 30);
      ty = clamp(to.y + to.vy * lead, 30, H - 30);
    }
    let dx = tx - k.x, dy = ty - k.y;
    if (dx * s < 12) dx = 12 * s;                    // asla kendi kalesine dogru
    const d = Math.hypot(dx, dy), nx = dx / d, ny = dy / d;
    // Pas yolunda rakip varsa ve mesafe uygunsa ustunden asir
    let block = false;
    for (const e of this.players) {
      if (e.team === k.team) continue;
      const ex = e.x - k.x, ey = e.y - k.y, al = ex * nx + ey * ny;
      if (al > 0 && al < d - 40 && Math.abs(ex * ny - ey * nx) < 42) block = true;
    }
    b.x = k.x + nx * (PR + BR + 2);
    b.y = clamp(k.y + ny * (PR + BR + 2), BR, H - BR);
    b.z = 0;
    b.vx = nx * sp; b.vy = ny * sp;
    b.vz = block && d > 430 ? 290 : 0;
    k.a = Math.atan2(ny, nx);
    k.kickAnim = 0.18; k.noDribble = 0.9;
    this.lastTouch = k;
    this.event(EV_KICK, Math.round(b.x), Math.round(b.y), 35, k.id);
  }

  /* ------------------------------------------------------------- Fizik */
  physics(dt) {
    const ps = this.players, b = this.ball;
    const inNet = this.phase === GOAL;             // golden sonra top agda kalir
    const frozen = this.phase === COUNT || this.phase === END;

    for (const p of ps) this.movePlayer(p, dt, frozen);

    // Oyuncu - oyuncu (esit kutle)
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i], c = ps[j];
        let dx = c.x - a.x, dy = c.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 >= 4 * PR * PR) continue;
        if (d2 < 1e-4) { dx = 1; dy = 0; d2 = 1; }
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
        const push = (2 * PR - d) / 2;
        a.x -= nx * push; a.y -= ny * push;
        c.x += nx * push; c.y += ny * push;
        const rel = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (rel < 0) {
          const k = rel * 0.65;
          a.vx += nx * k; a.vy += ny * k;
          c.vx -= nx * k; c.vy -= ny * k;
        }
      }
    }
    for (const p of ps) this.boundPlayer(p);

    // Dribling yardimi: topa en yakin oyuncu topu onunde tutar.
    // Ikinci oyuncu da neredeyse ayni mesafedeyse top sahipsizdir (ikili mucadele).
    const gk = this.keeper;
    if (gk && gk.holdT > 0 && !frozen && !inNet) {
      // Top kalecinin elinde: onunde sabit, rakip mudahale edemez
      const s = gk.team === 0 ? 1 : -1;
      b.x = gk.x + s * (PR + BR); b.y = clamp(gk.y, BR, H - BR);
      b.z = b.vx = b.vy = b.vz = 0;
      gk.a = s > 0 ? 0 : Math.PI;
      return;
    }

    if (!frozen && !inNet && b.z < 14) {
      let best = null, d1 = 1e9, d2 = 1e9;
      for (const p of ps) {
        if (p.bot) continue;                         // kaleci surmez, tutar
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        if (d < d1) { d2 = d1; d1 = d; best = p; } else if (d < d2) d2 = d;
      }
      if (best && d1 < DRIBBLE_REACH && d2 - d1 > 7 && best.noDribble <= 0) {
        const rv = Math.hypot(b.vx - best.vx, b.vy - best.vy);
        if (rv < 430) {
          const lead = PR + BR + (best.sprinting ? 9 : 3);
          const tx = best.x + Math.cos(best.a) * lead;
          const ty = best.y + Math.sin(best.a) * lead;
          const k = Math.min(1, (best.sprinting ? 7 : 11) * dt);
          b.vx += (best.vx + (tx - b.x) * 9 - b.vx) * k;
          b.vy += (best.vy + (ty - b.y) * 9 - b.vy) * k;
          this.lastTouch = best;
        }
      }
    }

    if (!inNet) for (const p of ps) this.playerBall(p, dt, frozen);
    this.moveBall(dt);
  }

  movePlayer(p, dt, frozen) {
    let ix = p.ix, iy = p.iy;
    if (frozen) ix = iy = 0;
    const mag = Math.hypot(ix, iy);
    const moving = mag > 0.12;

    // Dayaniklilik
    p.sprinting = p.sprint && moving && !p.tired && !frozen;
    if (p.sprinting) {
      p.stamina -= 28 * dt;
      if (p.stamina <= 0) { p.stamina = 0; p.tired = true; }
    } else {
      p.stamina = Math.min(100, p.stamina + 17 * dt);
      if (p.stamina > 22) p.tired = false;
    }

    const top = (p.sprinting ? SPRINT : WALK) * (p.holding ? 0.85 : 1);
    const k = Math.min(1, ACCEL * dt);
    p.vx += ((moving ? ix * top : 0) - p.vx) * k;
    p.vy += ((moving ? iy * top : 0) - p.vy) * k;
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    if (moving) {
      let d = Math.atan2(iy, ix) - p.a;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      p.a += clamp(d, -TURN * dt, TURN * dt);
      p.a = Math.atan2(Math.sin(p.a), Math.cos(p.a));
    }

    if (p.holding && !frozen) p.charge = Math.min(1, p.charge + dt / CHARGE_TIME);
    if (p.kickBuf > 0) p.kickBuf -= dt;
    if (p.kickCd > 0) p.kickCd -= dt;
    if (p.kickAnim > 0) p.kickAnim -= dt;
    if (p.noDribble > 0) p.noDribble -= dt;
  }

  boundPlayer(p) {
    p.x = clamp(p.x, -OUT, W + OUT);
    if (p.bot) p.x = p.team === 0 ? clamp(p.x, PR, W / 2 - PR) : clamp(p.x, W / 2 + PR, W - PR);   // yari sahayi gecmez
    p.y = clamp(p.y, -OUT, H + OUT);

    // Kale direkleri
    for (let s = 0; s < 2; s++) {
      const gx = s ? W : 0;
      for (let k = 0; k < 2; k++) {
        const gy = k ? GY2 : GY1;
        const dx = p.x - gx, dy = p.y - gy;
        const d = Math.hypot(dx, dy), min = PR + POST_R;
        if (d < min && d > 1e-3) { p.x = gx + dx / d * min; p.y = gy + dy / d * min; }
      }
    }
    // Yan aglar: cizgi disindayken kaleye yandan girilemez / cikilamaz
    if (p.x < 0 || p.x > W) {
      for (const gy of [GY1, GY2]) {
        const d = p.y - gy;
        if (Math.abs(d) < PR) p.y = gy + (d < 0 ? -PR : PR);
      }
    }

    // Santra: herkes kendi yarisinda, rakip orta yuvarlagin disinda
    if (this.phase === KICKOFF || this.phase === COUNT) {
      if (p.team === 0) p.x = Math.min(p.x, W / 2 - PR);
      else p.x = Math.max(p.x, W / 2 + PR);
      if (p.team !== this.kickTeam) {
        const dx = p.x - W / 2, dy = p.y - H / 2, d = Math.hypot(dx, dy);
        const min = CIRCLE + PR;
        if (d < min && d > 1e-3) { p.x = W / 2 + dx / d * min; p.y = H / 2 + dy / d * min; }
      }
    }
  }

  playerBall(p, dt, frozen) {
    const b = this.ball;
    if (b.z > (p.bot ? KEEPER_REACH : HEAD_H)) return;
    let dx = b.x - p.x, dy = b.y - p.y;
    let d = Math.hypot(dx, dy);

    // Sut (180 ms tampon: topa varmadan biraz once basilsa da gecerli)
    if (!frozen && p.kickBuf > 0 && p.kickCd <= 0 && d < KICK_REACH) {
      const pow = p.kickPow, sp = 430 + pow * 540;
      const cx = Math.cos(p.a), cy = Math.sin(p.a);
      b.vx = cx * sp + p.vx * 0.25;
      b.vy = cy * sp + p.vy * 0.25;
      b.vz = pow > 0.3 ? 110 + (pow - 0.3) * 320 : 0;
      p.kickBuf = 0; p.kickCd = 0.25; p.kickAnim = 0.18; p.noDribble = 0.4;
      this.lastTouch = p;
      this.event(EV_KICK, Math.round(b.x), Math.round(b.y), Math.round(pow * 100), p.id);
      return;
    }

    // Kaleci: cok sert olmayan topu yakalar
    if (p.bot && !frozen && p.noDribble <= 0 && d < PR + BR + 5 && Math.hypot(b.vx - p.vx, b.vy - p.vy) < CATCH_SPEED) {
      p.holdT = KEEPER_HOLD; p.vx = p.vy = 0;
      this.lastTouch = p;
      return;
    }

    const min = PR + BR;
    if (d >= min) return;
    if (d < 1e-3) { dx = Math.cos(p.a); dy = Math.sin(p.a); d = 1; }
    const nx = dx / d, ny = dy / d;
    b.x = p.x + nx * min;
    b.y = p.y + ny * min;
    const rel = (b.vx - p.vx) * nx + (b.vy - p.vy) * ny;
    if (rel < 0) {
      b.vx -= nx * rel * 1.35;
      b.vy -= ny * rel * 1.35;
      if (rel < -420) this.bounce(-rel);
    }
    if (!frozen && !p.bot) this.lastTouch = p;       // kaleciden seken gol, vuranindir
  }

  moveBall(dt) {
    const b = this.ball;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    if (b.z > 0 || b.vz > 0) {
      b.vz -= 900 * dt;
      b.z += b.vz * dt;
      if (b.z <= 0) {
        b.z = 0;
        b.vz = b.vz < -70 ? -b.vz * 0.5 : 0;
      }
    }
    // Surtunme: havada az, cimde fazla
    const f = Math.exp(-(b.z > 2 ? 0.2 : 0.85) * dt);
    b.vx *= f; b.vy *= f;
    if (b.z <= 2) {
      const s = Math.hypot(b.vx, b.vy), dec = 28 * dt;
      if (s <= dec) b.vx = b.vy = 0;
      else { b.vx -= b.vx / s * dec; b.vy -= b.vy / s * dec; }
    }

    // Direkler
    for (let s = 0; s < 2; s++) {
      const gx = s ? W : 0;
      for (let k = 0; k < 2; k++) {
        const gy = k ? GY2 : GY1;
        const dx = b.x - gx, dy = b.y - gy, d = Math.hypot(dx, dy), min = BR + POST_R;
        if (d < min && d > 1e-3) {
          const nx = dx / d, ny = dy / d;
          b.x = gx + nx * min; b.y = gy + ny * min;
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) { b.vx -= 1.75 * vn * nx; b.vy -= 1.75 * vn * ny; this.bounce(-vn); }
        }
      }
    }

    // Taclar yok: kenarlar banttir
    if (b.y < BR) { b.y = BR; if (b.vy < 0) { this.bounce(-b.vy); b.vy *= -0.72; } }
    else if (b.y > H - BR) { b.y = H - BR; if (b.vy > 0) { this.bounce(b.vy); b.vy *= -0.72; } }

    if (b.x < BR || b.x > W - BR) {
      const left = b.x < W / 2;
      if (b.y > GY1 && b.y < GY2) {
        const depth = left ? -b.x : b.x - W;       // cizgiyi ne kadar gecti
        if (depth > 0) {
          b.y = clamp(b.y, GY1 + BR, GY2 - BR);
          if (Math.abs(b.y - GY1) <= BR || Math.abs(b.y - GY2) <= BR) b.vy *= -0.2;
          const back = GOAL_DEPTH - BR - 6;
          if (depth > back) {                      // arka ag topu yutar
            b.x = left ? -back : W + back;
            b.vx *= -0.12; b.vy *= 0.4;
          }
          if (this.phase === GOAL && depth < BR + 2) {
            b.x = left ? -BR - 2 : W + BR + 2; b.vx = 0;
          } else if (depth > BR) this.goal(left ? 1 : 0);
        }
      } else if (left) {
        b.x = BR; if (b.vx < 0) { this.bounce(-b.vx); b.vx *= -0.72; }
      } else {
        b.x = W - BR; if (b.vx > 0) { this.bounce(b.vx); b.vx *= -0.72; }
      }
    }
  }

  bounce(speed) {
    if (speed < 260 || this.bounceCd > 0) return;
    this.bounceCd = 0.12;
    this.event(EV_BOUNCE, Math.round(this.ball.x), Math.round(this.ball.y), Math.round(speed));
  }

  goal(team) {
    if (this.phase !== PLAY && this.phase !== WARM && this.phase !== KICKOFF) return;
    this.warmGoal = this.phase === WARM;
    if (!this.warmGoal) this.score[team]++;
    const s = this.lastTouch;
    this.event(EV_GOAL, team, s ? s.id : 0, s && s.team !== team ? 1 : 0);
    this.kickTeam = 1 - team;       // golu yiyen takim baslar
    this.phase = GOAL;
    this.timer = GOAL_PAUSE;
  }

  /* Paket: [adim, faz, sure, geriSayim, kirmizi, mavi, topX, topY, topZ, oyuncular]
   * Oyuncu: [id, x, y, aci*100, animasyonBitleri, dayaniklilik] */
  snapshot() {
    const b = this.ball, ps = [];
    for (const p of this.players) {
      const st = (Math.hypot(p.vx, p.vy) > 18 ? 1 : 0) | (p.sprinting ? 2 : 0) |
                 (p.kickAnim > 0 ? 4 : 0) | (p.holding ? 8 : 0);
      ps.push([p.id, Math.round(p.x), Math.round(p.y), Math.round(p.a * 100), st, Math.round(p.stamina)]);
    }
    return [this.tick, this.phase, Math.ceil(this.clock), Math.max(0, Math.ceil(this.timer)),
      this.score[0], this.score[1], Math.round(b.x), Math.round(b.y), Math.round(b.z), ps];
  }
}

/* --------------------------------------------- Odalar ve tek ortak dongu */
const rooms = new Map();
let loopTimer = null, nextAt = 0;

function loop() {
  const now = performance.now();
  if (now - nextAt > 250) nextAt = now;            // uzun duraklama: telafi etme
  while (nextAt <= now) {
    for (const room of rooms.values()) {
      try { room.step(); } catch (e) { console.error('Oda hatasi', room.code, e); }
    }
    nextAt += 1000 / TICK;
  }
  loopTimer = setTimeout(loop, Math.max(1, nextAt - performance.now()));
}
function startLoop() {
  if (loopTimer) return;
  nextAt = performance.now();
  loopTimer = setTimeout(loop, 0);
}
function stopLoopIfIdle() {                        // bos sunucu CPU harcamaz
  if (rooms.size === 0 && loopTimer) { clearTimeout(loopTimer); loopTimer = null; }
}

const cleanRoom = v => String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'SAHA1';
const cleanName = v => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 12);   // bos olabilir
const cleanChar = v => (Number.isInteger(v) && v >= 0 && v <= GUEST ? v : GUEST);

function leave(socket) {
  const room = socket.data.room;
  if (!room) return;
  socket.data.room = socket.data.me = null;
  socket.leave(room.ch);
  room.remove(socket.id);
  if (room.members.size === 0) { room.keeper = null; room.players.length = 0; rooms.delete(room.code); stopLoopIfIdle(); }
}

io.on('connection', socket => {
  let winStart = 0, winCount = 0;

  // Giris ekrani: odadaki kisi sayilari (oda olusturmaz)
  socket.on('q', (code, ack) => {
    if (typeof ack !== 'function') return;
    const r = rooms.get(cleanRoom(code));
    ack(r ? [r.count(0), r.count(1), r.count(2), r.takenChars()] : [0, 0, 0, 0]);
  });

  socket.on('p', ack => { if (typeof ack === 'function') ack(); });

  // Katil: [takma ad, takim(0 kirmizi,1 mavi,2 izleyici), oda, characterId(0-5), oturum anahtari]
  socket.on('j', (data, ack) => {
    if (typeof ack !== 'function' || !Array.isArray(data)) return;
    const team = data[1] === 0 || data[1] === 1 ? data[1] : 2;
    const code = cleanRoom(data[2]);
    leave(socket);
    let room = rooms.get(code);
    if (!room) {
      if (rooms.size >= MAX_ROOMS) return ack({ err: 'Sunucu dolu, biraz sonra tekrar dene.' });
      room = new Room(code);
      rooms.set(code, room);
      startLoop();
    }
    // Ayni telefon koptuktan sonra dondu: eski kaydini hemen birak (karakteri de bosalir)
    const key = typeof data[4] === 'string' ? data[4].slice(0, 16) : '';
    if (key) for (const m of room.members.values()) {
      if (m.key !== key) continue;
      const old = io.sockets.sockets.get(m.sid);
      if (old) { old.leave(room.ch); old.data.room = old.data.me = null; }
      room.remove(m.sid);
      break;
    }
    if (room.count(team) >= (team === 2 ? MAX_SPEC : MAX_TEAM)) {
      return ack({ err: team === 2 ? 'İzleyici yeri dolu.' : 'Bu takım dolu, diğer takımı seç.' });
    }
    socket.join(room.ch);
    const me = room.add(socket, cleanName(data[0]), team, cleanChar(data[3]));
    me.key = key;
    socket.data.room = room;
    socket.data.me = me;
    ack({ id: me.id, team, room: code, ch: me.characterId });
  });

  // Girdi: [aci*100, siddet 0-100, tuslar]  tuslar: 1 = sut, 2 = sprint
  socket.on('i', d => {
    const p = socket.data.me;
    if (!p || p.team > 1 || !Array.isArray(d)) return;
    const now = Date.now();
    if (now - winStart > 1000) { winStart = now; winCount = 0; }
    if (++winCount > 120) return;
    const a = Number(d[0]) / 100, m = clamp(Number(d[1]) / 100, 0, 1), btn = d[2] | 0;
    if (!Number.isFinite(a) || !Number.isFinite(m)) return;
    p.ix = Math.cos(a) * m;
    p.iy = Math.sin(a) * m;
    p.sprint = (btn & 2) !== 0;
    const hold = (btn & 1) !== 0;
    if (hold && !p.holding) {
      p.charge = 0;
      // Top kendi ayaginda degilse, takiminin kalecisinden pas iste
      const room = socket.data.room, k = room.keeper, b = room.ball;
      if (k && k.team === p.team && Math.hypot(b.x - p.x, b.y - p.y) > KICK_REACH) { k.passTo = p; k.passT = 0.6; }
    }
    if (!hold && p.holding) {                      // birakinca vur
      p.kickPow = p.charge; p.kickBuf = 0.18; p.charge = 0;
    }
    p.holding = hold;
  });

  socket.on('l', () => leave(socket));
  socket.on('disconnect', () => leave(socket));
});

server.listen(PORT, '0.0.0.0', () => console.log('Hali Saha hazir, port ' + PORT));

process.on('SIGTERM', () => { io.close(); setTimeout(() => process.exit(0), 500).unref(); });
