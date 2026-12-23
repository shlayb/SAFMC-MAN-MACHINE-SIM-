// SPDX-License-Identifier: GPL-3.0-only
// Mesin penarik beanbag di pantry: dua spool satu motor, 12 rail, dok TOP BASE, servo hook.
// Menggantikan t_pickup per payload khusus untuk beanbag. Semua angka dari data/winch.json.
// Modul murni tanpa Three.js, deterministik.
import { BeanbagRig } from '../physics/beanbagRig.js';
import { MachineFrame } from './zup.js';

const val = (o) => o.value;
const RAD = Math.PI / 180;
export const GROUP_OF = { green_beanbag: 1, red_beanbag: -1 };
export const TYPE_OF = { 1: 'green_beanbag', '-1': 'red_beanbag' };

/** Komponen massa unit terbang dari data/winch.json (untuk computeDynamicMass). */
export function flyingUnitItem(winchCfg, massKg = val(winchCfg.flying_unit.mass_kg)) {
  const s = massKg / val(winchCfg.flying_unit.mass_kg);
  const [ix, iy, iz] = val(winchCfg.flying_unit.inertia_kgm2);
  return { m: massKg, r: [0, 0, 0], J: [ix * s, 0, 0, 0, iy * s, 0, 0, 0, iz * s] };
}

/** Kinematika dan beban motor: waktu tarik, kecepatan, tarikan tali, torsi. */
export function winchLoad(cfg, bagMassKg, g = 9.80665) {
  const m = cfg.machine;
  const rho = val(m.spool_core_mm) / 2 + val(m.rope_half_thickness_mm);
  const speedMmS = (val(m.motor_rpm) / 60) * 2 * Math.PI * rho;
  const travelMm = val(m.slider_start_mm) - val(m.slider_end_mm);
  const tensionN = (bagMassKg + val(cfg.carrier.mass_kg)) * g * val(m.rail_friction);
  return { rho, speedMmS, travelMm, timeS: travelMm / speedMmS, tensionN, torqueNm: 6 * tensionN * val(m.torque_margin) * rho * 0.001 };
}

export class WinchSystem {
  constructor(arena, cfg, missionCfg) {
    this.arena = arena;
    this.cfg = cfg;
    this.bagMassKg = missionCfg.payloads.find((p) => p.id === 'green_beanbag').mass_kg.value;
    this.start = arena.payload_start.pantry_beanbags;
    this.frame = new MachineFrame(this.start.center, val(cfg.machine.machine_yaw_deg), val(cfg.flying_unit.cad_forward_deg));
    this.load = winchLoad(cfg, this.bagMassKg);
    this.r0 = val(cfg.machine.slider_start_mm);
    this.dockZ = val(cfg.flying_unit.parked_height_mm) / 1000;
    this.gearZ = val(cfg.flying_unit.gear_height_mm) / 1000;
    this.subH = val(cfg.sim.substep_s);

    // Geometri corong di atas TOP BASE (meter)
    const [bz0, bz1, ba0, ba1] = val(cfg.dock.top_base_mm).map((v) => v / 1000);
    const [sz0, sz1, sa0, sa1] = val(cfg.dock.shell_mm).map((v) => v / 1000);
    const slope = (sa0 - sa1) / (sz1 - sz0);
    this.funnel = {
      slope, base: ba0,
      gap: Math.min(sa0 - slope * (bz0 - sz0) - ba0, sa0 - slope * (bz1 - sz0) - ba1), // celah saat duduk penuh
      topZ: this.dockZ + (bz1 - sz0), // tinggi origin saat bibir corong setinggi puncak TOP BASE
      blockR: sa0 + ba1, // di luar jarak ini corong tidak lagi mengenai puncak TOP BASE
    };
    this.funnel.captureR = this.funnel.gap + slope * (this.funnel.topZ - this.dockZ);
    this.reset();
  }

  reset() {
    this.rig = new BeanbagRig(this.cfg, this.bagMassKg);
    this.pulled = { 1: 0, '-1': 0 }; // jarak tarik (mm) tiap kelompok
    this.lifted = { 1: false, '-1': false };
    this.motor = 0; // +1 CW (hijau), -1 CCW (merah), 0 berhenti
    this.spoolAngle = { 1: 0, '-1': 0 };
    this.docked = false;
    this.inFunnel = false;
    this.openTimer = 0;
    this.acc = 0;
    this.hookAcc = 0;
    this.unit = null;
    this.wrench = { force: [0, 0, 0], moment: [0, 0, 0] };
    for (const b of this.rig.bodies) this.rig.place(b, this.r0);
  }

  /** Posisi awal beanbag (denah arena) milik satu body. */
  bodyArenaXY(b) {
    const [n, e] = this.frame.posToNed(b.p);
    return [e, n];
  }

  /** Pasangkan tiap body ke beanbag warna sama di lapangan. items: [{ type, pos }]. Galat bila denah tidak cocok. */
  matchField(items, tolM = 0.05) {
    return this.rig.bodies.map((b) => {
      const [x, y] = this.bodyArenaXY(b);
      let best = null, bd = Infinity;
      for (const it of items) {
        if (GROUP_OF[it.type] !== b.g) continue;
        const d = Math.hypot(it.pos[0] - x, it.pos[1] - y);
        if (d < bd) { bd = d; best = it; }
      }
      if (!best || bd > tolM) throw new Error(`rail ${b.k} derajat tidak cocok dengan beanbag ${TYPE_OF[b.g]} di arena.json (jarak ${bd.toFixed(3)} m); periksa machine_yaw_deg`);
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

  /**
   * Kontak unit dengan TOP BASE setelah tabrakan arena. Mengubah x (state 18 angka) di tempat.
   * Corong memandu posisi dan yaw; di luar daerah tangkap unit duduk di puncak atau tertahan di samping.
   */
  constrainUnit(prev, x) {
    const f = this.funnel, [cx, cy] = this.frame.center;
    let dx = x[1] - cx, dy = x[0] - cy;
    const r = Math.hypot(dx, dy), z = -x[2], prevZ = -prev[2];
    this.docked = false;
    if (z >= f.topZ || r >= f.blockR) { this.inFunnel = false; return { onGround: false, impact: 0 }; }

    if (!this.inFunnel) {
      if (prevZ < f.topZ - 1e-6 && Math.hypot(prev[1] - cx, prev[0] - cy) >= f.blockR) {
        x[0] = prev[0]; x[1] = prev[1]; x[3] = 0; x[4] = 0; // tertahan sisi TOP BASE
        return { onGround: false, impact: 0 };
      }
      if (r > f.captureR) return this.settle(x, f.topZ); // bibir corong duduk di puncak TOP BASE
      this.inFunnel = true;
    }
    const depth = Math.max(0, z - this.dockZ), rMax = f.gap + f.slope * depth;
    if (r > rMax) {
      const nx = dx / r, ny = dy / r, vr = x[4] * nx + x[3] * ny;
      dx = nx * rMax; dy = ny * rMax;
      x[1] = cx + dx; x[0] = cy + dy;
      if (vr > 0) { x[4] -= vr * nx; x[3] -= vr * ny; }
    }
    this.limitYaw(x, rMax);
    if (z > this.dockZ) return { onGround: false, impact: 0 };
    this.docked = true;
    return this.settle(x, this.dockZ);
  }

  /** Celah segi enam membatasi salah arah yaw; makin turun makin lurus. */
  limitYaw(x, gap) {
    const max = 30 - Math.acos(Math.min(1, Math.cos(30 * RAD) * (1 + gap / this.funnel.base))) / RAD;
    if (max >= 30) return;
    const [w, a, b, c] = [x[6], x[7], x[8], x[9]];
    const yaw = Math.atan2(2 * (w * c + a * b), 1 - 2 * (b * b + c * c));
    let err = yaw - this.alignedYaw(yaw);
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const lim = max * RAD;
    if (Math.abs(err) <= lim) return;
    const t = (Math.sign(err) * lim - err) / 2, s = Math.sin(t), k = Math.cos(t);
    // rotasi terhadap sumbu D dunia: q = qz(t) * q
    x[6] = k * w - s * c; x[7] = k * a - s * b; x[8] = k * b + s * a; x[9] = k * c + s * w;
    if (x[12] * err > 0) x[12] = 0;
  }

  settle(x, z) {
    const impact = Math.max(0, x[5]);
    x[2] = -z;
    x[3] = 0; x[4] = 0; if (x[5] > 0) x[5] = 0;
    x[10] = x[11] = x[12] = 0;
    const yaw = Math.atan2(2 * (x[6] * x[9] + x[7] * x[8]), 1 - 2 * (x[8] * x[8] + x[9] * x[9]));
    x[6] = Math.cos(yaw / 2); x[7] = 0; x[8] = 0; x[9] = Math.sin(yaw / 2);
    return { onGround: true, impact };
  }

  // ---- Motor dan servo ----
  progress(type) { return this.pulled[GROUP_OF[type]] / this.load.travelMm; }
  /** Kelompok yang sudah di pusat tetapi belum diangkat, atau 0. */
  readyGroup() { return [1, -1].find((g) => this.pulled[g] >= this.load.travelMm && !this.lifted[g]) ?? 0; }
  /** Masih bisa memberi 6 beanbag warna ini? */
  available(type) { return !this.lifted[GROUP_OF[type]]; }

  /** Minta motor menarik satu warna. Interlock: unit harus parkir dan warna lain tidak sedang menunggu di pusat. */
  pull(type) {
    const g = GROUP_OF[type];
    if (!this.docked) return { ok: false, reason: 'parkir dulu di TOP BASE' };
    if (this.lifted[g]) return { ok: false, reason: 'warna ini sudah diangkat' };
    const other = -g;
    if (!this.lifted[other] && this.pulled[other] > 0) return { ok: false, reason: 'angkat dulu warna yang sudah ditarik' };
    if (this.pulled[g] >= this.load.travelMm) return { ok: true, done: true };
    this.motor = g;
    return { ok: true };
  }

  /** Buka semua hook yang membawa payload (atau satu saja bila oneOnly). */
  open(oneOnly = false) {
    const loaded = this.rig.bodies.filter((b) => b.on);
    for (const b of oneOnly ? loaded.slice(0, 1) : loaded) this.rig.hooks[b.hook].goal = val(this.cfg.hook.servo_open_deg) * b.g;
    if (loaded.length) this.openTimer = val(this.cfg.hook.open_hold_s);
    return loaded.length;
  }

  /**
   * Majukan motor, servo, dan fisika payload selama dt.
   * x: state drone setelah tabrakan; cgBody: CG terhadap origin badan (FRD).
   * Hasil gaya/momen untuk langkah fisika berikutnya ada di this.wrench.
   */
  step(dt, x, cgBody) {
    if (this.motor) {
      const g = this.motor;
      if (!this.docked) this.motor = 0; // interlock: unit lepas landas, motor berhenti
      else {
        const ds = Math.min(this.load.speedMmS * dt, this.load.travelMm - this.pulled[g]);
        this.pulled[g] += ds;
        this.spoolAngle[g] += ds / this.load.rho;
        for (const b of this.rig.bodies) if (b.g === g) this.rig.place(b, this.r0 - this.pulled[g]);
        if (this.pulled[g] >= this.load.travelMm - 1e-9) {
          this.pulled[g] = this.load.travelMm;
          this.motor = 0;
          this.rig.wake(g, this.frame.unitFromState(x, cgBody));
        }
      }
    }
    if (this.openTimer > 0 && (this.openTimer -= dt) <= 0) for (const h of this.rig.hooks) h.goal = val(this.cfg.hook.servo_up_deg);

    this.acc += dt;
    if (this.acc < this.subH - 1e-9) return this.wrench;
    const h = this.acc;
    this.acc = 0;
    const unit = (this.unit = this.frame.unitFromState(x, cgBody));
    const { F, T } = this.rig.step(h, unit);
    this.wrench = this.frame.wrenchToPhysics(F, T, [x[6], x[7], x[8], x[9]]);
    if ((this.hookAcc += h) >= 0.01) { this.hookAcc = 0; this.rig.updateHooked(unit); }
    return this.wrench;
  }

  hooked() { return this.rig.bodies.filter((b) => b.on).length; }
}
