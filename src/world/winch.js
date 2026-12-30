// SPDX-License-Identifier: GPL-3.0-only
// Mesin penarik payload: BASE + TOP BASE + spool di tiap pickup zone, dan 6 hook servo pada unit terbang.
//   pantry          : 12 rail, dua spool (CW hijau, CCW merah)
//   ice_cream_maker : 6 rail radial sama panjang, satu spool
//   oven            : 6 rail (2 radial, 4 miring), satu spool dengan dua ukuran ring supaya tiba bersamaan
// Menggantikan t_pickup / t_drop untuk payload yang punya mesin. Semua angka dari data/winch.json.
// Modul murni tanpa Three.js, deterministik.
import { HookRig, HookServos } from '../physics/hookRig.js';
import { UnitContact } from '../physics/unitContact.js';
import { DEFAULT_WORLD_PARAMS } from './arena.js';
import { PAYLOAD_PHYSICS_ESTIMATE } from './payload.js';
import { MachineFrame } from './zup.js';

const val = (o) => o.value;
const RAD = Math.PI / 180;

/** Komponen massa unit terbang dari data/winch.json (untuk computeDynamicMass). */
export function flyingUnitItem(winchCfg, massKg = val(winchCfg.flying_unit.mass_kg)) {
  const s = massKg / val(winchCfg.flying_unit.mass_kg);
  const [ix, iy, iz] = val(winchCfg.flying_unit.inertia_kgm2);
  return { m: massKg, r: [0, 0, 0], J: [ix * s, 0, 0, 0, iy * s, 0, 0, 0, iz * s] };
}

const loopPoints = (o, cx, cy, mirror = 1) => Array.from({ length: 16 }, (_, i) => {
  const t = (2 * Math.PI * i) / 16;
  return [cx + (o.a + o.wall / 2) * Math.cos(t), cy + mirror * (o.b + o.wall / 2) * Math.sin(t), o.z];
});

/** 12 carrier beanbag di pantry. Koordinat slider kelompok merah; kelompok hijau cerminannya. */
function pantrySpecs(cfg, bagMassKg) {
  const r1 = val(cfg.machine.slider_end_mm), com = val(cfg.carrier.com_mm), o = val(cfg.carrier.loop_mm);
  const [x0, x1, y0, y1, z0, z1] = val(cfg.carrier.box_mm);
  const specs = [];
  for (const g of [1, -1]) {
    for (let j = 0; j < 6; j++) {
      const s = -g, k = 60 * j + 15 * g, pts = [];
      for (const x of [x0, x1, 36, 62, 88, 114]) for (const y of [y0, y1]) for (const z of [z0, z1]) pts.push([r1 + x, y * s, z]);
      specs.push({
        type: g > 0 ? 'green_beanbag' : 'red_beanbag', g, side: g, k, yawDeg: k, dirDeg: k,
        travelMm: val(cfg.machine.slider_start_mm) - r1,
        massKg: bagMassKg + val(cfg.carrier.mass_kg), inertiaBoxMm: [x1 - x0, y1 - y0, z1 - z0],
        com: [r1 + com[0], com[1] * s, com[2]], loop: loopPoints(o, r1 + o.x, o.y * s, s), pts, nFloor: 8, nShell: 8,
      });
    }
  }
  return specs;
}

/** Titik kontak bola (26 titik permukaan + alas persegi) atau kubus (kisi 3x3 tiap sisi), ditambah ujung pengait. */
function carrierPoints(c, loop, [cx, cy, cz], yawDeg) {
  const h = val(c.size_mm) / 2, t = val(c.tray_mm) / 2, pts = [], co = Math.cos(yawDeg * RAD), si = Math.sin(yawDeg * RAD);
  const at = (x, y, z) => pts.push([cx + x * co - y * si, cy + x * si + y * co, z]);
  if (val(c.shape) === 'ball') for (const x of [-t, t]) for (const y of [-t, t]) at(x, y, 0);
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (!x && !y && !z) continue;
    const n = val(c.shape) === 'ball' ? h / Math.hypot(x, y, z) : h;
    at(x * n, y * n, z < 0 && val(c.shape) !== 'ball' ? 0 : Math.max(0, cz + z * n)); // alas kotak dianggap di lantai
  }
  for (const i of [0, 4, 8, 12]) pts.push(loop[i]);
  return pts;
}

/** 6 carrier bola/kubus: tiap titik di arena.json dipasangkan ke hook terdekat; rail = garis lurus dari pusat ke titik itu. */
function stationSpecs(cfg, st, frame, items, type, massKg, refMassKg) {
  const c = st.carrier, loopCfg = st.loop_mm ? val(st.loop_mm) : { ...val(cfg.carrier.loop_mm), x: val(cfg.carrier_loop.center_mm)[0], y: val(cfg.carrier_loop.center_mm)[1] };
  const first = val(cfg.hook.first_azimuth_deg), used = new Set(), side = val(st.rail_side);
  return items.map((it, index) => {
    const [px, py] = frame.posToLocal([it.pos[1], it.pos[0], 0]).map((v) => v * 1000);
    const az = Math.atan2(py, px) / RAD, slot = Math.round((az - first) / 60), hookAz = first + 60 * slot;
    if (used.has(((slot % 6) + 6) % 6)) throw new Error(`dua payload ${type} jatuh ke hook yang sama; periksa machine_yaw_deg mesin ${type}`);
    used.add(((slot % 6) + 6) % 6);
    const off = Math.atan2(Math.sin((az - hookAz) * RAD), Math.cos((az - hookAz) * RAD)) / RAD;
    // carrier sudut (rail tidak segaris hook): m = +1 di kiri garis hook, -1 cerminannya, 0 = carrier biasa
    const m = st.corner && Math.abs(off) > 5 ? Math.sign(off) : 0, v = m ? st.corner : c, flip = (p) => [p[0], p[1] * (m || 1), ...p.slice(2)];
    const center = flip(val(v.payload_center_mm)), co = Math.cos(hookAz * RAD), si = Math.sin(hookAz * RAD);
    const ex = center[0] * co - center[1] * si, ey = center[0] * si + center[1] * co;
    const loop = loopPoints(loopCfg, loopCfg.x, loopCfg.y), pts = carrierPoints(c, loop, center, m ? m * val(v.payload_yaw_deg) : 0);
    const s = val(c.size_mm);
    return {
      type, index, g: 1, side: 1, k: hookAz, yawDeg: hookAz, dirDeg: Math.atan2(py - ey, px - ex) / RAD,
      travelMm: Math.hypot(px - ex, py - ey), massKg: massKg + val(c.mass_kg), inertiaBoxMm: c.inertia_box_mm ? val(c.inertia_box_mm) : [s, s, s],
      // sisi rail: +1 kiri, -1 kanan (dilihat ke luar). outer = ke arah belokan rail
      railSide: side === 'left' ? 1 : side === 'right' ? -1 : off < -1 ? -1 : 1,
      ropeTieMm: v.rope_tie_mm || st.rope_tie_mm ? flip(val(v.rope_tie_mm ?? st.rope_tie_mm)) : null,
      variant: m > 0 ? 'kiri' : m < 0 ? 'kanan' : 'tengah', landingMm: flip(val((m ? st.corner : st.release).landing_offset_mm)),
      com: flip(val(v.com_mm)), loop, pts, nFloor: pts.length, nShell: pts.length, floorDamping: val(c.floor_damping_ns_m),
      contactScale: (massKg + val(c.mass_kg)) / refMassKg,
      ball: val(c.shape) === 'ball' ? { center, radiusMm: s / 2 } : null,
    };
  });
}

/** Tembok dan batas lapangan dari data/arena.json di kerangka mesin, untuk HookRig.setWalls. Ukurannya sama dengan tembok drone. */
function wallsLocal(arena, frame, opts) {
  const at = ([x, y]) => frame.posToLocal([y, x, 0]), [W, H] = arena.size_m.value;
  return {
    half: opts.wallHalfThicknessM ?? DEFAULT_WORLD_PARAMS.wallHalfThicknessM.value,
    height: arena.wall_height_m?.value ?? opts.wallHeightM ?? DEFAULT_WORLD_PARAMS.wallHeightM.value,
    list: arena.walls.map((w) => {
      const a = at(w.p1), b = at(w.p2), len = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      return { id: w.id, a: [a[0], a[1]], u, n: [-u[1], u[0]], len };
    }),
    bounds: [[[0, 0], [1, 0]], [[0, 0], [0, 1]], [[W, H], [-1, 0]], [[W, H], [0, -1]]].map(([on, [nx, ny]]) => {
      const n = frame.vecToLocal([ny, nx, 0]), q = at(on);
      return { n: [n[0], n[1]], c: n[0] * q[0] + n[1] * q[1] };
    }),
  };
}

/** Satu mesin di satu pickup zone. */
export class WinchStation {
  /** id: 'pantry' atau kunci pada cfg.stations. worldOpts: tinggi dan tebal tembok, sama dengan resolveDroneCollisions. */
  constructor(id, arena, cfg, missionCfg, servos, worldOpts = {}) {
    this.id = id;
    this.cfg = cfg;
    this.servos = servos;
    const st = id === 'pantry' ? null : cfg.stations[id];
    this.station = st;
    this.zoneId = st ? val(st.zone) : 'pickup_pantry';
    const start = arena.payload_start[st ? val(st.start_key) : 'pantry_beanbags'];
    this.frame = new MachineFrame(start.center, val((st ?? cfg.machine).machine_yaw_deg), val(cfg.flying_unit.cad_forward_deg));
    this.typeOf = st ? { 1: val(st.payload) } : { 1: 'green_beanbag', '-1': 'red_beanbag' };
    this.groups = Object.keys(this.typeOf).map(Number).sort((a, b) => b - a);
    const mass = (t) => missionCfg.payloads.find((p) => p.id === t).mass_kg.value;
    this.specs = st
      ? stationSpecs(cfg, st, this.frame, start.items, this.typeOf[1], mass(this.typeOf[1]), mass('green_beanbag') + val(cfg.carrier.mass_kg))
      : pantrySpecs(cfg, mass('green_beanbag'));
    for (const s of this.specs) {
      const est = PAYLOAD_PHYSICS_ESTIMATE[s.type];
      s.restitution = est.restitution;
      s.wallFriction = est.friction;
    }
    this.walls = wallsLocal(arena, this.frame, worldOpts);
    this.load = this.machineLoad();
    this.dockZ = val(cfg.flying_unit.parked_height_mm) / 1000;
    this.setupFunnel();
    this.reset();
  }

  /**
   * Ring spool dan beban motor. Ring terkecil memakai spool_core_mm; rail yang lebih panjang mendapat ring lebih besar
   * dengan perbandingan jarak tarik, sehingga semua payload mentok bersamaan pada satu putaran poros.
   */
  machineLoad(g = 9.80665) {
    const m = this.cfg.machine, half = val(m.rope_half_thickness_mm), rho = val(m.spool_core_mm) / 2 + half;
    const travelMm = Math.min(...this.specs.map((s) => s.travelMm));
    const omega = (val(m.motor_rpm) / 60) * 2 * Math.PI, mu = val(m.rail_friction);
    let torque = 0;
    for (const s of this.specs) {
      s.rho = (rho * s.travelMm) / travelMm;
      s.coreMm = 2 * (s.rho - half);
      s.woundMm = Math.sqrt((s.coreMm / 2) ** 2 + (s.travelMm * val(m.rope_diameter_mm) ** 2) / (val(m.groove_width_mm) * Math.PI)); // jari-jari lilitan penuh
      if (s.g > 0) torque += s.massKg * g * mu * s.rho * 0.001;
    }
    return {
      rho, travelMm, speedMmS: omega * rho, turnRad: travelMm / rho, omega, timeS: travelMm / rho / omega,
      tensionN: this.specs[0].massKg * g * mu, torqueNm: torque * val(m.torque_margin),
    };
  }

  setupFunnel() {
    const [bz0, bz1, ba0, ba1] = val(this.cfg.dock.top_base_mm).map((v) => v / 1000);
    const [sz0, sz1, sa0, sa1] = val(this.cfg.dock.shell_mm).map((v) => v / 1000);
    const slope = (sa0 - sa1) / (sz1 - sz0);
    this.funnel = {
      slope, base: ba0,
      gap: Math.min(sa0 - slope * (bz0 - sz0) - ba0, sa0 - slope * (bz1 - sz0) - ba1), // celah saat duduk penuh
      topZ: this.dockZ + (bz1 - sz0), // tinggi origin saat bibir corong setinggi puncak TOP BASE
      blockR: sa0 + ba1, // di luar jarak ini corong tidak lagi mengenai puncak TOP BASE
    };
    this.funnel.captureR = this.funnel.gap + slope * (this.funnel.topZ - this.dockZ);
  }

  reset() {
    this.rig = new HookRig(this.cfg, this.servos, this.specs);
    this.rig.setWalls(this.walls);
    this.turned = { 1: 0, '-1': 0 }; // putaran spool (rad) tiap kelompok
    this.lifted = { 1: false, '-1': false };
    this.catchLimit = { 1: 6, '-1': 6 };
    this.motor = 0; // +1 CW, -1 CCW, 0 berhenti
    this.docked = false;
    this.inFunnel = false;
    this.wrench = { force: [0, 0, 0], moment: [0, 0, 0] };
    for (const b of this.rig.bodies) this.rig.place(b, b.travelMm);
  }

  groupOf(type) { return this.groups.find((g) => this.typeOf[g] === type) ?? 0; }
  /** Sisa jarak (mm) carrier ke pusat. */
  remaining(b) { return Math.max(0, b.travelMm - this.turned[b.g] * b.rho); }

  /** Posisi benda di denah arena [x, y]. */
  bodyArenaXY(b) {
    const [n, e] = this.frame.posToNed(b.p);
    return [e, n];
  }

  /** Pasangkan tiap carrier ke payload sejenis di lapangan. items: [{ type, pos }]. Galat bila denah tidak cocok. */
  matchField(items, tolM = 0.05) {
    return this.rig.bodies.map((b) => {
      const [x, y] = this.bodyArenaXY(b);
      let best = null, bd = Infinity;
      for (const it of items) {
        if (it.type !== b.type) continue;
        const d = Math.hypot(it.pos[0] - x, it.pos[1] - y);
        if (d < bd) { bd = d; best = it; }
      }
      if (!best || bd > tolM) throw new Error(`rail ${b.k.toFixed(0)} derajat tidak cocok dengan ${b.type} di arena.json (jarak ${bd.toFixed(3)} m); periksa machine_yaw_deg`);
      return best;
    });
  }

  // ---- Dok TOP BASE ----
  /** Yaw NED (rad) terdekat dari yawRad yang membuat hook sejajar rail (simetri 60 derajat). */
  alignedYaw(yawRad) {
    const az = this.frame.yawToLocalDeg(yawRad);
    // hook ada di first+60i terhadap +x CAD; carrier membutuhkan hook di 30+60n (kerangka mesin)
    const base = 30 - val(this.cfg.hook.first_azimuth_deg) + this.frame.cadForwardDeg;
    return this.frame.localDegToYaw(base + 60 * Math.round((az - base) / 60));
  }

  /** Geser yaw parkir (rad, NED) ke tengah rentang pengaitan yang aman; hanya beanbag yang ovalnya tidak segaris hook. */
  yawBias(type) {
    const deg = this.station ? 0 : val(this.cfg.machine.dock_yaw_bias_deg);
    return -deg * this.groupOf(type) * RAD; // derajat berlawanan jarum jam -> yaw NED searah jarum jam
  }

  /** Perbarui status dok dari kontak: parkir = rata, bertumpu di BASE, dan di dalam celah corong. */
  updateDock(unit, seated) {
    const f = this.funnel, r = Math.hypot(unit.o[0], unit.o[1]), z = unit.o[2], up = unit.R[8];
    this.inFunnel = z < f.topZ && z > this.dockZ - 0.02 && r < f.captureR + 0.004 && up > 0.94;
    this.docked = this.inFunnel && seated && r < f.gap + 0.003 && Math.abs(z - this.dockZ) < 0.012 && up > 0.998
      && Math.hypot(unit.v[0], unit.v[1], unit.v[2]) < 0.06;
  }

  // ---- Motor ----
  progress(type) { return this.turned[this.groupOf(type)] / this.load.turnRad; }
  /** Kelompok yang sudah di pusat tetapi belum diangkat, atau 0. */
  readyGroup() { return this.groups.find((g) => this.turned[g] >= this.load.turnRad && !this.lifted[g]) ?? 0; }
  /** Masih bisa memberi payload jenis ini? Tiap kelompok hanya ditarik sekali. */
  available(type) { const g = this.groupOf(type); return g !== 0 && !this.lifted[g]; }

  /**
   * Minta motor menarik satu kelompok. Interlock: unit harus parkir dan kelompok lain tidak sedang menunggu di pusat.
   * limit: jumlah payload yang boleh dikait; hook sisanya dibuka saat unit naik (aturan unlock).
   */
  pull(type, limit = 6) {
    const g = this.groupOf(type);
    if (!g) return { ok: false, reason: 'mesin ini tidak punya payload itu' };
    if (!this.docked) return { ok: false, reason: 'parkir dulu di TOP BASE' };
    if (this.lifted[g]) return { ok: false, reason: 'kelompok ini sudah diangkat' };
    if (this.groups.includes(-g) && !this.lifted[-g] && this.turned[-g] > 0) return { ok: false, reason: 'angkat dulu warna yang sudah ditarik' };
    this.catchLimit[g] = Math.min(6, limit);
    if (this.turned[g] >= this.load.turnRad) return { ok: true, done: true };
    this.motor = g;
    return { ok: true };
  }

  stepMotor(dt, x, cgBody) {
    const g = this.motor;
    if (!g) return;
    if (!this.docked) { this.motor = 0; return; } // interlock: unit lepas landas, motor berhenti
    this.turned[g] = Math.min(this.load.turnRad, this.turned[g] + this.load.omega * dt);
    for (const b of this.rig.bodies) if (b.g === g) this.rig.place(b, this.remaining(b));
    if (this.turned[g] < this.load.turnRad - 1e-9) return;
    this.turned[g] = this.load.turnRad;
    this.motor = 0;
    this.rig.wake(g, this.frame.unitFromState(x, cgBody));
  }

  hooked() { return this.rig.bodies.filter((b) => b.on).length; }

  /**
   * Payload yang tertinggal di pusat: tidur saat unit jauh (hemat hitungan), bangun lagi saat unit mendekat,
   * jadi pengaitan bisa dicoba ulang. Benda yang masih di rail tidak ikut.
   */
  tendLeft(x, cgBody, isLeft) {
    const near = -x[2] < 0.6 && Math.hypot(x[1] - this.frame.center[0], x[0] - this.frame.center[1]) < 0.6;
    let unit = null;
    for (const b of this.rig.bodies) {
      if (!b.dyn || !isLeft(b)) continue;
      if (!near) { if (b.rest > 0.5) b.asleep = true; continue; }
      if (b.asleep) { b.asleep = false; b.rest = 0; }
      if (!b.on && -x[2] > this.funnel.topZ) this.rig.pairHook(b, unit ??= this.frame.unitFromState(x, cgBody));
    }
  }

  /** Kelompok yang tertinggal di pusat setelah unit pernah naik, atau 0. */
  leftGroup() { return this.rig.bodies.find((b) => b.dyn && b.item?.state === 'field' && this.lifted[b.g])?.g ?? 0; }

  /** Arah hidung terhadap rail (derajat, + = terlalu ke kanan/searah jarum jam). Hook hanya sejajar tiap 60 derajat. */
  noseError(yawRad) {
    const d = (yawRad - this.alignedYaw(yawRad)) / RAD;
    return d - 360 * Math.round(d / 360);
  }

  /** Apakah arah hidung sekarang aman untuk mengait kelompok g? Batas dari data/winch.json. */
  noseSafe(errDeg, g) {
    const [bad, good] = val(this.cfg.hook.nose_window_deg), e = this.station ? null : errDeg * g;
    return e === null ? Math.abs(errDeg) < val(this.cfg.hook.nose_window_station_deg) : e > bad && e < good;
  }
}

/** Semua mesin di arena plus servo hook unit terbang. */
export class WinchSystem {
  constructor(arena, cfg, missionCfg, worldOpts = {}) {
    this.cfg = cfg;
    this.gearZ = val(cfg.flying_unit.gear_height_mm) / 1000;
    this.subH = val(cfg.sim.substep_s);
    this.contact = new UnitContact(cfg);
    this.tipCos = Math.cos(val(cfg.unit_contact.tip_over_deg) * RAD);
    this.servos = new HookServos(cfg);
    const ids = ['pantry', ...Object.keys(cfg.stations ?? {})];
    this.stations = ids.map((id) => new WinchStation(id, arena, cfg, missionCfg, this.servos, worldOpts));
    this.pantry = this.stations[0];
    this.reset();
  }

  reset() {
    this.servos = new HookServos(this.cfg);
    for (const s of this.stations) { s.servos = this.servos; s.reset(); }
    this.acc = 0;
    this.hookAcc = 0;
    this.payloadWrench = { force: [0, 0, 0], moment: [0, 0, 0] };
    this.contactWrench = { force: [0, 0, 0], moment: [0, 0, 0] };
    this.groundT = 0; // lama sejak terakhir menyentuh (s)
    this.tipT = 0;
    this.perchT = 0;
    this.perched = false;
  }

  /** Gaya dan momen total untuk physics/drone.js: payload di hook + kontak badan. */
  get wrench() {
    const a = this.payloadWrench, b = this.contactWrench, sum = (k) => a[k].map((v, i) => v + b[k][i]);
    return { force: sum('force'), moment: sum('moment') };
  }

  /** Mesin yang menangani jenis payload ini, atau null (payload memakai timer lama). */
  stationFor(type) { return this.stations.find((s) => s.groupOf(type)) ?? null; }
  stationInZone(zoneId) { return this.stations.find((s) => s.zoneId === zoneId) ?? null; }
  /** Mesin tempat unit sedang parkir, atau null. */
  get docked() { return this.stations.find((s) => s.docked) ?? null; }
  /** Mesin yang motornya sedang berputar, atau null. */
  get pulling() { return this.stations.find((s) => s.motor) ?? null; }
  *bodies() { for (const s of this.stations) for (const b of s.rig.bodies) yield b; }
  hooked() { return this.stations.reduce((n, s) => n + s.hooked(), 0); }

  /**
   * Gaya kontak badan unit pada state x (setelah tabrakan dinding). Dipakai drone.js pada langkah berikutnya.
   * Mengembalikan { onGround, impact, tipped }: impact = laju turun saat mulai menyentuh, tipped = terguling.
   */
  contactStep(x, cgBody, dt) {
    const F = [0, 0, 0], M = [0, 0, 0], q = [x[6], x[7], x[8], x[9]];
    let touch = 0, bodyN = 0, up = 1, tipOnly = false;
    // mesin terdekat menangani lantai sekaligus; mesin lain di zona berjauhan
    let near = this.stations[0], best = Infinity;
    for (const s of this.stations) {
      const d = Math.hypot(x[1] - s.frame.center[0], x[0] - s.frame.center[1]);
      if (d < best) { best = d; near = s; }
      s.docked = false;
      s.inFunnel = false;
    }
    if (-x[2] < 0.5) {
      const unit = near.frame.unitFromState(x, cgBody), c = this.contact.compute(unit, best < 0.4);
      const w = near.frame.wrenchToPhysics(c.F, c.T, q);
      for (let i = 0; i < 3; i++) { F[i] = w.force[i]; M[i] = w.moment[i]; }
      touch = c.floorN + c.seatN + c.tipN + c.bodyN;
      bodyN = c.bodyN;
      this.tipHold = c.tipN > 0 ? 0 : (this.tipHold ?? 1) + dt;
      tipOnly = this.tipHold < 0.05 && c.floorN + c.seatN === 0;
      up = unit.R[8];
      this.seatT = c.seatN > 0 ? 0 : (this.seatT ?? 1) + dt; // bibir bisa berkedip lepas-sentuh sesaat
      if (best < 0.4) near.updateDock(unit, this.seatT < 0.03);
    }
    // tersangkut: bertumpu di ujung TOP BASE, bukan di dalam corong; hanya tegak selama motor menahan guling
    this.perchT = tipOnly && !near.inFunnel && up > this.tipCos ? this.perchT + dt : 0;
    this.perched = this.perchT > 0.4;
    const before = this.groundT;
    this.groundT = touch > 0 ? 0 : before + dt;
    this.contactWrench = { force: F, moment: M };
    this.tipT = touch > 0 && up < this.tipCos ? this.tipT + dt : 0;
    return { onGround: this.groundT < 0.03, impact: touch > 0 && before > 0.05 ? Math.max(0, x[5]) : 0, tipped: this.tipT > 0.3, bodyN };
  }

  /** Buka hook yang membawa benda b. */
  release(b) { this.servos.open(b.hook, val(this.cfg.hook.open_hold_s), b.side); }
  /** Buka semua hook (saklar lepas ditahan tanpa muatan). Arah putar mengikuti payload yang menunggu di mesin terdekat. */
  openAll(x) {
    const d = (s) => Math.hypot(x[1] - s.frame.center[0], x[0] - s.frame.center[1]);
    const near = this.stations.reduce((a, b) => (d(b) < d(a) ? b : a));
    const left = near.rig.bodies.find((b) => b.dyn && b.item?.state === 'field');
    for (let i = 0; i < 6; i++) this.servos.open(i, 0.05, left?.side ?? 1);
  }
  releasing(b) { return this.servos.isOpen(b.hook); }

  /**
   * Majukan motor, servo, dan fisika payload selama dt.
   * x: state drone setelah tabrakan; cgBody: CG terhadap origin badan (FRD).
   * Gaya payload disimpan di payloadWrench; total ada di this.wrench.
   */
  step(dt, x, cgBody) {
    for (const s of this.stations) s.stepMotor(dt, x, cgBody);
    this.acc += dt;
    if (this.acc < this.subH - 1e-9) return;
    const h = this.acc;
    this.acc = 0;
    this.servos.step(h);
    const force = [0, 0, 0], moment = [0, 0, 0], q = [x[6], x[7], x[8], x[9]];
    this.hookAcc += h;
    const check = this.hookAcc >= 0.01;
    if (check) this.hookAcc = 0;
    for (const s of this.stations) {
      if (!s.rig.active) continue;
      const unit = s.frame.unitFromState(x, cgBody);
      const { F, T } = s.rig.step(h, unit);
      const w = s.frame.wrenchToPhysics(F, T, q);
      for (let i = 0; i < 3; i++) { force[i] += w.force[i]; moment[i] += w.moment[i]; }
      if (check) s.rig.updateHooked(unit);
    }
    this.payloadWrench = { force, moment };
  }
}
