// SPDX-License-Identifier: GPL-3.0-only
// Potret arena yang dikirim ke teman tiap frame, dan pemutarnya di laptop teman.
// Hanya untuk ditampilkan: fisika tiap pemain tetap dihitung di laptopnya sendiri.
// Potret boleh hilang atau tiba tidak berurutan. Payload dikirim bila berubah sejak potret terakhir yang sudah
// dikonfirmasi teman (n = nomor potret, k = nomor yang dikonfirmasi), jadi paket yang hilang tidak perlu dikirim ulang.
// Bilangan dibulatkan: posisi 1 mm, kuaternion 1e-4, putaran spool 1e-3 rad, sudut hook 0,1 derajat.
import { IDX } from '../physics/drone.js';
import { quatMatXYZW } from '../physics/hookRig.js';

const STATES = ['field', 'carried', 'dropped'];
const P = 1e3, Q = 1e4, W = 1e3, H = 10;
const pack = (a, k) => Array.from(a, (v) => Math.round(v * k));
const finite = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);

const spools = (mission) => (mission.winch ? mission.winch.stations.flatMap((st) => st.groups.map((g) => [st, g])) : []);
const bodyMap = (mission) => new Map(mission.winch ? [...mission.winch.bodies()].map((b) => [b.item, b]) : []);

export class SnapshotEncoder {
  constructor(mission) {
    this.mission = mission;
    this.bodies = bodyMap(mission);
    this.spools = spools(mission);
    this.reset();
  }

  /** Potret berikutnya berisi semuanya (awal ronde atau setelah tersambung lagi). */
  reset() { this.sent ??= {}; this.changed ??= {}; this.seq ??= 0; this.acked = 0; }

  /** Teman sudah menerima potret nomor n. */
  ack(n) { if (Number.isInteger(n) && n > this.acked && n <= this.seq) this.acked = n; }

  /** Perlu dikirim: berubah sejak potret yang sudah dikonfirmasi teman. */
  fresh(i, key) {
    if (this.sent[i] !== key) { this.sent[i] = key; this.changed[i] = this.seq; }
    return this.changed[i] > this.acked;
  }

  row(it, i, loose) {
    const b = this.bodies.get(it);
    if (b) return [i, STATES.indexOf(it.state), ...pack(b.p, P), ...pack(b.q, Q)];
    const pl = loose.get(it.id); // payload mode timer: hanya posisi (NED) setelah dilepas
    return pl ? [i, 2, ...pack(pl.p, P)] : [i, it.state === 'field' ? 0 : 1];
  }

  /** x: state fisika drone; ts: jam pengirim (ms). */
  encode(x, armed, ts) {
    this.seq++;
    const m = this.mission, items = [], loose = new Map(m.dropped.filter((d) => !d.external).map((d) => [d.id, d]));
    m.fieldPayloads.forEach((it, i) => {
      const row = this.row(it, i, loose);
      if (this.fresh(i, row.join())) items.push(row);
    });
    const s = {
      n: this.seq, k: this.acked, ts: Math.round(ts * 10) / 10, p: pack(x.slice(IDX.p, IDX.p + 3), P), q: pack(x.slice(IDX.q, IDX.q + 4), Q),
      a: armed ? 1 : 0, u: m.activeDrone, b: Math.round(x[IDX.soc] * 100), i: items,
    };
    if (m.winch) {
      const w = this.spools.map(([st, g]) => Math.round(st.turned[g] * W)), h = pack(m.winch.servos.hooks.map((k) => k.b), H);
      if (this.fresh('w', w.join())) s.w = w;
      if (this.fresh('h', h.join())) s.h = h;
    }
    return s;
  }
}

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
function mixQuat(a, b, k) {
  const s = a.reduce((d, v, i) => d + v * b[i], 0) < 0 ? -1 : 1, q = a.map((v, i) => v + (b[i] * s - v) * k), l = Math.hypot(...q);
  return l > 1e-6 ? q.map((v) => v / l) : a;
}
const far = (a, b, d) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > d;

/** Batas penyangga gambar (ms), dan paling lama menebak gerakan saat potret terlambat. */
const DELAY = { min: 20, max: 300, start: 80 }, GUESS_MS = 80;
const PAUSE_MS = 500; // jeda selama ini berarti tab teman tersembunyi atau sambungan putus, bukan jaringan yang naik turun

export class RemoteView {
  /**
   * Gambar diputar sedikit terlambat supaya tetap mulus. Tanpa delayMs, keterlambatannya mengikuti jaringan:
   * sekecil mungkin selama hampir semua potret masih datang tepat waktu.
   */
  constructor({ delayMs = null } = {}) {
    this.fixed = delayMs !== null;
    this.delayMs = delayMs ?? DELAY.start;
    this.frames = [];
    this.items = this.turned = this.hooks = null;
    this.seq = 0; // nomor potret terbaru; dikirim balik sebagai konfirmasi
    this.lag = Infinity; // selisih jam penerima - pengirim saat jaringan paling lancar
    this.shift = null; // jarak putar yang sedang dipakai; mengejar lag + delayMs pelan-pelan supaya gambar tidak meloncat
    this.needs = []; // keterlambatan yang dibutuhkan tiap potret agar pas saat diputar
    this.lastPush = this.lastSample = 0;
  }

  /** Simpan satu potret. false bila rusak, sudah basi, atau dasarnya belum pernah diterima. */
  push(s, now) {
    if (!finite(s?.p, 3) || !finite(s.q, 4) || !Number.isFinite(s.ts) || !Array.isArray(s.i) || !Number.isInteger(s.n) || !Number.isInteger(s.k)) return false;
    if (s.n <= this.seq || s.k > this.seq) return false;
    const items = this.items?.slice() ?? [];
    for (const r of s.i) {
      if (!Array.isArray(r) || ![2, 5, 9].includes(r.length) || !r.every(Number.isFinite) || !(r[0] >= 0 && r[0] < 100) || !STATES[r[1]]) return false;
      items[r[0]] = { state: STATES[r[1]], p: r.length > 2 ? r.slice(2, 5).map((v) => v / P) : null, q: r.length > 5 ? r.slice(5).map((v) => v / Q) : null };
    }
    this.items = items;
    if (Array.isArray(s.w) && s.w.every(Number.isFinite)) this.turned = s.w.map((v) => v / W);
    if (finite(s.h, 6)) this.hooks = s.h.map((v) => v / H);
    this.seq = s.n;
    this.lag = Math.min(this.lag + (now - this.lastPush) * 0.001, now - s.ts); // jam kedua laptop bisa bergeser pelan
    this.lastPush = now;
    if (!this.fixed && this.frames.length) this.adapt(now - this.lag - this.frames.at(-1).ts);
    this.frames.push({
      ts: Math.max(s.ts, (this.frames.at(-1)?.ts ?? -Infinity) + 0.1), p: s.p.map((v) => v / P), q: s.q.map((v) => v / Q), armed: s.a === 1,
      activeDrone: Number.isInteger(s.u) ? s.u : 0, soc: Number.isFinite(s.b) ? s.b / 100 : 0, items, turned: this.turned, hooks: this.hooks,
    });
    if (this.frames.length > 100) this.frames.shift();
    return true;
  }

  /** needMs: umur potret sebelumnya saat potret ini tiba. Penyangga cukup untuk 90% potret terakhir; sisanya ditebak (GUESS_MS). */
  adapt(needMs) {
    if (needMs > PAUSE_MS) return;
    this.needs.push(needMs);
    if (this.needs.length > 240) this.needs.shift();
    if (this.needs.length < 20) return;
    const sorted = [...this.needs].sort((a, b) => a - b);
    this.delayMs = Math.min(DELAY.max, Math.max(DELAY.min, sorted[Math.floor(sorted.length * 0.9)]));
  }

  /** Keadaan arena teman pada jam penerima now, atau null bila belum ada potret. */
  sample(now) {
    const f = this.frames;
    if (!f.length) return null;
    const goal = this.lag + this.delayMs, gap = this.shift === null ? Infinity : goal - this.shift, slew = 0.05 * Math.max(0, now - this.lastSample);
    this.shift = Math.abs(gap) > PAUSE_MS ? goal : this.shift + Math.max(-slew, Math.min(slew, gap));
    this.lastSample = now;
    let t = now - this.shift, i = 0;
    while (f.length > 2 && f[1].ts <= t - 100) f.shift();
    while (i < f.length - 2 && f[i + 1].ts <= t) i++;
    let a = f[i];
    const b = f[i + 1];
    if (!b || t <= a.ts) return a;
    if (t > b.ts) { // potret berikutnya terlambat: teruskan gerakan terakhir sebentar
      while (i > 0 && b.ts - a.ts < 40) a = f[--i];
      t = Math.min(t, b.ts + GUESS_MS);
    }
    if (b.ts - a.ts > PAUSE_MS) return t >= b.ts ? b : a;
    return between(a, b, (t - a.ts) / (b.ts - a.ts));
  }
}

/** Keadaan di antara dua potret (k 0..1), atau sedikit sesudahnya (k > 1). */
function between(a, b, k) {
  const base = k >= 1 ? b : a, k1 = Math.min(1, k), jump = far(a.p, b.p, 1.5); // drone dikembalikan ke Launchpad
  return {
    ...base,
    p: jump ? base.p : mix(a.p, b.p, k),
    q: jump ? base.q : mixQuat(a.q, b.q, k),
    turned: a.turned && b.turned ? mix(a.turned, b.turned, k1) : base.turned,
    hooks: a.hooks && b.hooks ? mix(a.hooks, b.hooks, k1) : base.hooks,
    items: base.items.map((own, i) => {
      const it = a.items[i], n = b.items[i];
      if (n === it || !it?.p || !n?.p || far(it.p, n.p, 1.5)) return own;
      return { ...own, p: mix(it.p, n.p, k), q: it.q && n.q ? mixQuat(it.q, n.q, k) : own.q };
    }),
  };
}

/**
 * Tulis satu keadaan ke MissionEngine cermin: dibuat dengan arena dan setelan yang sama, tetapi tidak pernah di-step.
 * Setelah itu gambar arena teman bisa memakai kode tampilan yang sama dengan arena sendiri.
 */
export function applyView(view, mirror) {
  const bodies = bodyMap(mirror);
  mirror.carried = [];
  mirror.dropped = [];
  mirror.fieldPayloads.forEach((it, i) => {
    const v = view.items[i], b = bodies.get(it);
    if (!v) return;
    it.state = v.state;
    if (b && v.q) {
      const l = Math.hypot(...v.q) || 1;
      b.p = v.p;
      b.q = v.q.map((c) => c / l);
      b.R = quatMatXYZW(b.q);
    }
    if (v.state === 'carried') mirror.carried.push({ id: it.id, type: it.type, mass_kg: it.mass_kg, external: Boolean(b) });
    else if (v.state === 'dropped' && !b && v.p) mirror.dropped.push({ id: it.id, type: it.type, p: v.p, external: false });
  });
  mirror.activeDrone = view.activeDrone;
  if (!mirror.winch) return;
  if (view.turned) spools(mirror).forEach(([st, g], i) => { if (view.turned[i] !== undefined) st.turned[g] = view.turned[i]; });
  if (view.hooks) mirror.winch.servos.hooks.forEach((k, i) => { k.b = view.hooks[i]; });
}
