// SPDX-License-Identifier: GPL-3.0-only
// Room dua pemain tanpa jaringan: sambungan tiruan dengan jeda, dua jam yang berbeda, dan misi tiruan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, COUNTDOWN_MS, PROTOCOL } from '../src/net/room.js';
import { CODE_LEN, makeRoomCode, parseRoomCode, roomLink } from '../src/net/code.js';
import { applyMatchSettings, cleanName, pickMatchSettings } from '../src/net/matchSettings.js';
import { decide, outcomeText } from '../src/net/result.js';

/** Waktu dan jaringan tiruan: pesan sampai berurutan setelah delay ms, lewat JSON seperti aslinya. */
class World {
  constructor(delay = 40) { this.now = 1000; this.delay = delay; this.queue = []; this.rooms = []; }
  room(opts, skew) {
    const r = new Room({ settings: SETTINGS, ...opts, clock: () => this.now + skew });
    this.rooms.push(r);
    return r;
  }
  connect(guest, host) {
    const ends = [0, 1].map(() => ({ congested: false, onmessage: null, onclose: null }));
    let open = true;
    ends.forEach((e, i) => {
      const other = ends[1 - i];
      e.send = (m) => { if (open) { const s = JSON.stringify(m); this.queue.push([this.now + this.delay, () => { if (open || e.flushing) other.onmessage?.(JSON.parse(s)); }]); } };
      e.close = () => { e.flushing = true; this.queue.push([this.now + this.delay, () => { if (open) { open = false; ends.forEach((x) => x.onclose?.()); } }]); };
    });
    host.attach(ends[1]);
    guest.attach(ends[0]);
    return { cut: () => { open = false; ends.forEach((x) => x.onclose?.()); }, mute: (on) => { open = !on; } };
  }
  run(ms, views = () => null) {
    for (const end = this.now + ms; this.now < end;) {
      this.now += 10;
      const due = this.queue.filter(([t]) => t <= this.now);
      this.queue = this.queue.filter(([t]) => t > this.now);
      for (const [, fn] of due) fn();
      for (const r of this.rooms) r.tick(views(r));
    }
  }
}

const SETTINGS = { capacity: 6, windE: 0, orderPreset: 'balanced', useWinch: true, rcExpo: 70, fovDeg: 95 };

/** Misi tiruan: hanya yang dibaca room. */
class FakeMission {
  constructor() {
    this.s = { timeS: 0, score: 0, lastScoreTimeS: 0, trips: 0, ordersCompleted: 0, ordersTotal: 6, disqualified: false, finished: false, dronesLeft: 3 };
    this.fieldPayloads = [];
    this.dropped = [];
    this.activeDrone = 0;
    this.winch = null;
  }
  summary() { return { ...this.s }; }
  score(n, t = this.s.timeS) { this.s.score += n; this.s.lastScoreTimeS = t; }
  complete() { this.score(2); this.s.ordersCompleted = 6; }
}
const X = [0, 0, -1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];

/** Dua pemain di lobby yang sama; jam mereka berbeda jauh. */
function lobby(delay) {
  const w = new World(delay), log = [];
  const host = w.room({ role: 'host', name: 'Ayu', token: 'h' }, 0), guest = w.room({ role: 'guest', name: 'Budi', token: 'g' }, 777_000);
  const wire = w.connect(guest, host);
  const m = [null, null];
  for (const r of [host, guest]) for (const e of ['start', 'stop', 'outcome', 'abort', 'closed']) r.on(e, () => { log.push([r.role, e, w.now]); if (e === 'start') m[r.me] = new FakeMission(); });
  w.run(500);
  const step = (ms) => w.run(ms, (r) => { const q = m[r.me]; if (!q) return null; if (r.phase === 'playing' && !q.s.finished) q.s.timeS += 0.01; return { mission: q, x: X, armed: true }; });
  return { w, host, guest, wire, log, m, step };
}
function playing(delay) {
  const g = lobby(delay);
  g.host.setReady(true);
  g.guest.setReady(true);
  g.step(COUNTDOWN_MS + 300);
  assert.equal(g.host.phase, 'playing');
  assert.equal(g.guest.phase, 'playing');
  return g;
}

test('kode room: bentuk, kode yang diketik bebas, dan link', () => {
  const codes = new Set(Array.from({ length: 500 }, () => makeRoomCode()));
  assert.equal(codes.size, 500);
  for (const c of codes) { assert.equal(c.length, CODE_LEN); assert.equal(parseRoomCode(c), c); assert.doesNotMatch(c, /[ILO01]/); }
  assert.equal(parseRoomCode(' k7m-2xp '), 'K7M2XP');
  const link = roomLink('K7M2XP', 'https://contoh.test/web/index.html?room=LAMA22&x=1#a');
  assert.equal(link, 'https://contoh.test/web/index.html?room=K7M2XP');
  assert.equal(parseRoomCode(link), 'K7M2XP');
  for (const bad of ['', null, 'K7M2X', 'K7M2XPQ', 'K7M2X0', '<b>abc']) assert.equal(parseRoomCode(bad), null);
});

test('setelan pertandingan ikut pembuat room, setelan pilot tetap milik sendiri, nilai aneh ditolak', () => {
  assert.deepEqual(Object.keys(pickMatchSettings(SETTINGS)), ['capacity', 'windE', 'orderPreset', 'useWinch']);
  const got = applyMatchSettings(SETTINGS, { capacity: 4, windE: null, orderPreset: '"><img>', useWinch: 'ya', rcExpo: 1, asing: 5 });
  assert.deepEqual(got, { ...SETTINGS, capacity: 4 });
  assert.equal(cleanName('  <b>Ayu\u0000</b>  Lestari yang panjang sekali '), 'bAyu/b Lestari y');
  assert.equal(cleanName('   '), 'Pemain');
});

test('gabung, siap berdua, lalu mulai pada saat yang sama walau jam laptop berbeda', () => {
  const { w, host, guest, log, step } = lobby();
  assert.equal(host.phase, 'lobby');
  assert.equal(guest.phase, 'lobby');
  assert.deepEqual(guest.players.map((p) => p.name), ['Ayu', 'Budi']);
  assert.deepEqual(host.players.map((p) => p.name), ['Ayu', 'Budi']);
  assert.ok(Math.abs(guest.clockOffset + 777_000) <= 10, `selisih jam ${guest.clockOffset}`);
  assert.ok(guest.pingMs >= 80 && guest.pingMs <= 100);
  host.setReady(true);
  step(200);
  assert.equal(host.phase, 'lobby', 'belum mulai sebelum keduanya siap');
  assert.equal(guest.players[0].ready, true);
  guest.setReady(true);
  step(1000);
  assert.ok(Math.abs(host.countdownMs - guest.countdownMs) <= 10);
  step(COUNTDOWN_MS);
  const starts = log.filter((e) => e[1] === 'start');
  assert.equal(starts.length, 2);
  assert.ok(Math.abs(starts[0][2] - starts[1][2]) <= 20, `beda mulai ${starts[0][2] - starts[1][2]} ms`);
  assert.equal(w.rooms.length, 2);
});

test('pembuat room mengubah setelan: tamu ikut, dan siap yang lama tidak berlaku', () => {
  const { host, guest, step } = lobby();
  assert.equal(guest.setSettings({ ...SETTINGS, capacity: 1 }), false);
  guest.setReady(true); // masih di jalan saat setelan diganti
  host.setSettings({ ...SETTINGS, capacity: 3, rcExpo: 10 });
  host.setReady(true);
  step(500);
  assert.equal(host.phase, 'lobby');
  assert.equal(guest.settings.capacity, 3);
  assert.equal(guest.settings.rcExpo, 70);
  guest.setReady(true);
  step(200);
  assert.equal(host.phase, 'countdown');
  assert.equal(host.setSettings(SETTINGS), false, 'terkunci selama ronde');
});

test('orang ketiga ditolak, versi berbeda ditolak', () => {
  const { w, host, guest } = lobby();
  const third = w.room({ role: 'guest', name: 'Citra', token: 'c' }, 5);
  w.connect(third, host);
  w.run(300);
  assert.equal(third.phase, 'closed');
  assert.equal(third.closedReason, 'full');
  assert.equal(guest.phase, 'lobby');
  const h2 = w.room({ role: 'host', name: 'A', token: 'x' }, 0), sent = [];
  const link = { send(m) { sent.push(m); }, close() { sent.push('tutup'); } };
  h2.attach(link);
  link.onmessage({ type: 'hello', v: PROTOCOL + 1, name: 'lama', token: 'q' });
  assert.deepEqual(sent, [{ type: 'reject', reason: 'version' }, 'tutup']);
  assert.equal(h2.phase, 'waiting');
});

test('semua counter terpenuhi mengakhiri ronde kedua pemain; hasilnya sama di kedua laptop, lalu main lagi', () => {
  const { host, guest, m, step, log } = playing();
  step(1000);
  m[1].score(5);
  step(500);
  assert.equal(host.statuses[1].score, 5, 'skor teman terlihat selama main');
  m[0].complete();
  step(300);
  assert.equal(host.phase, 'ended');
  assert.equal(guest.phase, 'ended');
  assert.deepEqual(host.outcome, guest.outcome);
  assert.equal(host.outcome.winner, 1, 'skor tertinggi menang, bukan yang selesai duluan');
  assert.deepEqual(host.outcome.score, [2, 5]);
  assert.equal(log.filter((e) => e[1] === 'outcome').length, 2);
  host.setReady(true);
  guest.setReady(true);
  step(COUNTDOWN_MS + 300);
  assert.equal(host.round, 2);
  assert.equal(guest.phase, 'playing');
  assert.equal(guest.outcome, null);
  assert.deepEqual(guest.statuses.map((s) => s.score), [0, 0]);
});

test('waktu habis mengakhiri ronde', () => {
  const { host, guest, m, step } = playing();
  m[1].score(1);
  m[1].s.timeS = 900;
  m[1].s.finished = true;
  step(300);
  assert.equal(host.outcome.winner, 1);
  assert.deepEqual(host.outcome, guest.outcome);
});

test('semua drone hilang: lawan tetap lanjut, ronde selesai saat keduanya tidak bisa lanjut', () => {
  const { host, guest, m, step } = playing();
  m[0].score(4);
  Object.assign(m[0].s, { finished: true, dronesLeft: 0 });
  step(8000);
  assert.equal(guest.phase, 'playing');
  assert.equal(host.phase, 'playing');
  // payload terakhir yang masih bergerak tetap ditunggu
  const last = { resting: false, external: true };
  m[1].dropped.push(last);
  Object.assign(m[1].s, { finished: true, dronesLeft: 0 });
  step(1000);
  assert.equal(guest.phase, 'playing');
  m[1].score(6);
  last.resting = true;
  step(300);
  assert.deepEqual(guest.outcome.score, [4, 6]);
  assert.equal(guest.outcome.winner, 1);
  assert.deepEqual(host.outcome, guest.outcome);
});

test('sambungan putus di tengah ronde: keduanya lanjut, lalu tersambung lagi di ronde yang sama', () => {
  const { w, host, guest, wire, m, step } = playing();
  wire.cut();
  step(3000);
  assert.equal(host.phase, 'playing');
  assert.equal(host.friendConnected, false);
  assert.equal(host.canReady, false);
  const spy = w.room({ role: 'guest', name: 'Citra', token: 'c' }, 5);
  w.connect(spy, host);
  step(200);
  assert.equal(spy.closedReason, 'full', 'tempat teman yang putus tetap dijaga');
  m[0].complete(); // selesai saat putus: hasil menunggu teman
  step(500);
  assert.equal(host.phase, 'ended');
  assert.equal(host.outcome, null);
  const endedAt = m[0].s.lastScoreTimeS;
  m[1].s.timeS = endedAt + 5;
  m[1].score(9); // poin setelah ronde selesai tidak dihitung
  step(200);
  w.connect(guest, host);
  step(300);
  assert.equal(guest.phase, 'ended');
  assert.deepEqual(host.outcome, guest.outcome);
  assert.deepEqual(host.outcome.score, [2, 0]);
  assert.equal(host.canReady, true);
});

test('teman memuat ulang halaman: ronde batal dan kembali ke lobby', () => {
  const { w, host, wire, log, step } = playing();
  wire.cut();
  const again = w.room({ role: 'guest', name: 'Budi', token: 'g' }, 12);
  w.connect(again, host);
  step(300);
  assert.equal(host.phase, 'lobby');
  assert.equal(again.phase, 'lobby');
  assert.ok(log.some((e) => e[0] === 'host' && e[1] === 'abort'));
  host.setReady(true);
  again.setReady(true);
  step(COUNTDOWN_MS + 300);
  assert.equal(again.phase, 'playing');
});

test('sambungan yang baru terbuka tidak dianggap mati sebelum pesan pertama datang', () => {
  const w = new World(400), host = w.room({ role: 'host', name: 'Ayu', token: 'h' }, 0), guest = w.room({ role: 'guest', name: 'Budi', token: 'g' }, 777_000);
  assert.equal(guest.silentMs, 0);
  w.connect(guest, host);
  w.run(300);
  assert.equal(guest.phase, 'connecting');
  assert.ok(guest.silentMs <= 300, `diam ${guest.silentMs} ms`);
  w.run(900);
  assert.equal(guest.phase, 'lobby');
  assert.ok(host.silentMs < 1500 && guest.silentMs < 1500);
});

test('diam lebih dari 5 detik ditandai terputus, lalu pulih sendiri', () => {
  const { host, guest, wire, step } = playing();
  wire.mute(true);
  step(5500);
  assert.equal(host.friendConnected, false);
  wire.mute(false);
  step(1500);
  assert.equal(host.friendConnected, true);
  assert.equal(guest.friendConnected, true);
});

test('keluar dengan sengaja', () => {
  const a = playing();
  a.guest.leave();
  a.step(300);
  assert.equal(a.host.outcome.winner, 0);
  assert.equal(a.host.outcome.reason, 'left');
  const c = a.w.room({ role: 'guest', name: 'Citra', token: 'c' }, 9);
  a.w.connect(c, a.host);
  a.step(300);
  assert.equal(c.phase, 'lobby', 'tempatnya bisa diisi orang lain');
  const b = lobby();
  b.host.leave();
  b.step(300);
  assert.equal(b.guest.phase, 'closed');
  assert.equal(b.guest.closedReason, 'host_left');
});

test('pesan rusak dari luar tidak merusak room', () => {
  const { host, guest, step, m } = playing();
  for (const bad of [null, 5, 'x', {}, { type: 5 }, { type: 'constructor' }, { type: 'ping' }, { type: 'pong', t: 'a' }, { type: 'snap', round: 1 },
    { type: 'snap', round: 1, s: { n: 1e6, k: 0, p: [1, 2, null], q: [1, 0, 0, 0], ts: 1, i: [] } }, { type: 'snap', round: 1, ack: 'x', s: null }, { type: 'welcome', name: 'palsu' }, { type: 'reject' }, { type: 'settings', settings: { capacity: 1 }, rev: 9 }]) {
    host.link.onmessage(bad);
  }
  assert.equal(host.phase, 'playing');
  assert.equal(host.settings.capacity, 6);
  assert.equal(host.players[0].name, 'Ayu');
  m[1].score(1);
  step(300);
  assert.equal(host.statuses[1].score, 1);
  assert.equal(guest.phase, 'playing');
});

test('penentuan pemenang [booklet 3.3.2, 3.4]', () => {
  const f = (o = {}) => ({ rows: [], completed: null, dq: null, lost: null, ...o }), D = 900_000;
  const win = (a, b) => { const r = decide([f(a), f(b)], D); return [r.winner, r.reason]; };
  assert.deepEqual(win({ rows: [[1000, 3]] }, { rows: [[900, 2]] }), [0, 'score']);
  assert.deepEqual(win({ rows: [[5000, 1], [9000, 3]] }, { rows: [[8000, 3]] }), [1, 'time']);
  assert.deepEqual(win({}, {}), [null, 'draw']);
  assert.deepEqual(win({ rows: [[1000, 9]], dq: 2000 }, { rows: [[900, 2]] }), [1, 'dq']);
  assert.deepEqual(win({ rows: [[1000, 9]], dq: 2000 }, { rows: [[900, 2]], completed: 900 }), [1, 'score']);
  assert.deepEqual(win({ rows: [[1000, 9]], dq: 2000 }, { rows: [[900, 2]], dq: 100 }), [0, 'score']);
});

test('kalimat hasil menyebut orang yang benar', () => {
  const o = { winner: 1, score: [3, 5], last: [9000, 7500], dq: [false, false] }, n = ['Ayu', 'Budi'];
  assert.equal(outcomeText({ ...o, reason: 'score' }, n, 0), 'Selisih 2 poin.');
  assert.equal(outcomeText({ ...o, reason: 'time' }, n, 0), 'Skor sama. Budi mencetak poin terakhirnya 1,5 detik lebih cepat.');
  assert.match(outcomeText({ ...o, reason: 'dq' }, n, 1), /^Ayu didiskualifikasi/);
  assert.equal(outcomeText({ ...o, reason: 'left' }, n, 1), 'Ayu keluar dari room.');
  assert.match(outcomeText({ ...o, winner: null, reason: 'draw' }, n, 0), /sama/);
});
