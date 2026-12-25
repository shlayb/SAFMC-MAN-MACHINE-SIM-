import test from 'node:test';
import assert from 'node:assert/strict';
import { IDX, initialState, step, derivative, powerState, hoverSolution } from '../src/physics/drone.js';
import { massProperties } from '../src/physics/mass.js';
import { mulMV } from '../src/physics/math.js';
import { makeCfg } from './fixture.js';

const DT = 1 / 2000; // PRD 6.8: fisika 2000 Hz
const run = (x, u, cfg, seconds, onStep) => {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    x = step(x, u, cfg, DT);
    if (onStep) onStep(x);
  }
  return x;
};

test('T-01 jatuh bebas tanpa drag: a = g, galat < 0,1%', () => {
  const cfg = makeCfg();
  const x = run(initialState(), { throttle: [0, 0, 0, 0] }, cfg, 1);
  const g = cfg.g;
  assert.ok(Math.abs(x[IDX.v + 2] - g) / g < 1e-3, `vz = ${x[IDX.v + 2]}`);
  assert.ok(Math.abs(x[IDX.p + 2] - 0.5 * g) / (0.5 * g) < 1e-3, `z = ${x[IDX.p + 2]}`);
  assert.deepEqual(x.slice(IDX.q, IDX.q + 4), [1, 0, 0, 0]);
  assert.deepEqual(x.slice(IDX.w, IDX.w + 3), [0, 0, 0]);
});

test('T-02 hover teoritis: drift vertikal mendekati 0 (baterai tegangan konstan)', () => {
  const cfg = makeCfg({ flatBattery: true });
  const h = hoverSolution(cfg);
  assert.ok(h.throttle > 0 && h.throttle < 1, `throttle hover = ${h.throttle}`);
  const x0 = initialState({ W: [h.W, h.W, h.W, h.W] });
  const x = run(x0, { throttle: [h.throttle, h.throttle, h.throttle, h.throttle] }, cfg, 10);
  assert.ok(Math.abs(x[IDX.p + 2]) < 1e-6, `drift z = ${x[IDX.p + 2]} m`);
  assert.ok(Math.abs(x[IDX.v + 2]) < 1e-6, `vz = ${x[IDX.v + 2]} m/s`);
});

test('T-06 baterai: mAh terpakai = integral arus, tegangan turun saat beban', () => {
  const cfg = makeCfg();
  const u = { throttle: [0.6, 0.6, 0.6, 0.6] };
  let x = initialState();
  let charge = 0; // A s, trapezoid
  let Iprev = powerState(x, cfg, u.throttle).I;
  let minV = Infinity;
  x = run(x, u, cfg, 10, (xs) => {
    const { V, I } = powerState(xs, cfg, u.throttle);
    charge += 0.5 * (Iprev + I) * DT;
    Iprev = I;
    minV = Math.min(minV, V);
  });
  const mahFromSoc = (1 - x[IDX.soc]) * cfg.battery.capacityAh * 1000;
  const mahFromIntegral = charge / 3.6;
  assert.ok(mahFromSoc > 10, `mAh terpakai = ${mahFromSoc}`);
  assert.ok(Math.abs(mahFromSoc - mahFromIntegral) / mahFromIntegral < 1e-3, `${mahFromSoc} vs ${mahFromIntegral}`);
  assert.ok(minV < 6 * 4.2 - 1, `V min = ${minV}`); // sag terlihat
});

test('F-04 massProperties: CG dan inersia sumbu sejajar', () => {
  const own = [0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5];
  const mp = massProperties([
    { m: 1, r: [0, 0, 0], J: own },
    { m: 1, r: [2, 0, 0], J: own },
  ]);
  assert.deepEqual(mp.c, [1, 0, 0]);
  // d = +-1 pada sumbu x: Jxx = 2*0.5, Jyy = Jzz = 2*0.5 + 2*1*1
  assert.deepEqual([mp.J[0], mp.J[4], mp.J[8]], [1, 3, 3]);
  assert.equal(mp.m, 2);
  const I = mulMV(mp.J, mulMV(mp.Jinv, [1, 2, 3]));
  I.forEach((v, i) => assert.ok(Math.abs(v - [1, 2, 3][i]) < 1e-9));
});

test('Tanda torsi tiap motor sesuai tabel mixer PRD 6.4 (roll, pitch, yaw)', () => {
  const cfg = makeCfg();
  const expected = [
    [-1, -1, -1], // M1
    [-1, +1, +1], // M2
    [+1, -1, +1], // M3
    [+1, +1, -1], // M4
  ];
  for (let i = 0; i < 4; i++) {
    const W = [0, 0, 0, 0];
    W[i] = 1500;
    // motor harus didorong: rotor yang meluncur bebas (ESC mati) tidak memberi torsi reaksi ke badan
    const d = derivative(initialState({ W }), { throttle: W.map((v) => (v ? 1 : 0)) }, cfg);
    const wdot = d.slice(IDX.w, IDX.w + 3);
    wdot.forEach((v, k) => assert.equal(Math.sign(v), expected[i][k], `M${i + 1} sumbu ${k}: ${v}`));
  }
});

test('Deterministik dan kuaternion tetap satuan', () => {
  const cfg = makeCfg();
  const u = { throttle: [0.5, 0.45, 0.4, 0.55] };
  const a = run(initialState(), u, cfg, 1);
  const b = run(initialState(), u, cfg, 1);
  assert.deepEqual(a, b);
  const qn = Math.hypot(...a.slice(IDX.q, IDX.q + 4));
  assert.ok(Math.abs(qn - 1) < 1e-12, `|q| = ${qn}`);
});
