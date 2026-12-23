// Dinamika quadcopter 6-DOF + motor + baterai, integrasi RK4 langkah tetap [PRD 6.1-6.3, 6.5, 6.6, 6.8].
// Konvensi: SI. Body FRD (x depan, y kanan, z bawah), world NED. q = body ke world.
// Modul murni: tanpa Three.js, deterministik untuk input yang sama.
//
// State: array datar 18 angka, indeks pada IDX.
//   p(3) v(3) q(4) w_body(3) Omega_motor(4) soc(1)
// cfg:
//   mass    { m, c, J, Jinv }  dari massProperties(); c = CG di frame body
//   motors  [{ pos: [x,y,z] (frame body, m), spin: +1 CW | -1 CCW (dilihat dari atas) }] x4, urutan M1..M4 PRD 6.4
//   motor   { kv (rpm/V), etaLoad, kT (N s^2/rad^2), kQ (N m s^2/rad^2), tauM (s), rotorInertia? (kg m^2) }
//   battery { cellsSeries, capacityAh, rInt, ocvTable, efficiency, avionicsA? }
//   aero    { rho, cdA: [x,y,z] (m^2, sumbu body), kRotor }
//   g       percepatan gravitasi (m/s^2)
// Input u: { throttle: [4] (0..1), wind?: [3] (world, m/s), force?: [3] (world NED, N), moment?: [3] (body FRD terhadap CG, N m) };
// semua konstan selama satu langkah. force/moment = reaksi payload yang berayun (world/winch.js).
//
// Ditulis per komponen dan memakai penampung tetap: derivative dipanggil 8000 kali per detik simulasi,
// dan array kecil baru di tiap operasi vektor membuatnya sekitar 10 kali lebih lambat (sesi 032).
//
// Belum ada: kontak lantai/tabrakan, f(J_adv), ground effect, batas arus ESC.

import { quatNormalize } from './math.js';
import { batteryOutput } from './battery.js';

export const IDX = { p: 0, v: 3, q: 6, w: 10, W: 13, soc: 17 };
export const STATE_LEN = 18;

const RPM_TO_RADS = (2 * Math.PI) / 60;

export function initialState({
  p = [0, 0, 0], v = [0, 0, 0], q = [1, 0, 0, 0], w = [0, 0, 0], W = [0, 0, 0, 0], soc = 1,
} = {}) {
  return [...p, ...v, ...quatNormalize(q), ...w, ...W, soc];
}

/** Arus dan tegangan baterai pada state x (daya mekanis poros = sum Q_i W_i). */
export function powerState(x, cfg) {
  let Pmech = 0;
  for (let i = 0; i < 4; i++) {
    const W = x[IDX.W + i];
    Pmech += cfg.motor.kQ * W * W * W;
  }
  return batteryOutput(cfg.battery, x[IDX.soc], Pmech);
}

const ZERO3 = [0, 0, 0];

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

  const { V, I } = powerState(x, cfg);
  const Wmax = motor.kv * V * motor.etaLoad * RPM_TO_RADS;
  const Jr = motor.rotorInertia ?? 0;

  let thrustSum = 0, rotorSpeedSum = 0;
  let tx = 0, ty = 0, tz = 0; // momen terhadap CG, frame badan
  let hz = 0; // momentum sudut rotor (hanya sumbu z badan)
  for (let i = 0; i < 4; i++) {
    const W = x[IDX.W + i], { pos, spin } = motors[i];
    const thr = Math.min(1, Math.max(0, u.throttle[i]));
    const Wdot = (thr * Wmax - W) / motor.tauM;
    const T = motor.kT * W * W, Q = motor.kQ * W * W;
    out[IDX.W + i] = Wdot;
    thrustSum += T;
    rotorSpeedSum += W;
    // momen lengan: r x [0,0,-T]; torsi reaksi dan percepatan rotor: -s (Q + Jr W') pada sumbu z
    tx -= (pos[1] - c[1]) * T;
    ty += (pos[0] - c[0]) * T;
    tz -= spin * (Q + Jr * Wdot);
    hz += spin * Jr * W;
  }

  // gaya di frame badan: thrust + drag bodi per sumbu + drag rotor pada bidang rotor
  const wind = u.wind ?? ZERO3;
  const vx = x[3] - wind[0], vy = x[4] - wind[1], vz = x[5] - wind[2];
  const ax = r0 * vx + r3 * vy + r6 * vz, ay = r1 * vx + r4 * vy + r7 * vz, az = r2 * vx + r5 * vy + r8 * vz;
  const kBody = 0.5 * aero.rho * Math.sqrt(ax * ax + ay * ay + az * az), kRot = aero.kRotor * rotorSpeedSum;
  const fx = -(kBody * aero.cdA[0] + kRot) * ax;
  const fy = -(kBody * aero.cdA[1] + kRot) * ay;
  const fz = -(kBody * aero.cdA[2]) * az - thrustSum;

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
function advance(x, k, a) {
  for (let i = 0; i < STATE_LEN; i++) mid[i] = x[i] + a * k[i];
  return mid;
}

/** Satu langkah RK4 selama dt detik; kuaternion dinormalisasi ulang. x tidak diubah. */
export function step(x, u, cfg, dt) {
  derivative(x, u, cfg, k1);
  derivative(advance(x, k1, dt / 2), u, cfg, k2);
  derivative(advance(x, k2, dt / 2), u, cfg, k3);
  derivative(advance(x, k3, dt), u, cfg, k4);
  const out = x.slice();
  for (let i = 0; i < STATE_LEN; i++) out[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  const n = Math.sqrt(out[6] * out[6] + out[7] * out[7] + out[8] * out[8] + out[9] * out[9]);
  for (let i = IDX.q; i < IDX.q + 4; i++) out[i] /= n;
  return out;
}

/** Throttle hover teoritis: sum T = m g, W_hover = sqrt(m g / (4 kT)); thr = W_hover / W_max(V). */
export function hoverSolution(cfg, soc = 1) {
  const Wh = Math.sqrt((cfg.mass.m * cfg.g) / (4 * cfg.motor.kT));
  const { V } = batteryOutput(cfg.battery, soc, 4 * cfg.motor.kQ * Wh ** 3);
  const Wmax = cfg.motor.kv * V * cfg.motor.etaLoad * RPM_TO_RADS;
  return { W: Wh, throttle: Wh / Wmax };
}
