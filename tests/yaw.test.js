// SPDX-License-Identifier: GPL-3.0-only
// Yaw setelah stick dilepas: inersia rotor dan batas percepatan setpoint INAV. Fisika SINTETIS, inersia rotor ESTIMASI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, derivative, hoverSolution, initialState, step } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { RateLimit } from '../src/control/filters.js';
import { computeDynamicMass } from '../src/mission/engine.js';
import { flyingUnitItem } from '../src/world/winch.js';
import { ROTOR_INERTIA, makeCfg } from '../src/data/synthetic.js';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const ctl = load('control'), winch = load('winch'), DT = ctl.looptime_us.value * 1e-6, R2D = 180 / Math.PI;

/** Unit terbang hover (mode Angle + Surface), stick yaw 1750 selama 0,5 s lalu dilepas. */
function yawPulse(rotorInertia) {
  const cfg = makeCfg({ rotorInertia });
  cfg.mass = computeDynamicMass([flyingUnitItem(winch)], []);
  const { W } = hoverSolution(cfg), fc = new FlightController(ctl, DT);
  let x = initialState({ p: [0, 0, -0.8], W: [W, W, W, W] });
  const state = () => ({ q: x.slice(6, 10), w: x.slice(10, 13), p: x.slice(0, 3), v: x.slice(3, 6) });
  const rc = { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1500, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'surface' };
  fc.step({ ...rc, throttle: 1000 }, state());
  let peak = 0, back = 0, settle = 0;
  for (let i = 0; i < 4 / DT; i++) {
    const t = i * DT;
    x = step(x, { throttle: fc.step({ ...rc, yaw: t >= 1 && t < 1.5 ? 1750 : 1500 }, state()).throttle }, cfg, DT);
    const r = x[IDX.w + 2] * R2D;
    peak = Math.max(peak, r);
    if (t >= 1.5) { back = Math.min(back, r); if (Math.abs(r) > 5) settle = t - 1.5; }
  }
  return { peak, back, settle };
}

test('yaw: dengan inersia rotor, drone cepat tenang setelah stick dilepas', () => {
  const now = yawPulse(ROTOR_INERTIA), light = yawPulse(ROTOR_INERTIA / 20);
  assert.ok(now.peak > 100, `tetap berputar mengikuti stick: ${now.peak}`);
  assert.ok(now.settle < 0.8, `tenang dalam ${now.settle} s`);
  assert.ok(now.back > -30, `putaran balik ${now.back} derajat/s`);
  assert.ok(light.settle > 1.2 * now.settle && light.back < 1.3 * now.back, 'rotor hampir tanpa inersia: ayunan lebih besar');
});

test('yaw: torsi reaksi percepatan rotor = -spin Jr W\'', () => {
  const cfg = makeCfg(), W = 1500, u = { throttle: [0.6, 0.3, 0.3, 0.6] }; // M1, M4 (CW) dipercepat, M2, M3 direm
  const d = derivative(initialState({ W: [W, W, W, W] }), u, cfg);
  const tau = -cfg.motors.reduce((s, m, i) => s + m.spin * ROTOR_INERTIA * d[IDX.W + i], 0);
  assert.ok(Math.abs(d[IDX.w + 2] - tau / cfg.mass.J[8]) < 1e-9);
  assert.ok(d[IDX.w + 2] < 0, 'badan terdorong berlawanan arah rotor yang dipercepat');
});

test('batas percepatan setpoint: yaw 10000 derajat/s^2, roll dan pitch tanpa batas', () => {
  const f = new RateLimit();
  assert.deepEqual([f.apply(600, 10000, 0.0005), f.apply(600, 10000, 0.0005), f.apply(-600, 10000, 0.0005), f.apply(600, 0, 0.0005)], [5, 10, 5, 600]);
  const fc = new FlightController(ctl, DT), st = { q: [1, 0, 0, 0], w: [0, 0, 0] };
  const rc = { roll: 2000, pitch: 2000, yaw: 2000, throttle: 1500, arm: true, kill: false, linkOk: true, mode: 'acro' };
  fc.step({ ...rc, yaw: 1500, throttle: 1000 }, st);
  assert.deepEqual(fc.step(rc, st).rateTarget, [700, 700, -5]);
});
