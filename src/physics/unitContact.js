// SPDX-License-Identifier: GPL-3.0-only
// Kontak badan unit terbang (corong, guard, baterai) dengan lantai, BASE, dan TOP BASE.
// Semua kontak adalah gaya pegas-redam + gesekan di titiknya sendiri, jadi unit yang bertumpu di satu sisi akan terguling.
// Kerangka mesin, Z ke atas, SI (geometri konfigurasi mm). Modul murni, deterministik.
import { frustum } from './hookRig.js';

const RAD = Math.PI / 180;
const mm = 0.001;
const val = (o) => o.value;

/** Titik keliling segi enam ber-apotema a pada tinggi z; n titik tiap sisi (termasuk satu sudut). */
function hexRing(a, z, n) {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const t0 = (60 * i) * RAD, t1 = (60 * (i + 1)) * RAD, R = a / Math.cos(30 * RAD);
    for (let k = 0; k < n; k++) {
      const f = k / n;
      out.push([R * ((1 - f) * Math.cos(t0) + f * Math.cos(t1)), R * ((1 - f) * Math.sin(t0) + f * Math.sin(t1)), z]);
    }
  }
  return out;
}

export class UnitContact {
  constructor(cfg) {
    const c = cfg.unit_contact, o = val(cfg.flying_unit.parked_height_mm);
    this.base = val(cfg.dock.top_base_mm);
    const [z0, z1, a0, a1] = val(cfg.dock.shell_mm);
    this.shell = { z0: (z0 - o) * mm, z1: (z1 - o) * mm, a0: a0 * mm, slope: (a0 - a1) / (z1 - z0) };
    this.shell.ca = 1 / Math.hypot(1, this.shell.slope);
    // titik pada unit (m, kerangka unit): bibir corong rapat supaya tumpuan sempit di ujung TOP BASE tidak terlewat
    this.rim = hexRing(a0, z0 - o, 5).map((p) => p.map((v) => v * mm));
    this.body = val(c.body_points_mm).map((p) => p.map((v) => v * mm));
    // titik pada TOP BASE (m, kerangka mesin) yang bisa menekan dinding dalam corong
    const [bz0, bz1, ba0, ba1] = this.base, at = (z) => ba0 - ((z - bz0) * (ba0 - ba1)) / (bz1 - bz0);
    this.tip = [[bz1, 2], [bz1 - 28, 1], [bz1 - 58, 1], [bz0 + 2, 1]].flatMap(([z, n]) => hexRing(at(z), z, n)).map((p) => p.map((v) => v * mm));
    this.seatZ = val(c.seat_height_mm) * mm;
    this.seatR = val(c.seat_radius_mm) * mm;
    this.wall = val(c.shell_wall_mm) * mm;
    this.k = val(c.stiffness_n_m);
    this.c = val(c.damping_ns_m);
    this.muFloor = val(c.floor_friction);
    this.muShell = val(c.shell_friction);
  }

  /**
   * unit: { p (CG), o (origin), v, w, R } pada kerangka mesin; nearBase: mesin ini ada di dekat unit.
   * Hasil: { F, T (terhadap CG), floorN, seatN, tipN, bodyN } dalam newton.
   */
  compute(unit, nearBase) {
    const { p, o, v, w, R } = unit, F = [0, 0, 0], T = [0, 0, 0], K = this.k, C = this.c;
    const push = (x, y, z, nx, ny, nz, dep, mu) => {
      const rx = x - p[0], ry = y - p[1], rz = z - p[2];
      let vx = v[0] + w[1] * rz - w[2] * ry, vy = v[1] + w[2] * rx - w[0] * rz, vz = v[2] + w[0] * ry - w[1] * rx;
      const vn = vx * nx + vy * ny + vz * nz, N = K * dep - C * vn;
      if (!(N > 0)) return 0;
      vx -= nx * vn; vy -= ny * vn; vz -= nz * vn;
      const s = (mu * N) / (Math.sqrt(vx * vx + vy * vy + vz * vz) + 0.02);
      const fx = nx * N - vx * s, fy = ny * N - vy * s, fz = nz * N - vz * s;
      F[0] += fx; F[1] += fy; F[2] += fz;
      T[0] += ry * fz - rz * fy; T[1] += rz * fx - rx * fz; T[2] += rx * fy - ry * fx;
      return N;
    };
    let floorN = 0, seatN = 0, tipN = 0, bodyN = 0;
    const o0 = o[0], o1 = o[1], o2 = o[2], [r0, r1, r2, r3, r4, r5, r6, r7, r8] = R;

    if (o[2] < 0.45) {
      for (const q of this.rim) {
        const z = o2 + r6 * q[0] + r7 * q[1] + r8 * q[2];
        if (z >= (nearBase ? 0.121 : 0)) continue;
        const x = o0 + r0 * q[0] + r1 * q[1] + r2 * q[2], y = o1 + r3 * q[0] + r4 * q[1] + r5 * q[2], d2 = x * x + y * y;
        if (nearBase && d2 < this.seatR * this.seatR && z < this.seatZ && z > this.seatZ - 0.025) seatN += push(x, y, z, 0, 0, 1, this.seatZ - z, this.muShell);
        else if (z < 0) floorN += push(x, y, z, 0, 0, 1, -z, this.muFloor);
        if (nearBase && d2 < 0.0058) {
          const f = frustum(x * 1000, y * 1000, z * 1000, this.base);
          if (f) tipN += push(x, y, z, f[0], f[1], f[2], f[3] * mm, this.muShell);
        }
      }
      for (const q of this.body) {
        const z = o2 + r6 * q[0] + r7 * q[1] + r8 * q[2];
        if (z >= (nearBase ? 0.121 : 0)) continue;
        const x = o0 + r0 * q[0] + r1 * q[1] + r2 * q[2], y = o1 + r3 * q[0] + r4 * q[1] + r5 * q[2];
        if (z < 0) bodyN += push(x, y, z, 0, 0, 1, -z, this.muFloor);
        else if (x * x + y * y < 0.0058) {
          const f = frustum(x * 1000, y * 1000, z * 1000, this.base);
          if (f) bodyN += push(x, y, z, f[0], f[1], f[2], f[3] * mm, this.muShell);
        }
      }
    }

    // TOP BASE menekan dinding dalam corong
    if (nearBase && o[2] < 0.3) {
      const S = this.shell;
      for (const t of this.tip) {
        const dx = t[0] - o[0], dy = t[1] - o[1], dz = t[2] - o[2];
        const uz = R[2] * dx + R[5] * dy + R[8] * dz;
        if (uz < S.z0 || uz > S.z1) continue;
        const ux = R[0] * dx + R[3] * dy + R[6] * dz, uy = R[1] * dx + R[4] * dy + R[7] * dz;
        let h = -1, nx = 0, ny = 0;
        for (let i = 0; i < 6; i++) { const c = COS[i], s = SIN[i], q = ux * c + uy * s; if (q > h) { h = q; nx = c; ny = s; } }
        const dep = (h - (S.a0 - (uz - S.z0) * S.slope)) * S.ca;
        if (dep <= 0 || dep > this.wall) continue; // di dalam rongga, atau sudah di luar corong
        const ax = nx * S.ca, ay = ny * S.ca, az = S.slope * S.ca; // normal keluar dinding, kerangka unit
        tipN += push(t[0], t[1], t[2], R[0] * ax + R[1] * ay + R[2] * az, R[3] * ax + R[4] * ay + R[5] * az, R[6] * ax + R[7] * ay + R[8] * az, dep, this.muShell);
      }
    }
    return { F, T, floorN, seatN, tipN, bodyN };
  }
}
const COS = [30, 90, 150, 210, 270, 330].map((d) => Math.cos(d * RAD)), SIN = [30, 90, 150, 210, 270, 330].map((d) => Math.sin(d * RAD));
