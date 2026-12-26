'use strict';
/* ============================================================================
 * HALI SAHA - istemci
 * Ag, girdi, animasyon durumu, efektler ve 2.5D cizim (Canvas 2D) burada.
 * 3D gorunum ayri dosyada: render3d.js (ayni durumu okur, yalnizca cizer).
 * Bolumler: sabitler, ag, girdi, ses, sahne, cizim, efekt, dongu, arayuz
 * ========================================================================== */
(() => {
const $ = id => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const lerpA = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const rnd = (a, b) => a + Math.random() * (b - a);

/* ---------------------------------------------------------------- Sabitler */
const TICK_MS = 1000 / 30;
const FIELDS = [[1050, 640], [1400, 800], [1750, 960]];   // server.js ile ayni
let W = 1400, H = 800, GY1 = 270, GY2 = 530;        // secilen saha (setField)
const GH = 88, GD = 62;
const GOAL_HALF = 130, BOX_HALF = 250;              // kale ve ceza sahasi yari acikligi (server.js ile ayni)
const BR = 13, CHARGE_MS = 800;
const T = 0.78, Z = 0.8;                            // egik bakis: y ve yukseklik olcegi
const WX0 = -150, WY0 = -158;
let WX1 = W + 150, WY1 = 712, BOT_Y = 668;          // cizilen dunya (izdusum)
const WARM = 0, COUNT = 1, KICKOFF = 2, PLAY = 3, GOAL = 4, END = 5, FREE_KICK = 6, PEN_SET = 7, PENALTY = 8, STOP = 9;

const KIT = [
  { main: '#f0473e', name: 'KIRMIZI' },
  { main: '#2f78ee', name: 'MAVİ' }
];
const SKINS = ['#ffd9b3', '#f2bd8c', '#c98a5a', '#8d5a3a'];
const HAIRS = ['#2b1d17', '#5a3420', '#b8641f', '#f0c04a', '#1c1c26', '#8c3b2a'];
const FONT = 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", Nunito, "Segoe UI", Roboto, sans-serif';

const cv = $('c'), ctx = cv.getContext('2d', { alpha: false });
const body = document.body;

/* ----------------------------------------------------------------- Durum */
let keeperTeam = '';
let myId = 0, myTeam = 2, joined = null, inGame = false;
let roster = new Map();         // id -> {name, nick, team, char}
// Oda kurallari: bit, ad, aciklama (server.js ile ayni)
const R_CARD = 1, R_FOUL = 2, R_PEN = 4, R_STEAL = 8, R_DASH = 16, R_FIRE = 32, R_COUNT = 64, R_DUEL = 128;
const RULES = [
  [R_CARD, 'Sarı / Mavi Kart', '2. sarıda 15 sn ceza'],
  [R_FOUL, 'Arkadan Kayma / Faul', 'Serbest vuruş verilir'],
  [R_PEN, 'Eski Usul Penaltı', 'Ceza sahası içi faulde'],
  [R_STEAL, 'Top Kapma / Sersemleme', '2v2 ve üstünde'],
  [R_DASH, 'Şekilli Çalım', 'ÇALIM tuşu'],
  [R_FIRE, 'Alev Alma', 'Arka arkaya 2 gol'],
  [R_COUNT, 'Santra 3 sn Geri Sayım', 'Kapalıyken hemen başlar'],
  [R_DUEL, '1v1 Maçlarda Faul & Kart', 'KAP tuşu 1v1’de de açılır']
];
let cfg = { size: 1, min: 3, goals: 5, owner: 0, rules: 127, mode: 0, bot: [-1, -1] }, roomCode = '';
let wantBots = [-1, -1], wantTouched = false;         // giris ekraninda secilen botlar, odaya girince uygulanir
const SESSION = Math.random().toString(36).slice(2, 12);   // kopup donunce eski kaydi eslestirir
let snaps = [];                 // {t, d}
let events = [];                // render zamani gelince oynatilir
let off = null, jitter = 8, renderT = 0;
const vis = new Map();          // id -> gorsel durum (adim fazi vb.)

/* ==================================================================== AG */
const socket = io({ transports: ['websocket', 'polling'], tryAllTransports: true, reconnectionDelay: 500, reconnectionDelayMax: 3000 });

socket.on('r', (list, c) => {
  cfg = { size: c[0], min: c[1], goals: c[2], owner: c[3], rules: c[4], mode: c[5], bot: [c[6], c[7]] };
  setField(cfg.size);
  const kt = list.filter(m => m[3] === KEEPER).map(m => m[2]).sort().join('');   // '', '0', '1', '01'
  if (inGame && kt !== keeperTeam) toast(kt === '01' ? 'İki kalede de bot kaleci var' : kt ? (kt === '1' ? 'Mavi' : 'Kırmızı') + ' kalede bot kaleci var' : 'Bot kaleci çıktı');
  keeperTeam = kt;
  roster = new Map(list.map(([id, nick, team, char, yellow, gk]) => [id, { nick, team, char, gk: !!gk || char === KEEPER, yellow: yellow | 0, name: nick || CHARS[char] }]));
  for (const id of vis.keys()) if (!roster.has(id)) vis.delete(id);
  const self = roster.get(myId);
  if (inGame && self && self.team !== myTeam) { myTeam = self.team; lastSent = ''; vis.delete(myId); body.classList.toggle('spectating', myTeam === 2); }
  btnState();
  renderLobby(); renderBots();
});

socket.on('s', d => {
  if (!inGame) return;
  const t = d[0] * TICK_MS, now = performance.now(), o = now - t;
  // Sunucu saati tahmini: en hizli gelen paketleri referans al
  if (off === null || Math.abs(o - off) > 1500) { off = o; snaps = []; renderT = t - 60; }
  else if (o < off) off = lerp(off, o, 0.3);
  else off += (o - off) * 0.004;
  jitter = lerp(jitter, Math.max(0, o - off), 0.06);
  snaps.push({ t, d });
  if (snaps.length > 40) snaps.splice(0, snaps.length - 40);
});

socket.on('e', e => { if (inGame) events.push(e); });

socket.on('connect', () => {
  $('go').disabled = false;
  if (joined) doJoin(joined, true);     // kopma sonrasi otomatik geri don
  else pollRoom();
});
socket.on('disconnect', () => { if (inGame) toast('Bağlantı koptu, yeniden bağlanılıyor…', 60000, true); });

// Saha boyutu degisirse zemin bitmap'i yeniden cizilir, eski konumlar atilir
let fieldSize = 1;
function setField(i) {
  if (i === fieldSize) return;
  fieldSize = i; [W, H] = FIELDS[i];
  GY1 = H / 2 - GOAL_HALF; GY2 = H / 2 + GOAL_HALF;
  WX1 = W + 150; BOT_Y = H * T + 44; WY1 = BOT_Y + 44;
  snaps = []; events = []; off = null; vis.clear(); trail.length = 0; parts.length = 0;
  view.bx = W / 2; view.by = H / 2; view.bz = 0; view.ps.length = 0;
  resize();
}

function doJoin(data, again) {
  const sent = joined = data;
  socket.emit('j', data, res => {
    if (joined !== sent) return;
    if (res.err) { joined = null; showMenu(); $('err').textContent = res.err; return; }
    myId = res.id; myTeam = res.team; roomCode = res.room; lobbyPending = true; inMatch = false;
    off = null; snaps = []; events = []; vis.clear(); parts.length = 0; trail.length = 0; fireId = 0; bench = null; skids.length = 0;
    lastPhase = -1; lastKey = '';
    inGame = true;
    body.classList.remove('in-menu');
    body.classList.toggle('spectating', myTeam === 2);
    if (!again && wantTouched) {                     // giris ekranindaki bot secimi
      wantTouched = false;
      if (!res.own) setTimeout(() => toast('Botları oda sahibi ayarlıyor', 2600, true), 1900);
      else if (wantBots[0] < 0) socket.emit('manageBots', { auto: true });
      else for (const t of [0, 1]) socket.emit('manageBots', { team: t, on: wantBots[t] === 1 });
    }
    toast(again ? 'Tekrar bağlandın' : 'Oda: ' + res.room, 1800);
    resize();
  });
}

setInterval(() => {
  if (!socket.connected) return;
  if (inGame) {
    const t0 = performance.now();
    socket.emit('p', () => { $('ping').textContent = Math.round(performance.now() - t0) + ' ms'; });
  } else pollRoom();
}, 2000);

function pollRoom() {
  socket.emit('q', $('fRoom').value, c => {
    document.querySelectorAll('.team').forEach((b, i) => {
      b.querySelector('small').textContent = i < 2 ? c[i] + '/5' : String(c[2]);
    });
    poll = c; menuPos();
  });
}

/* ================================================================= GIRDI */
const inp = { a: 0, m: 0, kick: false, sprint: false, tackle: false, dash: false, fake: false, kickAt: 0 };
// Fare nisani (yalnizca bilgisayar): ekrandaki konum + sahada hesaplanan birim yon
const aim = { on: false, mx: 0, my: 0, x: 1, y: 0, len: 0, held: false };
const keys = new Set();
let lastSent = '', lastSentAt = 0;

function sendInput(force, dir) {
  if (!inGame || myTeam > 1) return;
  const now = performance.now();
  if (!force && now - lastSentAt < 33) return;
  const p = [Math.round(inp.a * 100), Math.round(inp.m * 100), (inp.kick ? 1 : 0) | (inp.sprint ? 2 : 0) | (inp.tackle ? 4 : 0) | (inp.dash ? 8 : 0) | (inp.fake ? 16 : 0) | (tap.wait ? 32 : 0)];
  if (dir) p.push(+dir.x.toFixed(3), +dir.y.toFixed(3));   // yalnizca fareyle sut aninda
  const s = p.join();
  if (s === lastSent) return;
  lastSent = s; lastSentAt = now;
  socket.emit('i', p);
}

const zone = $('zone'), stick = $('stick'), knob = $('knob');
const STICK_R = 46;
let sid = null, scx = 0, scy = 0;

zone.addEventListener('pointerdown', e => {
  if (sid !== null || e.pointerType === 'mouse') return;   // fare nisan icindir
  sid = e.pointerId;
  try { zone.setPointerCapture(sid); } catch (_) {}
  // Joystick parmagin altina gelir; ekrandan tasmaz
  stick.style.transform = '';
  const r = stick.getBoundingClientRect(), hw = r.width / 2;
  scx = clamp(e.clientX, hw + 4, innerWidth / 2);
  scy = clamp(e.clientY, hw + 4, innerHeight - hw - 4);
  stick.style.transform = `translate(${scx - r.left - hw}px,${scy - r.top - hw}px)`;
  moveStick(e);
});
zone.addEventListener('pointermove', e => { if (e.pointerId === sid) moveStick(e); });
const endStick = e => {
  if (e && e.pointerId !== sid) return;
  sid = null; inp.m = 0;
  stick.style.transform = knob.style.transform = '';
  sendInput(true);
};
zone.addEventListener('pointerup', endStick);
zone.addEventListener('pointercancel', endStick);

function moveStick(e) {
  const dx = e.clientX - scx, dy = e.clientY - scy, d = Math.hypot(dx, dy), k = d > STICK_R ? STICK_R / d : 1;
  knob.style.transform = `translate(${dx * k}px,${dy * k}px)`;
  if (d > 7) { inp.a = Math.atan2(dy, dx); inp.m = clamp(d / (STICK_R * 0.8), 0.3, 1); }
  else inp.m = 0;
}

/* Sut tusu (fare sol tik, Bosluk, mobil SUT): tek yerden yonetilir.
 *  - Basili tut: guc dolar.
 *  - Birak (top ayaginda): ne kadar basildigi onemsiz, FAKE_MS beklenir. Bu surede
 *    tekrar basilirsa sut iptal olur ve fake atilir; basilmazsa biriken gucle vurur.
 *  - Top ayakta degilse (gelen topa vole, kalecinin elinden atis) bekleme yok. */
const FAKE_MS = 140;
const tap = { wait: false, eat: false, timer: 0, at: 0 };
const chargeK = now => (inp.kick ? clamp(((tap.wait ? tap.at : now) - inp.kickAt) / CHARGE_MS, 0, 1) : 0);   // beklerken guc donar
function setKick(v, dir) { v ? pressKick() : releaseKick(dir); }
function pressKick() {
  const now = performance.now();
  if (tap.wait) {                                    // ikinci basis: fake
    endTap(); tap.eat = true;
    inp.kick = false; inp.fake = true;
    sendInput(true);
    inp.fake = false;
    return;
  }
  if (inp.kick || tap.eat) return;
  inp.kick = true; inp.kickAt = now;
  $('bKick').classList.add('on');
  sendInput(true);
}
function releaseKick(dir) {
  $('bKick').classList.remove('on');
  if (tap.eat) { tap.eat = false; return; }          // fake'in ikinci basisi sut degildir
  if (!inp.kick || tap.wait) return;
  if (haveBall()) {
    const d = dir && { x: dir.x, y: dir.y };         // nisan ilk birakistaki yon
    tap.wait = true; tap.at = performance.now();
    sendInput(true);                                 // sunucu gucu dondurur
    tap.timer = setTimeout(() => shoot(d), FAKE_MS);
  } else shoot(dir);
}
function endTap() { clearTimeout(tap.timer); tap.wait = false; }
function shoot(dir) { endTap(); inp.kick = false; sendInput(true, dir); }
let ballSp = 0;                                      // topun hizi (yalnizca surulen top beklenir)
function haveBall() { return !!selfPos && view.bz < 20 && ballSp < 460 && Math.hypot(view.bx - selfPos.x, view.by - selfPos.y) < 60; }
function setSprint(v) { if (inp.sprint !== v) { inp.sprint = v; $('bSprint').classList.toggle('on', v); sendInput(true); } }

function hold(el, fn) {
  el.addEventListener('pointerdown', e => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (_) {} fn(true); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, () => fn(false));
}
hold($('bKick'), setKick);
hold($('bSprint'), setSprint);
function setTackle(v) { if (inp.tackle !== v) { inp.tackle = v; $('bTackle').classList.toggle('on', v); sendInput(true); } }
hold($('bTackle'), v => {
  if (v) stealHint();
  setTackle(v);
});
function setDash(v) { if (inp.dash !== v) { inp.dash = v; $('bDash').classList.toggle('on', v); sendInput(true); } }
hold($('bDash'), setDash);
// server.js ile ayni kural: en az 4 gercek oyuncu
function ruleOn(bit) { return (cfg.rules & bit) !== 0; }
function stealHint() {
  if (!ruleOn(R_STEAL)) toast('Top kapma bu odada kapalı', 1600);
  else if (!stealOn() && !gkIn) toast('Top kapma 2v2 ve üstünde açık', 1600);
}
let gkIn = false, lastBtn = '';                       // kaleciyim ve kendi ceza sahamdayim
function btnState() {
  const k = [stealOn() || (gkIn && ruleOn(R_STEAL)), gkIn || ruleOn(R_DASH), gkIn].join();
  if (k === lastBtn) return;
  lastBtn = k;
  body.classList.toggle('nosteal', !(stealOn() || (gkIn && ruleOn(R_STEAL))));
  body.classList.toggle('nodash', !gkIn && !ruleOn(R_DASH));
  body.classList.toggle('gk', gkIn);
  $('bDash').querySelector('b').textContent = gkIn ? '🧤' : '💨';
  $('bDash').querySelector('span').textContent = gkIn ? 'UÇ' : 'ÇALIM';
}
function stealOn() { if (!ruleOn(R_STEAL)) return false; if (ruleOn(R_DUEL)) return true; let n = 0; for (const m of roster.values()) if (m.team < 2 && m.char !== KEEPER) n++; return n >= 4; }

/* Fare: imlec yonune nisan. Sol tik: basili tut = guc, birak = sut. Sag tik: kayma.
 * Iki tus ayni anda basilabilsin diye mousedown/up kullanilir (pointerdown ikinci tusta gelmez). */
function pcMode(on) { if (body.classList.contains('pc') !== on) { body.classList.toggle('pc', on); if (!on) aim.on = false; } }
const onField = e => inGame && !lobbyOpen && myTeam < 2 && !e.target.closest('button, #lobby, #menu, #botWin, #guide');
addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse') return;
  pcMode(true);
  aim.mx = e.clientX; aim.my = e.clientY; aim.on = true;
});
addEventListener('pointerdown', e => {
  pcMode(e.pointerType === 'mouse');
});
addEventListener('mousedown', e => {                 // dokunusun urettigi sahte fare olaylari sayilmaz
  if (!body.classList.contains('pc') || !onField(e)) return;
  if (e.button === 2) { stealHint(); setTackle(true); return; }
  if (e.button !== 0) return;
  aim.mx = e.clientX; aim.my = e.clientY; aim.on = aim.held = true;
  setKick(true);
});
addEventListener('mouseup', e => {
  if (e.button === 2) { setTackle(false); return; }
  if (e.button !== 0 || !aim.held) return;
  aim.mx = e.clientX; aim.my = e.clientY; aim.held = false;
  updateAim();
  setKick(false, aim);
});
let selfPos = null;                                  // kendi oyuncunun ekrandaki son konumu
function updateAim() {
  if (!aim.on || !selfPos) return;
  const q = r3 ? r3.pick(aim.mx, aim.my) : [(aim.mx - vw / 2) / scale + cam.x, ((aim.my - vh / 2) / scale + cam.y) / T];
  if (!q) return;
  const dx = q[0] - selfPos.x, dy = q[1] - selfPos.y, d = Math.hypot(dx, dy);
  if (d > 4) { aim.x = dx / d; aim.y = dy / d; }
  aim.len = clamp(d, 60, 230);
}

// Bilgisayar: WASD / oklar, Bosluk = calim, Shift = sprint (Q calim ve E kayma da calisir)
function onKey(e, down) {
  if (!inGame || lobbyOpen || !$('botWin').hidden || !$('guide').hidden) return;
  pcMode(true);
  if (e.code === 'KeyE') { if (down) stealHint(); setTackle(down); return; }
  if (e.code === 'KeyQ' || e.code === 'Space') { e.preventDefault(); setDash(down); return; }
  if (e.key === 'Shift') { setSprint(down); return; }
  if (!/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) return;
  e.preventDefault();
  down ? keys.add(e.code) : keys.delete(e.code);
  const h = (keys.has('KeyD') || keys.has('ArrowRight')) - (keys.has('KeyA') || keys.has('ArrowLeft'));
  const v = (keys.has('KeyS') || keys.has('ArrowDown')) - (keys.has('KeyW') || keys.has('ArrowUp'));
  inp.m = h || v ? 1 : 0;
  if (inp.m) inp.a = Math.atan2(v, h);
  sendInput(true);
}
addEventListener('keydown', e => {
  if (!e.repeat) onKey(e, true);
  else if (inGame && !lobbyOpen && e.code === 'Space') e.preventDefault();   // basili tutma tekrari yeni basis sayilmaz
});
addEventListener('keyup', e => onKey(e, false));

function releaseAll() { keys.clear(); inp.m = 0; endStick(); setKick(false); setSprint(false); setTackle(false); setDash(false); aim.held = false; tap.eat = false; if (tap.wait) shoot(); }
addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); else { off = null; wake(); } });

// Kaydirma, yakinlastirma, uzun basma menusu engeli
document.addEventListener('touchmove', e => { if (inGame && !lobbyOpen && !(e.target.closest && e.target.closest('#guide, #botWin'))) e.preventDefault(); }, { passive: false });
for (const n of ['gesturestart', 'contextmenu', 'dblclick']) document.addEventListener(n, e => e.preventDefault());

/* ==================================================== SES (sentez, dosyasiz) */
let ac = null, noiseBuf = null, muted = false;
function audioOn() {
  try {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state !== 'running') ac.resume();
  } catch (_) {}
}
function tone(type, f0, f1, dur, vol, at = 0) {
  if (!ac || muted) return;
  const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur);
}
function noise(freq, dur, vol, attack = 0.005) {
  if (!ac || muted) return;
  const t = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = noiseBuf; s.loop = true; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.7;
  g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(ac.destination); s.start(t); s.stop(t + dur);
}
const sfx = {
  kick: p => { tone('sine', 170 + p * 60, 55, 0.13, 0.35 + p * 0.3); noise(1400, 0.05, 0.12 + p * 0.15); },
  dash: () => { noise(2200, 0.2, 0.24); tone('sine', 420, 880, 0.16, 0.07); },
  fake: () => { noise(1500, 0.07, 0.16); tone('triangle', 300, 190, 0.07, 0.1); },
  fire: () => { noise(420, 0.9, 0.4, 0.12); noise(1900, 0.6, 0.12, 0.05); },
  go: () => tone('triangle', 1175, 1175, 0.35, 0.22),
  steal: () => { noise(700, 0.16, 0.3); tone('triangle', 330, 660, 0.12, 0.2, 0.05); },
  bounce: () => tone('triangle', 240, 110, 0.09, 0.16),
  // Bezelyeli duduk: titrek frekansli iki ton
  whistle: (n = 1, dur = 0.2) => {
    if (!ac || muted) return;
    for (let i = 0; i < n; i++) for (const f of [2280, 2420]) {
      const t = ac.currentTime + i * (dur + 0.08), o = ac.createOscillator(), l = ac.createOscillator(), lg = ac.createGain(), g = ac.createGain();
      o.type = 'square'; o.frequency.value = f; l.frequency.value = 42; lg.gain.value = 130;
      l.connect(lg).connect(o.frequency);
      g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.045, t + 0.015); g.gain.setValueAtTime(0.045, t + dur * 0.8); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g).connect(ac.destination); o.start(t); l.start(t); o.stop(t + dur); l.stop(t + dur);
    }
  },
  post: () => { tone('sine', 1240, 1190, 0.5, 0.22); tone('sine', 1985, 1930, 0.32, 0.12); tone('triangle', 420, 300, 0.08, 0.25); sfx.ooh(); },
  slide: () => { noise(900, 0.34, 0.26, 0.03); noise(3200, 0.22, 0.1, 0.02); },
  ooh: () => { noise(480, 1.1, 0.22, 0.18); },
  cheer: () => { noise(900, 2.4, 0.3, 0.25); noise(1700, 1.8, 0.12, 0.35); },
  beep: hi => tone('triangle', hi ? 880 : 520, hi ? 880 : 520, 0.16, 0.2)
};

// Tribun ugultusu: tek dongu, kaleye yaklasildikca ve golde yukselir
let crowdGain = null, crowdAt = 0;
function ambience(now) {
  if (!ac || now < crowdAt) return;
  crowdAt = now + 250;
  if (!crowdGain) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter();
    crowdGain = ac.createGain(); crowdGain.gain.value = 0;
    s.buffer = noiseBuf; s.loop = true; s.playbackRate.value = 0.7; f.type = 'bandpass'; f.frequency.value = 520; f.Q.value = 0.6;
    s.connect(f).connect(crowdGain).connect(ac.destination); s.start();
  }
  const near = Math.min(view.bx, W - view.bx), v = muted || !inGame ? 0 : 0.018 + clamp(1 - near / 420, 0, 1) * 0.035 + (cheerT > 0 ? 0.05 : 0);
  crowdGain.gain.setTargetAtTime(v, ac.currentTime, 0.4);
}

/* ================================================================== SAHNE */
let dpr = 1, dprCap = 2, vw = 0, vh = 0, scale = 1, bg = null, bgScale = 1, crowd = [];
const cam = { x: W / 2, y: H / 2 * T };

function resize() {
  vw = innerWidth; vh = innerHeight;
  dpr = Math.min(window.devicePixelRatio || 1, dprCap);
  cv.width = Math.round(vw * dpr); cv.height = Math.round(vh * dpr);
  // Telefonda karakterler buyuk gorunsun, ama dunya disi bosluk cikmasin
  scale = Math.max(Math.min(vh / 560, vw / 1000), vh / (WY1 - WY0), vw / (WX1 - WX0));
  if (r3) { bg = null; crowd = []; r3.resize(vw, vh); bakeSprites(); return; }   // 3D'de 2.5D bitmap'leri bellekte tutma
  buildScene();
  bakeSprites();
}
let rzT = 0;
addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(resize, 120); });

function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; }

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// Projektor isigi: ortada aydinlik havuzlar, kenarlara dogru koyulasma
function drawLight(g, x, y, w, h) {
  for (const [u, v, r, a] of [[0.27, 0.4, 0.34, 0.13], [0.73, 0.4, 0.34, 0.13], [0.5, 0.72, 0.38, 0.09]]) {
    const cx = x + w * u, cy = y + h * v, R = w * r, q = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    q.addColorStop(0, `rgba(255,255,210,${a})`); q.addColorStop(1, 'rgba(255,255,210,0)');
    g.fillStyle = q; g.fillRect(x, y, w, h);
  }
  const q = g.createRadialGradient(x + w / 2, y + h / 2, w * 0.3, x + w / 2, y + h / 2, w * 0.62);
  q.addColorStop(0, 'rgba(6,46,34,0)'); q.addColorStop(1, 'rgba(6,46,34,.3)');
  g.fillStyle = q; g.fillRect(x, y, w, h);
}
function drawLines(g) {                              // cizgiler, saha koordinatinda (2.5D ve 3D ortak)
  linePass(g, 'rgba(8,58,28,.34)', 9.5);              // koyu kenar: beyaz cizgi daha keskin durur
  linePass(g, '#fbfff8', 5);
  g.fillStyle = 'rgba(12,56,28,.28)';                // kale icinin zemini
  for (const x of [-GD, W]) g.fillRect(x, GY1, GD, GY2 - GY1);
}
function linePass(g, color, width) {
  const e = (width - 5) / 2;
  g.strokeStyle = g.fillStyle = color; g.lineWidth = width; g.lineJoin = 'miter'; g.lineCap = 'butt';
  g.strokeRect(0, 0, W, H);
  g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.stroke();
  g.beginPath(); g.arc(W / 2, H / 2, 120, 0, TAU); g.stroke();
  g.beginPath(); g.arc(W / 2, H / 2, 8 + e, 0, TAU); g.fill();
  for (const s of [0, 1]) {
    const X = v => (s ? W - v : v);
    for (const [d, hh] of [[210, BOX_HALF], [85, 175]]) {
      g.beginPath(); g.moveTo(X(0), H / 2 - hh); g.lineTo(X(d), H / 2 - hh); g.lineTo(X(d), H / 2 + hh); g.lineTo(X(0), H / 2 + hh); g.stroke();
    }
    g.beginPath(); g.arc(X(150), H / 2, 7 + e, 0, TAU); g.fill();
    const th = Math.acos(60 / 100);
    g.beginPath(); s ? g.arc(X(150), H / 2, 100, Math.PI - th, Math.PI + th) : g.arc(150, H / 2, 100, -th, th); g.stroke();
    for (const cy of [0, H]) {
      g.beginPath();
      g.arc(X(0), cy, 26, s ? Math.PI / 2 : 0, s ? Math.PI : Math.PI / 2, false);
      if (cy) { g.beginPath(); g.arc(X(0), cy, 26, s ? Math.PI : -Math.PI / 2, s ? Math.PI * 1.5 : 0); }
      g.stroke();
    }
  }
}
// Cim (2.5D ve 3D ortak): bicme yonune gore isik alan seritler. Bir kez cizilir, kare basina maliyeti yok
function drawTurf(g, x0, y0, x1, y1, sy) {
  for (let i = Math.floor(x0 / 100); i * 100 < x1; i++) {
    const x = i * 100, q = g.createLinearGradient(x, 0, x + 100, 0), c = i & 1 ? ['#55b95b', '#63c868', '#57bb5d'] : ['#41a14b', '#4aad54', '#3f9d49'];
    c.forEach((v, k) => q.addColorStop(k / 2, v));
    g.fillStyle = q; g.fillRect(x, y0, 100.6, y1 - y0);
    g.fillStyle = i & 1 ? 'rgba(235,255,205,.16)' : 'rgba(6,60,26,.16)'; g.fillRect(x, y0, 2.4, y1 - y0);   // serit kenari
  }
  const h = 134 * sy;
  for (let y = Math.floor(y0 / h) * h; y < y1; y += h) {                                  // capraz bicme: yumusak bant
    const q = g.createLinearGradient(0, y, 0, y + h);
    q.addColorStop(0, 'rgba(255,255,235,0)'); q.addColorStop(0.25, 'rgba(255,255,235,.065)'); q.addColorStop(0.5, 'rgba(255,255,235,0)'); q.addColorStop(0.75, 'rgba(0,50,25,.05)'); q.addColorStop(1, 'rgba(0,50,25,0)');
    g.fillStyle = q; g.fillRect(x0, y, x1 - x0, h);
  }
}

// Degismeyen her sey tek sefer cizilip bitmap olarak saklanir
function buildScene() {
  bgScale = Math.min(scale * dpr, 3000 / (WX1 - WX0));
  bg = makeCanvas((WX1 - WX0) * bgScale, (WY1 - WY0) * bgScale);
  const g = bg.getContext('2d', { alpha: false });
  g.setTransform(bgScale, 0, 0, bgScale, -WX0 * bgScale, -WY0 * bgScale);
  let seed = 7; const rs = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // Cim seritleri
  drawTurf(g, WX0, WY0, WX1, WY1, T);
  // Cim tutamlari
  g.lineWidth = 1.6; g.lineCap = 'round';
  for (const col of ['rgba(20,90,40,.22)', 'rgba(220,255,190,.2)']) {
    g.strokeStyle = col; g.beginPath();
    for (let i = 0; i < 260; i++) {
      const x = lerp(WX0, WX1, rs()), y = lerp(-20, WY1, rs());
      g.moveTo(x - 3, y - 4); g.lineTo(x, y); g.lineTo(x + 3, y - 5);
    }
    g.stroke();
  }

  drawLight(g, WX0, -20, WX1 - WX0, WY1 + 20);

  // Cizgiler
  g.save(); g.scale(1, T);
  drawLines(g);
  g.restore();

  // Ust tribun ve reklam panosu
  const by = BOARD_Y;
  g.fillStyle = '#24405a'; g.fillRect(WX0, WY0, WX1 - WX0, by - WY0);
  g.fillStyle = 'rgba(15,60,30,.22)'; g.fillRect(WX0, by, WX1 - WX0, 11);   // LED icerigi her karede cizilir
  // Alt pano (arkadan gorunur)
  g.fillStyle = '#24405a'; g.fillRect(WX0, BOT_Y, WX1 - WX0, WY1 - BOT_Y);
  g.fillStyle = '#35587a'; g.fillRect(WX0, BOT_Y, WX1 - WX0, 6);
  // Yan panolar
  for (const x of [WX0, WX1 - 18]) { g.fillStyle = '#35587a'; g.fillRect(x, by, 18, BOT_Y - by); }

  // Seyirci siralari: ayri seritler, golde ziplar
  crowd = [];
  const shirts = ['#f0473e', '#2f78ee', '#fff6dd', '#ffc632', '#ff8a5c', '#8fd3ff', '#f0473e', '#2f78ee'];
  for (let r = 0; r < 3; r++) {
    const c = makeCanvas((WX1 - WX0) * bgScale, 38 * bgScale), k = c.getContext('2d');
    k.scale(bgScale, bgScale);
    for (let x = 14 + (r & 1) * 13; x < WX1 - WX0; x += 26) {
      if (rs() < 0.1) continue;
      const jx = x + rs() * 5, jy = 14 + rs() * 3;
      k.fillStyle = shirts[(rs() * 8) | 0]; rr(k, jx - 10, jy + 6, 20, 26, 8); k.fill();
      k.fillStyle = SKINS[(rs() * 4) | 0]; k.beginPath(); k.arc(jx, jy, 8, 0, TAU); k.fill();
      k.fillStyle = HAIRS[(rs() * 6) | 0]; k.beginPath(); k.arc(jx, jy - 1.5, 8.2, Math.PI, TAU); k.fill();
    }
    crowd.push(c);
  }
}

/* ============================================================= KARAKTERLER
 * kadro.webp yan yana 5 karakter icerir. Acilista bir kez offscreen canvas'ta
 * yesil zemin + zemin golgesi silinir (chroma-key), iki takim rengi hazirlanir.
 * EnesPeek (5) ayri ve zemini onceden silinmis saydam dosyadan gelir (enespeek.webp).
 * Oyun sirasinda yalnizca hazir bitmap cizilir. */
const CHARS = ['Thanos', 'Baristo', 'Ozi', 'Usman', 'Sercü', 'EnesPeek', 'Misafir', 'Bot Kaleci'];
const SHEET_N = 5, GUEST = 6, KEEPER = 7;                         // canvas ile cizilenler
const CHAR_KIT = [0, 0, 0, 1, 1, 1, 0];                    // gorseldeki asil forma rengi
const CW = 258, CH = 496;                            // bir karakter diliminin olcusu
const AX = 131, AY = 470;                            // ayaklarin ortasi
const HEM = 404, LEG_X = 131, NECK = 236;            // sort bitisi, bacak ayrimi, yaka
const SPR_H = 78, U = SPR_H / 468;                   // sahadaki boy (dunya birimi)
const sprites = [];                                  // [karakter][takim] = {full, s, q}

const sheet = new Image();
sheet.onload = () => { cutSprites(); bakeSprites(); };
sheet.src = 'kadro.webp';
const enes = new Image();
enes.onload = () => {
  const g = makeCanvas(CW, CH).getContext('2d', { willReadFrequently: true });
  g.drawImage(enes, 0, 0);
  sprites[5] = twoKits(g.getImageData(0, 0, CW, CH), CHAR_KIT[5]);
  bakeSprites();
};
enes.src = 'enespeek.webp';

function cutSprites() {
  const c = makeCanvas(CW * 5, CH), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(sheet, 0, 0);
  for (let i = 0; i < SHEET_N; i++) {
    const im = g.getImageData(i * CW, 0, CW, CH);
    chromaKey(im.data);
    sprites[i] = twoKits(im, CHAR_KIT[i]);
  }
}
// Gorseldeki forma + diger takimin rengi
function twoKits(im, own) {
  const out = [];
  out[own] = { full: put(im) };
  recolor(im.data, own);
  out[1 - own] = { full: put(im) };
  return out;
}
function chromaKey(d) {
  const o = new Uint8ClampedArray(d), n = CW * CH, bgMask = new Uint8Array(n);
  const excess = k => o[k + 1] - Math.max(o[k], o[k + 2]);   // yesil fazlasi: zemin ~36, golge ~30
  for (let i = 0; i < n; i++) {
    const k = i * 4;
    if (excess(k) > 26 && o[k + 1] > 155) { bgMask[i] = 1; d[k + 3] = 0; }
  }
  // Kalan yesilimsi pikseller kenardir: zemin (B) ile koyu kontur (F) karisimi.
  // C = a*F + (1-a)*B denkleminden saydamlik (a) bulunur, renk olarak F yazilir.
  for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
    const i = y * CW + x, k = i * 4;
    if (bgMask[i] || excess(k) <= 0) continue;
    let F = -1, B = -1, dark = 1e9, best = 1e9;
    for (let v = -5; v <= 5; v++) for (let u = -5; u <= 5; u++) {
      const xx = x + u, yy = y + v;
      if (xx < 0 || yy < 0 || xx >= CW || yy >= CH) continue;
      const q = yy * CW + xx, p = q * 4;
      if (bgMask[q]) { if (u * u + v * v < best) { best = u * u + v * v; B = p; } }
      else { const l = o[p] + o[p + 1] + o[p + 2]; if (l < dark) { dark = l; F = p; } }
    }
    if (B < 0 || F < 0) { d[k + 1] = Math.max(o[k], o[k + 2]); continue; }
    if (dark > 330) { d[k + 3] = 0; continue; }       // yakinda kontur yok: zemin lekesi
    let a = 0, len = 0;
    for (let c = 0; c < 3; c++) { const w = o[F + c] - o[B + c]; a += (o[k + c] - o[B + c]) * w; len += w * w; }
    d[k + 3] = 255 * clamp(a / (len || 1), 0, 1);
    for (let c = 0; c < 3; c++) d[k + c] = o[F + c];
  }
}
/* Misafir (6) ve bot kaleci (7): tamamen Canvas ile, diger karakterlerle ayni
 * olcu ve iskelette cizilir; kosu/sut animasyonu aynen calisir. */
function drawGuest(team, keeper) {
  const c = makeCanvas(CW, CH), g = c.getContext('2d');
  const main = team ? '#3579d9' : '#e83b3a', dark = team ? '#2459ad' : '#bb282c', line = team ? '#16294f' : '#4a1216';
  const ink = '#3a1c16', skin = '#f6c193', skinD = '#e2a273', hair = '#7a4a26', hairD = '#5b3419';
  g.lineJoin = g.lineCap = 'round';
  const shape = (fill, stroke, w, fn) => { g.beginPath(); fn(); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = w; g.stroke(); } };
  const limb = (pts, w, fill, edge) => { for (const [col, ww] of [[edge, w + 9], [fill, w]]) shape(null, col, ww, () => { g.moveTo(pts[0], pts[1]); g.quadraticCurveTo(pts[2], pts[3], pts[4], pts[5]); }); };

  // Bacak, corap, krampon
  for (const [x, y] of [[163, 440], [97, 451]]) {
    limb([x, 385, x, 400, x, y - 22], 30, skin, ink);
    limb([x, y - 24, x, y - 14, x - 1, y], 29, '#fbfaf5', ink);
    shape(null, main, 4, () => { g.moveTo(x - 14, y - 21); g.lineTo(x + 14, y - 21); });
    shape(ink, null, 0, () => { for (const o of [-18, -5, 9, 22]) g.rect(x + o - 4, y + 24, 9, 9); });
    shape(main, line, 5, () => { g.moveTo(x - 24, y + 24); g.quadraticCurveTo(x - 30, y - 6, x - 14, y - 7); g.lineTo(x + 10, y - 8); g.quadraticCurveTo(x + 14, y + 5, x + 24, y + 8); g.quadraticCurveTo(x + 35, y + 13, x + 31, y + 25); g.closePath(); });
    shape(null, '#fff', 3.6, () => { for (const o of [0, 8, 16]) { g.moveTo(x - 6 + o, y + 17); g.lineTo(x + 1 + o, y + 5); } });
  }
  // Uzak kol
  const glove = keeper ? '#ffd23e' : skin;
  limb([186, 280, 207, 306, 203, 342], 26, skin, ink);
  shape(glove, ink, 5, () => g.ellipse(203, 356, keeper ? 21 : 17, keeper ? 23 : 19, 0.1, 0, TAU));
  // Sort
  shape('#fdfcf8', ink, 5, () => { g.moveTo(82, 340); g.lineTo(184, 340); g.lineTo(189, 398); g.quadraticCurveTo(164, 404, 139, 400); g.lineTo(133, 378); g.lineTo(125, 400); g.quadraticCurveTo(98, 405, 74, 398); g.closePath(); });
  shape(main, null, 0, () => { g.moveTo(86, 345); g.lineTo(97, 345); g.lineTo(90, 399); g.lineTo(77, 397); g.closePath(); });
  // Yakin kol ve forma
  limb([68, 296, 48, 322, 52, 348], 27, skin, ink);
  shape(main, line, 5.5, () => { g.moveTo(92, 244); g.quadraticCurveTo(70, 252, 50, 294); g.lineTo(80, 312); g.lineTo(82, 354); g.quadraticCurveTo(132, 366, 186, 354); g.lineTo(186, 316); g.lineTo(217, 303); g.quadraticCurveTo(204, 254, 168, 244); g.closePath(); });
  shape(dark, null, 0, () => { g.moveTo(84, 300); g.quadraticCurveTo(94, 330, 90, 353); g.lineTo(85, 352); g.lineTo(82, 306); g.closePath(); });
  shape(null, '#fff', 8, () => { g.moveTo(54, 292); g.lineTo(80, 306); g.moveTo(189, 309); g.lineTo(212, 299); });
  shape(skin, '#fff', 8, () => { g.moveTo(106, 243); g.lineTo(136, 268); g.lineTo(160, 243); });
  g.fillStyle = '#fff'; g.font = '900 46px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(keeper ? '1' : '★', 137, 316);
  shape(glove, ink, 5, () => g.ellipse(53, 362, keeper ? 22 : 18, keeper ? 23 : 19, -0.1, 0, TAU));
  if (keeper) shape(null, '#e09a12', 5, () => { g.moveTo(38, 348); g.lineTo(68, 346); g.moveTo(189, 341); g.lineTo(218, 342); });

  // Kafa
  shape(skin, ink, 6, () => g.ellipse(50, 160, 17, 25, -0.15, 0, TAU));
  shape(null, skinD, 5, () => g.arc(52, 161, 9, 1.8, 5));
  shape(skin, ink, 6, () => { g.moveTo(52, 120); g.bezierCurveTo(50, 40, 215, 30, 218, 130); g.bezierCurveTo(222, 200, 200, 250, 142, 252); g.bezierCurveTo(88, 252, 56, 205, 52, 120); });
  shape('rgba(240,110,90,.3)', null, 0, () => { g.ellipse(103, 205, 15, 10, 0, 0, TAU); g.ellipse(200, 203, 11, 10, 0, 0, TAU); });
  // Sac: yan + percem (kalecide sapka)
  shape(hair, ink, 6, () => { g.moveTo(66, 178); g.bezierCurveTo(34, 150, 26, 66, 84, 36); g.bezierCurveTo(120, 6, 204, 20, 222, 78); g.quadraticCurveTo(226, 104, 217, 124); g.quadraticCurveTo(206, 104, 200, 88); g.quadraticCurveTo(184, 112, 158, 108); g.quadraticCurveTo(168, 98, 166, 88); g.quadraticCurveTo(138, 118, 94, 116); g.quadraticCurveTo(84, 146, 66, 178); });
  if (keeper) {
    shape(main, line, 6, () => { g.moveTo(40, 96); g.bezierCurveTo(44, 0, 206, -6, 218, 82); g.quadraticCurveTo(130, 58, 40, 96); });
    shape(dark, line, 6, () => { g.moveTo(120, 74); g.quadraticCurveTo(190, 54, 246, 90); g.quadraticCurveTo(196, 88, 126, 98); g.closePath(); });
  } else {
    shape(hair, ink, 5, () => { g.moveTo(112, 24); g.quadraticCurveTo(126, -2, 156, 8); g.quadraticCurveTo(142, 14, 146, 26); });
    shape(null, hairD, 5, () => { g.moveTo(74, 70); g.quadraticCurveTo(96, 44, 130, 42); g.moveTo(68, 98); g.quadraticCurveTo(80, 84, 94, 78); g.moveTo(154, 42); g.quadraticCurveTo(182, 46, 196, 66); });
  }
  // Yuz
  for (const [x, w] of [[127, 15], [188, 13]]) {
    shape('#fff', ink, 3.5, () => g.ellipse(x, 168, w, 18, 0, 0, TAU));
    shape('#2a1810', null, 0, () => g.ellipse(x + 3, 169, w * 0.68, 13, 0, 0, TAU));
    shape('#fff', null, 0, () => g.arc(x + 7, 163, 4, 0, TAU));
  }
  shape(null, hairD, 8, () => { g.moveTo(107, 138); g.quadraticCurveTo(124, 126, 144, 134); g.moveTo(177, 134); g.quadraticCurveTo(192, 127, 205, 137); });
  shape(null, skinD, 5, () => { g.moveTo(164, 180); g.quadraticCurveTo(175, 193, 161, 197); });
  shape('#fff', ink, 4.5, () => { g.moveTo(136, 212); g.quadraticCurveTo(160, 222, 185, 210); g.quadraticCurveTo(178, 236, 158, 235); g.quadraticCurveTo(142, 234, 136, 212); });
  return { full: c };
}

function put(im) { const c = makeCanvas(CW, CH); c.getContext('2d').putImageData(im, 0, 0); return c; }

// Forma, sort seridi ve kramponu diger takimin rengine cevirir (ten ve sac haric)
function recolor(d, from) {
  const D = [-179, 62, 159];                         // kirmizi forma -> mavi forma farki
  for (let k = NECK * CW * 4; k < d.length; k += 4) {
    const r = d[k], g = d[k + 1], b = d[k + 2];
    let t = 0;
    if (from === 0) { if (r - g > 14 && g - b < r * 0.07) t = (r - Math.min(g, b)) / 174; }
    else if (b - r > 14 && b >= g) t = -(b - r) / 164;
    if (t) { d[k] = r + t * D[0]; d[k + 1] = g + t * D[1]; d[k + 2] = b + t * D[2]; }
  }
}

// Ekran olcusune indirilmis kopyalar: hem keskin hem hizli
function bakeSprites() {
  if (!sprites[GUEST]) for (const c of [GUEST, KEEPER]) sprites[c] = [drawGuest(0, c === KEEPER), drawGuest(1, c === KEEPER)];
  const q = Math.min(1, U * scale * dpr * 1.1);
  for (const pair of sprites) if (pair) for (const sp of pair) {
    let src = sp.full, k = 1;
    while (k * 0.5 > q) { k *= 0.5; src = shrink(src, k); }
    sp.s = q < 1 ? shrink(src, q) : sp.full; sp.q = q < 1 ? q : 1;
  }
}
function shrink(src, k) {
  const c = makeCanvas(CW * k, CH * k), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, CW * k, CH * k);
  return c;
}

/* ============================================================== LED PANO
 * Ust kenardaki bant. Dongu telefonun saatine baglidir (sunucudan veri gelmez,
 * herkes ayni yaziyi gorur). Ek bitmap yok; dogrudan metin cizilir. */
const BOARD_Y = -44 * T - 4, BOARD_H = 46, AD_MS = 4000, QUOTE_MS = 38000;
const ADS = [
  { t: 'DOKSANOĞLU', bg: '#0d1b3d', fg: '#ffd36b', line: '#c79a35', f: '700 29px Georgia, "Times New Roman", serif', icon: 'gem' },
  { t: 'KÖŞEM BURGER', bg: '#c9281f', fg: '#fff3d6', line: '#ffb52e', f: '900 29px ' + FONT, icon: 'burger' },
  { t: 'ZAGOR KAFE', bg: '#114d38', fg: '#ffe14d', line: '#f05a3c', f: 'italic 900 29px "Trebuchet MS", ' + FONT, icon: 'axe' },
  { t: 'CAFE 5', bg: '#f6ead3', fg: '#5a2f1a', line: '#b5713a', f: '800 30px "Avenir Next", Futura, ' + FONT, icon: 'cup' }
];
const QUOTES = [
  'Hayata aynı açılardan değil de aynı acılardan bakarsak anlaşabiliriz.',
  'Ne istersen görürsün gözlerini açarsan ve istersen ölürsün gözlerini kaparsan',
  'Kanka burdakiler ikram mı',
  'Ayak tornacısı nerdeydi kanka',
  'Nefes bitti nefes',
  'Nefes getirin bana',
  'Bizde yok ki abi :('
];
const QFONT = '800 26px ' + FONT, QCOL = ['#ffd23e', '#7fe3ff', '#ff9d7a', '#a6f08a'];
let qw = null, qTotal = 0;                           // yazi genislikleri (bir kez olculur)

let bx = ctx;                                        // panonun cizildigi baglam
function adIcon(k, x, y) {
  const c = (col, fn) => { bx.fillStyle = col; bx.beginPath(); fn(); bx.fill(); };
  if (k === 'burger') {
    c('#f2a33a', () => { bx.moveTo(x - 16, y - 2); bx.quadraticCurveTo(x - 15, y - 16, x, y - 16); bx.quadraticCurveTo(x + 15, y - 16, x + 16, y - 2); });
    c('#67c04a', () => bx.rect(x - 18, y - 1, 36, 4)); c('#5b2a17', () => bx.rect(x - 16, y + 3, 32, 5));
    c('#f2a33a', () => { bx.moveTo(x - 16, y + 9); bx.lineTo(x + 16, y + 9); bx.quadraticCurveTo(x + 15, y + 16, x + 9, y + 16); bx.lineTo(x - 9, y + 16); bx.quadraticCurveTo(x - 15, y + 16, x - 16, y + 9); });
  } else if (k === 'cup') {
    c('#5a2f1a', () => { bx.moveTo(x - 14, y - 6); bx.lineTo(x + 10, y - 6); bx.quadraticCurveTo(x + 9, y + 14, x - 2, y + 14); bx.quadraticCurveTo(x - 13, y + 14, x - 14, y - 6); });
    bx.strokeStyle = '#5a2f1a'; bx.lineWidth = 3; bx.beginPath(); bx.arc(x + 10, y + 1, 6, -1.4, 1.5);
    bx.moveTo(x - 7, y - 10); bx.quadraticCurveTo(x - 11, y - 14, x - 7, y - 18); bx.moveTo(x + 2, y - 10); bx.quadraticCurveTo(x - 2, y - 14, x + 2, y - 18); bx.stroke();
  } else if (k === 'axe') {
    bx.strokeStyle = '#d9a066'; bx.lineWidth = 4.5; bx.beginPath(); bx.moveTo(x - 9, y + 16); bx.lineTo(x + 7, y - 14); bx.stroke();
    c('#e8eef2', () => { bx.moveTo(x - 1, y - 14); bx.quadraticCurveTo(x + 16, y - 20, x + 17, y + 2); bx.quadraticCurveTo(x + 8, y - 5, x - 1, y - 1); });
  } else c('#ffd36b', () => { bx.moveTo(x, y - 14); bx.lineTo(x + 12, y); bx.lineTo(x, y + 14); bx.lineTo(x - 12, y); });
}

function drawAd(ad, y, x0, x1, t) {
  bx.fillStyle = ad.bg; bx.fillRect(x0, y, x1 - x0, BOARD_H);
  bx.fillStyle = ad.line; bx.fillRect(x0, y + 3, x1 - x0, 2.5); bx.fillRect(x0, y + BOARD_H - 5.5, x1 - x0, 2.5);
  bx.font = ad.f; bx.textAlign = 'left'; bx.textBaseline = 'middle';
  ad.w = ad.w || bx.measureText(ad.t).width;
  const step = ad.w + 130, my = y + BOARD_H / 2;
  for (let x = Math.floor((x0 + t * 26) / step) * step - t * 26; x < x1; x += step) {
    adIcon(ad.icon, x + 32, my);
    bx.fillStyle = ad.fg; bx.fillText(ad.t, x + 62, my + 1.5);
  }
}

function drawQuotes(p, y, x0, x1, lo, hi) {
  bx.fillStyle = '#0b1016'; bx.fillRect(x0, y, x1 - x0, BOARD_H);
  bx.font = QFONT; bx.textAlign = 'left'; bx.textBaseline = 'middle';
  if (!qw) { qw = QUOTES.map(q => bx.measureText(q).width); qTotal = qw.reduce((a, w) => a + w + 150, 0); }
  // Sagdan girer, son soz soldan cikinca biter
  let x = hi - p * (qTotal + hi - lo);
  for (let i = 0; i < QUOTES.length; x += qw[i] + 150, i++) {
    if (x > x1 || x + qw[i] + 90 < x0) continue;
    bx.fillStyle = QCOL[i % 4]; bx.fillText(QUOTES[i], x, y + BOARD_H / 2 + 1);
    if (i < QUOTES.length - 1) { bx.fillStyle = '#fff'; bx.beginPath(); bx.arc(x + qw[i] + 75, y + BOARD_H / 2, 5, 0, TAU); bx.fill(); }
  }
}

function drawBoard(x0, x1, lo = WX0, hi = WX1) {
  const y = BOARD_Y - BOARD_H, ms = Date.now() % (ADS.length * AD_MS + QUOTE_MS);
  x0 = Math.max(x0, lo); x1 = Math.min(x1, hi);
  bx.save(); bx.beginPath(); bx.rect(x0, y, x1 - x0, BOARD_H); bx.clip();
  // Paneller: 0-3 reklam, 4 sozler. Her gecis yukari kayar, reklamlardan isik huzmesi gecer
  const N = ADS.length, i = Math.min(N, Math.floor(ms / AD_MS)), inT = ms - i * AD_MS, t = ms / 1000;
  const panel = (k, yy) => { if (k < N) drawAd(ADS[k], yy, x0, x1, t); else drawQuotes(k === i ? inT / QUOTE_MS : 1, yy, x0, x1, lo, hi); };
  const e = clamp(inT / 520, 0, 1), k = e * e * (3 - 2 * e), sl = k * BOARD_H;
  if (k < 1) panel(i ? i - 1 : N, y - sl);
  panel(i, y + BOARD_H - sl);
  if (i < N && inT > 900 && inT < 2300) {
    const gx = lerp(x0 - 200, x1 + 200, (inT - 900) / 1400), g = bx.createLinearGradient(gx - 90, 0, gx + 90, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,.3)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    bx.fillStyle = g; bx.fillRect(gx - 90, y, 180, BOARD_H);
  }
  // LED satirlari
  bx.fillStyle = 'rgba(0,0,0,.13)';
  bx.beginPath(); for (let l = y + 2; l < y + BOARD_H; l += 4) bx.rect(x0, l, x1 - x0, 1); bx.fill();
  bx.restore();
}

// Ayni panoyu 3D dokusuna cizer
function paintBoard(g, w, h) {
  const k = h / BOARD_H, lo = WX0, hi = lo + w / k;
  bx = g;
  g.setTransform(k, 0, 0, k, -lo * k, -(BOARD_Y - BOARD_H) * k);
  drawBoard(lo, hi, lo, hi);
  bx = ctx;
}

/* ================================================================= EFEKT */
const parts = [];               // parcacik havuzu (ust sinirli)
let maxParts = 240;
const trail = [];               // topun son konumlari
let trailHot = false, trailPow = false, bench = null;                  // bench: mavi kartliyken kalan sure
let trailT = 0, shake = 0, cheerT = 0;

/* Kale agi: 15x7 dugumlu yay-kutle kumasi. Kenarlar direge bagli, topun carptigi
 * yerden dalga yayilir. Durunca hesaplanmaz. */
const NU = 14, NV = 6, NN = (NU + 1) * (NV + 1);
const net = [0, 1].map(() => ({ h: new Float32Array(NN), v: new Float32Array(NN), on: false, in: false }));
function netHit(side, y, z, power) {
  const n = net[side], cu = (y - GY1) / (GY2 - GY1) * NU, cv = clamp(z / GH, 0, 0.8) * NV;
  for (let i = 1; i < NU; i++) for (let j = 0; j < NV; j++) n.v[i * (NV + 1) + j] += power * 0.82 * Math.exp(-((i - cu) ** 2) / 9 - ((j - cv) ** 2) / 6);   // genis, yumusak vurus
  n.on = true;
}
function stepNet(n, dt) {
  if (!n.on) return;
  const m = Math.ceil(dt / 0.009), d = dt / m, R = NV + 1, { h, v } = n;
  let peak = 0;
  for (let k = 0; k < m; k++) {
    const damp = Math.exp(-2.1 * d), soft = 34 * d;  // soft: komsu dugumlerin hizi yakinlasir, titreme yerine dalga
    for (let i = 1; i < NU; i++) for (let j = 0; j < NV; j++) {
      const c = i * R + j, lap = h[c - R] + h[c + R] + h[c + 1] + (j ? h[c - 1] : h[c]) - 4 * h[c];
      const lv = v[c - R] + v[c + R] + v[c + 1] + (j ? v[c - 1] : v[c]) - 4 * v[c];
      v[c] = (v[c] + (lap * 760 - h[c] * 42) * d + lv * soft * 0.12) * damp;
    }
    for (let i = 1; i < NU; i++) for (let j = 0; j < NV; j++) { const c = i * R + j; h[c] += v[c] * d; peak = Math.max(peak, Math.abs(h[c]), Math.abs(v[c]) * 0.03); }
  }
  if (peak < 0.25) { n.on = false; h.fill(0); v.fill(0); }
}
// q = [disa mesafe, y, z] noktasindaki sapma; onde (direkte) sifir, arkada tam
function netAt(side, q) {
  const n = net[side];
  if (!n.on || q[0] < 1) return 0;
  const u = clamp((q[1] - GY1) / (GY2 - GY1), 0, 1) * NU, w = clamp(q[2] / GH * NV, 0, NV - 0.6), i = Math.min(NU - 1, u | 0), j = Math.min(NV - 1, w | 0), a = u - i, b = w - j, c = i * (NV + 1) + j, h = n.h;
  const d = (h[c] * (1 - a) + h[c + NV + 1] * a) * (1 - b) + (h[c + 1] * (1 - a) + h[c + NV + 2] * a) * b;
  return clamp(d, -26, 34) * q[0] / lerp(GD, TOPD, q[2] / GH);
}

// Kayma izleri: [x0, y0, x1, y1, yas]
const skids = [];
const SKID_LIFE = 7;


function spawn(o) { if (parts.length < maxParts) parts.push(o); }
function dust(x, y, dx, dy, n) {
  for (let i = 0; i < n; i++) {
    const grass = Math.random() < 0.6;
    spawn({ k: 0, x: x + rnd(-6, 6), y: y + rnd(-6, 6), z: 1, vx: -dx * rnd(20, 70) + rnd(-26, 26), vy: -dy * rnd(20, 70) + rnd(-26, 26), vz: rnd(40, 110),
      r: grass ? rnd(1.8, 3.2) : rnd(3, 5.5), c: grass ? (Math.random() < 0.5 ? '#2f8f46' : '#8fdc7a') : 'rgba(240,235,200,.55)', life: rnd(0.25, 0.5), age: 0 });
  }
}
function ring(x, y, r, c = '#ffffff') { spawn({ k: 2, x, y, z: 0, vx: 0, vy: 0, vz: 0, r, c, life: 0.28, age: 0 }); }
function confetti(side) {
  const gx = side ? W : 0, cs = ['#f0473e', '#2f78ee', '#ffc632', '#fff6dd', '#ff7ab8', '#3fe0c5'];
  for (let i = 0; i < 150; i++) {
    const burst = i < 70;
    spawn({ k: 1, x: burst ? gx : rnd(cam.x - 500, cam.x + 500), y: burst ? rnd(GY1, GY2) : rnd(60, H - 40), z: burst ? rnd(20, 80) : rnd(240, 620),
      vx: burst ? (side ? -1 : 1) * rnd(40, 460) : rnd(-30, 30), vy: rnd(-130, 130), vz: burst ? rnd(160, 480) : 0,
      r: rnd(4, 7.5), c: cs[i % 6], life: rnd(2, 3.4), age: 0, sp: rnd(5, 12) });
  }
}

// Alev: k=3, renk yasa gore sari -> turuncu -> kirmizi
const FLAME = ['#fff0a0', '#ffc632', '#ff8a1f', '#f0473e', '#a52a20'];
const flameCol = p => FLAME[Math.min(4, p.age / p.life * 5 | 0)];
let flameImg = null;                                 // her renk icin yumusak kenarli kucuk damla (bir kez cizilir)
function flameSprite(p) {
  if (!flameImg) flameImg = FLAME.map(c => {
    const m = makeCanvas(32, 48), g = m.getContext('2d'), gr = g.createRadialGradient(16, 31, 2, 16, 31, 16);
    gr.addColorStop(0, c); gr.addColorStop(0.55, c + 'cc'); gr.addColorStop(1, c + '00');
    g.fillStyle = gr; g.beginPath(); g.moveTo(16, 0); g.quadraticCurveTo(33, 22, 31, 33); g.arc(16, 32, 15, 0, Math.PI); g.quadraticCurveTo(-1, 22, 16, 0); g.fill();
    return m;
  });
  return flameImg[Math.min(4, p.age / p.life * 5 | 0)];
}
function flame(x, y, z, vx, vy) {
  spawn({ k: 3, x: x + rnd(-25, 25), y: y - 5 + rnd(-4, 4), z: z + rnd(0, 52), vx: vx + rnd(-14, 14), vy: vy + rnd(-10, 10), vz: rnd(55, 125), r: rnd(9, 16), c: '', life: rnd(0.35, 0.65), age: 0 });
}
let fireId = 0, fireAcc = 0;
function burn(p, dt) {                               // alev alan oyuncu
  const run = p.v.run;
  fireAcc += dt * (62 + run * 55) * (maxParts > 200 ? 1 : 0.55);
  while (fireAcc >= 1) {
    fireAcc--;
    const back = rnd(-6, 16) * run;                  // kosarken alev arkada kalir
    flame(p.x - Math.cos(p.a) * back, p.y - Math.sin(p.a) * back, 0, Math.cos(p.a) * 120 * run, Math.sin(p.a) * 120 * run);
  }
}

function stepParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if ((p.age += dt) >= p.life) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
    if (p.k === 2) continue;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (p.k === 1) {
      p.vz += (-85 - p.vz) * 2.2 * dt; p.vx *= 1 - 1.6 * dt; p.vy *= 1 - 1.6 * dt;
      if (p.z > 0) p.x += Math.sin(p.age * p.sp) * 30 * dt;
    } else if (p.k === 0) p.vz -= 420 * dt;
    if (p.z < 0) { p.z = 0; p.vx = p.vy = p.vz = 0; }
  }
}
function drawParts(kind) {
  for (const p of parts) {
    if (p.k !== kind) continue;
    const y = p.y * T - p.z * Z, f = 1 - p.age / p.life;
    if (kind === 0) { ctx.globalAlpha = Math.min(1, f * 1.6); ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, y, p.r * (0.5 + f * 0.5), 0, TAU); ctx.fill(); }
    else if (kind === 1) {
      ctx.globalAlpha = Math.min(1, f * 4); ctx.fillStyle = p.c;
      const a = p.age * p.sp, s = p.z > 0 ? Math.cos(a) : 0.6, ca = Math.cos(a * 0.6), sa = Math.sin(a * 0.6);
      const ux = ca * p.r, uy = sa * p.r, vx = -sa * p.r * 0.6 * s, vy = ca * p.r * 0.6 * s;
      ctx.beginPath(); ctx.moveTo(p.x - ux - vx, y - uy - vy); ctx.lineTo(p.x + ux - vx, y + uy - vy);
      ctx.lineTo(p.x + ux + vx, y + uy + vy); ctx.lineTo(p.x - ux + vx, y - uy + vy); ctx.fill();
    } else if (kind === 3) {
      const w = p.r * (0.5 + f), h = w * 1.7;
      ctx.globalAlpha = 0.85 * Math.min(1, f * 1.8); ctx.drawImage(flameSprite(p), p.x - w / 2, y - h * 0.7, w, h);
    } else {
      ctx.globalAlpha = f * 0.8; ctx.strokeStyle = p.c; ctx.lineWidth = 4 * f + 0.5;
      ctx.beginPath(); ctx.ellipse(p.x, y, p.r * (1.3 - f), p.r * (1.3 - f) * T, 0, 0, TAU); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function playEvent(e) {
  const [, type, a, b, c, d] = e;
  if (type === 1) {                                 // sut
    const pow = c / 100;
    sfx.kick(pow); ring(a, b, 20 + pow * 26);
    spin = (Math.random() < 0.5 ? -1 : 1) * (3 + pow * 9);
    trailT = 0.25 + pow * 0.45; trailHot = pow > 0.65; trailPow = !!e[6];
    if (pow > 0.45) shake = Math.max(shake, pow * 6);
    if (trailPow) {                                  // guclu sut: parlak iz, cok kisa sarsinti
      trailT = Math.max(trailT, 0.55); shake = Math.max(shake, d === myId ? (e[6] === 2 ? 6.5 : 4.5) : 3.5);
      ring(a, b, 40, '#ff9a2e'); ring(a, b, 24, '#ffe27a');
    }
    const v = vis.get(d);
    if (v) { v.kick = 0.24; dust(a, b, Math.cos(v.a), Math.sin(v.a), 4 + (pow * 7 | 0)); }
    if (d === myId && navigator.vibrate) navigator.vibrate(12 + pow * 20 | 0);
  } else if (type === 2) {                          // sert sekme (d = 1: direk)
    const k = clamp(c / 900, 0, 1);
    if (d) { sfx.post(); shake = Math.max(shake, 5); showBig('DİREK!', '', '#17324a', 'count small', 700); } else sfx.bounce(); ring(a, b, 16 + k * 22); dust(a, b, 0, 0, 4);
    trailT = Math.max(trailT, 0.3); shake = Math.max(shake, k * 6);
  } else if (type === 3) {                          // gol: a=atan takim b=oyuncu c=kendi kalesine
    const side = a === 0 ? 1 : 0, s = roster.get(b);
    shake = 11; cheerT = 2.6; confetti(side); sfx.cheer(); sfx.whistle(1);
    showBig('GOL!', s ? (c ? s.name + ' kendi kalesine attı' : b === fireId ? s.name + ' yanıyor! 🔥' : s.name + ' attı') : '', KIT[a].main, 'goal', 1900);
    if (navigator.vibrate) navigator.vibrate([40, 40, 80]);
  } else if (type === 6) {                          // top kapma: c=kapan d=kaptiran
    sfx.steal(); ring(a, b, 40); dust(a, b, 0, 0, 9); shake = Math.max(shake, 3);
    if (c === myId) toast('Topu kaptın!', 900); else if (d === myId) toast('Topu kaptırdın', 900);
    if ((c === myId || d === myId) && navigator.vibrate) navigator.vibrate(30);
  } else if (type === 7) {                          // faul: c=yapan d=yapilan, e[6] kart (1 sari, 2 mavi), e[7] penalti
    const p = roster.get(c), q = roster.get(d), pv = vis.get(c), qv = vis.get(d), blue = e[6] === 2;
    sfx.whistle(1, 0.55); sfx.ooh(); shake = Math.max(shake, 7); ring(a, b, 46, '#ffd23e'); dust(a, b, 0, 0, 14);
    if (pv) { pv.slideT = 0.8; pv.card = e[6] ? 1.8 : 0; pv.blue = blue; }
    if (qv) qv.slideT = 1.4;                         // faul yapilan yere duser
    showBig('FAUL!', e[7] ? 'PENALTI! ' + (q ? q.name : '') + ' kullanacak' : 'Arkadan kayma: ' + (p ? p.name : ''), '#e08a00', 'goal small foul', 1800);
    if (e[6]) showCard(p ? p.name : '', blue);
    if (blue && c === myId) bench = { left: 15, gone: false };
    if ((c === myId || d === myId) && navigator.vibrate) navigator.vibrate([60, 40, 60]);
  } else if (type === 8) {                          // penalti sonucu
    sfx.whistle(2); sfx.ooh();
    showBig(a === 1 ? 'KURTARDI!' : a === 2 ? 'DIŞARI!' : 'SÜRE DOLDU', '', '#17324a', 'goal small', 1500);
  } else if (type === 4) sfx.whistle(1);
  else if (type === 5) {
    sfx.whistle(3); cheerT = 3;
    if (a < 2) confetti(a === 0 ? 1 : 0);
    showBig(a === 2 ? 'BERABERE' : KIT[a].name + ' KAZANDI', 'Yeni maç birazdan başlıyor', a === 2 ? '#17324a' : KIT[a].main, 'goal small', 6000);
  }
}

/* ================================================================= CIZIM */
// Zemin golgesi: bir kez hazirlanan yumusak leke (shadowBlur yok), ortasi koyu kenari temiz
const shadeC = makeCanvas(96, 96);
{ const g = shadeC.getContext('2d'), q = g.createRadialGradient(48, 48, 0, 48, 48, 48); q.addColorStop(0, 'rgba(4,30,16,1)'); q.addColorStop(0.5, 'rgba(4,30,16,.86)'); q.addColorStop(0.78, 'rgba(4,30,16,.4)'); q.addColorStop(1, 'rgba(4,30,16,0)'); g.fillStyle = q; g.fillRect(0, 0, 96, 96); }
function shade(x, y, rx, ry, a) { ctx.globalAlpha = a; ctx.drawImage(shadeC, x - rx, y - ry, rx * 2, ry * 2); ctx.globalAlpha = 1; }
const shadow = (x, y, rx, a) => shade(x, y * T, rx * 1.25, rx * 0.64, a * 1.25);

/* Karakteri cizer. Orijin iki ayagin ortasi; birim = kaynak goruntu pikseli.
 * Bacaklar sortun altindan ayri parca olarak cizilir, boylece gercekten kosar. */
function drawSprite(g, img, q, v, kick) {
  const run = v.run, sw = Math.sin(v.phase), cw = Math.cos(v.phase);
  const part = (x, y, w, h) => g.drawImage(img, x * q, y * q, w * q, h * q, x - AX, y - AY, w, h);
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? 0 : LEG_X, w = s < 0 ? LEG_X : CW - LEG_X, hip = s < 0 ? 104 : 160;
    let a = -sw * s * 0.42 * run, lift = Math.max(0, cw * s) * 24 * run;
    if (s > 0 && kick) { a -= 0.95 * kick; lift += 10 * Math.abs(kick); }   // eksi: ayak geride (gerilme)
    g.save();
    g.translate(hip - AX, HEM - 16 - AY - lift); g.rotate(a); g.translate(AX - hip, AY - HEM + 16);
    part(x0, HEM - 3, w, CH - HEM + 3);
    g.restore();
  }
  part(0, 0, CW, HEM);
}

function drawPlayer(p) {
  const v = p.v, X = p.x, Y = p.y * T, run = v.run;
  const kick = v.kick > 0 ? Math.sin((1 - v.kick / 0.24) * Math.PI) : 0;
  const hop = Math.abs(Math.sin(v.phase)) * run;

  // Yari saydam siyah golge; ziplarken hafif kuculur
  shade(X - v.dir * v.slide * 16, Y, 27 - hop * 3.5 + (v.slide + v.dive) * 16, 12 - hop * 1.8, 0.4);

  const spr = sprites[p.r.char] && sprites[p.r.char][p.r.team];
  if (!spr) {                                        // gorsel henuz inmediyse
    ctx.fillStyle = KIT[p.r.team].main; rr(ctx, X - 13, Y - 50, 26, 50, 13); ctx.fill();
    return;
  }
  // Calim izi: 3 silik kopya
  for (const g of v.ghosts) {
    ctx.save();
    ctx.globalAlpha = 0.38 * (1 - g.age / GHOST_LIFE);
    ctx.translate(g.x, g.y * T); ctx.scale(g.w * U, U); ctx.rotate(0.2);
    drawSprite(ctx, spr.s, spr.q, g, 0);
    ctx.restore();
  }
  const breath = (1 - run) * Math.sin(v.idle * 1.3) * 0.014;
  ctx.save();
  ctx.translate(X - v.dir * v.dive * 26, Y - hop * 5.5 - v.slide * 9 - v.dive * 13 - v.air * 20);
  ctx.scale(v.dir * v.turn * U * (1 - hop * 0.045 + (run - hop) * 0.035), U * (1 + breath + hop * 0.06 - (run - hop) * 0.05));   // squash & stretch
  ctx.rotate(Math.sin(v.phase) * 0.045 * run + (v.sprint ? 0.1 : 0.035) * run - kick * 0.14 - v.slide * 1.2 - v.wind * 0.11 + v.lean * 0.32 + v.dive * v.tilt + (v.stun && v.slide < 0.3 && v.dive < 0.3 ? Math.sin(v.idle * 9) * 0.09 : 0));
  drawSprite(ctx, spr.s, spr.q, v, Math.max(kick, v.slide * 0.9, v.dive * 0.5) || -0.6 * v.wind * (1 - run * 0.6));
  ctx.restore();
  if (v.card > 0) {                                  // basinin ustunde kart
    const u = Math.min(1, (1.8 - v.card) * 5), cy = Y - SPR_H - 26 - u * 8;
    ctx.save(); ctx.translate(X, cy); ctx.scale(Math.cos((1 - u) * 6), 1); ctx.rotate(0.12);
    ctx.fillStyle = v.blue ? '#2f78ee' : '#ffd21f'; ctx.strokeStyle = '#17324a'; ctx.lineWidth = 2; rr(ctx, -9, -13, 18, 26, 3); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  if (v.lock) {                                      // topu kaptirdi: basinda donen yildizlar
    ctx.fillStyle = '#ffd23e'; ctx.strokeStyle = '#17324a'; ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) { const a = v.idle * 3 + i * TAU / 4; star(X + Math.cos(a) * 19, Y - SPR_H - 1 + Math.sin(a) * 5.5, 5.5 + Math.sin(a) * 1.2, v.idle * 2); }
  }
}

function star(x, y, r, rot) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = rot + i * Math.PI / 5, q = i & 1 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
  ctx.closePath(); ctx.fill(); ctx.stroke();
}

// Nisan: oyuncudan imlece kesikli cizgi + ok ucu (yalnizca fareyle oynarken)
function drawAim(p) {
  const x0 = p.x + aim.x * 36, y0 = p.y + aim.y * 36, L = aim.len, X = d => p.x + aim.x * d, Y = d => (p.y + aim.y * d) * T;
  const k = chargeK(performance.now());
  ctx.globalAlpha = inp.kick ? 0.95 : 0.5;
  ctx.strokeStyle = ctx.fillStyle = k > 0.8 ? '#ff6a5e' : k > 0.45 ? '#ffc632' : '#ffffff';
  ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.setLineDash([2, 11]);
  ctx.beginPath(); ctx.moveTo(x0, y0 * T); ctx.lineTo(X(L), Y(L)); ctx.stroke(); ctx.setLineDash([]);
  const nx = -aim.y * 9, ny = aim.x * 9, bx = p.x + aim.x * (L + 4), by = p.y + aim.y * (L + 4);
  ctx.beginPath(); ctx.moveTo(X(L + 22), Y(L + 22)); ctx.lineTo(bx + nx, (by + ny) * T); ctx.lineTo(bx - nx, (by - ny) * T); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
}

// Alev alan oyuncunun arkasindaki turuncu parilti (tek hazir bitmap)
let glow = null;
function drawAura(p, now) {
  if (!glow) {
    glow = makeCanvas(96, 96);
    const g = glow.getContext('2d'), gr = g.createRadialGradient(48, 48, 6, 48, 48, 48);
    gr.addColorStop(0, 'rgba(255,150,30,.8)'); gr.addColorStop(0.5, 'rgba(250,85,20,.42)'); gr.addColorStop(1, 'rgba(240,60,30,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
  }
  const k = 1 + Math.sin(now / 90) * 0.07, w = 104 * k, h = 128 * k;
  ctx.drawImage(glow, p.x - w / 2, p.y * T - 34 - h / 2, w, h);
}

const tag = p => p.r.name + (p.r.yellow ? ' 🟨' : '') + (p.id === fireId ? ' 🔥' : '');
function drawNames(list) {                           // yalnizca kullanici adi (bossa karakter adi)
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.font = '800 14px ' + FONT; ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(15,45,30,.7)';
  for (const p of list) {
    if (!p.v) continue;
    const y = p.y * T + 19;
    const nm = tag(p);
    ctx.strokeText(nm, p.x, y);
    ctx.fillStyle = p.id === myId ? '#ffe07a' : '#fff'; ctx.fillText(nm, p.x, y);
  }
}

// Kendi oyuncun: yerde halka, basinin ustunde ok, sut gucu yayi
function drawSelfRing(p) {
  ctx.strokeStyle = 'rgba(255,224,122,.9)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(p.x, p.y * T, 28, 28 * T, 0, 0, TAU); ctx.stroke();
  const a = p.v.a, f = 40, s = 0.2;
  ctx.fillStyle = 'rgba(255,224,122,.9)'; ctx.beginPath();
  ctx.moveTo(p.x + Math.cos(a) * (f + 8), (p.y + Math.sin(a) * (f + 8)) * T);
  ctx.lineTo(p.x + Math.cos(a + s) * (f - 5), (p.y + Math.sin(a + s) * (f - 5)) * T);
  ctx.lineTo(p.x + Math.cos(a - s) * (f - 5), (p.y + Math.sin(a - s) * (f - 5)) * T); ctx.fill();
}
function drawSelfTop(p, now) {
  const y = p.y * T - SPR_H - 12 + Math.sin(now / 220) * 2.5;
  ctx.fillStyle = '#ffc632'; ctx.strokeStyle = '#17324a'; ctx.lineWidth = 2; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(p.x - 8, y - 9); ctx.lineTo(p.x + 8, y - 9); ctx.lineTo(p.x, y + 1); ctx.closePath(); ctx.fill(); ctx.stroke();
  if (!inp.kick) return;
  const k = chargeK(now), bx = p.x - 26, by = y - 24;
  ctx.fillStyle = '#17324a'; rr(ctx, bx - 2, by - 2, 56, 11, 5.5); ctx.fill();
  ctx.fillStyle = k > 0.8 ? '#f0473e' : k > 0.45 ? '#ffc632' : '#fff6dd'; rr(ctx, bx, by, Math.max(7, 52 * k), 7, 3.5); ctx.fill();
}

/* Top: 12 besgenli gercek kure; yuvarlandikca donus matrisi guncellenir */
const PENT = [], SEAM = [];
{
  const g = (1 + Math.sqrt(5)) / 2, L = Math.hypot(1, g), V = [];
  for (const a of [-1, 1]) for (const b of [-g, g]) V.push([0, a / L, b / L], [a / L, b / L, 0], [b / L, 0, a / L]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(...a); return a.map(x => x / l); };
  const toward = (c, n, ang) => { const k = dot(c, n), d = norm(n.map((x, i) => x - c[i] * k)); return c.map((x, i) => x * Math.cos(ang) + d[i] * Math.sin(ang)); };
  V.forEach((c, i) => {
    const nb = V.map((_, j) => j).filter(j => j !== i && dot(c, V[j]) > 0.3);
    const u = norm(V[nb[0]].map((x, k) => x - c[k] * dot(c, V[nb[0]]))), w = cross(c, u);
    nb.sort((p, q) => Math.atan2(dot(V[p], w), dot(V[p], u)) - Math.atan2(dot(V[q], w), dot(V[q], u)));
    PENT.push({ c, p: nb.map(j => toward(c, V[j], 0.4)) });
    for (const j of nb) if (j > i) SEAM.push([toward(c, V[j], 0.4), toward(V[j], c, 0.4)]);
  });
}
let M = [1, 0, 0, 0, 1, 0, 0, 0, 1];
let spin = 0;                                        // sutta topa verilen falso (yalnizca gorsel)
function rollBall(dx, dy) {
  const d = Math.hypot(dx, dy);
  if (d < 0.01 || d > 200) return;
  turnBall(-dy / d, dx / d, 0, d / BR);
}
function turnBall(x, y, z, a) {                      // birim eksen + aci
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c, N = [];
  const R = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) N.push(R[i * 3] * M[j] + R[i * 3 + 1] * M[3 + j] + R[i * 3 + 2] * M[6 + j]);
  M = N;
}
function proj(p) {                                   // [ekranX, ekranY, derinlik]
  const x = M[0] * p[0] + M[1] * p[1] + M[2] * p[2], y = M[3] * p[0] + M[4] * p[1] + M[5] * p[2], z = M[6] * p[0] + M[7] * p[1] + M[8] * p[2];
  return [x, y * 0.78 - z * 0.62, y * 0.62 + z * 0.78];
}
function drawBall(x, y, z) {
  const R = BR * (1 + z / 420), cx = x, cy = y * T - z * Z - BR * 0.75;
  shadow(x, y, BR * (1.05 + z / 90), clamp(0.34 - z / 420, 0.12, 0.34));
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(40,50,70,.5)'; ctx.lineWidth = 1; ctx.beginPath();
  for (const [a, b] of SEAM) {
    const p = proj(a), q = proj(b);
    if (p[2] < 0 || q[2] < 0) continue;
    ctx.moveTo(cx + p[0] * R, cy + p[1] * R); ctx.lineTo(cx + q[0] * R, cy + q[1] * R);
  }
  ctx.stroke();
  ctx.fillStyle = '#1d2433'; ctx.beginPath();
  for (const f of PENT) {
    if (proj(f.c)[2] < -0.12) continue;
    f.p.forEach((q, i) => {
      const s = proj(q);
      if (s[2] < 0) { const l = Math.hypot(s[0], s[1]) || 1; s[0] /= l; s[1] /= l; }
      i ? ctx.lineTo(cx + s[0] * R, cy + s[1] * R) : ctx.moveTo(cx + s[0] * R, cy + s[1] * R);
    });
    ctx.closePath();
  }
  ctx.fill();
  ctx.fillStyle = 'rgba(20,40,70,.16)'; ctx.beginPath(); ctx.arc(cx, cy, R, 0.15, Math.PI - 0.15); ctx.fill();
  ctx.strokeStyle = '#1d2433'; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
}
function drawTrail() {
  const n = trail.length;
  if (n < 3) return;
  // Kuyruklu yildiz gibi tek parca: uca dogru incelir ve silinir
  const a = trail[0], z = trail[n - 1], k = clamp(trailT / 0.25, 0, 1), c = trailPow ? '255,150,40' : trailHot ? '255,207,107' : '255,255,255', L = [], Q = [];
  if (Math.hypot(z[0] - a[0], z[1] - a[1]) < 4) return;
  for (let i = 0; i < n; i++) {
    const p = trail[Math.max(0, i - 1)], q = trail[Math.min(n - 1, i + 1)], dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy) || 1, w = BR * (trailPow ? 1.3 : 0.92) * (i / (n - 1));
    L.push(trail[i][0] - dy / d * w, trail[i][1] + dx / d * w); Q.push(trail[i][0] + dy / d * w, trail[i][1] - dx / d * w);
  }
  const g = ctx.createLinearGradient(a[0], a[1], z[0], z[1]);
  g.addColorStop(0, `rgba(${c},0)`); g.addColorStop(1, `rgba(${c},${(trailPow ? 0.85 : 0.55) * k})`);
  ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(L[0], L[1]);
  for (let i = 1; i < n; i++) ctx.lineTo(L[i * 2], L[i * 2 + 1]);
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(Q[i * 2], Q[i * 2 + 1]);
  ctx.fill();
  if (trailPow) {                                    // parlak cekirdek
    const h = ctx.createLinearGradient(a[0], a[1], z[0], z[1]);
    h.addColorStop(0.25, 'rgba(255,240,170,0)'); h.addColorStop(1, `rgba(255,244,190,${0.95 * k})`);
    ctx.fillStyle = h; ctx.beginPath(); ctx.moveTo(a[0], a[1]);
    for (let i = 1; i < n; i++) ctx.lineTo((L[i * 2] * 0.72 + Q[i * 2] * 0.28), (L[i * 2 + 1] * 0.72 + Q[i * 2 + 1] * 0.28));
    for (let i = n - 1; i > 0; i--) ctx.lineTo((L[i * 2] * 0.28 + Q[i * 2] * 0.72), (L[i * 2 + 1] * 0.28 + Q[i * 2 + 1] * 0.72));
    ctx.fill();
  }
}

/* Kale: ust derinligi az, alt derinligi cok olan egimli ag. Golde dalgalanir. */
function netPanel(side, nu, nv, fn) {
  const s = side ? 1 : -1, gx = side ? W : 0;
  const pt = (i, j, first) => {
    const q = fn(i / nu, j / nv);                    // [disa mesafe, y, z]
    const o = q[0] + netAt(side, q);
    const x = gx + s * o, y = q[1] * T - q[2] * Z;
    first ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  };
  ctx.beginPath();
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) pt(i, j, j === 0);
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pt(i, j, i === 0);
  ctx.stroke();
}
const TOPD = 26;
const sideNet = y => (u, v) => [lerp(GD, TOPD, v) * u, y, GH * v];
function drawGoalBack(side) {
  const s = side ? 1 : -1, gx = side ? W : 0;
  ctx.lineWidth = 1.3; ctx.strokeStyle = 'rgba(255,255,255,.62)';
  netPanel(side, 14, 6, (u, v) => [lerp(GD, TOPD, v), lerp(GY1, GY2, u), GH * v]);
  netPanel(side, 4, 6, sideNet(GY1));
  ctx.strokeStyle = '#d5dde6'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round';
  ctx.beginPath();                                   // arka iskelet
  ctx.moveTo(gx, GY1 * T); ctx.lineTo(gx + s * GD, GY1 * T); ctx.lineTo(gx + s * GD, GY2 * T); ctx.lineTo(gx, GY2 * T);
  ctx.moveTo(gx + s * GD, GY1 * T); ctx.lineTo(gx + s * TOPD, GY1 * T - GH * Z); ctx.lineTo(gx, GY1 * T - GH * Z);
  ctx.stroke();
}
// Kose bayragi: ruzgarda dalgalanir
function drawFlag(x, y, now) {
  const Y = y * T, s = x ? -1 : 1;
  shadow(x + 2, y, 6, 0.25);
  ctx.strokeStyle = '#fff6dd'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x, Y); ctx.lineTo(x, Y - 42); ctx.stroke();
  const w = k => Math.sin(now / 170 + k * 1.7 + x) * 2.4 * k;
  ctx.fillStyle = '#ffc632'; ctx.strokeStyle = '#d99a0b'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(x, Y - 42); ctx.quadraticCurveTo(x + s * 11, Y - 42 + w(1), x + s * 24, Y - 34 + w(1.7)); ctx.quadraticCurveTo(x + s * 11, Y - 29 + w(1), x, Y - 26); ctx.fill(); ctx.stroke();
}

// Sahanin uzerinden gecen yumusak bulut golgeleri
let cloudImg = null;
const cloudPos = (now, i) => { const L = W + 1100; return { x: (now * 0.022 + i * L * 0.5) % L - 550, y: H * (i ? 0.68 : 0.3), w: 760 - i * 160, h: 420 - i * 90 }; };
function drawClouds(now) {
  if (maxParts < 200) return;                        // zorlanan telefonda cizme
  if (!cloudImg) {
    cloudImg = makeCanvas(128, 128);
    const g = cloudImg.getContext('2d'), r = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    r.addColorStop(0, 'rgba(8,40,30,.2)'); r.addColorStop(0.55, 'rgba(8,40,30,.13)'); r.addColorStop(1, 'rgba(8,40,30,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }
  for (let i = 0; i < 2; i++) { const c = cloudPos(now, i); ctx.drawImage(cloudImg, c.x - c.w / 2, c.y * T - c.h * T / 2, c.w, c.h * T); }
}
function drawSkids() {
  ctx.lineCap = 'round';
  for (const k of skids) {
    const d = Math.hypot(k.x1 - k.x0, k.y1 - k.y0);
    if (d < 6) continue;
    const nx = -(k.y1 - k.y0) / d, ny = (k.x1 - k.x0) / d, f = Math.min(1, (SKID_LIFE - k.age) / 2);
    for (const [o, w, c] of [[-6, 7, 'rgba(92,74,38,'], [5, 5, 'rgba(92,74,38,'], [0, 2, 'rgba(24,84,40,']]) {
      ctx.strokeStyle = c + 0.5 * f + ')'; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(k.x0 + nx * o, (k.y0 + ny * o) * T); ctx.lineTo(k.x1 + nx * o, (k.y1 + ny * o) * T); ctx.stroke();
    }
  }
}
// Gorunmez bariyerin gostergesi: savunma tarafina dogru sonen parlak serit
// Kaleci topu elinde tutarken ceza sahasinin cevresi parlar: rakip giremez
var holdBy = null;
function drawHoldBox(now) {
  const t = holdBy.r.team, k = 0.75 + Math.sin(now / 180) * 0.25, x = t ? W - 210 : 0;
  ctx.fillStyle = `rgba(127,233,255,${0.13 * k})`; ctx.fillRect(x, (H / 2 - BOX_HALF) * T, 210, 2 * BOX_HALF * T);
  ctx.strokeStyle = `rgba(214,250,255,${0.55 + 0.4 * k})`; ctx.lineWidth = 4.5; ctx.setLineDash([22, 12]); ctx.lineDashOffset = -now / 26;
  ctx.strokeRect(x, (H / 2 - BOX_HALF) * T, 210, 2 * BOX_HALF * T); ctx.setLineDash([]);
}
function drawWall(x, s, now) {
  const k = 0.75 + Math.sin(now / 180) * 0.25, g = ctx.createLinearGradient(x, 0, x + s * 60, 0);
  g.addColorStop(0, `rgba(127,233,255,${0.5 * k})`); g.addColorStop(1, 'rgba(127,233,255,0)');
  ctx.fillStyle = g; ctx.fillRect(Math.min(x, x + s * 60), 0, 60, H * T);
  ctx.strokeStyle = `rgba(214,250,255,${0.6 + 0.4 * k})`; ctx.lineWidth = 4.5; ctx.setLineDash([22, 12]); ctx.lineDashOffset = -now / 26;
  ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H * T); ctx.stroke(); ctx.setLineDash([]);
}

function drawPost(x, y) {
  shadow(x + 3, y, 8, 0.25);
  ctx.lineCap = 'round'; ctx.strokeStyle = '#9fb0c0'; ctx.lineWidth = 9.5;
  ctx.beginPath(); ctx.moveTo(x, y * T); ctx.lineTo(x, y * T - GH * Z); ctx.stroke();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 6.5;
  ctx.beginPath(); ctx.moveTo(x - 0.8, y * T); ctx.lineTo(x - 0.8, y * T - GH * Z); ctx.stroke();
}
function drawGoalFront(side) {
  const s = side ? 1 : -1, gx = side ? W : 0, up = GH * Z;
  ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(255,255,255,.5)';
  netPanel(side, 3, 14, (u, v) => [TOPD * u, lerp(GY1, GY2, v), GH]);
  netPanel(side, 4, 6, sideNet(GY2));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#d5dde6'; ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(gx + s * GD, GY2 * T); ctx.lineTo(gx + s * TOPD, GY2 * T - up); ctx.lineTo(gx, GY2 * T - up);
  ctx.moveTo(gx + s * TOPD, GY2 * T - up); ctx.lineTo(gx + s * TOPD, GY1 * T - up); ctx.stroke();
  for (const [c, w, o] of [['#9fb0c0', 9.5, 0], ['#fff', 6.5, -0.8]]) {
    ctx.strokeStyle = c; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(gx + o, GY1 * T - up); ctx.lineTo(gx + o, GY2 * T - up); ctx.stroke();
  }
}

/* ======================================================== INTERPOLASYON */
const view = { phase: WARM, clock: 180, timer: 0, r: 0, b: 0, bx: W / 2, by: H / 2, bz: 0, ps: [], set: null };

function sample(dt, now) {
  if (!snaps.length) return false;
  // Gecikme tamponu baglantinin dalgalanmasina gore 45-160 ms arasi ayarlanir
  const target = now - off - clamp(38 + jitter * 2.5, 45, 160);
  renderT += dt * 1000;
  const err = target - renderT;
  renderT = Math.abs(err) > 300 ? target : renderT + err * 0.08;

  while (snaps.length > 2 && snaps[1].t <= renderT) snaps.shift();
  const A = snaps[0], B = snaps[1] || A;
  // Paket gecikirse en fazla 80 ms ileri tahmin
  const k = B === A ? 0 : clamp((renderT - A.t) / (B.t - A.t), 0, 1 + 80 / (B.t - A.t));
  const a = A.d, b = B.d, cur = k < 1 ? a : b;
  if (cur[10] !== fireId) setFire(cur[10] | 0);
  view.phase = cur[1]; view.clock = cur[2]; view.timer = cur[3]; view.set = cur[11] || null; view.r = cur[4]; view.b = cur[5];
  const mix = (p, q, jump) => (jump ? (k < 1 ? p : q) : lerp(p, q, k));
  const bj = Math.hypot(b[6] - a[6], b[7] - a[7]) > 45 * (B.t - A.t) / TICK_MS + 40;   // isinlanma (santra)
  view.bx = mix(a[6], b[6], bj); view.by = mix(a[7], b[7], bj); view.bz = Math.max(0, mix(a[8], b[8], bj));
  view.ps.length = 0;
  for (const q of b[9]) {
    const p = a[9].find(o => o[0] === q[0]) || q;
    const j = Math.hypot(q[1] - p[1], q[2] - p[2]) > 60 + 14 * (B.t - A.t) / TICK_MS;
    view.ps.push({ id: q[0], x: mix(p[1], q[1], j), y: mix(p[2], q[2], j), a: lerpA(p[3] / 100, q[3] / 100, Math.min(1, k)), st: q[4], sta: q[5] });
  }
  while (events.length && events[0][0] * TICK_MS <= renderT) playEvent(events.shift());
  return true;
}

function setFire(id) { fireId = id; if (id) sfx.fire(); }   // yazi: gol olayinda (playEvent)

// Giris ekraninin arkasinda sahada kosturan demo oyuncular
const DEMO = [0, 1, 2, 3, 4, 0].map((c, i) => ({ nick: '', name: '', team: i & 1, char: c }));
function demo(now) {
  const t = now / 1000;
  view.phase = WARM; view.bz = 0; view.set = null;
  view.bx = W / 2 + Math.cos(t * 0.5) * 420; view.by = H / 2 + Math.sin(t * 1.0) * 190;
  view.ps.length = 0;
  for (let i = 0; i < 6; i++) {
    const q = t - 0.25 - i * 0.34, rad = 1 + (i % 3 - 1) * 0.09;
    const x = W / 2 + Math.cos(q * 0.5) * 420 * rad, y = H / 2 + Math.sin(q) * 190 * rad;
    view.ps.push({ id: -1 - i, x, y, a: Math.atan2(Math.cos(q) * 190, -Math.sin(q * 0.5) * 210), st: 1, sta: 100, r: DEMO[i] });
  }
}

/* ============================================================= ANA DONGU */
let last = performance.now(), slow = 0, lastBx = W / 2, lastBy = H / 2;
const ents = [];
const SPIN_TIME = 0.36, GHOST_LIFE = 0.4;           // calim donusu ve silik iz (sn)

function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000; last = now;
  const dt = clamp(raw, 0.001, 0.1);
  guardFps(raw);
  if (inGame) { sendInput(false); if (!sample(dt, now)) { view.ps.length = 0; } } else { demo(now); drawPreview(dt); }
  hud();

  /* --- gorsel durum --- */
  const dx = view.bx - lastBx, dy = view.by - lastBy, bsp = Math.hypot(dx, dy) / dt;
  lastBx = view.bx; lastBy = view.by; ballSp = lerp(ballSp, Math.min(bsp, 2000), 0.35);
  rollBall(dx, dy);
  if (Math.abs(spin) > 0.05) { spin *= Math.exp(-1.5 * dt); if (bsp > 60) turnBall(0, 0, 1, spin * dt); }
  trailT = Math.max(0, trailT - dt);
  if (bsp > 6000) trail.length = 0;                  // santraya isinlandi
  if (trailT > 0) { trail.push([view.bx, view.by * T - view.bz * Z - BR * 0.75, view.bx, view.by, view.bz]); if (trail.length > 13) trail.shift(); }
  else trail.length = 0;

  ents.length = 0;
  let me = null, v0 = null; holdBy = null;                         // v0: alev alan oyuncu
  for (const p of view.ps) {
    p.r = p.r || roster.get(p.id);
    if (!p.r || p.r.team > 1) continue;
    let v = vis.get(p.id);
    if (!v) vis.set(p.id, v = { x: p.x, y: p.y, a: p.a, phase: 0, run: 0, kick: 0, idle: rnd(0, 7), dust: 0, slide: 0, slideT: 0, dive: 0, air: 0, diveT: 0, dv: false, tilt: 1.4, skid: null, wind: 0, card: 0, blue: false, lean: 0, dash: false, fake: false, spin: 1, turn: 1, ghosts: [], ghostT: 0, stun: false, lock: false, dir: Math.cos(p.a) < 0 ? -1 : 1, sprint: false });
    const mx = p.x - v.x, my = p.y - v.y, md = Math.hypot(mx, my), sp = md > 80 ? 0 : md / dt;
    v.x = p.x; v.y = p.y; v.a = p.a; v.idle += dt * 2; v.sprint = !!(p.st & 2); v.stun = !!(p.st & 32); v.lock = !!(p.st & 64);
    const ds = !!(p.st & 128);
    if (ds && !v.dash) {
      sfx.dash(); v.spin = 0; v.ghostT = 0;
      ring(p.x, p.y, 24, '#fff3b0'); ring(p.x, p.y, 40, '#cdb8ff');
      dust(p.x, p.y, Math.cos(p.a), Math.sin(p.a), 12);
      if (p.id === myId) cool('bDash');
    }
    if (ds) dust(p.x, p.y, Math.cos(p.a), Math.sin(p.a), 2);
    // Rulet: kendi ekseninde 360 derece (sprite'in eni cos ile daralip ters doner)
    if (v.spin < 1) v.spin = Math.min(1, v.spin + dt / SPIN_TIME);
    const sc = v.spin < 1 ? Math.cos(TAU * v.spin) : 1;
    v.turn = Math.abs(sc) < 0.16 ? (sc < 0 ? -0.16 : 0.16) : sc;
    for (const g of v.ghosts) g.age += dt;
    if (v.ghosts.length && v.ghosts[0].age >= GHOST_LIFE) v.ghosts.shift();
    if (ds && (v.ghostT -= dt) <= 0 && v.ghosts.length < 3) { v.ghostT = 0.055; v.ghosts.push({ x: p.x, y: p.y, w: v.dir * Math.sign(v.turn) * Math.max(0.6, Math.abs(v.turn)), run: 1, phase: v.phase, age: 0 }); }
    // Sut fake'i: vuracak gibi yapar
    const fk = !!(p.st & 256);
    if (fk && !v.fake) { sfx.fake(); v.kick = 0.24; dust(p.x, p.y, Math.cos(p.a), Math.sin(p.a), 7); }
    v.fake = fk;
    v.dash = ds; v.lean = lerp(v.lean, ds ? 1 : 0, 1 - Math.exp(-22 * dt));
    const tk = !!(p.st & 16);
    if (tk && p.id === myId && now - tackleAt > 600) { tackleAt = now; cool('bTackle'); }
    if (tk) {                                        // kayma: yere yatar, cim savurur, iz birakir
      if (!v.skid) { sfx.slide(); skids.push(v.skid = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, age: 0 }); if (skids.length > 8) skids.shift(); }
      v.skid.x1 = p.x; v.skid.y1 = p.y;
      v.slideT = Math.max(v.slideT, 0.3);
      dust(p.x, p.y, Math.cos(p.a), Math.sin(p.a), 4);
    } else v.skid = null;
    v.slideT = Math.max(0, v.slideT - dt);
    v.slide = lerp(v.slide, v.slideT > 0 ? 1 : 0, 1 - Math.exp(-(v.slideT > 0 ? 24 : 9) * dt));
    v.wind = lerp(v.wind, p.st & 8 ? 1 : 0, 1 - Math.exp(-(p.st & 8 ? 9 : 30) * dt));   // sut gerilmesi
    if (v.card > 0) v.card -= dt;
    // Kalecinin ucarak kurtarisi: yatay sicrar, yere duser, kalkar
    const dv = !!(p.st & 1024);
    if (dv && !v.dv) {
      sfx.dash(); v.diveT = 0.62; dust(p.x, p.y, Math.cos(p.a), Math.sin(p.a), 10);
      v.tilt = 1.4 + 0.3 * Math.sin(p.a);            // yukari koseye uzanir, asagi koseye kapanir ring(p.x, p.y, 26);
      if (p.id === myId) cool('bDash');
    }
    v.dv = dv;
    if (v.diveT > 0) {
      v.diveT -= dt; v.air = Math.max(0, Math.sin(Math.min(1, (0.62 - v.diveT) / 0.36) * Math.PI));
      if (dv) dust(p.x, p.y, Math.cos(p.a), Math.sin(p.a), 2);
    } else v.air = 0;
    v.dive = lerp(v.dive, v.diveT > 0 ? 1 : 0, 1 - Math.exp(-(v.diveT > 0 ? 26 : 10) * dt));
    if (p.st & 512) holdBy = p;
    v.run = lerp(v.run, clamp(sp / 190, 0, 1), 1 - Math.exp(-14 * dt));
    v.phase += Math.min(md, 30) * 0.062;
    const ca = Math.cos(p.a);
    if (ca > 0.2) v.dir = 1; else if (ca < -0.2) v.dir = -1;   // saga normal, sola aynali; dik kosuda son yon
    if (v.kick > 0) v.kick -= dt;
    if (p.id === fireId) { v0 = p; }
    v.dust -= dt * (v.sprint ? 2.2 : 1);
    if (v.run > 0.75 && v.dust <= 0) { v.dust = 0.13; dust(p.x - Math.cos(p.a) * 8, p.y - Math.sin(p.a) * 8, Math.cos(p.a), Math.sin(p.a), v.sprint ? 2 : 1); }
    p.v = v;
    if (p.id === myId) me = p;
    ents.push(p);
  }
  if (v0) burn(v0, dt);
  if (bench) {                                       // mavi kart: sahaya donene kadar
    if (!me && view.ps.length) bench.gone = true; else if (me && bench.gone) bench = null;
    if (bench && view.phase === PLAY) bench.left = Math.max(0, bench.left - dt);
    if (!inGame || view.phase === WARM) bench = null;
  }
  ambience(now);
  selfPos = me;
  const mr = me && me.r;
  gkIn = !!mr && mr.gk && Math.abs(me.x - (mr.team ? W : 0)) <= 210 && Math.abs(me.y - H / 2) <= BOX_HALF;
  btnState();
  if (me && me.v.lock !== locked) {                  // kilitliyken tuslar soluk
    locked = me.v.lock; body.classList.toggle('locked', locked);
    if (locked) { aim.held = false; endTap(); inp.kick = false; $('bKick').classList.remove('on'); sendInput(true); }
  }
  aim.show = !!me && aim.on && !lobbyOpen && !locked && view.phase !== END;
  if (aim.show) updateAim();
  stepParts(dt);
  shake = shake < 0.2 ? 0 : shake * Math.exp(-9 * dt);
  cheerT = Math.max(0, cheerT - dt);
  for (let i = 0; i < 2; i++) {                      // top aga degdiyse dalgalandir
    const n = net[i], depth = i ? view.bx - W : -view.bx, inside = depth > 22 && view.by > GY1 && view.by < GY2;
    if (inside && !n.in) netHit(i, view.by, view.bz, clamp(bsp * 0.9, 150, 620));
    n.in = inside || (n.in && depth > 8);
    stepNet(n, dt);
  }
  while (skids.length && skids[0].age > SKID_LIFE) skids.shift();
  for (const k of skids) k.age += dt;

  if (r3) { r3.render(dt, now, me); return; }

  /* --- kamera --- */
  const cw = vw / scale, ch = vh / scale;
  const follow = me && view.phase !== GOAL && view.phase !== COUNT;
  const txc = follow ? lerp(me.x, view.bx, 0.4) : view.bx, tyc = (follow ? lerp(me.y, view.by, 0.4) : view.by) * T - (cheerT > 0 ? 90 : 34);   // golde tribun de gorunsun
  const ck = 1 - Math.exp(-5 * dt);
  cam.x = lerp(cam.x, clamp(txc, Math.min(W / 2, WX0 + cw / 2), Math.max(W / 2, WX1 - cw / 2)), ck);
  cam.y = lerp(cam.y, clampMid(tyc, WY0 + ch / 2, WY1 - ch / 2), ck);
  const shx = shake * rnd(-1, 1), shy = shake * rnd(-1, 1), S = scale * dpr;
  const ox = cv.width / 2 - (cam.x + shx) * S, oy = cv.height / 2 - (cam.y + shy) * S;

  /* --- cizim --- */
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (shake) { ctx.fillStyle = '#24405a'; ctx.fillRect(0, 0, cv.width, cv.height); }
  ctx.setTransform(S, 0, 0, S, ox, oy);
  ctx.drawImage(bg, WX0, WY0, WX1 - WX0, WY1 - WY0);
  if (cam.y - ch / 2 < BOARD_Y) drawBoard(cam.x - cw / 2 - 12, cam.x + cw / 2 + 12);
  if (cam.y - ch / 2 < BOARD_Y - BOARD_H) {                        // seyirci gorunuyorsa
    for (let i = 0; i < 3; i++) {
      const jump = cheerT > 0 ? Math.abs(Math.sin(now / 95 + i * 1.3)) * 11 * Math.min(1, cheerT) : Math.sin(now / 480 + i * 2) * 1.2;
      ctx.save(); ctx.beginPath(); ctx.rect(WX0, WY0, WX1 - WX0, BOARD_Y - BOARD_H - WY0); ctx.clip();
      ctx.drawImage(crowd[i], WX0, WY0 + 4 + i * 26 - jump, WX1 - WX0, 38); ctx.restore();
    }
  }

  drawClouds(now); drawSkids();
  if (holdBy) drawHoldBox(now);
  if (view.set && view.set[1] >= 0) drawWall(view.set[1], view.set[2], now);
  drawGoalBack(0); drawGoalBack(1);
  if (me) drawSelfRing(me);
  if (aim.show) drawAim(me);
  drawParts(2); drawParts(0);
  drawTrail();
  if (v0) { drawAura(v0, now); drawParts(3); }

  ents.push({ ball: true, y: view.by });
  for (const gx of [0, W]) { ents.push({ post: true, x: gx, y: GY1 }, { post: true, x: gx, y: GY2 }, { flag: true, x: gx, y: 0 }, { flag: true, x: gx, y: H }); }
  ents.sort((a, b) => a.y - b.y);
  for (const e of ents) e.ball ? drawBall(view.bx, view.by, view.bz) : e.post ? drawPost(e.x, e.y) : e.flag ? drawFlag(e.x, e.y, now) : drawPlayer(e);
  // Top bir karakterin arkasinda kaldiysa yari saydam olarak ustte de goster
  const bsY = view.by * T - view.bz * Z;
  if (ents.some(e => e.v && e.y > view.by && Math.abs(e.x - view.bx) < 26 && e.y * T - SPR_H < bsY)) {
    ctx.globalAlpha = 0.5; drawBall(view.bx, view.by, view.bz); ctx.globalAlpha = 1;
  }
  drawGoalFront(0); drawGoalFront(1);
  if (inGame) drawNames(ents);
  if (me) drawSelfTop(me, now);
  drawParts(1);

  // Sinyal: top ekran disindaysa kenarda ok
  const bsx = (view.bx - cam.x) * scale + vw / 2, bsy = (view.by * T - cam.y) * scale + vh / 2;
  if (inGame && (bsx < -8 || bsx > vw + 8 || bsy < -8 || bsy > vh + 8)) {
    const px = clamp(bsx, 30, vw - 30), py = clamp(bsy, 30, vh - 30), a = Math.atan2(bsy - py, bsx - px);
    ctx.setTransform(dpr, 0, 0, dpr, px * dpr, py * dpr); ctx.rotate(a);
    ctx.fillStyle = '#ffc632'; ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-8, -13); ctx.lineTo(-8, 13); ctx.fill();
  }
}
function clampMid(v, a, b) { return a > b ? (a + b) / 2 : clamp(v, a, b); }

// Telefon zorlaniyorsa cozunurlugu kademeli dusur (2 -> 1.5 -> 1)
function guardFps(raw) {
  if (raw > 0.25 || document.hidden) return;
  slow = raw > 0.024 ? slow + raw : Math.max(0, slow - raw * 0.7);
  if (r3) {
    if (slow < 2.5) return;
    slow = 0;
    if (r3.lower()) maxParts = 130;
    else if (inGame && !slowTold) { slowTold = true; toast('Takılıyorsa sol üstteki 3D tuşuna bas, 2.5D daha hafif', 6000); }
    return;
  }
  if (slow > 2.5 && Math.min(window.devicePixelRatio || 1, dprCap) > 1) {
    slow = 0; dprCap = dprCap > 1.5 ? 1.5 : 1; maxParts = 130; resize();
  }
}

/* ==================================================== GRAFIK MODU (3D / 2.5D)
 * want3 = oyuncunun tercihi, r3 = calisan 3D motoru (null ise 2.5D cizilir). */
var r3 = null, want3 = true, slowTold = false;      // var: ilk resize()'dan once de okunur
const api3 = {
  get W() { return W; }, get H() { return H; }, get GY1() { return GY1; }, get GY2() { return GY2; },
  get myId() { return myId; }, get inGame() { return inGame; }, get trailT() { return trailT; },
  get shake() { return shake; }, get cheerT() { return cheerT; }, get fireId() { return fireId; }, get trailHot() { return trailHot; }, get trailPow() { return trailPow; }, get rich() { return maxParts >= 200; }, tag, netAt, skids, SKID_LIFE, cloudPos, drawLight, GHOST_LIFE, flameCol,
  get holdBy() { return holdBy; },
  view, ents, parts, trail, net, inp, aim, sprites, PENT, SEAM, GH, GD, TOPD, BOX_HALF, BR, CW, CH, AX, AY, U, FONT, chargeK,
  drawLines, drawTurf, drawSprite, paintBoard, shrink, ballMatrix: () => M,
  onLost() { set3D(false, false); toast('3D durdu, 2.5D görünüme geçildi', 3500, true); },
  // Top ekran disindaysa kenarda ok (x, y: -1..1 ekran konumu)
  pointer(x, y, show) {
    const e = $('ptr');
    if (e.hidden === (show && inGame)) e.hidden = !(show && inGame);
    if (e.hidden) return;
    const px = clamp((x + 1) / 2 * vw, 30, vw - 30), py = clamp((1 - y) / 2 * vh, 30, vh - 30);
    e.style.transform = `translate(${px}px,${py}px) rotate(${Math.atan2(-y, x)}rad)`;
  }
};

function set3D(on, save = true) {
  want3 = on;
  if (save) store.set('hs_gfx', on ? '3d' : '2d');
  if (!on && r3) { r3.dispose(); r3 = null; $('ptr').hidden = true; }
  if (on && !r3 && window.createRender3D) {
    r3 = createRender3D(api3);
    if (!r3) { want3 = false; if (save) toast('3D açılamadı (internet ya da cihaz desteği), 2.5D ile devam', 3500, true); }
  }
  slow = 0; maxParts = 240;
  body.classList.toggle('g3', !!r3);
  $('gfx').textContent = 'Grafik: ' + (want3 ? '3D' : '2.5D');
  $('bGfx').textContent = want3 ? '3D' : '2.5D';
  resize();
}
for (const id of ['gfx', 'bGfx']) $(id).addEventListener('click', () => set3D(!want3));

/* =============================================================== ARAYUZ */
// Bekleme suresi gostergesi: CSS animasyonunu bastan baslatir
function cool(id) { const b = $(id); b.classList.remove('cd'); void b.offsetWidth; b.classList.add('cd'); }
let locked = false;
let lobbyPending = false, tackleAt = -9999;
let lastNote = '';
let lastPhase = -1, lastKey = '', lastCount = 0, lastSta = -1, bigT = 0, toastT = 0;

function hud() {                                     // DOM yalnizca deger degisince guncellenir
  if (!inGame) return;
  const c = view.clock, key = view.r + '|' + view.b + '|' + c + '|' + view.phase;
  if (key !== lastKey) {
    lastKey = key;
    setScore($('scR'), view.r); setScore($('scB'), view.b);
    $('clock').textContent = (c / 60 | 0) + ':' + String(c % 60).padStart(2, '0');
    const hurry = view.phase === PLAY && c <= 10;
    $('clock').classList.toggle('hurry', hurry);
    if (hurry && c > 0) sfx.beep(false);
  }
  if (view.phase !== lastPhase && snaps.length) {
    if (view.phase === COUNT) { if (!inMatch) openLobby(false); inMatch = true; }
    else if (view.phase === WARM) { if (inMatch || lobbyPending) { inMatch = false; openLobby(true); } }
    else if (view.phase !== GOAL || !lobbyPending) inMatch = inMatch || view.phase !== GOAL;
    lobbyPending = false;
    if (view.phase === COUNT || view.phase === PEN_SET) lastCount = 0;
    const tk = view.set && view.set[0];
    if (view.phase === FREE_KICK && tk === myId) toast('Vuruş sende!', 2200);
    if (view.phase === PENALTY) { showBig(tk === myId ? 'KOŞ!' : 'BAŞLA!', '', '#23a455', 'count small', 750); sfx.go(); }
    if (lastPhase === COUNT && view.phase === KICKOFF) { showBig('BAŞLA!', '', '#23a455', 'count small', 750); sfx.go(); }
    else if (lastPhase === COUNT) hideBig();
    body.classList.toggle('celebrate', view.phase === GOAL || view.phase === END);
    lastPhase = view.phase;
  }
  const who = view.set && roster.get(view.set[0]);
  const note = bench && bench.gone ? 'Mavi kart: ' + Math.ceil(bench.left) + ' sn kenardasın' : view.phase === WARM ? 'Isınma' : view.phase === KICKOFF ? 'Santra'
    : view.phase === FREE_KICK ? 'Serbest vuruş: ' + (who ? who.name : '') : view.phase === PENALTY ? 'Penaltı: ' + view.timer + ' sn'
    : holdBy && holdBy.id === myId ? 'Top elinde: ŞUT ile at' : holdBy ? 'Top kalecide' : '';
  if (note !== lastNote) $('note').textContent = lastNote = note;
  if ((view.phase === COUNT || view.phase === PEN_SET) && view.timer !== lastCount && view.timer > 0) {
    lastCount = view.timer; showBig(String(view.timer), view.phase === PEN_SET && who ? 'Penaltı: ' + who.name : '', '#2f78ee', 'count', 1200); sfx.beep(view.timer === 1);
  }
  const me = view.ps.find(p => p.id === myId);
  if (me && me.sta !== lastSta) {
    lastSta = me.sta;
    $('bSprint').style.setProperty('--s', me.sta + '%'); $('bSprint').classList.toggle('tired', me.sta < 5);
  }
}
function setScore(el, v) {
  if (el.textContent === String(v)) return;
  el.textContent = v; el.classList.remove('pop'); void el.offsetWidth; if (v) el.classList.add('pop');
}
function showBig(t, s, color, cls, ms) {
  const b = $('big');
  $('bigT').textContent = t; $('bigS').textContent = s;
  b.style.setProperty('--tc', color);
  b.className = ''; void b.offsetWidth; b.className = 'show ' + cls;
  clearTimeout(bigT); bigT = setTimeout(hideBig, ms);
}
function showCard(name, blue) {                      // sari kart; ikincisinde kart maviye doner
  const c = $('cardFx');
  $('cardT').textContent = name + (blue ? ': 2. sarı, 15 sn dışarıda' : ': sarı kart');
  c.className = ''; void c.offsetWidth; c.className = 'show' + (blue ? ' blue' : '');
}
function hideBig() { clearTimeout(bigT); $('big').className = ''; }
function toast(t, ms = 2200, imp = false) {           // imp: oda menusu acikken de goster
  $('toast').classList.toggle('imp', imp);
  $('toast').textContent = t; $('toast').classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('show'), ms);
}

/* Giris ekrani */
const store = { get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} } };
let pick = 0;
function setPick(t) { pick = t; document.querySelectorAll('.team').forEach((b, i) => b.setAttribute('aria-checked', String(i === t))); if (typeof poll !== 'undefined') menuPos(); }
document.querySelectorAll('.team').forEach((b, i) => b.addEventListener('click', () => setPick(i)));
setPick(Math.random() < 0.5 ? 0 : 1);
$('fName').value = store.get('hs_name') || '';
$('fRoom').value = (new URLSearchParams(location.search).get('oda') || '').slice(0, 8);
$('fRoom').addEventListener('change', () => socket.connected && pollRoom());

/* Karakter secici */
// hs_char eski numaralama (5 = Misafir); hs_char2 yeni
const oldChar = parseInt(store.get('hs_char'), 10) || 0;
let charId = clamp(parseInt(store.get('hs_char2') || String(oldChar === 5 ? GUEST : oldChar), 10) || 0, 0, GUEST);
const pv = $('pv'), pg = pv.getContext('2d');
const pose = { phase: 0, run: 0, idle: 0, slide: 0 };
function setChar(i, dir) {
  charId = (i + GUEST + 1) % (GUEST + 1);
  $('cName').textContent = charId === GUEST ? 'Misafir / Default' : CHARS[charId];
  store.set('hs_char2', charId);
  pose.slide = dir || 0; pose.run = dir ? 1 : 0;
}
$('cPrev').addEventListener('click', () => setChar(charId - 1, -1));
$('cNext').addEventListener('click', () => setChar(charId + 1, 1));
setChar(charId, 0);

function drawPreview(dt) {
  const w = pv.clientWidth, h = pv.clientHeight, r = Math.min(window.devicePixelRatio || 1, 2);
  if (!w || !h) return;
  const pw = Math.round(w * r), ph = Math.round(h * r);
  if (pv.width !== pw || pv.height !== ph) { pv.width = pw; pv.height = ph; }
  pose.idle += dt * 2; pose.phase += dt * 13;
  pose.run *= Math.exp(-3.2 * dt); if (pose.run < 0.02) pose.run = 0;
  pose.slide *= Math.exp(-11 * dt);
  pg.setTransform(r, 0, 0, r, 0, 0); pg.clearRect(0, 0, w, h);
  const k = Math.min((h - 12) / 486, w / 262), hop = Math.abs(Math.sin(pose.phase)) * pose.run;
  pg.fillStyle = 'rgba(0,0,0,.22)'; pg.beginPath(); pg.ellipse(w / 2, h - 13, 92 * k, 24 * k, 0, 0, TAU); pg.fill();
  if (!sprites[charId]) return;
  const team = pick < 2 ? pick : CHAR_KIT[charId];   // secilen takimin formasiyla goster
  pg.save();
  pg.imageSmoothingQuality = 'high';
  pg.globalAlpha = 1 - Math.min(1, Math.abs(pose.slide)) * 0.8;
  pg.translate(w / 2 + pose.slide * 46, h - 13 - hop * 9);
  pg.scale(k, k * (1 + Math.sin(pose.idle * 1.3) * 0.012));
  drawSprite(pg, sprites[charId][team].full, 1, pose, 0);
  pg.restore();
}

/* ------------------------------------------------------------ Oda menusu */
let lobbyOpen = false, inMatch = false, tab = 0;
const SIZE_NAMES = ['Küçük', 'Orta', 'Büyük'];

function openLobby(v) {
  lobbyOpen = v && inGame;
  body.classList.toggle('lobby', lobbyOpen);
  if (lobbyOpen) { releaseAll(); renderLobby(); }
}
function setTab(i) {
  tab = i;
  document.querySelectorAll('.tab').forEach((b, k) => b.setAttribute('aria-selected', String(k === i)));
  $('pTeams').hidden = i !== 0; $('pSet').hidden = i !== 1; $('pRules').hidden = i !== 2;
  renderLobby();
}
document.querySelectorAll('.tab').forEach((b, i) => b.addEventListener('click', () => setTab(i)));
setTab(0);

function face(m) {                                   // karakterin yuzu, kucuk rozet
  const c = makeCanvas(60, 60), g = c.getContext('2d'), sp = sprites[m.char] && sprites[m.char][m.team < 2 ? m.team : CHAR_KIT[m.char] || 0];
  g.imageSmoothingQuality = 'high';
  if (sp) g.drawImage(sp.full, 12, 2, 252, 252, 0, 0, 60, 60);
  return c;
}

function renderLobby() {
  if (!lobbyOpen) return;
  const owner = cfg.owner === myId, idle = !inMatch, n = [0, 0, 0];
  $('lRoom').textContent = 'Oda ' + roomCode;
  for (const t of [0, 1, 2]) {
    const ul = $('l' + t);
    ul.textContent = '';
    for (const [id, m] of roster) {
      if (m.team !== t) continue;
      const li = document.createElement('li'), nm = document.createElement('span');
      nm.textContent = m.name;
      li.append(face(m), nm);
      if (m.yellow) { const k = document.createElement('i'); k.textContent = '🟨'; k.title = 'Sarı kart'; li.append(k); }
      if (m.gk) { const k = document.createElement('i'); k.textContent = '🧤'; k.title = 'Kaleci'; li.append(k); }
      if (id === cfg.owner) { const k = document.createElement('i'); k.textContent = '👑'; k.title = 'Oda sahibi'; li.append(k); }
      if (id === myId) li.className = 'me';
      if (m.char !== KEEPER) n[t]++;
      ul.append(li);
    }
    $('n' + t).textContent = t < 2 ? n[t] + '/5' : n[t];
    if (t < 2) renderDuo(t, n[t]);
    const b = $('t' + t);
    b.hidden = t < 2 && cfg.mode === 1;
    b.disabled = myTeam === t || n[t] >= (t < 2 ? 5 : 10);
    b.textContent = myTeam === t ? (t < 2 ? 'Bu takımdasın' : 'İzliyorsun') : t < 2 ? 'Bu takıma geç' : 'İzleyici ol';
  }
  const can = owner && idle;
  document.querySelectorAll('.size').forEach((b, i) => { b.setAttribute('aria-checked', String(i === cfg.size)); b.disabled = !can; });
  $('vMin').textContent = cfg.min + ' dk';
  $('vGoal').textContent = cfg.goals ? cfg.goals + ' gol' : 'Sınırsız';
  $('minDn').disabled = !can || cfg.min <= 1; $('minUp').disabled = !can || cfg.min >= 15;
  $('goalDn').disabled = !can || cfg.goals <= 0; $('goalUp').disabled = !can || cfg.goals >= 20;

  document.querySelectorAll('.mode').forEach((b, i) => { b.setAttribute('aria-checked', String(i === cfg.mode)); b.disabled = !can; });
  RULES.forEach(([bit], i) => {                      // kurallar mac surerken de degistirilebilir
    const b = $('pRules').children[i];
    b.disabled = !owner; b.setAttribute('aria-checked', String(ruleOn(bit)));
    b.classList.toggle('off', (bit === R_CARD || bit === R_PEN || bit === R_DUEL) && !ruleOn(R_FOUL));   // faul kapaliyken etkisiz
    b.querySelector('b').textContent = ruleOn(bit) ? 'Açık' : 'Kapalı';
  });

  const own = roster.get(cfg.owner), ready = n[0] > 0 && n[1] > 0, st = $('lStart');
  st.hidden = !owner; st.disabled = idle && !ready;
  st.textContent = idle ? 'Maçı Başlat' : 'Maçı Bitir';
  st.classList.toggle('stop', !idle);
  $('lClose').textContent = idle ? 'Isın' : 'Maça dön';
  $('lInfo').textContent = tab === 2 ? (owner ? 'Değişiklik anında herkeste geçerli olur.' : 'Kuralları oda sahibi değiştirir' + (own ? ': ' + own.name : '') + '.') : !idle ? (owner ? 'Ayarları değiştirmek için önce maçı bitir.' : 'Maç sürüyor.')
    : !ready ? 'Başlamak için iki takımda da en az bir kişi olmalı.'
    : owner ? SIZE_NAMES[cfg.size] + ' saha, ' + $('vMin').textContent + ', ' + $('vGoal').textContent + '. Hazırsınız.'
    : 'Maçı ' + (own ? own.name : 'oda sahibi') + ' başlatacak.';
}
for (const t of [0, 1, 2]) $('t' + t).addEventListener('click', () => socket.emit('t', t, ok => {
  if (!ok) return toast('Şu an o takıma geçemezsin', 2200, true);
  if (joined) joined = [joined[0], t, joined[2], joined[3], joined[4], 0];   // kopup donunce ayni takim
}));
const sendCfg = (size, min, goals) => socket.emit('c', [size, min, goals]);
document.querySelectorAll('.size').forEach((b, i) => b.addEventListener('click', () => sendCfg(i, cfg.min, cfg.goals)));
$('minDn').addEventListener('click', () => sendCfg(cfg.size, cfg.min - 1, cfg.goals));
$('minUp').addEventListener('click', () => sendCfg(cfg.size, cfg.min + 1, cfg.goals));
$('goalDn').addEventListener('click', () => sendCfg(cfg.size, cfg.min, cfg.goals - 1));
$('goalUp').addEventListener('click', () => sendCfg(cfg.size, cfg.min, cfg.goals + 1));
for (const [bit, name, sub] of RULES) {
  const b = document.createElement('button'), s = document.createElement('span'), sm = document.createElement('small');
  b.className = 'rule'; b.setAttribute('role', 'switch');
  s.textContent = name; sm.textContent = sub; s.append(sm); b.append(s, document.createElement('b'));
  b.addEventListener('click', () => socket.emit('rule', [bit, ruleOn(bit) ? 0 : 1]));
  $('pRules').append(b);
}
document.querySelectorAll('.mode').forEach((b, i) => b.addEventListener('click', () => socket.emit('mode', i)));

/* Mevki modu: takim ve mevki tek dokunusla secilir */
const keeperOf = t => { for (const m of roster.values()) if (m.team === t && m.gk && m.char !== KEEPER) return m; return null; };
function renderDuo(t, count) {
  const box = $('d' + t), [f, g] = box.children, k = keeperOf(t), self = roster.get(myId), mine = self && self.team === t;
  box.hidden = cfg.mode !== 1;
  f.setAttribute('aria-checked', String(!!mine && !self.gk)); g.setAttribute('aria-checked', String(!!mine && self.gk));
  f.disabled = !mine && count >= 5; g.disabled = (!!k && k !== self) || (!mine && count >= 5);
}
for (const t of [0, 1]) [...$('d' + t).children].forEach((b, pos) => b.addEventListener('click', () => {
  const setPos = () => socket.emit('pos', pos, ok => {
    if (!ok) return toast('Bu mevki şu an seçilemiyor', 2200, true);
    if (joined) joined = [joined[0], t, joined[2], joined[3], joined[4], pos];
  });
  if (myTeam === t) setPos();
  else socket.emit('t', t, ok => (ok ? setPos() : toast('Şu an o takıma geçemezsin', 2200, true)));
}));
// Giris ekrani: girilen oda mevki modundaysa mevki de sorulur
var poll = null, pos = 0;                            // var: ilk setPick() bundan once calisir
function menuPos() {
  const box = $('mPos'), on = !!poll && poll[3] === 1 && pick < 2, taken = on && poll[4 + pick] === 1;
  box.hidden = !on;
  if (!on || taken) pos = 0;
  [...box.children].forEach((b, i) => b.setAttribute('aria-checked', String(i === pos)));
  box.children[1].disabled = !!taken;
}
[...$('mPos').children].forEach((b, i) => b.addEventListener('click', () => { pos = i; menuPos(); }));

/* Bot yonetimi penceresi */
function openBots(v) { $('botWin').hidden = !v; if (v) { if (inGame) releaseAll(); renderBots(); } }
function botState(t) {                               // takimda su an bot var mi (giriste: secim)
  if (!inGame) return wantBots[t] === 1;
  for (const m of roster.values()) if (m.char === KEEPER && m.team === t) return true;
  return false;
}
function renderBots() {
  if ($('botWin').hidden) return;
  const can = !inGame || cfg.owner === myId, set = inGame ? cfg.bot : wantBots, own = roster.get(cfg.owner);
  for (const t of [0, 1]) {
    const b = $('bw' + t), on = botState(t), k = inGame && keeperOf(t);
    b.disabled = !can || !!k; b.classList.toggle('on', on);
    b.children[0].textContent = (t ? 'Mavi' : 'Kırmızı') + ' Takıma Bot Kaleci ' + (on ? 'Çıkar' : 'Ekle');
    b.children[1].textContent = k ? 'Kalede ' + k.name + ' var' : on ? (inGame ? 'Sahada' : 'Eklenecek') : set[t] < 0 ? 'Şu an yok (otomatik)' : 'Yok';
  }
  $('bwAuto').setAttribute('aria-pressed', String(set[0] < 0 && set[1] < 0));
  $('bwAuto').disabled = $('bwClear').disabled = !can;
  $('bwNote').textContent = !can ? 'Botları oda sahibi yönetir' + (own ? ': ' + own.name : '') + '.'
    : inGame ? 'Değişiklik anında sahaya yansır.' : 'Seçimin, yeni bir oda açtığında uygulanır.';
}
function manageBots(d) {
  if (inGame) return socket.emit('manageBots', d);
  wantTouched = true;
  if (d.clear) wantBots = [0, 0];
  else if (d.auto) wantBots = [-1, -1];
  else { wantBots = wantBots.map(v => Math.max(0, v)); wantBots[d.team] = d.on ? 1 : 0; }
  renderBots();
}
for (const t of [0, 1]) $('bw' + t).addEventListener('click', () => manageBots({ team: t, on: !botState(t) }));
$('bwAuto').addEventListener('click', () => manageBots({ auto: true }));
$('bwClear').addEventListener('click', () => manageBots({ clear: true }));
$('bwX').addEventListener('click', () => openBots(false));
$('botWin').addEventListener('click', e => { if (e.target === $('botWin')) openBots(false); });
for (const id of ['bBots', 'lBots', 'mBots']) $(id).addEventListener('click', () => openBots(true));
// Nasil oynanir penceresi
function openGuide(v) {
  $('guide').hidden = !v;
  if (document.activeElement) document.activeElement.blur();   // Bosluk tusu (sut) butona yeniden basmasin
  if (!v) return;
  if (inGame) releaseAll();
  $('guide').querySelector('.gbody').scrollTop = 0;
}
for (const id of ['mGuide', 'lGuide', 'bGuide']) $(id).addEventListener('click', () => openGuide(true));
$('gX').addEventListener('click', () => openGuide(false));
$('guide').addEventListener('click', e => { if (e.target === $('guide')) openGuide(false); });
addEventListener('keydown', e => { if (e.key === 'Escape') { openGuide(false); openBots(false); } });
$('bRules').addEventListener('click', () => { setTab(2); openLobby(true); });
let sureT = 0;
$('lStart').addEventListener('click', () => {
  if (!inMatch) return socket.emit('g');
  if (Date.now() - sureT < 3000) { sureT = 0; return socket.emit('x'); }
  sureT = Date.now(); $('lStart').textContent = 'Emin misin?';
  setTimeout(renderLobby, 3000);
});
$('lClose').addEventListener('click', () => openLobby(false));
$('lLeave').addEventListener('click', () => { joined = null; socket.emit('l'); showMenu(); pollRoom(); });

let wl = null;
async function wake() { try { if (inGame && navigator.wakeLock) wl = await navigator.wakeLock.request('screen'); } catch (_) {} }
async function goFull() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  try {
    const el = document.documentElement, f = el.requestFullscreen || el.webkitRequestFullscreen;
    if (f && !document.fullscreenElement) await f.call(el);
    await screen.orientation.lock('landscape');      // Android; iPhone desteklemez
  } catch (_) {}
}

$('card').addEventListener('submit', e => {
  e.preventDefault();
  document.activeElement && document.activeElement.blur();
  if (!socket.connected) { $('err').textContent = 'Sunucu uyanıyor, birkaç saniye sonra tekrar dene.'; return; }
  $('err').textContent = '';
  const name = $('fName').value.trim();
  store.set('hs_name', name);
  audioOn(); goFull();
  doJoin([name, pick, $('fRoom').value, charId, SESSION, pos], false);
  setTimeout(wake, 800);
});

function showMenu() {
  openLobby(false); inMatch = false; $('toast').classList.remove('show');
  inGame = false; releaseAll(); hideBig(); lastSent = '';
  roster.clear(); parts.length = 0;
  body.classList.add('in-menu');
  resize();
}
$('bMenu').addEventListener('click', () => openLobby(!lobbyOpen));
$('bMute').addEventListener('click', () => { muted = !muted; $('bMute').textContent = muted ? '🔇' : '🔊'; audioOn(); });
$('bShare').addEventListener('click', async () => {
  const code = (joined && joined[2] || 'SAHA1').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'SAHA1';
  const url = location.origin + '/?oda=' + code;
  try {
    if (navigator.share) await navigator.share({ title: 'Halı Saha', text: 'Maça gel!', url });
    else { await navigator.clipboard.writeText(url); toast('Bağlantı kopyalandı'); }
  } catch (e) { if (e.name !== 'AbortError') toast(url, 6000); }
});
// iOS sesi ancak dokunusla acar; geri donuslerde tekrar dene
addEventListener('pointerdown', () => { if (ac && ac.state !== 'running') ac.resume(); });

want3 = store.get('hs_gfx') !== '2d';
set3D(want3, false);                                 // Three.js inene kadar 2.5D cizilir
// render3d.js ve Three.js "defer" ile iner; hazir olunca 3D acilir
addEventListener('load', () => { if (want3 && !r3) set3D(true, false); });
requestAnimationFrame(frame);
})();
