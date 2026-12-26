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
const VERSION = require('./package.json').version;
app.get('/healthz', (_req, res) => res.type('text').send('ok ' + VERSION));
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

// Saha boyutlari: kucuk, orta, buyuk (game.js ile ayni olmali)
const FIELDS = [[1050, 640], [1400, 800], [1750, 960]];
const GOAL_HALF = 130, GOAL_DEPTH = 62;
const PR = 22, BR = 13, POST_R = 5;
const OUT = 36;               // oyuncu cizginin bu kadar disina cikabilir
const CIRCLE = 120;
const HEAD_H = 46;            // top bundan yuksekteyse oyuncunun ustunden gecer

const WALK = 235, SPRINT = 335, ACCEL = 9, TURN = 13;
const KICK_REACH = PR + BR + 18, DRIBBLE_REACH = PR + BR + 14;
const CHARGE_TIME = 0.8;

const MAX_MINUTES = 15, MAX_GOALS = 20;              // gol 0 = sinirsiz
const TACKLE_TIME = 0.26, TACKLE_SPEED = 540, TACKLE_CD = 1.1, TACKLE_REACH = PR + BR + 20;
const TACKLE_MIN = 4;         // top kapma en az bu kadar gercek oyuncuyla acik (1v1'de kapali)
const ROB_LOCK = 1.1;         // topu kaptiran: yavas; sut, kapma, calim yok
const DASH_TIME = 0.2, DASH_SPEED = 640, DASH_CD = 2.5;   // calim
const FAKE_TIME = 0.12, FAKE_SPEED = 440, FAKE_CD = 0.6, FAKE_STOP = 0.16;   // sut fake'i: siyrilma / ani stop
const BOX_DEPTH = 210, BOX_HALF = 250;                // ceza sahasi (cizgilerle ayni)
const GUARD_REACH = PR + BR + 11;                     // gecici kalecinin blok yaricapi (normal: PR + BR)
const BEHIND = -0.5;          // mudahale eden, rakibin bakis yonune gore bu kosinusun altindaysa arkadadir (120 derece ustu)
const FOUL_STOP = 1.9, FREE_READY = 0.7, FREE_MAX = 8, WALL_GAP = 70, WALL_R = 105;
const PEN_TIME = 8, PEN_STOP = 1.6;
const BENCH_TIME = 15;        // mavi kart: oyun disi kalinan sure (oyun suresi, sn)
// Guclu sut: hizlanirken, hizlanmayi biraktiktan ya da calim bittikten hemen sonra
const DASH_POWER = 1.25, SPRINT_POWER = 1.15, SPRINT_BUFFER = 0.6, DASH_BUFFER = 0.7, POWER_HOLD = 1.3;
const FIRE_GOALS = 2;         // ust uste bu kadar gol atan alev alir
const GOAL_PAUSE = 2, COUNTDOWN = 3, END_PAUSE = 7, KICKOFF_MAX = 6;

const MAX_TEAM = 5, MAX_SPEC = 10, MAX_ROOMS = 25;

const WARM = 0, COUNT = 1, KICKOFF = 2, PLAY = 3, GOAL = 4, END = 5,
  FREE_KICK = 6, PEN_SET = 7, PENALTY = 8, STOP = 9;   // 7: penalti oncesi 3-2-1, 9: faul / sonuc durusu
const EV_KICK = 1, EV_BOUNCE = 2, EV_GOAL = 3, EV_WHISTLE = 4, EV_END = 5, EV_STEAL = 6, EV_FOUL = 7, EV_PEN = 8;

// characterId: 0 Thanos, 1 Baristo, 2 Ozi, 3 Usman, 4 Sercu, 5 EnesPeek, 6 Misafir, 7 bot kaleci
const GUEST = 6, KEEPER = 7;
const KEEPER_HOLD = 5;        // kaleci topu en fazla bu kadar saniye tutar
const KEEPER_ZONE = 200;      // topu almak icin kaleden bu kadar uzaklasabilir
const KEEPER_REACH = 58;      // eliyle uzanabildigi top yuksekligi
const CATCH_SPEED = 640;      // bundan sert sutlari tutamaz, celer
// Mevki modundaki gercek kaleci
const GK_HOLD = 6, DIVE_TIME = 0.34, DIVE_SPEED = 600, DIVE_REACH = PR + BR + 30, DIVE_STUN = 0.35;
// Bot kaleci dengesi (kolaylastirmak / zorlastirmak icin buradan ayarla)
const REACT_MIN = 0.20, REACT_VAR = 0.05;            // suta tepki gecikmesi: 200-250 ms
const BOT_DIVE_SPEED = 290, BOT_DIVE_CD = 2.3, BOT_WALK = 0.88;       // ucus hizi; iki ucus arasi bekleme (sn); kosu hizi carpani
const BOT_DIVE_REACH = PR + BR + 13, BOT_GUARD_REACH = PR + BR + 9, BOT_DIVE_CATCH = 620;   // ucarken uzanma; bundan sert topu tutamaz, sektirir
const BOT_MISREAD = 85;                              // en sert kose sutunda en fazla bu kadar kisa kalir (ortaya gelende hata yok)
const BOT_RISE = 0.5;                                // ucustan sonra yerden kalkma suresi
const EJECT = 640;            // kaleci topu tutunca rakiplerin ceza sahasindan itilme hizi
// Oda kurallari (bit maskesi; game.js ile ayni sira)
const R_CARD = 1, R_FOUL = 2, R_PEN = 4, R_STEAL = 8, R_DASH = 16, R_FIRE = 32, R_COUNT = 64, R_DUEL = 128, R_ALL = 127;   // R_DUEL: 1v1'de de kapma + faul + kart (baslangicta kapali)
// Kirmizi (sol) takima gore santra dizilisi; mavi icin aynalanir
// (saha genisligi/yuksekligine oran)
const SLOTS = [[0.395, 0.5], [0.307, 0.29], [0.307, 0.71], [0.136, 0.5], [0.386, 0.16]];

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
    this.size = 1; this.minutes = 3; this.goals = 5;   // oda ayarlari
    this.owner = null;                                 // ayarlari degistiren uye
    this.setField(1);
    this.clock = this.minutes * 60;
    this.score = [0, 0];
    this.kickTeam = 0;
    this.warmGoal = false;
    this.lastTouch = null;
    this.bounceCd = 0;
    this.queue = [];                // bu adimin olaylari
    this.keepers = [null, null];    // takim basina en fazla 1 bot kaleci
    this.botSet = [-1, -1];         // bot yonetimi: -1 otomatik (eksik takima), 0 yok, 1 var
    this.rules = R_ALL;
    this.mode = 0;                  // 0 serbest, 1 mevki modu
    this.streakId = 0; this.streak = 0;   // ust uste gol serisi
    this.bench = [];                // mavi kartli oyuncular
    this.set = null;                // duran top: { taker, def, s, line, x, y, keeper }
    this.next = null; this.freeze = 0;
    this.holder = null;             // topu elinde tutan kaleci
    this.ball = { x: this.f.W / 2, y: this.f.H / 2, z: 0, vx: 0, vy: 0, vz: 0 };
  }

  setField(size) {
    const [W, H] = FIELDS[size];
    this.size = size;
    this.f = { W, H, GY1: H / 2 - GOAL_HALF, GY2: H / 2 + GOAL_HALF };
  }
  get idle() { return this.phase === WARM || (this.phase === GOAL && this.warmGoal); }   // mac oynanmiyor
  rule(bit) { return (this.rules & bit) !== 0; }
  setRule(bit, on) {
    this.rules = on ? this.rules | bit : this.rules & ~bit;
    if (!on && bit === R_CARD) {                     // kartlar silinir, cezalilar doner
      for (const p of this.bench) p.out = 0.01;
      for (const m of this.members.values()) { m.yellow = 0; m.toBench = false; }
    }
    this.roster();
  }

  // Kaleci mi? (bot ya da mevki modunda kaleci secen oyuncu)
  isGK(p) { return p.bot || (this.mode === 1 && p.pos === 1); }
  inBox(p) { return Math.abs(p.x - (p.team ? this.f.W : 0)) <= BOX_DEPTH && Math.abs(p.y - this.f.H / 2) <= BOX_HALF; }
  humanGK(team) {
    if (this.mode === 1) for (const m of this.members.values()) if (m.team === team && m.pos === 1) return m;
    return null;
  }
  setPos(m, pos) {
    if (this.mode !== 1 || m.team > 1 || m.out > 0 || (pos === 1 && this.humanGK(m.team))) return false;
    if (m.pos === pos) return true;
    m.pos = pos; m.holdT = 0;
    this.syncKeeper();
    if (pos && this.idle && this.players.includes(m)) this.place(m, 0);
    this.roster();
    return true;
  }
  setMode(mode) {
    this.mode = mode;
    for (const m of this.members.values()) { m.pos = 0; m.holdT = 0; }
    this.syncKeeper(); this.roster();
  }

  canAct(p) {
    return this.phase === PLAY || this.phase === WARM || this.phase === KICKOFF ||
      (this.phase === PENALTY && (this.lastTouch || p === this.set.taker));
  }
  get live() { return this.count(0) > 0 && this.count(1) > 0; }

  configure(size, minutes, goals) {
    const resized = size !== this.size;
    this.minutes = minutes; this.goals = goals;
    this.clock = minutes * 60;
    this.setField(size);
    if (resized) { this.phase = WARM; this.warmGoal = false; this.lineUp(); }
    this.roster();
  }

  toWarm() {
    this.phase = WARM; this.warmGoal = false;
    this.streakId = this.streak = 0;
    this.clearCards();
    this.score = [0, 0];
    this.clock = this.minutes * 60;
    this.lineUp();
  }

  // Oyuncu takim degistirir / izleyiciye gecer
  switchTeam(m, team) {
    if (m.out > 0 || m.team === team || this.count(team) >= (team === 2 ? MAX_SPEC : MAX_TEAM)) return false;
    const i = this.players.indexOf(m);
    if (i >= 0) this.players.splice(i, 1);
    this.forget(m);
    m.yellow = m.pos = m.holdT = m.diveT = 0;
    m.team = team; m.ix = m.iy = 0; m.holding = m.sprint = false;
    if (team < 2) {
      this.players.push(m);
      this.place(m, this.count(team) - 1);
    }
    this.syncKeeper();
    this.roster();
    return true;
  }

  // Sahadan ayrilan oyuncuya kalan referanslari temizler
  forget(m) {
    if (this.lastTouch === m) this.lastTouch = null;
    const bi = this.bench.indexOf(m);
    if (bi >= 0) this.bench.splice(bi, 1);
    if (this.streakId === m.id) this.streakId = this.streak = 0;
    for (const k of this.keepers) if (k && k.passTo === m) k.passTo = null;
  }
  get fireId() { return this.rule(R_FIRE) && this.streak >= FIRE_GOALS ? this.streakId : 0; }

  count(team) {
    let n = 0;
    for (const m of this.members.values()) if (m.team === team) n++;
    return n;
  }

  create(sid, name, team, characterId) {
    return {
      id: this.nextId++, sid, name, team, characterId, bot: characterId === KEEPER,
      x: 0, y: 0, vx: 0, vy: 0, a: team === 1 ? Math.PI : 0,
      ix: 0, iy: 0, sprint: false, holding: false,
      boostT: 0, dashBoostT: 0, powerT: 0, power: 1,                          // guclu sut penceresi; tusa o pencerede basildi mi
      charge: 0, kickBuf: 0, kickPow: 0, kickCd: 0, kickAnim: 0,
      noDribble: 0, stamina: 100, tired: false,
      tackling: false, tackleT: 0, tackleCd: 0, stun: 0, robT: 0, lockT: 0, tx: 0, ty: 0,
      dashing: false, dashT: 0, dashCd: 0, dx: 0, dy: 0, carry: false, aim: null,
      dashSp: 0, fakeT: 0, fakeCd: 0, stopT: 0, tap: false, guard: false,
      yellow: 0, out: 0, toBench: false,             // kartlar
      holdT: 0, diveT: 0, pos: 0,                    // kaleci: elde tutma, ucma, mevki
      passTo: null, passT: 0, threat: false, reactT: 0, read: 0
    };
  }

  add(socket, name, team, characterId) {
    const m = this.create(socket.id, name, team, characterId);   // karakter kilidi yok: ayni karakteri herkes secebilir
    this.members.set(socket.id, m);
    if (!this.owner) this.owner = m;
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
    if (this.owner === m) this.owner = this.members.values().next().value || null;   // siradaki devralir
    const i = this.players.indexOf(m);
    if (i >= 0) this.players.splice(i, 1);
    this.forget(m);
    if (this.members.size) { this.syncKeeper(); this.roster(); }
  }

  // Bot yonetimindeki secim gecerlidir; otomatikte yalnizca eksik takima gelir.
  // Takimin gercek kalecisi varsa bot girmez.
  syncKeeper() {
    const r = this.count(0), b = this.count(1);
    for (let t = 0; t < 2; t++) {
      const want = !this.humanGK(t) && (this.botSet[t] < 0 ? (t ? b < r : r < b) : this.botSet[t] === 1), k = this.keepers[t];
      if (!!k === want) continue;
      if (k) {
        this.players.splice(this.players.indexOf(k), 1);
        if (this.lastTouch === k) this.lastTouch = null;
        this.keepers[t] = null;
      } else {
        const n = this.keepers[t] = this.create('', '', t, KEEPER);
        this.players.push(n);
        this.place(n, 0);
      }
    }
  }

  roster() {
    const list = [];
    for (const k of this.keepers) if (k) list.push([k.id, '', k.team, KEEPER]);
    for (const m of this.members.values()) list.push([m.id, m.name, m.team, m.characterId, m.yellow, this.isGK(m) ? 1 : 0]);
    io.to(this.ch).emit('r', list, [this.size, this.minutes, this.goals, this.owner ? this.owner.id : 0, this.rules, this.mode, this.botSet[0], this.botSet[1]]);
  }

  event(...args) { this.queue.push([this.tick, ...args]); }

  place(p, slot) {
    const { W, H } = this.f, s = SLOTS[slot % SLOTS.length], g = this.isGK(p);
    let x = g ? 48 : s[0] * W;
    // Santrayi kullanan takimin ilk oyuncusu topun hemen yaninda baslar
    if (slot === 0 && !g && this.kickTeam === p.team && this.phase !== WARM) x = W / 2 - 60;
    p.x = p.team === 0 ? x : W - x;
    p.y = g ? H / 2 : s[1] * H;
    p.vx = p.vy = 0;
    p.a = p.team === 0 ? 0 : Math.PI;
    p.charge = p.kickBuf = p.noDribble = p.holdT = p.passT = p.tackleT = p.tackleCd = p.stun = p.robT = p.lockT = p.dashT = p.dashCd = p.fakeT = p.fakeCd = p.stopT = p.diveT = p.boostT = p.dashBoostT = p.powerT = 0;
    p.carry = false; p.aim = null;
    p.passTo = null;
  }

  resetBall() {
    const { W, H } = this.f;
    const b = this.ball;
    b.x = W / 2; b.y = H / 2; b.z = b.vx = b.vy = b.vz = 0;
    this.lastTouch = null;
  }

  lineUp() {
    const n = [0, 0];
    for (const p of this.players) this.place(p, this.isGK(p) ? 0 : n[p.team]++);
    this.resetBall();
  }

  startMatch() {
    this.score = [0, 0];
    this.clock = this.minutes * 60;
    this.kickTeam = Math.random() < 0.5 ? 0 : 1;
    this.warmGoal = false;
    this.streakId = this.streak = 0;
    this.clearCards();
    for (const p of this.players) { p.stamina = 100; p.tired = false; }
    this.countdown();
  }

  // Santra: herkes dizilir, 3 saniye kilitli bekler
  countdown() {
    this.set = null;
    if (!this.rule(R_COUNT)) return this.kickoff();  // kural kapali: beklemeden santra
    this.phase = COUNT;
    this.timer = COUNTDOWN;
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
    if (this.phase !== WARM && !this.live && !this.warmGoal) this.toWarm();   // bir takim bosaldi (bot sayilmaz)
    if (this.phase === PLAY && this.bench.length) this.serveBench();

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
          else if (this.goals && Math.max(...this.score) >= this.goals) this.endMatch();
          else this.countdown();
        }
        break;
      case FREE_KICK:
        if (this.freeze > 0) this.freeze -= DT;
        if ((this.timer -= DT) <= 0 || this.lastTouch) { this.phase = PLAY; this.set = null; }   // vurus: bariyer kalkar
        break;
      case PEN_SET:
        if (!this.players.includes(this.set.taker)) this.countdown();
        else if ((this.timer -= DT) <= 0) { this.phase = PENALTY; this.timer = PEN_TIME; this.event(EV_WHISTLE); }
        break;
      case PENALTY: {
        const t = this.lastTouch;
        if (!this.players.includes(this.set.taker)) this.countdown();
        else if (t && t.team === this.set.def && (t.holdT > 0 || (this.hasBall(t) && Math.hypot(this.ball.vx, this.ball.vy) < 380))) this.penaltyOver(1);
        else if ((this.timer -= DT) <= 0) this.penaltyOver(3);
        break;
      }
      case STOP:
        if ((this.timer -= DT) <= 0) {
          const n = this.next;
          this.next = null;
          for (const p of [...this.players]) if (p.toBench) this.sendOff(p);
          n ? n() : this.countdown();
        }
        break;
      case END:
        if ((this.timer -= DT) <= 0) this.toWarm();   // oda menusune don
        break;
    }

    if (this.bounceCd > 0) this.bounceCd -= DT;
    for (const k of this.keepers) if (k) this.keeperThink(k);
    for (const p of this.players) if (!p.bot && p.holdT > 0 && (p.holdT -= DT) <= 0) this.keeperPass(p, null);
    this.markGuards();
    for (let i = 0; i < SUB; i++) this.physics(SDT);
    // Once konum paketi: olay once giderse soket mesgul gorunur ve volatile paket atlanir
    io.to(this.ch).volatile.emit('s', this.snapshot());
    for (const e of this.queue) io.to(this.ch).emit('e', e);
    this.queue.length = 0;
  }

  /* ------------------------------------------- Faul, kart, duran toplar */
  clearCards() {
    this.set = this.next = null;
    for (const p of this.bench.splice(0)) { p.out = 0; this.players.push(p); }
    let had = false;
    for (const m of this.members.values()) { if (m.yellow) had = true; m.yellow = 0; m.toBench = false; }
    if (had) this.roster();
  }

  // Mavi kart: oyuncu 15 sn kenarda; takim eksik oynar
  sendOff(p) {
    p.toBench = false; p.out = BENCH_TIME;
    this.players.splice(this.players.indexOf(p), 1);
    if (this.lastTouch === p) this.lastTouch = null;
    for (const k of this.keepers) if (k && k.passTo === p) k.passTo = null;
    this.bench.push(p);
  }
  serveBench() {
    for (const p of [...this.bench]) {
      if ((p.out -= DT) > 0) continue;
      p.out = 0;
      this.bench.splice(this.bench.indexOf(p), 1);
      this.players.push(p);
      this.place(p, 3);
      p.x = this.f.W / 2 + (p.team ? 160 : -160); p.y = this.f.H + 10;   // kenardan girer
    }
  }

  // Kayan oyuncu, topu suren rakibe sirtindan deger mi? (dot product)
  tryFoul(p) {
    for (const e of this.players) {
      if (e.team === p.team || e.bot || e.stun > 0 || e.dashT > 0 || !this.hasBall(e)) continue;
      const dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy);
      if (d > 2 * PR + 8 || d < 1e-3) continue;
      const fx = Math.cos(e.a), fy = Math.sin(e.a);
      if ((dx * fx + dy * fy) / d > BEHIND || p.tx * fx + p.ty * fy < 0.3) continue;   // onden / yandan: temiz
      if (!this.rule(R_FOUL) || !this.stealOn) { this.trySteal(p, true); return true; }   // faul kapali: arkadan da kapilir
      p.tackleT = 0; p.stun = 0.6; p.vx *= 0.3; p.vy *= 0.3;
      if (this.phase === PLAY) this.foul(p, e);      // isinmada kart yok
      return true;
    }
    return false;
  }

  foul(p, e) {
    const { W, H } = this.f, gx = p.team ? W : 0;    // faul yapanin kalesi
    const pen = this.rule(R_PEN) && Math.abs(e.x - gx) < BOX_DEPTH && Math.abs(e.y - H / 2) < BOX_HALF;
    const card = this.rule(R_CARD);
    if (card) p.yellow++;
    const blue = p.yellow >= 2;
    if (blue) { p.yellow = 0; p.toBench = true; }
    this.event(EV_FOUL, Math.round(e.x), Math.round(e.y), p.id, e.id, card ? (blue ? 2 : 1) : 0, pen ? 1 : 0);
    this.roster();
    const x = e.x, y = e.y, def = p.team;
    this.halt(FOUL_STOP, () => (pen ? this.setPenalty(e, def) : this.setFreeKick(e, def, x, y)));
  }

  halt(time, next) {
    this.phase = STOP; this.timer = time; this.next = next;
    this.ball.vx = this.ball.vy = 0;
    for (const p of this.players) { p.vx = p.vy = 0; p.tackleT = p.dashT = p.kickBuf = p.charge = p.holdT = 0; p.holding = p.carry = false; p.aim = p.passTo = null; }
  }

  // Vurusu faul alan kullanir; ciktiysa takimindan topa en yakin oyuncu
  pickTaker(e, team, x, y) {
    if (this.players.includes(e) && e.team === team) return e;
    let best = null, bd = 1e9;
    for (const p of this.players) if (p.team === team && !p.bot) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
    return best;
  }

  setFreeKick(e, def, x, y) {
    const { W, H } = this.f, s = def ? 1 : -1, t = this.pickTaker(e, 1 - def, x, y);
    if (!t) return this.countdown();
    if (Math.abs(x - (s > 0 ? W : 0)) < BOX_DEPTH && Math.abs(y - H / 2) < BOX_HALF) x = s > 0 ? W - BOX_DEPTH - 8 : BOX_DEPTH + 8;   // penalti kapaliyken cizgiye cekilir
    x = clamp(x, 60, W - 60); y = clamp(y, 40, H - 40);
    const line = s > 0 ? Math.min(x + WALL_GAP, W - 130) : Math.max(x - WALL_GAP, 130);
    this.set = { taker: t, def, s, line, x, y };
    this.phase = FREE_KICK; this.timer = FREE_MAX; this.freeze = FREE_READY;
    this.resetBall();
    this.ball.x = x; this.ball.y = y;
    const gx = (s > 0 ? W : 0) - x, gy = H / 2 - y, d = Math.hypot(gx, gy);
    this.pose(t, x - gx / d * 51, y - gy / d * 51, Math.atan2(gy, gx));
    for (const p of this.players) {
      if (p === t) continue;
      p.vx = p.vy = p.stun = p.lockT = 0;
      if (Math.hypot(p.x - t.x, p.y - t.y) < 75) p.y = t.y + (p.y >= t.y ? 90 : -90);   // kullananin etrafi bos
      this.boundPlayer(p);                           // savunma hemen bariyerin arkasina
    }
    this.event(EV_WHISTLE);
  }

  setPenalty(e, def) {
    const { W, H } = this.f, s = def ? 1 : -1, t = this.pickTaker(e, 1 - def, W / 2, H / 2), gx = s > 0 ? W : 0;
    if (!t) return this.countdown();
    const hg = this.humanGK(def);
    let k = hg && this.players.includes(hg) ? hg : this.keepers[def], bd = 1e9;   // kaleci yoksa kaleye en yakin savunmaci
    if (!k) for (const p of this.players) if (p.team === def) { const d = Math.hypot(p.x - gx, p.y - H / 2); if (d < bd) { bd = d; k = p; } }
    this.set = { taker: t, def, s, line: W / 2, x: W / 2, y: H / 2, keeper: k };
    this.phase = PEN_SET; this.timer = COUNTDOWN;
    this.resetBall();
    const face = s > 0 ? 0 : Math.PI;
    this.pose(t, W / 2 - s * 52, H / 2, face);
    if (k) this.pose(k, gx - s * 34, H / 2, s > 0 ? Math.PI : 0);
    // Digerleri orta cizginin gerisine, iki takim karisik dizilir
    const rest = this.players.filter(p => p !== t && p !== k && !(p.bot && p.team !== def));
    rest.forEach((p, i) => this.pose(p, W / 2 - s * 130, H * (i + 1) / (rest.length + 1) + (rest.length % 2 && i === rest.length >> 1 ? 70 : 0), face));
    const own = this.keepers[1 - def];
    if (own) this.place(own, 0);
  }

  pose(p, x, y, a) {
    this.place(p, 1);
    p.x = x; p.y = y; p.a = a;
  }

  // 1 kaleci kurtardi, 2 disari, 3 sure doldu -> normal santra (savunan takim baslar)
  penaltyOver(why) {
    this.event(EV_PEN, why);
    this.kickTeam = this.set.def;
    this.set = null;
    this.halt(PEN_STOP, null);
  }

  /* -------------------------------------------------------- Bot kaleci
   * Adim basina birkac vektor islemi. Normal oyuncu gibi girdi uretir. */
  keeperThink(k) {
    const { W, H, GY1, GY2 } = this.f;
    const b = this.ball, left = k.team === 0, s = left ? 1 : -1, gx = left ? 0 : W;
    k.ix = k.iy = 0; k.sprint = false;
    if (k.passT > 0 && (k.passT -= DT) <= 0) k.passTo = null;
    if (this.phase === COUNT || this.phase === END || this.phase === GOAL || this.phase === STOP || this.phase === PEN_SET) { k.holdT = 0; k.passTo = null; return; }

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
    const shot = -b.vx * s > 380;                    // sert gelen topa kosmaz, ucar
    if (!shot && nearest && k.noDribble <= 0 && depth < KEEPER_ZONE && b.z < HEAD_H && (d < foe - 12 || depth < 90)) {
      tx = b.x; ty = b.y;                            // sahipsiz topu al
      k.sprint = d > 70;
    } else {
      // Kale onunde dur, topun Y'sini izle; top kaleye geliyorsa varacagi Y'ye git
      const line = 34 + clamp(depth * 0.07, 0, 46);
      tx = gx + s * line;
      ty = H / 2 + (b.y - H / 2) * clamp(1.3 * line / Math.max(depth, 1), 0.12, 0.8);   // topla kale ortasi arasindaki aciyi kapatir
      const vx = -b.vx * s, gap = (b.x - k.x) * s, t = gap / vx, hy = b.y + b.vy * t;   // t sn sonra kalecinin hizasinda, hy'de
      if (vx > 260 && gap > 0 && t < 1.2) {
        if (!k.threat) { k.threat = true; k.reactT = REACT_MIN + Math.random() * REACT_VAR; k.read = Math.random(); }   // sutu yeni gordu
        else if (k.reactT > 0) k.reactT -= DT;
        if (k.reactT <= 0) {
          const sp = Math.min(1, Math.hypot(b.vx, b.vy) / 970), aimY = hy - (hy - H / 2) / GOAL_HALF * k.read * BOT_MISREAD * sp * sp;
          const miss = Math.abs(aimY - k.y);
          ty = aimY; k.sprint = miss > 45;
          // Kosarak yetisemeyecegi kose sutuna ucar
          if (vx > 380 && miss > BOT_GUARD_REACH - 4 && t < 0.42 && hy > GY1 - 20 && hy < GY2 + 20 && b.z < 76 && k.dashCd <= 0 && k.stun <= 0 && k.diveT <= 0 && this.canAct(k)) {
            k.iy = Math.sign(aimY - k.y);
            this.dive(k);
            k.dashSp = clamp(miss / DIVE_TIME, 150, BOT_DIVE_SPEED);
            return;
          }
        }
      } else k.threat = false;
      ty = clamp(ty, GY1 + 8, GY2 - 8);
    }
    const dx = tx - k.x, dy = ty - k.y, m = Math.hypot(dx, dy);
    if (m > 5) { const f = Math.min(1, m / 34) / m; k.ix = dx * f; k.iy = dy * f; }
  }

  // Kendi ceza sahasinda kaleye en yakin oyuncu (bot ya da gercek) "gecici kaleci"dir
  markGuards() {
    const { W, H } = this.f;
    for (let t = 0; t < 2; t++) {
      const gx = t ? W : 0;
      let best = null, bd = 1e9;
      for (const p of this.players) {
        if (p.team !== t) continue;
        p.guard = false;
        if (Math.abs(p.x - gx) > BOX_DEPTH || Math.abs(p.y - H / 2) > BOX_HALF) continue;
        const d = Math.hypot(p.x - gx, p.y - H / 2);
        if (d < bd) { bd = d; best = p; }
      }
      const hg = this.humanGK(t);
      if (hg && this.players.includes(hg) && this.inBox(hg)) best = hg;   // mevki modunda avantaj kalecinindir
      if (best) best.guard = true;
    }
  }

  keeperPass(k, to) {
    const { W, H } = this.f;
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
    let tx = W / 2, ty = k.y < H / 2 ? H * 0.25 : H * 0.75, sp = 760;   // arkadas yoksa uzaklastir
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

  // Gercek kaleci: sut tusuyla elden pas (kisa) ya da degaj (guclu, havadan)
  keeperThrow(k) {
    const { W, H } = this.f, b = this.ball, pow = k.kickPow, s = k.team ? -1 : 1;
    let nx = k.aim ? k.aim[0] : Math.cos(k.a), ny = k.aim ? k.aim[1] : Math.sin(k.a);
    if (nx * s < 0.1) { nx = 0.1 * s; const l = Math.hypot(nx, ny); nx /= l; ny /= l; }   // kendi kalesine atamaz
    const sp = 460 + pow * 560;
    b.x = clamp(k.x + nx * (PR + BR + 2), BR, W - BR); b.y = clamp(k.y + ny * (PR + BR + 2), BR, H - BR);
    b.z = 20; b.vx = nx * sp; b.vy = ny * sp; b.vz = pow > 0.25 ? 170 + pow * 230 : 40;
    k.a = Math.atan2(ny, nx); k.aim = null;
    k.holdT = k.kickBuf = 0; k.kickAnim = 0.18; k.kickCd = 0.25; k.noDribble = 0.9;
    this.lastTouch = k;
    this.event(EV_KICK, Math.round(b.x), Math.round(b.y), Math.round(pow * 100), k.id);
  }

  // Ucarak kurtaris: cubuk yonune, birakiliysa topa dogru
  dive(p) {
    if (p.holdT > 0) return;
    const m = Math.hypot(p.ix, p.iy), b = this.ball, bx = b.x - p.x, by = b.y - p.y, d = Math.hypot(bx, by) || 1;
    p.dx = m > 0.12 ? p.ix / m : bx / d; p.dy = m > 0.12 ? p.iy / m : by / d;
    p.dashT = p.diveT = DIVE_TIME; const top = p.bot ? BOT_DIVE_SPEED : DIVE_SPEED;
    p.dashSp = top; p.dashCd = p.bot ? BOT_DIVE_CD : DASH_CD;
    // Top kaleye geliyorsa ve dogru yone atladiysa, gececegi noktayi asmaz
    const vx = p.team ? b.vx : -b.vx, gap = p.team ? p.x - b.x : b.x - p.x;
    if (vx > 150 && gap > 0 && gap / vx < 1) {
      const hy = b.y + b.vy * gap / vx - p.y;
      if (hy * p.dy > 0 && Math.abs(p.dy) > 0.5) p.dashSp = clamp(Math.abs(hy) / DIVE_TIME, 150, top);
    }
    p.carry = p.holding = false; p.kickBuf = 0;
  }

  /* ------------------------------------------------------------- Fizik */
  physics(dt) {
    const ps = this.players, b = this.ball, { H } = this.f;
    const inNet = this.phase === GOAL;             // golden sonra top agda kalir
    const frozen = this.phase === COUNT || this.phase === END || this.phase === STOP || this.phase === PEN_SET ||
      (this.phase === FREE_KICK && this.freeze > 0);
    // Penalti: penaltici topa dokunana kadar digerleri orta cizgide kilitli
    const wait = this.phase === PENALTY && !this.lastTouch ? this.set : null;
    this.holder = ps.find(p => p.holdT > 0) || null;

    for (const p of ps) this.movePlayer(p, dt, frozen || (wait && p !== wait.taker && p !== wait.keeper));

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
        // Topu tutan kaleci itilemez
        const wa = a.holdT > 0 ? 0 : c.holdT > 0 ? 2 : 1, wc = 2 - wa;
        a.x -= nx * push * wa; a.y -= ny * push * wa;
        c.x += nx * push * wc; c.y += ny * push * wc;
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
    const gk = this.holder;
    if (gk && !frozen && !inNet) {
      // Top kalecinin elinde: rakip mudahale edemez, ceza sahasina giremez (boundPlayer)
      if (gk.bot) gk.a = gk.team === 0 ? 0 : Math.PI;
      else if (gk.kickBuf > 0) { this.keeperThrow(gk); return; }
      b.x = clamp(gk.x + Math.cos(gk.a) * 24, BR, this.f.W - BR); b.y = clamp(gk.y + Math.sin(gk.a) * 24, BR, H - BR);
      b.z = 24; b.vx = b.vy = b.vz = 0;
      return;
    }

    // Calim: top oyuncunun onunde birlikte tasinir, o kisa anda rakip dokunamaz
    let dasher = null;
    if (!frozen && !inNet) for (const p of ps) if (p.dashT > 0 && p.carry) dasher = p;
    if (dasher) {
      const p = dasher, lead = PR + BR + 3, { W, GY1, GY2 } = this.f;
      let tx = p.x + p.dx * lead;
      const ty = clamp(p.y + p.dy * lead, BR, H - BR);
      if (ty < GY1 + BR || ty > GY2 - BR) tx = clamp(tx, BR, W - BR);
      b.x += (tx - p.vx * dt - b.x) * 0.4; b.y += (ty - p.vy * dt - b.y) * 0.4;   // hizi moveBall ekler
      b.vx = p.vx; b.vy = p.vy; b.z = b.vz = 0;
      this.lastTouch = p;
    } else if (!frozen && !inNet && b.z < 14) {
      let best = null, d1 = 1e9, d2 = 1e9;
      for (const p of ps) {
        if (p.bot || p.noDribble > 0 || p.stun > 0) continue;   // kaleci surmez, tutar
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        if (d < d1) { d2 = d1; d1 = d; best = p; } else if (d < d2) d2 = d;
      }
      if (best && d1 < DRIBBLE_REACH && d2 - d1 > 7) {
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

    if (!inNet && !frozen) for (const p of ps) if (p.tackleT > 0 && !this.tryFoul(p)) this.trySteal(p);
    if (this.phase === STOP) return;                 // bu anda faul calindi
    if (!inNet) for (const p of ps) if (!dasher || p === dasher || p.bot) this.playerBall(p, dt, frozen);
    this.moveBall(dt);
  }

  movePlayer(p, dt, frozen) {
    let ix = p.ix, iy = p.iy;
    if (frozen) ix = iy = 0;
    const mag = Math.hypot(ix, iy);
    const moving = mag > 0.12;

    // Dayaniklilik
    if (p.tackleCd > 0) p.tackleCd -= dt;
    if (p.stun > 0) p.stun -= dt;
    if (p.robT > 0) p.robT -= dt;
    if (p.lockT > 0) p.lockT -= dt;
    if (p.dashCd > 0) p.dashCd -= dt;
    if (p.diveT > 0 && (p.diveT -= dt) <= 0) p.stun = Math.max(p.stun, p.bot ? BOT_RISE : DIVE_STUN);   // yerden kalkma
    if (p.fakeCd > 0) p.fakeCd -= dt;
    if (p.fakeT > 0) p.fakeT -= dt;
    if (p.boostT > 0) p.boostT -= dt;
    if (p.dashBoostT > 0) p.dashBoostT -= dt;
    if (p.powerT > 0) p.powerT -= dt;
    p.sprinting = p.stun <= 0 && p.sprint && moving && !p.tired && !frozen;
    if (p.sprinting) {
      p.stamina -= 28 * dt;
      p.boostT = SPRINT_BUFFER;                      // birakinca buradan geri sayar (mobil icin pay)
      if (p.stamina <= 0) { p.stamina = 0; p.tired = true; }
    } else {
      p.stamina = Math.min(100, p.stamina + 17 * dt);
      if (p.stamina > 22) p.tired = false;
    }

    const top = (p.sprinting ? SPRINT : WALK) * (p.bot ? BOT_WALK : 1) * (p.holding ? 0.85 : 1) * (p.holdT > 0 ? 0.8 : 1) * (p.stun > 0 ? 0.4 : 1);
    const k = Math.min(1, ACCEL * dt);
    p.vx += ((moving ? ix * top : 0) - p.vx) * k;
    p.vy += ((moving ? iy * top : 0) - p.vy) * k;
    if (p.tackleT > 0) {                             // kapma hamlesi: kisa atilma
      p.vx = p.tx * TACKLE_SPEED; p.vy = p.ty * TACKLE_SPEED;
      p.a = Math.atan2(p.ty, p.tx);
      if (frozen) p.tackleT = 0;
      else if ((p.tackleT -= dt) <= 0) p.stun = 0.4;   // iskaladi: kisa sure yavaslar
    }
    if (p.dashT > 0) {                               // calim: kisa patlama
      p.dashT = frozen ? 0 : p.dashT - dt;
      const s = p.dashT > 0 ? p.dashSp : p.sprint ? SPRINT : WALK;   // bitince normal hiza iner
      p.vx = p.dx * s; p.vy = p.dy * s;
      p.a = Math.atan2(p.dy, p.dx);
      if (p.dashT <= 0 && !frozen && p.fakeT <= 0 && p.dashSp === DASH_SPEED) p.dashBoostT = DASH_BUFFER;   // calim bitti
      if (p.dashT <= 0 && p.carry) { p.carry = false; this.ball.vx = p.vx; this.ball.vy = p.vy; }
    }
    if (p.stopT > 0) { p.stopT -= dt; p.vx = p.vy = 0; }   // yonsuz fake: fren
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    if (moving && p.tackleT <= 0 && p.dashT <= 0) {
      let d = Math.atan2(iy, ix) - p.a;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      p.a += clamp(d, -TURN * dt, TURN * dt);
      p.a = Math.atan2(Math.sin(p.a), Math.cos(p.a));
    }

    if (p.holding && !p.tap && !frozen) p.charge = Math.min(1, p.charge + dt / CHARGE_TIME);
    if (p.kickBuf > 0) p.kickBuf -= dt;
    if (p.kickCd > 0) p.kickCd -= dt;
    if (p.kickAnim > 0) p.kickAnim -= dt;
    if (p.noDribble > 0) p.noDribble -= dt;
  }

  // Su an cekilen sutun guc carpani: calim > hizlanma > normal
  shotPower(p) {
    if (p.dashBoostT > 0 || (p.dashT > 0 && p.fakeT <= 0 && p.diveT <= 0)) return DASH_POWER;
    return p.boostT > 0 ? SPRINT_POWER : 1;
  }

  // Calim tusu: hareket yonune (duruyorsa baktigi yone) ani kayma
  dash(p) {
    if (p.dashCd > 0 || p.tackleT > 0 || p.stun > 0 || p.lockT > 0) return;
    if (!this.canAct(p)) return;
    if (this.isGK(p) && this.inBox(p)) return this.dive(p);
    if (!this.rule(R_DASH)) return;
    const m = Math.hypot(p.ix, p.iy), b = this.ball;
    p.dx = m > 0.12 ? p.ix / m : Math.cos(p.a);
    p.dy = m > 0.12 ? p.iy / m : Math.sin(p.a);
    p.dashT = DASH_TIME; p.dashCd = DASH_CD; p.dashSp = DASH_SPEED;
    p.carry = this.hasBall(p);
  }

  hasBall(p) {
    const b = this.ball;
    return this.lastTouch === p && b.z < 14 && p.noDribble <= 0 && Math.hypot(b.x - p.x, b.y - p.y) < DRIBBLE_REACH + 10;
  }

  // Sut fake'i. Yon basiliysa top ayakta o yone kisa siyrilma, degilse oyuncu ve top aninda durur
  fake(p) {
    if (p.fakeCd > 0 || p.dashT > 0 || p.tackleT > 0 || p.stun > 0 || p.lockT > 0 || !this.hasBall(p)) return;
    if (!this.canAct(p)) return;
    const m = Math.hypot(p.ix, p.iy), b = this.ball;
    p.fakeT = 0.24; p.fakeCd = FAKE_CD;
    if (m > 0.12) {
      p.dx = p.ix / m; p.dy = p.iy / m;
      p.dashT = FAKE_TIME; p.dashSp = FAKE_SPEED; p.carry = true;
    } else {
      p.stopT = FAKE_STOP;
      p.vx = p.vy = b.vx = b.vy = 0;
    }
  }

  // Top kapma ve faul 2v2 ve ustunde acik; oda isterse 1v1'de de
  get stealOn() { return this.rule(R_DUEL) || this.count(0) + this.count(1) >= TACKLE_MIN; }   // cezali oyuncu da sayilir

  // Kapma tusu: top yakindaysa ona, degilse baktigi yone atilir
  tackle(p) {
    if (!this.rule(R_STEAL) || (!this.stealOn && !(this.isGK(p) && this.inBox(p)))) return;   // kaleci kendi sahasinda hep kapabilir
    if (p.holdT > 0 || p.lockT > 0 || p.dashT > 0 || p.tackleCd > 0 || p.tackleT > 0 || p.stun > 0 || p.stamina < 8) return;
    if (this.phase !== PLAY && this.phase !== WARM && this.phase !== KICKOFF) return;
    const b = this.ball, dx = b.x - p.x, dy = b.y - p.y, d = Math.hypot(dx, dy);
    if (d < PR + BR + 14 && this.lastTouch === p) return;   // top zaten sende
    if (d > 1 && d < 170) { p.tx = dx / d; p.ty = dy / d; }
    else { p.tx = Math.cos(p.a); p.ty = Math.sin(p.a); }
    p.tackleT = TACKLE_TIME; p.tackleCd = TACKLE_CD;
    p.stamina -= 8;
    p.holding = false; p.kickBuf = 0;
  }

  // Atilma sirasinda topa degerse rakipten alir
  trySteal(p, force) {
    const b = this.ball, reach = TACKLE_REACH + (this.isGK(p) && this.inBox(p) ? 16 : 0);
    if (b.z > HEAD_H || (!force && Math.hypot(b.x - p.x, b.y - p.y) > reach)) return;
    let victim = null, mate = false;
    for (const e of this.players) {
      if (e === p) continue;
      if (e.team === p.team) { if (Math.hypot(b.x - e.x, b.y - e.y) < DRIBBLE_REACH) mate = true; continue; }
      if (e.bot) continue;
      if (e.dashT > 0 && e.carry) return;            // calim atandan top alinamaz
      if (Math.hypot(b.x - e.x, b.y - e.y) < DRIBBLE_REACH + 6) {
        victim = e; e.robT = 0.45; e.noDribble = e.stun = e.lockT = ROB_LOCK; e.aim = null; e.holding = false; e.kickBuf = e.charge = e.boostT = e.dashBoostT = e.powerT = 0;
      }
    }
    if (mate && !victim) return;                      // takim arkadasindan top alinmaz
    // Top kapanin onune gecer; rakip tam karsidaysa topla yana doner
    if (victim) {
      const ex = victim.x - p.x, ey = victim.y - p.y, ed = Math.hypot(ex, ey) || 1;
      if ((ex * p.tx + ey * p.ty) / ed > 0.5) {
        const cr = p.ix * -p.ty + p.iy * p.tx, sg = cr >= 0 ? 1 : -1;   // cubugun gosterdigi yan
        const ox = p.tx; p.tx = -p.ty * sg; p.ty = ox * sg;
        p.a = Math.atan2(p.ty, p.tx);
      }
    }
    b.x = p.x + p.tx * (PR + BR + 2); b.y = clamp(p.y + p.ty * (PR + BR + 2), BR, this.f.H - BR);
    if (b.y <= this.f.GY1 || b.y >= this.f.GY2) b.x = clamp(b.x, BR, this.f.W - BR);
    b.z = b.vz = 0;
    b.vx = p.tx * 260; b.vy = p.ty * 260;
    p.vx = p.tx * 220; p.vy = p.ty * 220;
    p.tackleT = 0; p.noDribble = 0;
    this.lastTouch = p;
    if (victim) this.event(EV_STEAL, Math.round(b.x), Math.round(b.y), p.id, victim.id);
  }

  boundPlayer(p) {
    const { W, H, GY1, GY2 } = this.f;
    p.x = clamp(p.x, -OUT, W + OUT);
    p.y = clamp(p.y, -OUT, H + OUT);
    if (p.bot || p.holdT > 0) {                      // bot ve topu elinde tutan kaleci ceza sahasindan cikmaz
      p.x = p.team === 0 ? clamp(p.x, PR, BOX_DEPTH - 6) : clamp(p.x, W - BOX_DEPTH + 6, W - PR);
      p.y = clamp(p.y, H / 2 - BOX_HALF + 6, H / 2 + BOX_HALF - 6);
    }
    const hd = this.holder;                          // kaleci topu tuttu: rakipler disari itilir, giremez
    if (hd && hd.holdT > 0 && p.team !== hd.team) {
      const s = hd.team ? -1 : 1, gx = hd.team ? W : 0, step = EJECT * SDT;
      const front = BOX_DEPTH + PR - (p.x - gx) * s, side = BOX_HALF + PR - Math.abs(p.y - H / 2);
      if (front > 0 && side > 0) {
        if (front <= side) p.x += s * Math.min(front, step);
        else p.y += (p.y < H / 2 ? -1 : 1) * Math.min(side, step);
      }
      const dx = p.x - hd.x, dy = p.y - hd.y, d = Math.hypot(dx, dy);   // elden atisin onu acik kalsin
      if (d < 95 && d > 1e-3) { const q = Math.min(95 - d, step); p.x += dx / d * q; p.y += dy / d * q; }
    }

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

    const set = this.set;
    if (set && this.phase === FREE_KICK && p.team === set.def) {   // savunan takim: gorunmez bariyer
      const b = this.ball, dx = p.x - b.x, dy = p.y - b.y, d = Math.hypot(dx, dy), min = WALL_R + PR;
      if (d < min && d > 1e-3) { p.x = b.x + dx / d * min; p.y = b.y + dy / d * min; }
      p.x = set.s > 0 ? Math.max(p.x, set.line + PR) : Math.min(p.x, set.line - PR);
    }
    if (set && this.phase === PENALTY && p === set.keeper && !p.bot) {   // gercek kaleci ceza sahasinda kalir
      p.x = set.s > 0 ? Math.max(p.x, W - BOX_DEPTH) : Math.min(p.x, BOX_DEPTH);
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
    const gk = this.isGK(p) && this.inBox(p), dive = gk && p.diveT > 0;
    if (p.robT > 0 || b.z > (dive ? 76 : gk ? KEEPER_REACH : HEAD_H)) return;   // topu yeni kaptirana carpmaz
    let dx = b.x - p.x, dy = b.y - p.y;
    let d = Math.hypot(dx, dy);

    // Sut (180 ms tampon: topa varmadan biraz once basilsa da gecerli)
    if (!frozen && p.kickBuf > 0 && p.kickCd <= 0 && d < KICK_REACH) {
      const pow = p.kickPow, mult = Math.max(this.shotPower(p), p.powerT > 0 ? p.power : 1), sp = (430 + pow * 540) * mult;
      p.powerT = 0;
      p.carry = false;                               // calim surerken vurduysa top ayaktan ayrilir
      if (p.aim) {                                   // fare nisani: top o yone gecer ve oradan cikar
        p.a = Math.atan2(p.aim[1], p.aim[0]);
        const { W, H, GY1, GY2 } = this.f, r = PR + BR + 2;
        b.x = p.x + p.aim[0] * r; b.y = clamp(p.y + p.aim[1] * r, BR, H - BR);
        if (b.y < GY1 + BR || b.y > GY2 - BR) b.x = clamp(b.x, BR, W - BR);
        p.aim = null;
      }
      const cx = Math.cos(p.a), cy = Math.sin(p.a);
      b.vx = cx * sp + p.vx * 0.25;
      b.vy = cy * sp + p.vy * 0.25;
      b.vz = pow > 0.3 ? (110 + (pow - 0.3) * 320) / mult : 0;   // guclu sut daha duz gider, kalecinin ustunden asmaz
      p.kickBuf = 0; p.kickCd = 0.25; p.kickAnim = 0.18; p.noDribble = 0.4;
      this.lastTouch = p;
      this.event(EV_KICK, Math.round(b.x), Math.round(b.y), Math.round(pow * 100), p.id, mult >= DASH_POWER ? 2 : mult > 1 ? 1 : 0);
      for (const k of this.keepers) if (k) k.threat = false;   // yeni sut: tepki suresi bastan
      return;
    }

    // Gecici kaleci (gercek oyuncu): hizli gelen topu daha genis alanda karsilar ve yumusatir
    if (p.guard && !gk && !frozen && p.noDribble <= 0 && p.stun <= 0 && d < GUARD_REACH) {
      const rx = b.vx - p.vx, ry = b.vy - p.vy, rs = Math.hypot(rx, ry);
      if (rs > 300 && rx * dx + ry * dy < 0) {
        b.vx = p.vx + rx * 0.2; b.vy = p.vy + ry * 0.2; b.vz = Math.min(0, b.vz);
        if (p.team === 0 ? b.vx < 0 : b.vx > 0) b.vx = 0;   // kendi kalesine dogru sizmasin
        this.lastTouch = p;
        this.bounce(rs);
        return;
      }
    }

    // Kaleci: cok sert olmayan topu eliyle yakalar; ucarken daha genis alan ve daha sert sut
    if (gk && !frozen && p.noDribble <= 0 && (dive || p.stun <= 0) && d < (dive ? (p.bot ? BOT_DIVE_REACH : DIVE_REACH) : p.guard ? (p.bot ? BOT_GUARD_REACH : GUARD_REACH) : PR + BR + 5)) {
      const sp = Math.hypot(b.vx, b.vy), t = this.lastTouch;
      const mate = t && t !== p && t.team === p.team && this.hasBall(t);   // arkadasinin ayagindaki topu almaz
      let limit = CATCH_SPEED + (dive ? 160 : p.guard ? 80 : 0);
      if (p.bot && dive) limit = BOT_DIVE_CATCH;
      else if (p.bot && Math.abs(b.vx * dy - b.vy * dx) < 24 * sp) limit = 1100;   // uzerine gelen topu rahat tutar
      if (!mate && sp < limit) {
        p.holdT = p.bot ? KEEPER_HOLD : GK_HOLD; p.vx = p.vy = 0; p.kickBuf = 0; p.holding = false;
        if (dive) { p.dashT = p.diveT = 0; p.stun = 0.2; }
        this.lastTouch = p;
        return;
      }
      if (!mate && dive) {                           // yakalayamadi: yumruklar
        const s = p.team ? -1 : 1;
        b.vx = s * Math.max(170, Math.abs(b.vx) * 0.35); b.vy = b.vy * 0.4 + (dy >= 0 ? 170 : -170); b.vz = 150;
        p.noDribble = 0.25;
        this.bounce(sp);
        return;
      }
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
    const b = this.ball, { W, H, GY1, GY2 } = this.f;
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
          if (vn < 0) { b.vx -= 1.75 * vn * nx; b.vy -= 1.75 * vn * ny; this.bounce(-vn, 1); }
        }
      }
    }

    if (this.phase === PENALTY) {                    // penaltida cizgiye carpan top disaridadir
      const out = b.y < BR || b.y > H - BR || ((b.x < BR || b.x > W - BR) && (b.y <= GY1 || b.y >= GY2));
      if (out) { b.x = clamp(b.x, BR, W - BR); b.y = clamp(b.y, BR, H - BR); this.penaltyOver(2); return; }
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

  bounce(speed, post = 0) {
    if (speed < 260 || this.bounceCd > 0) return;
    this.bounceCd = 0.12;
    this.event(EV_BOUNCE, Math.round(this.ball.x), Math.round(this.ball.y), Math.round(speed), post);
  }

  goal(team) {
    if (this.phase !== PLAY && this.phase !== WARM && this.phase !== KICKOFF && this.phase !== FREE_KICK && this.phase !== PENALTY) return;
    this.warmGoal = this.phase === WARM;
    if (!this.warmGoal) this.score[team]++;
    const s = this.phase === PENALTY ? this.set.taker : this.lastTouch, own = s && s.team !== team;
    if (!this.warmGoal && s) {                       // seri: kendi kalesine gol seri baslatmaz
      if (own) { if (this.streakId === s.id) this.streakId = this.streak = 0; }
      else if (s.bot) this.streakId = this.streak = 0;
      else if (this.streakId === s.id) this.streak++;
      else { this.streakId = s.id; this.streak = 1; }
    }
    this.event(EV_GOAL, team, s ? s.id : 0, own ? 1 : 0);
    this.kickTeam = 1 - team;       // golu yiyen takim baslar
    this.set = null;
    this.phase = GOAL;
    this.timer = GOAL_PAUSE;
  }

  /* Paket: [adim, faz, sure, geriSayim, kirmizi, mavi, topX, topY, topZ, oyuncular]
   * ... , alevAlanId, duranTop?]  duranTop: [vurusuKullananId, bariyerX, yon(1 saga,-1 sola)]
  *   Oyuncu: [id, x, y, aci*100, animasyonBitleri, dayaniklilik] */
  snapshot() {
    const b = this.ball, ps = [];
    for (const p of this.players) {
      const st = (Math.hypot(p.vx, p.vy) > 18 ? 1 : 0) | (p.sprinting ? 2 : 0) |
                 (p.kickAnim > 0 ? 4 : 0) | (p.holding ? 8 : 0) |
                 (p.tackleT > 0 ? 16 : 0) | (p.stun > 0 ? 32 : 0) |
                 (p.lockT > 0 ? 64 : 0) | (p.dashT > 0 && p.fakeT <= 0 && p.diveT <= 0 ? 128 : 0) |
                 (p.holdT > 0 ? 512 : 0) | (p.diveT > 0 ? 1024 : 0) |
                 (p.fakeT > 0 ? 256 : 0);
      ps.push([p.id, Math.round(p.x), Math.round(p.y), Math.round(p.a * 100), st, Math.round(p.stamina)]);
    }
    return [this.tick, this.phase, Math.ceil(this.clock), Math.max(0, Math.ceil(this.timer)),
      this.score[0], this.score[1], Math.round(b.x), Math.round(b.y), Math.round(b.z), ps, this.fireId].concat(this.set ? [[this.set.taker.id, this.phase === PENALTY && this.lastTouch ? -1 : Math.round(this.set.line), this.set.s]] : []);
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
  if (room.members.size === 0) { room.keepers = [null, null]; room.players.length = room.bench.length = 0; rooms.delete(room.code); stopLoopIfIdle(); }
}

io.on('connection', socket => {
  let winStart = 0, winCount = 0;

  // Giris ekrani: odadaki kisi sayilari (oda olusturmaz)
  socket.on('q', (code, ack) => {
    if (typeof ack !== 'function') return;
    const r = rooms.get(cleanRoom(code));
    ack(r ? [r.count(0), r.count(1), r.count(2), r.mode, r.humanGK(0) ? 1 : 0, r.humanGK(1) ? 1 : 0] : [0, 0, 0, 0, 0, 0]);
  });

  socket.on('p', ack => { if (typeof ack === 'function') ack(); });

  // Katil: [takma ad, takim(0 kirmizi,1 mavi,2 izleyici), oda, characterId(0-6), oturum anahtari, mevki(1 kaleci)]
  socket.on('j', (data, ack) => {
    if (typeof ack !== 'function' || !Array.isArray(data)) return;
    const team = data[1] === 0 || data[1] === 1 ? data[1] : 2;
    const code = cleanRoom(data[2]);
    leave(socket);
    let room = rooms.get(code), wasOwner = false;
    if (!room) {
      if (rooms.size >= MAX_ROOMS) return ack({ err: 'Sunucu dolu, biraz sonra tekrar dene.' });
      room = new Room(code);
      rooms.set(code, room);
      startLoop();
    }
    // Ayni telefon koptuktan sonra dondu: eski kaydini hemen birak 
    const key = typeof data[4] === 'string' ? data[4].slice(0, 16) : '';
    if (key) for (const m of room.members.values()) {
      if (m.key !== key) continue;
      const old = io.sockets.sockets.get(m.sid);
      if (old) { old.leave(room.ch); old.data.room = old.data.me = null; }
      wasOwner = room.owner === m;
      room.remove(m.sid);
      break;
    }
    if (room.count(team) >= (team === 2 ? MAX_SPEC : MAX_TEAM)) {
      return ack({ err: team === 2 ? 'İzleyici yeri dolu.' : 'Bu takım dolu, diğer takımı seç.' });
    }
    socket.join(room.ch);
    const me = room.add(socket, cleanName(data[0]), team, cleanChar(data[3]));
    me.key = key;
    if (data[5] === 1) room.setPos(me, 1);
    if (wasOwner) { room.owner = me; room.roster(); }
    socket.data.room = room;
    socket.data.me = me;
    ack({ id: me.id, team, room: code, own: room.owner === me });
  });

  // Girdi: [aci*100, siddet 0-100, tuslar]  tuslar: 1 = sut, 2 = sprint, 4 = kap, 8 = calim,
  // 16 = sut fake'i (cift dokunus), 32 = kisa dokunus bekliyor (guc dolmaz)
  // Fareyle sut birakilinca sona birim yon eklenir: [..., dirX, dirY]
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
    if (p.out > 0) { p.holding = false; return; }     // mavi kartli: kenarda
    const tk = (btn & 4) !== 0;
    if (tk && !p.tackling) socket.data.room.tackle(p);
    p.tackling = tk;
    const ds = (btn & 8) !== 0;
    if (ds && !p.dashing) socket.data.room.dash(p);
    p.dashing = ds;
    p.tap = (btn & 32) !== 0;
    if (btn & 16) { p.holding = false; p.charge = p.kickBuf = p.powerT = 0; socket.data.room.fake(p); }
    const hold = (btn & 1) !== 0 && p.lockT <= 0;    // sersemken sut yok
    if (hold && !p.holding) {
      p.charge = 0;
      p.power = socket.data.room.shotPower(p);
      p.powerT = p.power > 1 ? POWER_HOLD : 0;      // pencere icinde basti: gucu doldururken de hakki kalir
      // Top kendi ayaginda degilse, takiminin kalecisinden pas iste
      const room = socket.data.room, k = room.keepers[p.team], b = room.ball;
      if (k && Math.hypot(b.x - p.x, b.y - p.y) > KICK_REACH) { k.passTo = p; k.passT = 0.6; }
    }
    if (!hold && p.holding) {                      // birakinca vur
      p.kickPow = p.charge; p.kickBuf = p.lockT > 0 ? 0 : 0.18; p.charge = 0;
      const dx = d[3], dy = d[4], dl = Number.isFinite(dx) && Number.isFinite(dy) ? Math.hypot(dx, dy) : 0;
      p.aim = dl > 0.01 && dl < 10 ? [dx / dl, dy / dl] : null;
    }
    p.holding = hold;
  });

  // Oda menusu: takim degistir (herkes), ayar / baslat / bitir (yalnizca oda sahibi)
  const own = () => { const r = socket.data.room; return r && r.owner === socket.data.me ? r : null; };
  const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
  socket.on('t', (team, ack) => {
    const r = socket.data.room;
    if (r && int(team, 0, 2) && typeof ack === 'function') ack(r.switchTeam(socket.data.me, team));
  });
  socket.on('c', d => {
    const r = own();
    if (r && r.idle && Array.isArray(d) && int(d[0], 0, 2) && int(d[1], 1, MAX_MINUTES) && int(d[2], 0, MAX_GOALS)) r.configure(d[0], d[1], d[2]);
  });
  // Bot yonetimi, mac sirasinda da calisir: { team: 0|1, on: true|false } | { clear: true } | { auto: true }
  socket.on('manageBots', d => {
    const r = own();
    if (!r || !d || typeof d !== 'object') return;
    if (d.clear) r.botSet = [0, 0];
    else if (d.auto) r.botSet = [-1, -1];
    else if (int(d.team, 0, 1)) r.botSet[d.team] = d.on ? 1 : 0;
    else return;
    r.syncKeeper(); r.roster();
  });
  // Kurallar aninda gecerli olur: [bit, 0|1]
  socket.on('rule', d => { const r = own(); if (r && Array.isArray(d) && int(d[0], 1, 128) && (d[0] & (d[0] - 1)) === 0) r.setRule(d[0], d[1] === 1); });
  socket.on('mode', m => { const r = own(); if (r && r.idle && int(m, 0, 1) && m !== r.mode) r.setMode(m); });
  socket.on('pos', (pos, ack) => { const r = socket.data.room; if (r && int(pos, 0, 1) && typeof ack === 'function') ack(r.setPos(socket.data.me, pos)); });
  socket.on('g', () => { const r = own(); if (r && r.idle && r.live) r.startMatch(); });
  socket.on('x', () => { const r = own(); if (r && !r.idle) r.toWarm(); });

  socket.on('l', () => leave(socket));
  socket.on('disconnect', () => leave(socket));
});

server.listen(PORT, '0.0.0.0', () => console.log('Hali Saha hazir, port ' + PORT));

process.on('SIGTERM', () => { io.close(); setTimeout(() => process.exit(0), 500).unref(); });
