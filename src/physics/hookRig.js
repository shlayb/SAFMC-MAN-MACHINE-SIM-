// SPDX-License-Identifier: GPL-3.0-only
// Fisika kait payload: tiap carrier (beanbag, bola foam, kubus) adalah benda tegar 6-DOF yang hanya
// BERSENTUHAN dengan hook (tidak dilem).
// Port dari sim.js milik pemilik (mesin penarik 12 payload). Bedanya: unit terbang bukan bagian modul ini;
// pose unit datang dari physics/drone.js dan modul ini mengembalikan gaya + momen reaksinya.
// Kerangka: mesin, Z ke atas, SI (geometri konfigurasi dalam mm). Kuaternion benda [x, y, z, w].
// Bola foam saling bersentuhan saat tergantung (kontak bola-bola). Tembok dan batas lapangan menahan payload (setWalls).
// Belum dimodelkan: angin baling-baling, tabrakan antar beanbag/kubus. Modul murni, deterministik.

const RAD = Math.PI / 180;
const mm = 0.001;
const val = (o) => o.value;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hyp = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z); // jauh lebih cepat dari Math.hypot
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist = (a, b) => hyp(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function quatMatXYZW([x, y, z, w]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}
const rot = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const unrot = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];

// Jarak kuadrat terdekat batang p-q (3D) ke ruas hook u-w (bidang z = 0 kerangka hook).
// cp = [vektor hook->batang (3), titik terdekat di hook (2)]
const cp = [0, 0, 0, 0, 0];
function segSeg(p, q, u, w) {
  const d1x = q[0] - p[0], d1y = q[1] - p[1], d1z = q[2] - p[2];
  const d2x = w[0] - u[0], d2y = w[1] - u[1];
  const rx = p[0] - u[0], ry = p[1] - u[1], rz = p[2];
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry, c = d1x * rx + d1y * ry + d1z * rz, b = d1x * d2x + d1y * d2y;
  const den = a * e - b * b;
  let s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0.5;
  let t = (b * s + f) / e;
  if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
  cp[3] = u[0] + d2x * t; cp[4] = u[1] + d2y * t;
  cp[0] = p[0] + d1x * s - cp[3]; cp[1] = p[1] + d1y * s - cp[4]; cp[2] = p[2] + d1z * s;
  return cp[0] * cp[0] + cp[1] * cp[1] + cp[2] * cp[2];
}

const HEX = [30, 90, 150, 210, 270, 330].map((d) => [Math.cos(d * RAD), Math.sin(d * RAD)]);
/** Kerucut segi enam padat (mm): [nx, ny, nz, dalam] bila titik (px, py, pz) ada di dalamnya. */
export function frustum(px, py, pz, [z0, z1, a0, a1]) {
  if (pz <= z0 || pz >= z1) return null;
  const s = (a0 - a1) / (z1 - z0), ca = 1 / hyp(1, s), ap = a0 - (pz - z0) * s;
  let h = -1e9, n = null;
  for (const e of HEX) { const q = px * e[0] + py * e[1]; if (q > h) { h = q; n = e; } }
  const side = (ap - h) * ca;
  if (side <= 0) return null;
  const low = pz - z0, up = z1 - pz, m = Math.min(side, low, up);
  if (m === side) return [n[0] * ca, n[1] * ca, s * ca, m];
  return m === low ? [0, 0, -1, m] : [0, 0, 1, m];
}

/** Enam servo hook milik unit terbang; dipakai bersama oleh semua mesin (pantry, ice cream maker, oven). */
export class HookServos {
  constructor(cfg) {
    const phi0 = val(cfg.hook.first_azimuth_deg);
    this.speed = val(cfg.hook.servo_speed_dps);
    this.up = val(cfg.hook.servo_up_deg);
    this.openDeg = val(cfg.hook.servo_open_deg);
    this.hooks = Array.from({ length: 6 }, (_, i) => {
      const phi = phi0 + 60 * i;
      return { phi, c: Math.cos(phi * RAD), s: Math.sin(phi * RAD), b: this.up, goal: this.up, timer: 0 };
    });
  }

  /** Buka hook i selama holdS detik; side menentukan arah putar (carrier cermin memakai arah sebaliknya). */
  open(i, holdS, side = 1) {
    this.hooks[i].goal = this.openDeg * side;
    this.hooks[i].timer = holdS;
  }

  isOpen(i) { return this.hooks[i].goal !== this.up; }

  step(h) {
    for (const k of this.hooks) {
      if (k.timer > 0 && (k.timer -= h) <= 0) k.goal = this.up;
      k.b += clamp(k.goal - k.b, -this.speed * h, this.speed * h);
    }
  }
}

/**
 * Kumpulan carrier satu mesin. Geometri tiap carrier (mm) ditulis pada sumbu mesin yang diputar yawDeg, pada posisi
 * carrier sudah mentok di pusat. pts = titik kontak: nFloor pertama untuk lantai, nShell pertama untuk corong unit,
 * semuanya untuk TOP BASE.
 */
export class HookRig {
  /**
   * cfg: isi data/winch.json; servos: HookServos bersama.
   * specs: [{ type, g, side, yawDeg, dirDeg, travelMm, massKg, inertiaBoxMm, com, loop: [[x,y,z]..], pts, nFloor, nShell,
   *   restitution, wallFriction }] (dua terakhir hanya untuk tembok)
   */
  constructor(cfg, servos, specs, g = 9.80665) {
    this.g = g;
    const { hook, contact, dock, flying_unit: fu } = cfg;
    this.barR = val(cfg.carrier.loop_bar_radius_mm);
    this.axis = val(hook.axis_mm);
    this.origin = val(fu.parked_height_mm);
    this.topBase = val(dock.top_base_mm);
    this.shell = val(dock.shell_mm);
    this.profile = val(hook.profile_mm);
    this.hookR = val(hook.profile_radius_mm);
    this.servos = servos;
    this.hooks = servos.hooks;
    this.k = Object.fromEntries(Object.entries(contact).map(([key, o]) => [key, val(o)]));

    // Kapsul hook, jari-jari sudah ditambah jari-jari batang pengait
    const pr = this.profile;
    this.segs = [
      ...pr.slice(1).map((w, i) => ({ u: pr[i], w, r: this.hookR })),
      { u: val(hook.hub_mm)[0], w: val(hook.hub_mm)[1], r: val(hook.hub_radius_mm) },
      { u: val(hook.lip_mm)[0], w: val(hook.lip_mm)[1], r: val(hook.lip_radius_mm) },
    ].map((s) => {
      const rr = s.r + this.barR;
      return {
        ...s, rr, x0: Math.min(s.u[0], s.w[0]) - rr, x1: Math.max(s.u[0], s.w[0]) + rr,
        y0: Math.min(s.u[1], s.w[1]) - rr, y1: Math.max(s.u[1], s.w[1]) + rr,
      };
    });
    const lo = (k) => Math.min(...this.segs.map((s) => s[k])), hi = (k) => Math.max(...this.segs.map((s) => s[k]));
    this.reach = { x0: lo('x0'), x1: hi('x1'), y0: lo('y0'), y1: hi('y1'), z: Math.max(...this.segs.map((s) => s.rr)) };

    this.bodies = specs.map((s) => {
      const loc = (p) => [(p[0] - s.com[0]) * mm, (p[1] - s.com[1]) * mm, (p[2] - s.com[2]) * mm];
      const [a, b, c] = s.inertiaBoxMm.map((v) => v * mm), m = s.massKg;
      const cs = s.pts.map(loc), lp = s.loop.map(loc);
      const mid = lp.reduce((q, v) => add(q, v), [0, 0, 0]).map((v) => v / lp.length), outline = [...cs, ...lp];
      return {
        ...s, m, I: [(m / 12) * (b * b + c * c), (m / 12) * (a * a + c * c), (m / 12) * (a * a + b * b)], hook: 0,
        dyn: false, asleep: false, on: false, near: false, floor: false, onWall: false, force: 0, rest: 0,
        outline, outR: Math.max(...outline.map((v) => hyp(v[0], v[1], v[2]))),
        p: [0, 0, 0], v: [0, 0, 0], q: [0, 0, 0, 1], w: [0, 0, 0], R: quatMatXYZW([0, 0, 0, 1]),
        lp, lw: lp.map(() => [0, 0, 0]), cs, mid,
        ballC: s.ball ? loc(s.ball.center) : null, ballR: s.ball ? s.ball.radiusMm * mm : 0, ext: [0, 0, 0], extT: [0, 0, 0],
        low: Math.max(...cs.map((v) => hyp(v[0], v[1], v[2]))) + 0.003, // di bawah tinggi ini lantai mungkin tersentuh
      };
    });
    this.F = [0, 0, 0];
    this.T = [0, 0, 0];
    this.walls = null;
  }

  /**
   * Tembok padat dan batas lapangan, di kerangka mesin (m).
   * list: [{ a: ujung [x, y], u: arah [x, y] satuan, n: tegak lurusnya, len }]; half: setengah tebal; height: tinggi tembok;
   * bounds: [{ n: arah ke dalam lapangan [x, y], c }] dengan n . p >= c di dalam lapangan, berlaku di semua ketinggian.
   */
  setWalls(walls) { this.walls = walls; }

  /** Letakkan carrier di railnya (kinematik); left = jarak (mm) yang masih harus ditarik sampai pusat. */
  place(b, left) {
    const c = Math.cos(b.yawDeg * RAD), e = Math.sin(b.yawDeg * RAD), [x, y, z] = b.com;
    b.p = [(x * c - y * e + left * Math.cos(b.dirDeg * RAD)) * mm, (x * e + y * c + left * Math.sin(b.dirDeg * RAD)) * mm, z * mm];
    b.q = [0, 0, Math.sin((b.yawDeg * RAD) / 2), Math.cos((b.yawDeg * RAD) / 2)];
    b.R = quatMatXYZW(b.q);
    b.v = [0, 0, 0]; b.w = [0, 0, 0];
    b.dyn = b.asleep = b.on = b.near = b.floor = b.onWall = false;
    b.force = b.rest = 0;
  }

  /** Lepaskan satu kelompok dari slider menjadi benda bebas; tiap carrier dipasangkan ke hook terdekat. */
  wake(grp, unit) {
    for (const b of this.bodies) {
      if (b.g !== grp || b.dyn) continue;
      this.pairHook(b, unit);
      b.dyn = true;
    }
  }

  /** Pasangkan carrier ke hook terdekat; diulang saat unit parkir lagi karena hidungnya bisa menghadap arah lain. */
  pairHook(b, unit) {
    const lc = add(b.p, rot(b.R, b.mid));
    let best = Infinity;
    this.hooks.forEach((h, i) => {
      const d = dist(lc, add(unit.o, rot(unit.R, this.hookAxis(h))));
      if (d < best) { best = d; b.hook = i; }
    });
  }

  /** Ada benda yang perlu dihitung? */
  get active() { return this.bodies.some((b) => b.dyn && !b.asleep); }

  hookAxis(h) { return [this.axis[0] * h.c * mm, this.axis[0] * h.s * mm, (this.axis[1] - this.origin) * mm]; }

  /** Jarak mendatar terjauh sudut keranjang dari titik berat (m), untuk uji "masuk bersih" zona. */
  footprintRadius(b) {
    let r = 0;
    for (let i = 0; i < b.nFloor; i++) { const v = rot(b.R, b.cs[i]); r = Math.max(r, hyp(v[0], v[1])); }
    return r;
  }

  /**
   * Majukan semua benda bebas selama h detik.
   * unit: { p (CG), o (origin), v, w, R } di kerangka mesin (world/zup.js).
   * Mengembalikan { F, T }: gaya dan momen terhadap CG yang diterima unit (hukum Newton ketiga).
   */
  step(h, unit) {
    const F = this.F, T = this.T;
    F[0] = F[1] = F[2] = T[0] = T[1] = T[2] = 0;
    if (this.bodies[0].ballR) this.ballContacts();
    for (const b of this.bodies) if (b.dyn && !b.asleep) this.stepBody(b, h, unit);
    return this;
  }

  /** Kontak antar bola (pegas-redam, tanpa gesekan); hasilnya dipakai stepBody sebagai gaya luar. */
  ballContacts() {
    const K = this.k, B = this.bodies, n = B.length, c = [];
    for (const b of B) {
      b.ext[0] = b.ext[1] = b.ext[2] = b.extT[0] = b.extT[1] = b.extT[2] = 0;
      c.push(b.dyn && !b.asleep ? rot(b.R, b.ballC) : null);
    }
    for (let i = 0; i < n; i++) {
      if (!c[i]) continue;
      for (let j = i + 1; j < n; j++) {
        if (!c[j]) continue;
        const a = B[i], b = B[j];
        const d = sub(add(a.p, c[i]), add(b.p, c[j])), L = hyp(d[0], d[1], d[2]), dep = a.ballR + b.ballR - L;
        if (dep <= 0 || L < 1e-6) continue;
        const N = mul(d, 1 / L), va = add(a.v, cross(a.w, c[i])), vb = add(b.v, cross(b.w, c[j]));
        const f = Math.max(0, K.payload_stiffness_n_m * dep - K.payload_damping_ns_m * dot(sub(va, vb), N));
        const F = mul(N, f), Ta = cross(c[i], F), Tb = cross(c[j], F);
        for (let k = 0; k < 3; k++) { a.ext[k] += F[k]; b.ext[k] -= F[k]; a.extT[k] += Ta[k]; b.extT[k] -= Tb[k]; }
      }
    }
  }

  stepBody(b, h, unit) {
    const ks = b.contactScale ?? 1; // payload ringan: pegas kontak diskalakan massa supaya langkah 1 ms tetap stabil
    const K = this.k, R = b.R, Ru = unit.R, p = b.p, v = b.v, w = b.w;
    let fx = b.ext[0], fy = b.ext[1], fz = b.ext[2] - b.m * this.g, tx = b.extT[0], ty = b.extT[1], tz = b.extT[2], hookN = 0;
    b.floor = false;

    // Kontak pegas-redam satu arah + gesekan Coulomb teregulasi pada titik (x,y,z) dengan normal n.
    // onUnit: lawan kontak adalah unit terbang, jadi reaksinya dijumlahkan ke unit.
    const contact = (x, y, z, nx, ny, nz, dep, k, c, mu, onUnit) => {
      const rx = x - p[0], ry = y - p[1], rz = z - p[2];
      let vx = v[0] + w[1] * rz - w[2] * ry, vy = v[1] + w[2] * rx - w[0] * rz, vz = v[2] + w[0] * ry - w[1] * rx;
      let ux = 0, uy = 0, uz = 0;
      if (onUnit) {
        ux = x - unit.p[0]; uy = y - unit.p[1]; uz = z - unit.p[2];
        vx -= unit.v[0] + unit.w[1] * uz - unit.w[2] * uy;
        vy -= unit.v[1] + unit.w[2] * ux - unit.w[0] * uz;
        vz -= unit.v[2] + unit.w[0] * uy - unit.w[1] * ux;
      }
      const vn = vx * nx + vy * ny + vz * nz, N = k * dep - c * vn;
      if (!(N > 0)) return 0;
      vx -= nx * vn; vy -= ny * vn; vz -= nz * vn;
      const s = (mu * N) / (hyp(vx, vy, vz) + 0.015);
      const ax = nx * N - vx * s, ay = ny * N - vy * s, az = nz * N - vz * s;
      fx += ax; fy += ay; fz += az;
      tx += ry * az - rz * ay; ty += rz * ax - rx * az; tz += rx * ay - ry * ax;
      if (onUnit) {
        this.F[0] -= ax; this.F[1] -= ay; this.F[2] -= az;
        this.T[0] -= uy * az - uz * ay; this.T[1] -= uz * ax - ux * az; this.T[2] -= ux * ay - uy * ax;
      }
      return N;
    };

    // 1. Batang pengait terhadap hook, dihitung di kerangka hook (mm)
    const hk = this.hooks[b.hook], A = add(unit.o, rot(Ru, this.hookAxis(hk)));
    b.near = dist(p, A) < 0.2;
    if (b.near) {
      const cb = Math.cos(hk.b * RAD), sb = Math.sin(hk.b * RAD);
      const X = rot(Ru, [hk.c, hk.s, 0]), Y = rot(Ru, [hk.s * sb, -hk.c * sb, cb]), Z = cross(X, Y);
      const dx = p[0] - A[0], dy = p[1] - A[1], dz = p[2] - A[2];
      const W = b.lw, n = W.length, B = this.reach;
      for (let i = 0; i < n; i++) {
        const l = b.lp[i];
        const qx = dx + R[0] * l[0] + R[1] * l[1] + R[2] * l[2];
        const qy = dy + R[3] * l[0] + R[4] * l[1] + R[5] * l[2];
        const qz = dz + R[6] * l[0] + R[7] * l[1] + R[8] * l[2];
        const o = W[i];
        o[0] = (qx * X[0] + qy * X[1] + qz * X[2]) * 1000;
        o[1] = (qx * Y[0] + qy * Y[1] + qz * Y[2]) * 1000;
        o[2] = (qx * Z[0] + qy * Z[1] + qz * Z[2]) * 1000;
      }
      for (let i = 0; i < n; i++) {
        const a = W[i], c = W[i + 1 === n ? 0 : i + 1];
        const x0 = Math.min(a[0], c[0]), x1 = Math.max(a[0], c[0]), y0 = Math.min(a[1], c[1]), y1 = Math.max(a[1], c[1]);
        if (x0 > B.x1 || x1 < B.x0 || y0 > B.y1 || y1 < B.y0 || Math.min(a[2], c[2]) > B.z || Math.max(a[2], c[2]) < -B.z) continue;
        for (const s of this.segs) {
          if (x0 > s.x1 || x1 < s.x0 || y0 > s.y1 || y1 < s.y0) continue;
          const D = segSeg(a, c, s.u, s.w);
          if (D >= s.rr * s.rr || D < 1e-9) continue;
          const L = Math.sqrt(D), nx = cp[0] / L, ny = cp[1] / L, nz = cp[2] / L, e = s.r;
          const hx = (cp[3] + nx * e) * mm, hy = (cp[4] + ny * e) * mm, hz = nz * e * mm;
          hookN += contact(
            A[0] + X[0] * hx + Y[0] * hy + Z[0] * hz, A[1] + X[1] * hx + Y[1] * hy + Z[1] * hz, A[2] + X[2] * hx + Y[2] * hy + Z[2] * hz,
            X[0] * nx + Y[0] * ny + Z[0] * nz, X[1] * nx + Y[1] * ny + Z[1] * nz, X[2] * nx + Y[2] * ny + Z[2] * nz,
            (s.rr - L) * mm, K.hook_stiffness_n_m * ks, K.hook_damping_ns_m * ks, K.hook_friction, true
          );
        }
      }
    }
    b.force += (hookN - b.force) * Math.min(1, h / 0.05);

    // 2. Sudut keranjang terhadap lantai, TOP BASE, dan corong unit
    const low = p[2] < b.low, cone = p[2] < 0.21 && hyp(p[0], p[1]) < 0.16;
    if (low || cone || b.near) {
      const cnt = cone ? b.cs.length : Math.max(b.nFloor, b.nShell);
      for (let i = 0; i < cnt; i++) {
        const l = b.cs[i];
        const x = p[0] + R[0] * l[0] + R[1] * l[1] + R[2] * l[2];
        const y = p[1] + R[3] * l[0] + R[4] * l[1] + R[5] * l[2];
        const z = p[2] + R[6] * l[0] + R[7] * l[1] + R[8] * l[2];
        if (i < b.nFloor && z < 0 && contact(x, y, z, 0, 0, 1, -z, K.floor_stiffness_n_m, b.floorDamping ?? K.floor_damping_ns_m, K.floor_friction, false)) b.floor = true;
        if (cone && z < 0.13 && x * x + y * y < 0.0064) {
          const f = frustum(x * 1000, y * 1000, z * 1000, this.topBase);
          if (f) contact(x, y, z, f[0], f[1], f[2], f[3] * mm, K.shell_stiffness_n_m * ks, K.shell_damping_ns_m * ks, K.shell_friction, false);
        }
        if (i >= b.nShell || !b.near) continue;
        const ox = x - unit.o[0], oy = y - unit.o[1], oz = z - unit.o[2];
        const uz = Ru[2] * ox + Ru[5] * oy + Ru[8] * oz;
        if (uz >= 0 || uz <= -0.11) continue;
        const ux = Ru[0] * ox + Ru[3] * oy + Ru[6] * oz, uy = Ru[1] * ox + Ru[4] * oy + Ru[7] * oz;
        if (ux * ux + uy * uy >= 0.007225) continue;
        const f = frustum(ux * 1000, uy * 1000, uz * 1000 + this.origin, this.shell);
        if (f) {
          const q = rot(Ru, f);
          contact(x, y, z, q[0], q[1], q[2], f[3] * mm, K.shell_stiffness_n_m * ks, K.shell_damping_ns_m * ks, K.shell_friction, true);
        }
      }
    }

    // 3. Hambatan udara dan redaman isi beanbag, lalu integrasi (Euler semi-implisit)
    const sp = hyp(v[0], v[1], v[2]), kd = K.air_drag_quadratic * sp + K.air_drag_linear;
    const im = h / b.m, from = [p[0], p[1], p[2]];
    v[0] += (fx - kd * v[0]) * im; v[1] += (fy - kd * v[1]) * im; v[2] += (fz - kd * v[2]) * im;
    p[0] += v[0] * h; p[1] += v[1] * h; p[2] += v[2] * h;
    const ka = K.angular_damping;
    this.spin(b, [tx - ka * w[0], ty - ka * w[1], tz - ka * w[2]], h);
    b.onWall = false;
    if (this.walls) this.wallContacts(b, from);
    b.rest = (b.floor || b.onWall) && hyp(v[0], v[1], v[2]) < 0.05 && hyp(w[0], w[1], w[2]) < 0.6 ? b.rest + h : 0;
  }

  /**
   * Tahan benda b di luar tembok. Memakai impuls dan koreksi posisi, bukan pegas seperti lantai: pada lemparan cepat pegas
   * selunak itu amblas hampir setebal tembok. from: titik berat sebelum langkah ini, penentu dari sisi mana benda datang.
   * Langkah 1 ms dan tebal 8 cm menahan benda sampai sekitar 80 m/s.
   */
  wallContacts(b, from) {
    const { list, half, height, bounds } = this.walls, p = b.p, r = b.outR;
    let pts = null; // titik benda terhadap titik beratnya, dihitung hanya bila dekat tembok
    const solve = (faces, inside) => {
      pts ??= b.outline.map((l) => rot(b.R, l));
      for (const f of faces) { f.max = f.sum = 0; f.r = [0, 0, 0]; }
      for (const q of pts) {
        const x = p[0] + q[0], y = p[1] + q[1], z = p[2] + q[2];
        if (!inside(x, y, z)) continue;
        // keluar lewat muka yang paling dekat
        let best = null, dep = Infinity;
        for (const f of faces) { const d = f.c - (f.n[0] * x + f.n[1] * y + f.n[2] * z); if (d < dep) { dep = d; best = f; } }
        if (!(dep > 0)) continue;
        best.max = Math.max(best.max, dep);
        best.sum += dep;
        for (let k = 0; k < 3; k++) best.r[k] += dep * q[k];
      }
      for (const f of faces) {
        if (!f.max) continue;
        this.pushOut(b, f.n, f.max, mul(f.r, 1 / f.sum));
        if (f.n[2]) b.onWall = true;
      }
    };

    for (const w of p[2] - r < height ? list : []) {
      const at = (x, y) => [(x - w.a[0]) * w.n[0] + (y - w.a[1]) * w.n[1], (x - w.a[0]) * w.u[0] + (y - w.a[1]) * w.u[1]];
      const [s, t] = at(p[0], p[1]);
      if (Math.abs(s) > half + r || t < -r || t > w.len + r) continue;
      // hanya muka yang terlihat dari posisi sebelumnya, supaya benda tidak pernah didorong keluar di sisi seberang
      const [s0, t0] = at(from[0], from[1]), g = s0 < 0 ? -1 : 1, faces = [];
      const na = w.n[0] * w.a[0] + w.n[1] * w.a[1], ua = w.u[0] * w.a[0] + w.u[1] * w.a[1];
      if (from[2] >= height) faces.push({ n: [0, 0, 1], c: height });
      if (t0 < 0) faces.push({ n: [-w.u[0], -w.u[1], 0], c: -ua });
      if (t0 > w.len) faces.push({ n: [w.u[0], w.u[1], 0], c: ua + w.len });
      if (Math.abs(s0) >= half || !faces.length) faces.push({ n: [g * w.n[0], g * w.n[1], 0], c: g * na + half });
      solve(faces, (x, y, z) => {
        if (z >= height) return false;
        const [d, e] = at(x, y);
        return Math.abs(d) < half && e > 0 && e < w.len;
      });
    }
    for (const w of bounds) if (w.n[0] * p[0] + w.n[1] * p[1] - w.c < r) solve([{ n: [w.n[0], w.n[1], 0], c: w.c }], () => true);
  }

  /** Geser benda keluar sejauh dep searah n, lalu pantulkan dan gesek kecepatannya di titik sentuh r (terhadap titik berat). */
  pushOut(b, n, dep, r) {
    for (let k = 0; k < 3; k++) b.p[k] += n[k] * dep;
    const turn = (d) => { const a = unrot(b.R, cross(r, d)); return rot(b.R, [a[0] / b.I[0], a[1] / b.I[1], a[2] / b.I[2]]); };
    const invMass = (d) => 1 / b.m + dot(cross(turn(d), r), d);
    const push = (d, j) => {
      const dw = turn(d);
      for (let k = 0; k < 3; k++) { b.v[k] += (j / b.m) * d[k]; b.w[k] += j * dw[k]; }
    };
    const vn = dot(add(b.v, cross(b.w, r)), n);
    if (vn >= 0) return;
    const jn = (-(1 + (vn < -0.2 ? b.restitution ?? 0 : 0)) * vn) / invMass(n); // sentuhan pelan tidak memantul
    push(n, jn);
    const v = add(b.v, cross(b.w, r)), t = sub(v, mul(n, dot(v, n))), tl = hyp(t[0], t[1], t[2]);
    if (tl < 1e-6) return;
    const d = mul(t, 1 / tl);
    push(d, -Math.min((b.wallFriction ?? 0) * jn, tl / invMass(d)));
  }

  spin(b, T, h) {
    const I = b.I, t = unrot(b.R, T), w = unrot(b.R, b.w), [wx, wy, wz] = w;
    w[0] += (h * (t[0] - (I[2] - I[1]) * wy * wz)) / I[0];
    w[1] += (h * (t[1] - (I[0] - I[2]) * wz * wx)) / I[1];
    w[2] += (h * (t[2] - (I[1] - I[0]) * wx * wy)) / I[2];
    if (hyp(wx, wy, wz) * h > 0.05) {
      // Suku giroskopik tidak menambah energi, tetapi langkah Euler menambahnya; pada putaran cepat (habis membentur tembok)
      // selisih itu tumbuh tanpa batas, jadi energinya dikembalikan ke nilai sebelum suku giroskopik.
      const g = [w[0] - (h * t[0]) / I[0], w[1] - (h * t[1]) / I[1], w[2] - (h * t[2]) / I[2]];
      const energy = (a, c, e) => I[0] * a * a + I[1] * c * c + I[2] * e * e;
      const k = Math.sqrt(energy(wx, wy, wz) / energy(g[0], g[1], g[2])) - 1;
      for (let i = 0; i < 3; i++) w[i] += k * g[i];
    }
    b.w = rot(b.R, w);
    const [x, y, z, s] = b.q, [a, c, e] = b.w, k = h / 2;
    const q = [x + k * (a * s + c * z - e * y), y + k * (c * s + e * x - a * z), z + k * (e * s + a * y - c * x), s - k * (a * x + c * y + e * z)];
    const l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    b.q = [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
    b.R = quatMatXYZW(b.q);
  }

  /** Perbarui b.on: benar bila garis tengah hook menembus lubang oval. */
  updateHooked(unit) {
    for (const b of this.bodies) b.on = b.dyn && !b.asleep && b.near && dist(b.p, unit.o) < 0.4 && this.threaded(b);
  }

  threaded(b) {
    const W = b.lw, n = W.length, hp = [[8, 3], ...this.profile];
    const N = cross(sub(W[5], W[0]), sub(W[10], W[0]));
    const ax = Math.abs(N[0]), ay = Math.abs(N[1]), az = Math.abs(N[2]);
    const [mx, my] = ax > ay && ax > az ? [1, 2] : ay > az ? [0, 2] : [0, 1];
    for (let k = 0; k < hp.length - 1; k++) {
      const a = [hp[k][0], hp[k][1], 0];
      const c = [hp[k + 1][0], hp[k + 1][1] + (k === hp.length - 2 ? this.hookR : 0), 0];
      const da = dot(sub(a, W[0]), N), dc = dot(sub(c, W[0]), N);
      if (da * dc > 0) continue;
      const q = add(a, mul(sub(c, a), da / (da - dc || 1)));
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const A = W[i], B = W[j];
        if (A[my] > q[my] !== B[my] > q[my] && q[mx] < ((B[mx] - A[mx]) * (q[my] - A[my])) / (B[my] - A[my]) + A[mx]) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  }
}
