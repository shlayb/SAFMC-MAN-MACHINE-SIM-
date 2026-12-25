// SPDX-License-Identifier: GPL-3.0-only
// Potret arena yang dikirim ke teman 20 kali per detik, dan pemutarnya di laptop teman.
// Hanya untuk ditampilkan: fisika tiap pemain tetap dihitung di laptopnya sendiri.
// Payload dikirim hanya bila berubah, jadi pengirimannya harus berurutan dan tidak hilang (kanal data reliable).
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
  reset() { this.sent = []; this.full = true; }

  row(it, i, loose) {
    const b = this.bodies.get(it);
    if (b) return [i, STATES.indexOf(it.state), ...pack(b.p, P), ...pack(b.q, Q)];
    const pl = loose.get(it.id); // payload mode timer: hanya posisi (NED) setelah dilepas
    return pl ? [i, 2, ...pack(pl.p, P)] : [i, it.state === 'field' ? 0 : 1];
  }

  /** x: state fisika drone; ts: jam pengirim (ms). */
  encode(x, armed, ts) {
    const m = this.mission, items = [], loose = new Map(m.dropped.filter((d) => !d.external).map((d) => [d.id, d]));
    m.fieldPayloads.forEach((it, i) => {
      const row = this.row(it, i, loose), key = row.join();
      if (this.sent[i] === key) return;
      this.sent[i] = key;
      items.push(row);
    });
    const s = {
      ts: Math.round(ts), p: pack(x.slice(IDX.p, IDX.p + 3), P), q: pack(x.slice(IDX.q, IDX.q + 4), Q),
      a: armed ? 1 : 0, u: m.activeDrone, b: Math.round(x[IDX.soc] * 100), i: items,
    };
    if (m.winch) {
      s.w = this.spools.map(([st, g]) => Math.round(st.turned[g] * W));
      s.h = pack(m.winch.servos.hooks.map((k) => k.b), H);
    }
    if (this.full) s.f = 1;
    this.full = false;
    return s;
  }
}

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
function mixQuat(a, b, k) {
  const s = a.reduce((d, v, i) => d + v * b[i], 0) < 0 ? -1 : 1, q = a.map((v, i) => v + (b[i] * s - v) * k), l = Math.hypot(...q);
  return l > 1e-6 ? q.map((v) => v / l) : a;
}
const far = (a, b, d) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > d;

export class RemoteView {
  /** delayMs: putar sedikit terlambat supaya gerakan tetap mulus. 50 ms jarak potret + 16 ms satu frame + sekitar 80 ms naik turunnya jeda jaringan. */
  constructor({ delayMs = 150 } = {}) {
    this.delayMs = delayMs;
    this.frames = [];
    this.items = null;
    this.lag = Infinity; // selisih jam penerima - pengirim saat jaringan paling lancar
    this.shift = null; // selisih yang sedang dipakai; mengejar lag pelan-pelan supaya gambar tidak meloncat
    this.last = 0;
  }

  /** Simpan satu potret. false bila isinya rusak atau potret lengkap pertama belum datang. */
  push(s, now) {
    if (!finite(s?.p, 3) || !finite(s.q, 4) || !Number.isFinite(s.ts) || !Array.isArray(s.i)) return false;
    if (!this.items && s.f !== 1) return false;
    const items = s.f === 1 ? [] : this.items.slice();
    for (const r of s.i) {
      if (!Array.isArray(r) || ![2, 5, 9].includes(r.length) || !r.every(Number.isFinite) || !(r[0] >= 0 && r[0] < 100) || !STATES[r[1]]) return false;
      items[r[0]] = { state: STATES[r[1]], p: r.length > 2 ? r.slice(2, 5).map((v) => v / P) : null, q: r.length > 5 ? r.slice(5).map((v) => v / Q) : null };
    }
    this.items = items;
    this.lag = Math.min(this.lag + 0.05, now - s.ts);
    this.frames.push({
      ts: s.ts, p: s.p.map((v) => v / P), q: s.q.map((v) => v / Q), armed: s.a === 1,
      activeDrone: Number.isInteger(s.u) ? s.u : 0, soc: Number.isFinite(s.b) ? s.b / 100 : 0, items,
      turned: Array.isArray(s.w) && s.w.every(Number.isFinite) ? s.w.map((v) => v / W) : null,
      hooks: finite(s.h, 6) ? s.h.map((v) => v / H) : null,
    });
    if (this.frames.length > 100) this.frames.shift();
    return true;
  }

  /** Keadaan arena teman pada jam penerima now, atau null bila belum ada potret. */
  sample(now) {
    const f = this.frames;
    if (!f.length) return null;
    const gap = this.shift === null ? Infinity : this.lag - this.shift, slew = 0.03 * Math.max(0, now - this.last);
    this.shift = Math.abs(gap) > 300 ? this.lag : this.shift + Math.max(-slew, Math.min(slew, gap));
    this.last = now;
    const t = now - this.shift - this.delayMs;
    while (f.length > 1 && f[1].ts <= t) f.shift();
    const a = f[0], b = f[1];
    // jeda panjang (tab teman tersembunyi) tidak dibuat gerakan pelan palsu
    if (!b || t <= a.ts || b.ts - a.ts > 500) return a;
    const k = (t - a.ts) / (b.ts - a.ts), jump = far(a.p, b.p, 1.5); // drone dikembalikan ke Launchpad
    return {
      ...a,
      p: jump ? a.p : mix(a.p, b.p, k),
      q: jump ? a.q : mixQuat(a.q, b.q, k),
      turned: a.turned && b.turned ? mix(a.turned, b.turned, k) : a.turned,
      hooks: a.hooks && b.hooks ? mix(a.hooks, b.hooks, k) : a.hooks,
      items: a.items.map((it, i) => {
        const n = b.items[i];
        if (n === it || !it.p || !n?.p || far(it.p, n.p, 1.5)) return it;
        return { ...it, p: mix(it.p, n.p, k), q: it.q && n.q ? mixQuat(it.q, n.q, k) : it.q };
      }),
    };
  }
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
