// SPDX-License-Identifier: GPL-3.0-only
// Satu room untuk dua pemain: pembuat room (host, arena kiri) dan tamu (guest, arena kanan) [booklet 3.3.2, 3.3.6.8].
// Tanpa DOM dan tanpa jaringan: sambungan berupa objek link { send(obj), close(), congested, onmessage, onclose }
// yang mengirim objek JSON secara berurutan dan tidak hilang (lihat peer.js). Bila ada, sendFast(obj) dipakai untuk
// potret arena: boleh hilang, tetapi tidak pernah menahan pesan berikutnya.
//
// Alur: waiting (host menunggu) / connecting (tamu) -> lobby -> countdown -> playing -> ended -> countdown ...
//       closed = tidak bisa dipakai lagi; sebabnya di closedReason: full, version, replaced, host_left, left.
// Fisika dan skor dihitung di laptop masing-masing; room hanya menyamakan waktu mulai, setelan, dan hasil.
import { SnapshotEncoder, RemoteView } from './snapshot.js';
import { ScoreLog, cleanFinal, cleanStatus, decide, isOut } from './result.js';
import { applyMatchSettings, cleanName, pickMatchSettings } from './matchSettings.js';

export const PROTOCOL = 3; // naikkan bila bentuk pesan atau fisika berubah sehingga versi lama tidak cocok lagi
export const COUNTDOWN_MS = 3500;
const SNAP_MS = 12, IDLE_MS = 250, STATUS_MS = 200, PING_MS = 1000, STALE_MS = 5000;
const SETTLE_MS = 5000; // paling lama menunggu payload yang masih bergerak setelah semua drone hilang

const inRound = (phase) => phase === 'countdown' || phase === 'playing';
class BadMessage extends Error {}
const num = (v) => { if (!Number.isFinite(v)) throw new BadMessage('bukan bilangan'); return v; };

export class Room {
  /**
   * settings: setelan lengkap pemain ini. token: pengenal acak pemain, supaya tamu yang putus bisa masuk lagi.
   * clock: jam ms yang selalu maju. durationMs: lama misi.
   */
  constructor({ role, name, settings, token, clock = () => performance.now(), durationMs = 900_000 }) {
    this.role = role;
    this.me = role === 'host' ? 0 : 1; // 0 = arena kiri, 1 = arena kanan
    this.friend = 1 - this.me;
    this.clock = clock;
    this.token = token;
    this.durationMs = durationMs;
    this.settings = { ...settings };
    this.players = [0, 1].map((i) => ({ name: i === this.me ? cleanName(name) : '', ready: false, connected: i === this.me }));
    this.phase = role === 'host' ? 'waiting' : 'connecting';
    this.closedReason = null;
    this.link = null;
    this.friendToken = null;
    this.rev = 0; // nomor setelan: "siap" untuk setelan lama tidak berlaku
    this.round = 0;
    this.startAt = 0; // jam host
    this.pings = [];
    this.lastPing = this.lastRecv = -Infinity;
    this.listeners = {};
    this.resetRound();
  }

  /**
   * change  : ada yang berubah (pemain, siap, sambungan, setelan)
   * start   : ronde dimulai; buat MissionEngine baru dari room.settings
   * stop    : ronde selesai; hentikan simulasi
   * outcome : pemenang sudah diketahui (room.outcome)
   * abort   : ronde batal tanpa hasil
   * closed  : room tidak bisa dipakai lagi (room.closedReason)
   */
  on(type, fn) { (this.listeners[type] ??= []).push(fn); return this; }
  emit(type) { for (const fn of this.listeners[type] ?? []) fn(this); }

  resetRound() {
    this.log = new ScoreLog();
    this.encoder = null;
    this.view = null;
    this.remote = new RemoteView();
    this.remoteStatus = cleanStatus(null);
    this.finals = [null, null];
    this.outcome = null;
    this.outSince = null;
    this.lastSnap = this.lastStatus = -Infinity;
    this.statusKey = '';
  }

  send(msg) { this.link?.send(msg); }

  // ---- Jam bersama ----
  /** Jam host dikurangi jam sendiri, dari ping tercepat. */
  get clockOffset() { return this.me === 0 ? 0 : this.pings.reduce((a, b) => (b.rtt < a.rtt ? b : a), { rtt: Infinity, offset: 0 }).offset; }
  get pingMs() { return this.pings.length ? Math.round(Math.min(...this.pings.slice(-3).map((p) => p.rtt))) : null; }
  /** Sisa hitungan mundur (ms). */
  get countdownMs() { return this.phase === 'countdown' ? Math.max(0, this.startAt - (this.clock() + this.clockOffset)) : 0; }
  get friendConnected() { return this.players[this.friend].connected; }

  ping() { this.lastPing = this.clock(); this.send({ type: 'ping', t: this.lastPing }); }

  // ---- Sambungan ----
  /** Host: ada yang mencoba masuk. Tamu: tersambung ke host. */
  attach(link) {
    link.onmessage = (m) => this.receive(link, m);
    link.onclose = () => this.lost(link);
    if (this.phase === 'closed') { link.close(); return; }
    if (this.role === 'guest') {
      const old = this.link;
      this.link = link;
      this.lastRecv = this.clock(); // sambungan baru belum mengirim apa-apa, bukan berarti mati
      if (old && old !== link) old.close();
      this.send({ type: 'hello', v: PROTOCOL, name: this.players[this.me].name, token: this.token, round: inRound(this.phase) || this.phase === 'ended' ? this.round : 0 });
    }
  }

  lost(link) {
    if (link !== this.link) return;
    this.link = null;
    const f = this.players[this.friend];
    f.connected = f.ready = false;
    this.players[this.me].ready = false;
    if (this.role === 'host' && this.phase === 'lobby') { this.friendToken = null; this.phase = 'waiting'; }
    this.emit('change');
  }

  receive(link, m) {
    try {
      if (typeof m?.type !== 'string' || this.phase === 'closed') return;
      if (link !== this.link) {
        if (this.role === 'host' && m.type === 'hello') this.onHello(link, m);
        return;
      }
      this.lastRecv = this.clock();
      const f = this.players[this.friend];
      if (!f.connected && f.name) { f.connected = true; this.emit('change'); }
      this[HANDLERS[m.type]]?.(m);
    } catch (e) {
      if (!(e instanceof BadMessage)) throw e; // pesan rusak dari luar diabaikan
    }
  }

  reject(link, reason) { link.send({ type: 'reject', reason }); link.close(); }

  onHello(link, m) {
    if (m.v !== PROTOCOL) return this.reject(link, 'version');
    const token = String(m.token ?? '').slice(0, 64), same = token !== '' && token === this.friendToken, f = this.players[1];
    if (this.friendToken && !same && (f.connected || inRound(this.phase))) return this.reject(link, 'full');
    const old = this.link;
    this.link = link;
    if (old && old !== link) this.reject(old, 'replaced'); // tab kedua dengan pengenal sama menggantikan yang pertama
    this.friendToken = token;
    this.lastRecv = this.clock();
    Object.assign(f, { name: cleanName(m.name), ready: false, connected: true });
    this.players[0].ready = false;
    // tamu yang memuat ulang halaman kehilangan misinya: ronde batal, bukan kalah
    const resume = same && this.round > 0 && m.round === this.round;
    if (inRound(this.phase) && !resume) this.abort();
    if (this.phase === 'waiting' || (this.phase === 'ended' && !resume)) this.phase = 'lobby';
    this.send({ type: 'welcome', name: this.players[0].name, settings: pickMatchSettings(this.settings), rev: this.rev, round: this.round, phase: this.phase });
    if (resume) this.resume();
    this.emit('change');
  }

  onWelcome(m) {
    if (this.role !== 'guest') return;
    Object.assign(this.players[0], { name: cleanName(m.name), connected: true, ready: false });
    this.settings = applyMatchSettings(this.settings, m.settings);
    this.rev = num(m.rev);
    this.pings = [];
    for (let i = 0; i < 5; i++) this.ping();
    if (this.phase === 'connecting') this.phase = 'lobby';
    else if (inRound(this.phase) && (m.round !== this.round || !['countdown', 'playing', 'ended'].includes(m.phase))) this.abort();
    else this.resume();
    this.emit('change');
  }

  /** Setelah tersambung lagi di ronde yang sama: kirim ulang keadaan lengkap dan hasil. */
  resume() {
    this.encoder?.reset();
    if (this.finals[this.me]) this.send({ type: 'final', round: this.round, final: this.finals[this.me] });
  }

  onReject(m) { if (this.role === 'guest') this.close(['version', 'replaced'].includes(m.reason) ? m.reason : 'full'); }

  onPing(m) { this.send({ type: 'pong', t: num(m.t), h: this.clock() }); }
  onPong(m) {
    const now = this.clock(), rtt = now - num(m.t);
    if (rtt < 0) return;
    this.pings.push({ rtt, offset: num(m.h) - (m.t + rtt / 2) });
    if (this.pings.length > 10) this.pings.shift();
  }

  // ---- Lobby ----
  get canReady() { return this.friendConnected && (this.phase === 'lobby' || this.phase === 'ended'); }

  setReady(on) {
    if (!this.canReady) return false;
    this.players[this.me].ready = on;
    this.send({ type: 'ready', on, rev: this.rev });
    this.maybeStart();
    this.emit('change');
    return true;
  }

  onReady(m) {
    if (m.rev !== this.rev || inRound(this.phase)) return;
    this.players[this.friend].ready = m.on === true;
    this.maybeStart();
    this.emit('change');
  }

  /** Hanya pembuat room, dan tidak di tengah ronde. Kedua pemain harus menekan Siap lagi. */
  setSettings(settings) {
    if (this.role !== 'host' || inRound(this.phase) || this.phase === 'closed') return false;
    this.settings = { ...settings };
    this.rev++;
    for (const p of this.players) p.ready = false;
    this.send({ type: 'settings', settings: pickMatchSettings(this.settings), rev: this.rev });
    this.emit('change');
    return true;
  }

  onSettings(m) {
    if (this.role !== 'guest') return;
    this.settings = applyMatchSettings(this.settings, m.settings);
    this.rev = num(m.rev);
    for (const p of this.players) p.ready = false;
    this.emit('change');
  }

  // ---- Ronde ----
  maybeStart() {
    if (this.role !== 'host' || !this.canReady || !this.players.every((p) => p.ready)) return;
    const round = this.round + 1, at = this.clock() + COUNTDOWN_MS;
    this.send({ type: 'start', round, at });
    this.beginCountdown(round, at);
  }

  onStart(m) {
    if (this.role !== 'guest' || inRound(this.phase)) return;
    this.beginCountdown(num(m.round), num(m.at));
    this.emit('change');
  }

  beginCountdown(round, at) {
    this.resetRound();
    this.round = round;
    this.startAt = at;
    for (const p of this.players) p.ready = false;
    this.phase = 'countdown';
  }

  /** Lama tidak ada kabar dari teman (ms); 0 bila tidak ada sambungan. */
  get silentMs() { return this.link ? this.clock() - this.lastRecv : 0; }

  /**
   * Panggil tiap frame. view: { mission, x, armed, at } selama ronde berjalan; at = jam frame (ms) yang diwakili x.
   * Boleh kosong (memakai yang terakhir), misalnya dari pewaktu saat tab tersembunyi.
   */
  tick(view = null) {
    if (this.phase === 'closed') return;
    const now = this.clock(), f = this.players[this.friend];
    if (this.link) {
      if (now - this.lastPing >= PING_MS && f.name) this.ping();
      if (f.connected && now - this.lastRecv > STALE_MS) { f.connected = f.ready = false; this.emit('change'); }
    }
    if (this.phase === 'countdown') {
      if (this.countdownMs > 0) return;
      this.phase = 'playing';
      this.emit('start');
      this.emit('change');
      return; // view masih milik ronde lama
    }
    if (this.phase !== 'playing') return;
    if (view) { this.view = view; this.viewAt = now; }
    if (!this.view) return;
    const { mission, x, armed } = this.view;
    if (this.checkEnd(now)) return;
    if (!view && now - this.viewAt < IDLE_MS) return; // gambar masih jalan: potret dikirim oleh frame, dengan jam yang tepat
    if (this.link && !this.link.congested && now - this.lastSnap >= SNAP_MS) {
      this.lastSnap = now;
      if (this.encoder?.mission !== mission) this.encoder = new SnapshotEncoder(mission);
      const snap = { type: 'snap', round: this.round, ack: this.remote.seq, s: this.encoder.encode(x, armed, view?.at ?? now) };
      // skor dikirim saat berubah dan diulang berkala, karena potret boleh hilang
      const { t, ...rest } = this.log.status, out = this.settledOut(now), key = JSON.stringify([rest, out]);
      if (key !== this.statusKey || now - this.lastStatus >= STATUS_MS) {
        snap.m = { t, ...rest, out };
        this.statusKey = key;
        this.lastStatus = now;
      }
      if (this.link.sendFast) this.link.sendFast(snap);
      else this.link.send(snap);
    }
  }

  /** Semua drone hilang atau diskualifikasi, dan payload terakhir sudah berhenti. */
  settledOut(now) {
    if (!isOut(this.log.status)) { this.outSince = null; return false; }
    this.outSince ??= now;
    return this.log.status.dq !== null || now - this.outSince > SETTLE_MS || this.view.mission.dropped.every((p) => p.resting);
  }

  checkEnd(now) {
    const s = this.log.update(this.view.mission); // bisa dipanggil di antara dua frame: poin terakhir jangan sampai tertinggal
    if (s.completed === null && !s.timeout && !(this.remoteStatus.out && this.settledOut(now))) return false;
    this.endRound();
    return true;
  }

  onSnap(m) {
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;
    if (m.round !== this.round) return;
    this.encoder?.ack(m.ack);
    if (!this.remote.push(m.s, this.clock())) return;
    if (m.m) this.remoteStatus = { ...cleanStatus(m.m), out: m.m.out === true };
    if (this.phase === 'playing' && this.view) this.checkEnd(this.clock());
  }

  /** Skor kedua pemain untuk layar. */
  get statuses() { return this.finals.map((f, i) => f ?? (i === this.me ? this.log.status : this.remoteStatus)); }

  endRound() {
    this.phase = 'ended';
    if (this.view) this.log.update(this.view.mission);
    this.finals[this.me] = structuredClone(this.log.final());
    this.send({ type: 'final', round: this.round, final: this.finals[this.me] });
    this.emit('stop');
    this.settle();
    this.emit('change');
  }

  onFinal(m) {
    if (m.round !== this.round || this.finals[this.friend] || !['countdown', 'playing', 'ended'].includes(this.phase)) return;
    this.finals[this.friend] = cleanFinal(m.final);
    if (this.phase === 'ended') { this.settle(); this.emit('change'); }
    else this.endRound();
  }

  settle() {
    if (this.outcome || !this.finals.every(Boolean)) return;
    this.outcome = decide(this.finals, this.durationMs);
    this.emit('outcome');
  }

  abort() {
    this.resetRound();
    this.phase = 'lobby';
    this.emit('abort');
  }

  // ---- Keluar ----
  onBye() {
    const f = this.players[this.friend], link = this.link;
    this.link = null;
    this.friendToken = null;
    f.connected = f.ready = false;
    this.players[this.me].ready = false;
    if (this.phase === 'playing' || (this.phase === 'ended' && !this.outcome)) {
      const running = this.phase === 'playing';
      this.phase = 'ended';
      this.finals[this.me] ??= structuredClone(this.log.final());
      this.outcome = { winner: this.me, reason: 'left', endMs: this.log.status.t, score: this.statuses.map((s) => s.score), last: this.statuses.map((s) => s.last), dq: [false, false] };
      if (running) this.emit('stop');
      this.emit('outcome');
    } else if (this.phase === 'countdown') this.abort();
    if (this.role === 'guest' && this.phase !== 'ended') { this.close('host_left'); return; }
    if (this.role === 'guest') this.closedReason = 'host_left'; // hasil masih boleh dilihat, tetapi tidak bisa main lagi
    if (this.phase === 'lobby') this.phase = 'waiting';
    link?.close();
    this.emit('change');
  }

  /** Keluar dengan sengaja. */
  leave() {
    if (this.phase === 'closed') return;
    this.send({ type: 'bye' });
    this.close('left');
  }

  close(reason) {
    const link = this.link;
    this.link = null;
    this.closedReason = reason;
    this.phase = 'closed';
    link?.close();
    this.emit('closed');
    this.emit('change');
  }
}

const HANDLERS = Object.assign(Object.create(null), {
  welcome: 'onWelcome', reject: 'onReject', ping: 'onPing', pong: 'onPong', ready: 'onReady',
  settings: 'onSettings', start: 'onStart', snap: 'onSnap', final: 'onFinal', bye: 'onBye',
});
