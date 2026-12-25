// Dinamika quadcopter 6-DOF + motor listrik + baterai + aerodinamika, integrasi RK4 langkah tetap [PRD 6.1-6.3, 6.5, 6.6, 6.8].
// Konvensi: SI. Body FRD (x depan, y kanan, z bawah), world NED. q = body ke world.
// Modul murni: tanpa Three.js, deterministik untuk input yang sama.
//
// State: array datar 18 angka, indeks pada IDX.
//   p(3) v(3) q(4) w_body(3) Omega_motor(4) soc(1)
// cfg:
//   mass    { m, c, J, Jinv }  dari massProperties(); c = CG di frame body
//   motors  [{ pos: [x,y,z] (frame body, m), spin: +1 CW | -1 CCW (dilihat dari atas) }] x4, urutan M1..M4 PRD 6.4
//   motor   { kv (rpm/V), R (ohm, efektif motor + ESC), i0 (A, arus tanpa beban), iMax (A, batas ESC),
//             kT (N s^2/rad^2), kQ (N m s^2/rad^2), rotorInertia (kg m^2) }
//   battery { cellsSeries, capacityAh, rInt, ocvTable, avionicsA? }
//   aero    { rho, cdA: [x,y,z] (m^2, sumbu body), kRotor (N per m/s per rad/s, tiap rotor),
//             propRadius?, advance?, ground?, wake? }   bagian bertanda ? yang tidak diisi = efeknya mati
//     advance  jarak maju per radian saat thrust habis (m/rad): thrust turun saat naik
//     ground   { floorD (posisi D lantai), radiusFactor, maxGain }: bantalan udara dekat lantai
//     wake     { loss, turbulence }: turun ke hembusan sendiri (vortex ring / propwash)
//   g       percepatan gravitasi (m/s^2)
// Input u: { throttle: [4] (0..1), wind?: [3] (world, m/s), force?: [3] (world NED, N), moment?: [3] (body FRD terhadap CG, N m),
//   wake?: [4] (sinyal acak kira-kira bervariansi 1 dari disturbances.js) };
// semua konstan selama satu langkah. force/moment = reaksi payload yang berayun (world/winch.js).
//
// Ditulis per komponen dan memakai penampung tetap: derivative dipanggil 8000 kali per detik simulasi,
// dan array kecil baru di tiap operasi vektor membuatnya sekitar 10 kali lebih lambat (sesi 032).
//
// Kontak lantai dan tabrakan ada di world/arena.js dan unitContact.js.

import { quatNormalize } from './math.js';
import { electrical, ocvPerCell } from './battery.js';

export const IDX = { p: 0, v: 3, q: 6, w: 10, W: 13, soc: 17 };
export const STATE_LEN = 18;

const RPM_TO_RADS = (2 * Math.PI) / 60;
/** Penurunan torsi prop saat udara masuk dari atas, sebagai bagian dari penurunan thrust (ESTIMASI, pola umum data prop). */
const TORQUE_FADE = 0.6;
/** Tambahan thrust terbesar saat turun pelan pada putaran tetap (ESTIMASI). */
const DESCENT_GAIN = 0.08;

export function initialState({
  p = [0, 0, 0], v = [0, 0, 0], q = [1, 0, 0, 0], w = [0, 0, 0], W = [0, 0, 0, 0], soc = 1,
} = {}) {
  return [...p, ...v, ...quatNormalize(q), ...w, ...W, soc];
}

const ZERO3 = [0, 0, 0], ZERO4 = [0, 0, 0, 0];
const cur = [0, 0, 0, 0], spinW = [0, 0, 0, 0]; // penampung derivative dan powerState

/** Arus dan tegangan baterai pada state x untuk throttle motor (0..1). */
export function powerState(x, cfg, throttle = ZERO4) {
  for (let i = 0; i < 4; i++) spinW[i] = x[IDX.W + i];
  return electrical(cfg.battery, cfg.motor, x[IDX.soc], throttle, spinW, cur);
}

/** Tambahan thrust relatif karena lantai pada tinggi h di bawah rotor: Cheeseman-Bennett dengan radius efektif, dibatasi maxGain. */
export function groundEffectGain(h, propRadius, { radiusFactor, maxGain }) {
  const a = (radiusFactor * propRadius) / (4 * Math.max(h, 1e-3)), a2 = a * a;
  return a2 >= maxGain / (1 + maxGain) ? maxGain : a2 / (1 - a2);
}

/** Seberapa dalam rotor berada di hembusannya sendiri (0..1). s = laju turun / kecepatan hembusan saat hover. */
export function wakeDepth(s) {
  if (s <= 0.25 || s >= 2) return 0;
  const a = Math.sin((Math.PI * (s - 0.25)) / 1.75);
  return a * a;
}

/** Turunan state x terhadap waktu; ditulis ke out (18 angka) dan dikembalikan. */
export function derivative(x, u, cfg, out = new Array(STATE_LEN)) {
  const { mass, motor, motors, aero } = cfg;
  const { c, J, Jinv } = mass;
  const qw = x[6], qx = x[7], qy = x[8], qz = x[9];
  const wx = x[10], wy = x[11], wz = x[12];

  // R: badan -> dunia, baris-utama
  const r0 = 1 - 2 * (qy * qy + qz * qz), r1 = 2 * (qx * qy - qw * qz), r2 = 2 * (qx * qz + qw * qy);
  const r3 = 2 * (qx * qy + qw * qz), r4 = 1 - 2 * (qx * qx + qz * qz), r5 = 2 * (qy * qz - qw * qx);
  const r6 = 2 * (qx * qz - qw * qy), r7 = 2 * (qy * qz + qw * qx), r8 = 1 - 2 * (qx * qx + qy * qy);

  // kecepatan CG terhadap udara, frame badan
  const wind = u.wind ?? ZERO3;
  const vx = x[3] - wind[0], vy = x[4] - wind[1], vz = x[5] - wind[2];
  const ax = r0 * vx + r3 * vy + r6 * vz, ay = r1 * vx + r4 * vy + r7 * vz, az = r2 * vx + r5 * vy + r8 * vz;

  const { I } = powerState(x, cfg, u.throttle);
  const Kt = 1 / (motor.kv * RPM_TO_RADS), Jr = motor.rotorInertia;
  const { advance, ground, wake, propRadius: Rp, kRotor } = aero;
  const vhPerW = wake ? Math.sqrt(motor.kT / (2 * aero.rho * Math.PI * Rp * Rp)) : 0; // kecepatan hembusan hover = vhPerW * W

  // gaya di frame badan: drag bodi per sumbu, lalu thrust dan drag tiap rotor
  const kBody = 0.5 * aero.rho * Math.sqrt(ax * ax + ay * ay + az * az);
  let fx = -kBody * aero.cdA[0] * ax, fy = -kBody * aero.cdA[1] * ay, fz = -kBody * aero.cdA[2] * az;
  let tx = 0, ty = 0, tz = 0; // momen terhadap CG, frame badan
  let hz = 0; // momentum sudut rotor (hanya sumbu z badan)
  for (let i = 0; i < 4; i++) {
    const W = x[IDX.W + i], { pos, spin } = motors[i];
    const rx = pos[0] - c[0], ry = pos[1] - c[1], rz = pos[2] - c[2];
    const hx = ax + wy * rz - wz * ry, hy = ay + wz * rx - wx * rz, climb = -(az + wx * ry - wy * rx); // kecepatan hub
    let T = motor.kT * W * W, Q = motor.kQ * W * W;
    if (advance) {
      const a = climb / (advance * Math.max(W, 60));
      Q *= 1 - TORQUE_FADE * Math.min(1, Math.max(-DESCENT_GAIN, a));
      T *= a >= 1 ? 0 : a > -DESCENT_GAIN ? 1 - a : 1 + DESCENT_GAIN;
    }
    if (wake && climb < 0) {
      const vh = Math.max(0.5, vhPerW * W), d = wakeDepth(-climb / vh) * Math.max(0, 1 - Math.sqrt(hx * hx + hy * hy) / (2 * vh));
      if (d > 0) T *= Math.max(0, 1 - d * (wake.loss + wake.turbulence * (u.wake ?? ZERO4)[i]));
    }
    if (ground && r8 > 0) T *= 1 + r8 * groundEffectGain(ground.floorD - (x[2] + r6 * rx + r7 * ry + r8 * rz), Rp, ground);

    // rotor: torsi listrik melawan torsi prop dan gesekan bantalan
    const Wdot = (Kt * cur[i] - Q - Kt * motor.i0 * Math.min(1, W / 50)) / Jr;
    out[IDX.W + i] = Wdot;
    const dx = -kRotor * W * hx, dy = -kRotor * W * hy; // drag rotor pada bidangnya
    fx += dx; fy += dy; fz -= T;
    // momen r x F; torsi reaksi dan percepatan rotor: -s (Q + Jr W') pada sumbu z
    tx -= ry * T + rz * dy;
    ty += rx * T + rz * dx;
    tz += rx * dy - ry * dx - spin * (Q + Jr * Wdot);
    hz += spin * Jr * W;
  }

  const F = u.force ?? ZERO3, M = u.moment ?? ZERO3;
  tx += M[0]; ty += M[1]; tz += M[2];

  out[0] = x[3]; out[1] = x[4]; out[2] = x[5];
  out[3] = (r0 * fx + r1 * fy + r2 * fz + F[0]) / mass.m;
  out[4] = (r3 * fx + r4 * fy + r5 * fz + F[1]) / mass.m;
  out[5] = (r6 * fx + r7 * fy + r8 * fz + F[2]) / mass.m + cfg.g;

  // q' = 0,5 q * [0, w]
  out[6] = 0.5 * (-qx * wx - qy * wy - qz * wz);
  out[7] = 0.5 * (qw * wx + qy * wz - qz * wy);
  out[8] = 0.5 * (qw * wy - qx * wz + qz * wx);
  out[9] = 0.5 * (qw * wz + qx * wy - qy * wx);

  // J w' = tau - w x (J w + h)
  const Lx = J[0] * wx + J[1] * wy + J[2] * wz;
  const Ly = J[3] * wx + J[4] * wy + J[5] * wz;
  const Lz = J[6] * wx + J[7] * wy + J[8] * wz + hz;
  const ex = tx - (wy * Lz - wz * Ly), ey = ty - (wz * Lx - wx * Lz), ez = tz - (wx * Ly - wy * Lx);
  out[10] = Jinv[0] * ex + Jinv[1] * ey + Jinv[2] * ez;
  out[11] = Jinv[3] * ex + Jinv[4] * ey + Jinv[5] * ez;
  out[12] = Jinv[6] * ex + Jinv[7] * ey + Jinv[8] * ez;

  out[IDX.soc] = -I / (3600 * cfg.battery.capacityAh);
  return out;
}

// Penampung step(); aman karena step() sinkron dan tidak memanggil dirinya sendiri.
const [k1, k2, k3, k4, mid] = Array.from({ length: 5 }, () => new Float64Array(STATE_LEN));

/** mid = x + a k */
function advanceState(x, k, a) {
  for (let i = 0; i < STATE_LEN; i++) mid[i] = x[i] + a * k[i];
  return mid;
}

/** Satu langkah RK4 selama dt detik; kuaternion dinormalisasi ulang. x tidak diubah. */
export function step(x, u, cfg, dt) {
  derivative(x, u, cfg, k1);
  derivative(advanceState(x, k1, dt / 2), u, cfg, k2);
  derivative(advanceState(x, k2, dt / 2), u, cfg, k3);
  derivative(advanceState(x, k3, dt), u, cfg, k4);
  const out = x.slice();
  for (let i = 0; i < STATE_LEN; i++) out[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  const n = Math.sqrt(out[6] * out[6] + out[7] * out[7] + out[8] * out[8] + out[9] * out[9]);
  for (let i = IDX.q; i < IDX.q + 4; i++) out[i] /= n;
  return out;
}

/**
 * Putaran dan throttle hover di udara bebas (tanpa ground effect): sum T = m g, torsi motor = torsi prop + gesekan.
 * V memenuhi V^2 - (E - R_int I_av) V + 4 R_int i p = 0 dengan p = e + i R_m, lalu throttle = p / V.
 */
export function hoverSolution(cfg, soc = 1) {
  const { motor, battery: b } = cfg;
  const W = Math.sqrt((cfg.mass.m * cfg.g) / (4 * motor.kT)), Kt = 1 / (motor.kv * RPM_TO_RADS);
  const i = (motor.kQ * W * W) / Kt + motor.i0, p = W * Kt + i * motor.R;
  const E = b.cellsSeries * ocvPerCell(b.ocvTable, soc) - b.rInt * (b.avionicsA ?? 0);
  const V = (E + Math.sqrt(Math.max(0, E * E - 16 * b.rInt * i * p))) / 2;
  return { W, throttle: p / V, V, I: (4 * i * p) / V + (b.avionicsA ?? 0) };
}
