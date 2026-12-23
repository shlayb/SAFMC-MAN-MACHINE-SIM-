// Kasus uji simulasi 6-DOF NASA (NASA/TM-2015-218675, https://nescacademy.nasa.gov/flightsim/2015) untuk physics/drone.js.
// Simulator ini memakai bumi datar, g tetap, dan udara tetap. Di sini lingkungan NASA (g menurut ketinggian, rotasi bumi,
// udara US Standard 1976) diberikan dari luar lewat cfg dan input, jadi yang diuji adalah persamaan gerak,
// kuaternion, drag, angin, serta masukan gaya dan momen. Motor dimatikan.
import { step, initialState } from '../../src/physics/drone.js';
import { makeCfg } from '../../src/data/synthetic.js';
import { invert3, quatToMatrix } from '../../src/physics/math.js';

export const FT = 0.3048;
const SLUG = 14.59390294, SLUGFT2 = SLUG * FT * FT, RAD = Math.PI / 180;
const GM = 3.986004418e14, RE = 6378137, J2 = 1.08262982e-3, OMEGA = 7.292115e-5, R_SPHERE = 20902255.199 * FT;

/** Kerapatan udara US Standard Atmosphere 1976 di troposfer (kg/m^3), h ketinggian geometris (m). */
export function airDensity(h) {
  const H = (6356766 * h) / (6356766 + h), T = 288.15 - 0.0065 * H;
  return (101325 * (T / 288.15) ** (9.80665 / (287.05287 * 0.0065))) / (287.05287 * T);
}

const BRICK = { m: 0.155404754, J: [0.00189422, 0.006211019, 0.007194665], rates: [10, 20, 30] };
const SPHERE = { m: 1, J: [3.6, 3.6, 3.6], cdA: 0.1 * 0.1963495 };
export const CASES = {
  '01': { name: 'bola jatuh tanpa drag', ...SPHERE, cdA: 0, rates: [0, 0, 0] },
  '02': { name: 'balok berputar tanpa redaman', ...BRICK },
  '03': { name: 'balok berputar dengan redaman udara', ...BRICK, damping: { S: 0.22222, L: [1 / 3, 2 / 3, 1 / 3], C: -1 } },
  '04': { name: 'bola jatuh dengan drag, bumi diam', ...SPHERE, rates: [10, 20, 30], still: true },
  '07': { name: 'bola jatuh dengan drag dan angin 20 ft/s', ...SPHERE, rates: [0, 0, 0], windE: 20 },
};

/** Jalankan satu kasus 30 s; mengembalikan keadaan tiap everyS detik dalam satuan NASA. */
export function runCase(id, everyS = 5, dt = 5e-4) {
  const c = CASES[id], cfg = makeCfg(), J = c.J.map((v) => v * SLUGFT2), rot = c.still ? 0 : OMEGA, h0 = 30000 * FT;
  cfg.motor = { ...cfg.motor, kT: 0, kQ: 0 };
  cfg.mass = { m: c.m * SLUG, c: [0, 0, 0], J: [J[0], 0, 0, 0, J[1], 0, 0, 0, J[2]] };
  cfg.mass.Jinv = invert3(cfg.mass.J);
  const cdA = (c.cdA ?? 0) * FT * FT;
  let x = initialState({ w: c.rates.map((v) => v * RAD) });
  const n = Math.round(30 / dt), every = Math.round(everyS / dt), out = [];
  for (let i = 0; i <= n; i++) {
    const h = h0 - x[2];
    if (i % every === 0) {
      // sudut Euler NASA terhadap NED setempat, yang ikut berputar bersama bumi (di khatulistiwa: sumbu utara)
      const a = rot * i * dt + x[1] / (RE + h), R = quatToMatrix(x.slice(6, 10)), ca = Math.cos(a), sa = Math.sin(a);
      const local = [R[0], R[1], R[2]];
      for (let k = 0; k < 3; k++) { local[3 + k] = ca * R[3 + k] + sa * R[6 + k]; local[6 + k] = -sa * R[3 + k] + ca * R[6 + k]; }
      out.push({ t: i * dt, altFt: h / FT, vE: x[4] / FT, vD: x[5] / FT, rates: [x[10], x[11], x[12]].map((v) => v / RAD), R: local });
    }
    const r = (c.still ? R_SPHERE : RE) + h;
    cfg.g = (GM / (r * r)) * (c.still ? 1 : 1 + 1.5 * J2 * (RE / r) ** 2) - rot * rot * r;
    cfg.aero = { rho: airDensity(h), cdA: [cdA, cdA, cdA], kRotor: 0 };
    const u = { throttle: [0, 0, 0, 0], wind: [0, (c.windE ?? 0) * FT, 0], force: [0, 2 * cfg.mass.m * rot * x[5], -2 * cfg.mass.m * rot * x[4]] }; // Coriolis
    if (c.damping) {
      const { S, L, C } = c.damping, k = 0.25 * cfg.aero.rho * Math.hypot(x[3], x[4], x[5]) * S * FT * FT * C;
      u.moment = L.map((l, j) => k * (l * FT) ** 2 * x[10 + j]);
    }
    x = step(x, u, cfg, dt);
  }
  return out;
}

/** Matriks badan -> NED dari sudut Euler yaw, pitch, roll (derajat). */
export function eulerMatrix(yaw, pitch, roll) {
  const [cy, sy, cp, sp, cr, sr] = [yaw, pitch, roll].flatMap((v) => [Math.cos(v * RAD), Math.sin(v * RAD)]);
  return [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr, sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr, -sp, cp * sr, cp * cr];
}
/** Sudut (derajat) antara dua sikap; tepat juga untuk sudut kecil. */
export function attitudeGap(A, B) {
  const d = Math.sqrt(A.reduce((s, v, i) => s + (v - B[i]) ** 2, 0));
  return (2 * Math.asin(Math.min(1, d / Math.sqrt(8)))) / RAD;
}
