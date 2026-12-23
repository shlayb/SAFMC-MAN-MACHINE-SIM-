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
// Belum ada: kontak lantai/tabrakan, f(J_adv), ground effect, batas arus ESC.

import {
  add, sub, scale, cross, mulMV, quatMul, quatNormalize, quatToMatrix, transposeMulMV,
} from './math.js';
import { batteryOutput } from './battery.js';

export const IDX = { p: 0, v: 3, q: 6, w: 10, W: 13, soc: 17 };
export const STATE_LEN = 18;

const RPM_TO_RADS = (2 * Math.PI) / 60;

export function initialState({
  p = [0, 0, 0], v = [0, 0, 0], q = [1, 0, 0, 0], w = [0, 0, 0], W = [0, 0, 0, 0], soc = 1,
} = {}) {
  return [...p, ...v, ...quatNormalize(q), ...w, ...W, soc];
}

const slice = (x, i, n) => x.slice(i, i + n);

/** Arus dan tegangan baterai pada state x (daya mekanis poros = sum Q_i W_i). */
export function powerState(x, cfg) {
  let Pmech = 0;
  for (let i = 0; i < 4; i++) {
    const W = x[IDX.W + i];
    Pmech += cfg.motor.kQ * W * W * W;
  }
  return batteryOutput(cfg.battery, x[IDX.soc], Pmech);
}

export function derivative(x, u, cfg) {
  const { mass, motor, aero } = cfg;
  const q = slice(x, IDX.q, 4);
  const v = slice(x, IDX.v, 3);
  const w = slice(x, IDX.w, 3);
  const R = quatToMatrix(q);

  const { V, I } = powerState(x, cfg);
  const Wmax = motor.kv * V * motor.etaLoad * RPM_TO_RADS;
  const Jr = motor.rotorInertia ?? 0;

  let thrustSum = 0;
  let rotorSpeedSum = 0;
  let tau = [0, 0, 0];
  let h = [0, 0, 0]; // momentum sudut rotor di frame body
  const Wdot = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const W = x[IDX.W + i];
    const thr = Math.min(1, Math.max(0, u.throttle[i]));
    Wdot[i] = (thr * Wmax - W) / motor.tauM;
    const T = motor.kT * W * W;
    const Q = motor.kQ * W * W;
    const s = cfg.motors[i].spin;
    const r = sub(cfg.motors[i].pos, mass.c);
    thrustSum += T;
    rotorSpeedSum += W;
    // momen lengan: r x [0,0,-T]; torsi reaksi dan percepatan rotor: -s (Q + Jr W') pada sumbu z
    tau = add(tau, cross(r, [0, 0, -T]));
    tau[2] += -s * (Q + Jr * Wdot[i]);
    h[2] += s * Jr * W;
  }

  // gaya aerodinamika (frame body): drag bodi per sumbu + drag rotor pada bidang rotor
  const wind = u.wind ?? [0, 0, 0];
  const va = transposeMulMV(R, sub(v, wind));
  const speed = Math.hypot(va[0], va[1], va[2]);
  const drag = [
    -0.5 * aero.rho * aero.cdA[0] * speed * va[0] - aero.kRotor * rotorSpeedSum * va[0],
    -0.5 * aero.rho * aero.cdA[1] * speed * va[1] - aero.kRotor * rotorSpeedSum * va[1],
    -0.5 * aero.rho * aero.cdA[2] * speed * va[2],
  ];
  const forceBody = add([0, 0, -thrustSum], drag);
  let forceWorld = mulMV(R, forceBody);
  if (u.force) forceWorld = add(forceWorld, u.force);
  if (u.moment) tau = add(tau, u.moment);
  const accel = add(scale(forceWorld, 1 / mass.m), [0, 0, cfg.g]);

  // J w' = tau - w x (J w) - w x h
  const Jw = mulMV(mass.J, w);
  const rhs = sub(sub(tau, cross(w, Jw)), cross(w, h));
  const wdot = mulMV(mass.Jinv, rhs);

  const qdot = quatMul(q, [0, w[0], w[1], w[2]]).map((c) => 0.5 * c);
  const socdot = -I / (3600 * cfg.battery.capacityAh);

  return [...v, ...accel, ...qdot, ...wdot, ...Wdot, socdot];
}

const axpy = (x, k, a) => x.map((xi, i) => xi + a * k[i]);

/** Satu langkah RK4 selama dt detik; kuaternion dinormalisasi ulang. */
export function step(x, u, cfg, dt) {
  const k1 = derivative(x, u, cfg);
  const k2 = derivative(axpy(x, k1, dt / 2), u, cfg);
  const k3 = derivative(axpy(x, k2, dt / 2), u, cfg);
  const k4 = derivative(axpy(x, k3, dt), u, cfg);
  const out = x.map((xi, i) => xi + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
  const qn = quatNormalize(slice(out, IDX.q, 4));
  for (let i = 0; i < 4; i++) out[IDX.q + i] = qn[i];
  return out;
}

/** Throttle hover teoritis: sum T = m g, W_hover = sqrt(m g / (4 kT)); thr = W_hover / W_max(V). */
export function hoverSolution(cfg, soc = 1) {
  const Wh = Math.sqrt((cfg.mass.m * cfg.g) / (4 * cfg.motor.kT));
  const { V } = batteryOutput(cfg.battery, soc, 4 * cfg.motor.kQ * Wh ** 3);
  const Wmax = cfg.motor.kv * V * cfg.motor.etaLoad * RPM_TO_RADS;
  return { W: Wh, throttle: Wh / Wmax };
}
