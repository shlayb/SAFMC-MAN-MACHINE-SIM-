// SPDX-License-Identifier: GPL-3.0-only
// Kalibrasi remote USB (TX16S atau gamepad lain) [PRD C-01]: titik tengah, ujung stick, pemetaan sumbu, saklar.
// Modul murni: tidak menyentuh navigator, DOM, atau penyimpanan. Masukan = { axes: number[-1..1], buttons: boolean[] }.

export const STICKS = [
  { id: 'throttle', name: 'Throttle', ask: 'Dorong throttle ke atas sampai mentok' },
  { id: 'yaw', name: 'Yaw', ask: 'Geser yaw ke kanan sampai mentok' },
  { id: 'pitch', name: 'Pitch', ask: 'Dorong pitch ke depan sampai mentok' },
  { id: 'roll', name: 'Roll', ask: 'Geser roll ke kanan sampai mentok' },
];
export const SWITCHES = [
  { id: 'arm', name: 'Arm', ask: 'Pindahkan saklar Arm ke posisi menyala' },
  { id: 'kill', name: 'Kill', ask: 'Pindahkan saklar Kill ke posisi mematikan motor' },
  { id: 'pull', name: 'Tarik payload', ask: 'Pindahkan saklar untuk menarik payload' },
  { id: 'drop', name: 'Buka hook', ask: 'Pindahkan saklar untuk membuka hook' },
];
/** Saklar 3 posisi untuk servo kamera FPV. */
export const CAMERA = { id: 'camera', name: 'Kamera', ask: 'Pindahkan saklar kamera ke ketiga posisinya' };

export const CAL_VERSION = 1;
const MIN_TRAVEL = 0.6;   // rentang sumbu minimum agar dianggap stick yang digerakkan penuh
const END_MARGIN = 0.02;  // ujung dianggap tercapai 2% lebih awal, supaya 1000 dan 2000 us selalu bisa dicapai
const REST_S = 0.8;       // lama merekam titik tengah
const HOLD_S = 0.25;      // lama stick ditahan sebelum diterima
const SWITCH_S = 0.12;
const PLATEAU_S = 0.2;    // saklar kamera ditahan selama ini agar satu posisi dihitung

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Nilai mentah satu sumbu -> 1000..2000 us. ch: { axis, min, center, max, invert, deadband, spring }. */
export function axisToUs(raw, ch) {
  const lo = ch.min + (ch.max - ch.min) * END_MARGIN, hi = ch.max - (ch.max - ch.min) * END_MARGIN;
  if (!ch.spring) { // throttle remote RC: tidak kembali ke tengah, jadi linear dari ujung ke ujung
    const f = clamp((raw - lo) / (hi - lo), 0, 1);
    return 1000 + 1000 * (ch.invert ? 1 - f : f);
  }
  const d = raw - ch.center, a = Math.abs(d) - ch.deadband;
  if (a <= 0) return 1500;
  const span = (d > 0 ? hi - ch.center : ch.center - lo) - ch.deadband;
  const f = clamp(a / span, 0, 1) * Math.sign(d);
  return 1500 + 500 * (ch.invert ? -f : f);
}

/** Apakah saklar menyala? Sumbu: lebih dekat ke posisi menyala daripada posisi mati. */
export function switchOn(input, sw) {
  if (!sw) return false;
  if (sw.kind === 'button') return Boolean(input.buttons[sw.index]) === sw.on;
  const v = input.axes[sw.index];
  return Math.abs(v - sw.on) < Math.abs(v - sw.off);
}

/** Posisi saklar kamera (0, 1, 2), atau null bila tidak dikenali. Sumbu: nilai terdekat. Tombol: pola yang sama persis. */
export function cameraPosition(input, sw) {
  if (!sw) return null;
  if (sw.kind === 'axis') {
    const d = sw.values.map((v) => Math.abs(v - input.axes[sw.index]));
    return d.indexOf(Math.min(...d));
  }
  const i = sw.patterns.findIndex((p) => p.every((on, k) => Boolean(input.buttons[sw.indices[k]]) === on));
  return i < 0 ? null : i;
}

/** Terapkan kalibrasi: { roll, pitch, yaw, throttle (us), switches: { arm, kill, pull, drop }, camera: 0|1|2 } (tak terpasang = null). */
export function applyCalibration(input, cal) {
  const out = { switches: {} };
  for (const { id } of STICKS) out[id] = axisToUs(input.axes[cal.sticks[id].axis] ?? 0, cal.sticks[id]);
  for (const { id } of SWITCHES) out.switches[id] = cal.switches[id] ? switchOn(input, cal.switches[id]) : null;
  out.camera = cameraPosition(input, cal.camera);
  return out;
}

/** Periksa kalibrasi tersimpan; null bila rusak, versi lain, atau sumbunya tidak ada di remote ini. */
export function parseCalibration(data, axisCount = Infinity) {
  try {
    const c = typeof data === 'string' ? JSON.parse(data) : data;
    if (c?.version !== CAL_VERSION) return null;
    const used = new Set();
    for (const { id } of STICKS) {
      const s = c.sticks[id];
      if (!Number.isInteger(s.axis) || s.axis < 0 || s.axis >= axisCount || used.has(s.axis)) return null;
      if (![s.min, s.center, s.max, s.deadband].every(Number.isFinite) || s.max - s.min < MIN_TRAVEL) return null;
      used.add(s.axis);
    }
    for (const { id } of SWITCHES) {
      const s = c.switches[id];
      if (s && !(Number.isInteger(s.index) && s.index >= 0 && (s.kind === 'button' || (s.kind === 'axis' && s.index < axisCount)))) return null;
    }
    const cam = c.camera ?? null;
    if (cam) {
      const ok = cam.kind === 'axis' ? Number.isInteger(cam.index) && cam.index < axisCount && cam.values.length === 3 && cam.values.every(Number.isFinite)
        : cam.kind === 'buttons' && cam.indices.every(Number.isInteger) && cam.patterns.length === 3;
      if (!ok) return null;
    }
    const angles = c.cameraAngles ?? null;
    if (angles && !(angles.length === 3 && angles.every(Number.isFinite))) return null;
    return { ...c, camera: cam, cameraAngles: angles };
  } catch {
    return null;
  }
}

/**
 * Langkah kalibrasi. Panggil feed(input, dt) tiap frame dan next() saat tombol Lanjut/Lewati ditekan.
 *   rest    -> rekam titik diam (otomatis lanjut setelah 0,8 s tanpa gerakan)
 *   range   -> pengguna memutar kedua stick sampai mentok, lalu next()
 *   sticks  -> kenali throttle, yaw, pitch, roll satu per satu (otomatis)
 *   switches-> kenali saklar satu per satu; next() melewati saklar itu
 *   camera  -> kenali tiga posisi saklar kamera; next() melewatinya
 *   done    -> result berisi kalibrasi
 */
export class CalibrationWizard {
  /** deadband: batas bawah deadband tengah; gamepad perlu lebih besar daripada remote RC. */
  constructor({ deadband = 0.01 } = {}) { this.deadband = deadband; this.restart(); }

  restart() {
    this.step = 'rest';
    this.index = 0;
    this.timer = 0;
    this.progress = 0;
    this.min = this.max = this.rest = this.lo = null;
    this.hitKey = null;
    this.waitRelease = false;
    this.warning = '';
    this.result = { version: CAL_VERSION, sticks: {}, switches: {}, camera: null, cameraAngles: null };
  }

  /** Sumbu yang sudah digerakkan cukup jauh. */
  movedAxes() { return this.min ? this.min.map((lo, i) => (this.max[i] - lo >= MIN_TRAVEL ? i : -1)).filter((i) => i >= 0) : []; }
  get canNext() { return this.step === 'switches' || this.step === 'camera' || (this.step === 'range' && this.movedAxes().length >= STICKS.length); }
  get current() { return this.step === 'sticks' ? STICKS[this.index] : this.step === 'switches' ? SWITCHES[this.index] : this.step === 'camera' ? CAMERA : null; }

  next() {
    if (!this.canNext) return false;
    if (this.step === 'range') this.enter('sticks');
    else if (this.step === 'camera') this.enter('done');
    else { this.result.switches[SWITCHES[this.index].id] = null; this.advanceSwitch(); }
    return true;
  }

  enter(step) {
    this.step = step;
    this.index = 0;
    this.timer = this.progress = 0;
    this.waitRelease = step === 'sticks'; // stick harus kembali diam dulu setelah diputar-putar
    this.warning = '';
    this.snapshot = null;
    this.tracks = null;
    this.positions = 0;
  }

  advanceSwitch() {
    this.timer = this.progress = 0;
    this.snapshot = null;
    if (++this.index >= SWITCHES.length) this.enter('camera');
  }

  feed(input, dt) {
    const ax = input.axes;
    if (this.step === 'rest') this.feedRest(ax, dt);
    else if (this.step === 'range') {
      ax.forEach((v, i) => { this.min[i] = Math.min(this.min[i], v); this.max[i] = Math.max(this.max[i], v); });
      this.progress = Math.min(1, this.movedAxes().length / STICKS.length);
    } else if (this.step === 'sticks') this.feedStick(ax, dt);
    else if (this.step === 'switches') this.feedSwitch(input, dt);
    else if (this.step === 'camera') this.feedCamera(input, dt);
  }

  feedRest(ax, dt) {
    if (!this.lo || this.lo.length !== ax.length || this.timer === 0) { this.lo = [...ax]; this.hi = [...ax]; this.sum = ax.map(() => 0); this.n = 0; }
    ax.forEach((v, i) => { this.lo[i] = Math.min(this.lo[i], v); this.hi[i] = Math.max(this.hi[i], v); this.sum[i] += v; });
    this.n++;
    this.timer += dt;
    if (ax.some((_, i) => this.hi[i] - this.lo[i] > 0.08)) { this.timer = 0; this.progress = 0; this.warning = 'Stick masih bergerak. Lepaskan dulu.'; return; }
    this.progress = Math.min(1, this.timer / REST_S);
    if (this.timer > 0.2) this.warning = '';
    if (this.timer < REST_S) return;
    this.rest = this.sum.map((s) => s / this.n);
    this.noise = ax.map((_, i) => this.hi[i] - this.lo[i]);
    this.min = [...this.rest];
    this.max = [...this.rest];
    this.enter('range');
  }

  /** Seberapa jauh sumbu i dari titik diam, relatif terhadap ujung yang terekam ke arah itu (0..1). */
  reach(v, i) {
    const d = v - this.rest[i], room = d > 0 ? this.max[i] - this.rest[i] : this.rest[i] - this.min[i];
    return room > 0.25 ? Math.abs(d) / room : 0;
  }

  feedStick(ax, dt) {
    const used = new Set(Object.values(this.result.sticks).map((s) => s.axis));
    const moved = this.movedAxes(), reach = moved.map((i) => ({ i, r: this.reach(ax[i], i) })).sort((a, b) => b.r - a.r);
    if (this.waitRelease) {
      if (reach.every(({ r }) => r < 0.25)) { this.waitRelease = false; this.warning = ''; }
      else this.warning = 'Kembalikan semua stick ke posisi awal, seperti saat titik tengah direkam.';
      return;
    }
    const [top, second] = reach;
    if (!top || top.r < 0.8) { this.timer = this.progress = 0; if (!top || top.r < 0.3) this.warning = ''; return; }
    if (second && second.r > 0.55) { this.timer = this.progress = 0; this.warning = 'Dua arah bergerak bersamaan. Gerakkan satu arah saja.'; return; }
    if (used.has(top.i)) { this.timer = this.progress = 0; this.warning = 'Arah itu sudah dipakai. Gerakkan stick yang diminta.'; return; }
    this.warning = '';
    this.timer += dt;
    this.progress = Math.min(1, this.timer / HOLD_S);
    if (this.timer < HOLD_S) return;
    const { id } = STICKS[this.index], i = top.i;
    // throttle yang diam di tengah rentangnya = stick berpegas (gamepad), jadi perlu titik tengah seperti stick lain
    const centered = Math.abs(this.rest[i] - (this.min[i] + this.max[i]) / 2) < 0.2 * (this.max[i] - this.min[i]);
    this.result.sticks[id] = {
      axis: i, min: this.min[i], center: this.rest[i], max: this.max[i], invert: ax[i] < this.rest[i],
      deadband: Math.max(this.deadband, this.noise[i] * 1.5), spring: id !== 'throttle' || centered,
    };
    this.timer = this.progress = 0;
    this.waitRelease = true;
    if (++this.index >= STICKS.length) this.enter('switches');
  }

  taken() {
    return [...Object.values(this.result.sticks).map((s) => `axis${s.axis}`), ...Object.values(this.result.switches).filter(Boolean).map((s) => s.kind + s.index)];
  }

  /**
   * Saklar 3 posisi: catat tiap posisi yang ditahan. Bisa berupa satu sumbu dengan tiga nilai,
   * atau beberapa tombol dengan tiga pola (pilihan 3POS pada mode joystick EdgeTX).
   */
  feedCamera({ axes, buttons }, dt) {
    const taken = this.taken(), free = buttons.map((_, i) => i).filter((i) => !taken.includes(`button${i}`));
    this.tracks ??= { axes: axes.map(() => ({ last: null, t: 0, seen: [] })), btn: { last: null, t: 0, seen: [] } };
    axes.forEach((v, i) => {
      const k = this.tracks.axes[i];
      if (taken.includes(`axis${i}`)) return;
      if (k.last === null || Math.abs(v - k.last) > 0.05) { k.last = v; k.t = 0; return; }
      if ((k.t += dt) >= PLATEAU_S && k.seen.every((s) => Math.abs(s - v) > 0.3)) k.seen.push(v);
    });
    const b = this.tracks.btn, pat = free.map((i) => (buttons[i] ? 1 : 0)).join('');
    if (pat !== b.last) { b.last = pat; b.t = 0; } else if ((b.t += dt) >= PLATEAU_S && !b.seen.includes(pat)) b.seen.push(pat);

    this.positions = Math.max(b.seen.length, ...this.tracks.axes.map((k) => k.seen.length));
    this.progress = Math.min(1, this.positions / 3);
    const ai = this.tracks.axes.findIndex((k) => k.seen.length >= 3);
    if (ai >= 0) this.result.camera = { kind: 'axis', index: ai, values: this.tracks.axes[ai].seen.slice(0, 3).sort((p, q) => p - q) };
    else if (b.seen.length >= 3) {
      const three = b.seen.slice(0, 3), vary = free.filter((_, k) => new Set(three.map((p) => p[k])).size > 1);
      this.result.camera = { kind: 'buttons', indices: vary, patterns: three.map((p) => vary.map((i) => p[free.indexOf(i)] === '1')) };
    } else return;
    this.enter('done');
  }

  feedSwitch({ axes, buttons }, dt) {
    if (!this.snapshot) { this.snapshot = { axes: [...axes], buttons: [...buttons] }; return; }
    const taken = this.taken();
    let hit = null;
    axes.forEach((v, i) => { if (!taken.includes(`axis${i}`) && Math.abs(v - this.snapshot.axes[i]) > 0.5) hit ??= { kind: 'axis', index: i, on: v, off: this.snapshot.axes[i] }; });
    buttons.forEach((v, i) => { if (!taken.includes(`button${i}`) && v !== this.snapshot.buttons[i]) hit ??= { kind: 'button', index: i, on: v }; });
    const key = hit && hit.kind + hit.index;
    if (!hit || key !== this.hitKey) { this.hitKey = key; this.timer = this.progress = 0; if (!hit) return; }
    this.timer += dt;
    this.progress = Math.min(1, this.timer / SWITCH_S);
    if (this.timer < SWITCH_S) return;
    this.result.switches[SWITCHES[this.index].id] = hit;
    this.hitKey = null;
    this.advanceSwitch();
  }
}
