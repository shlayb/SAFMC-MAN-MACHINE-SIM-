// SPDX-License-Identifier: GPL-3.0-only
// Noise sensor, filter gyro INAV 9.0.1, dan benturan dinding yang memutar drone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, hoverSolution, initialState, step } from '../src/physics/drone.js';
import { SensorModel } from '../src/physics/disturbances.js';
import { FlightController } from '../src/control/controller.js';
import { GyroFilter } from '../src/control/gyroFilter.js';
import { massProperties } from '../src/physics/mass.js';
import { arenaToNed, resolveDroneCollisions } from '../src/world/arena.js';
import { makeCfg } from '../src/data/synthetic.js';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const ctl = load('control'), arena = load('arena'), DT = ctl.looptime_us.value * 1e-6, R2D = 180 / Math.PI;
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);

test('gyro: noise putih sesuai datasheet, getaran sesuai putaran rotor, dan deterministik', () => {
  const read = (W, seed, scale = 1) => {
    const s = new SensorModel(ctl.sensor, { seed, scale }), x = initialState({ W: [W, W, W, W] }), out = [];
    for (let i = 0; i < 8000; i++) out.push(s.read(x, DT).w[0] * R2D);
    return out;
  };
  const white = 3.8e-3 * Math.sqrt(1000); // 3,8 mdps/akar Hz pada pita 1 kHz
  assert.ok(Math.abs(rms(read(0, 1)) / white - 1) < 0.05);
  assert.ok(rms(read(1300, 1)) > 3 * white, 'rotor menambah getaran');
  assert.deepEqual(read(1300, 5), read(1300, 5));
  assert.notDeepEqual(read(1300, 5), read(1300, 6));
  assert.equal(rms(read(1300, 1, 0)), 0, 'skala 0 = sempurna');
});

test('LiDAR: bacaan baru 30 kali per detik, noise 3%, null di luar jangkauan', () => {
  const s = new SensorModel(ctl.sensor, { seed: 2 }), at = (h) => initialState({ p: [0, 0, -h] });
  const got = [];
  for (let i = 0; i < 40 / DT; i++) { const { range } = s.read(at(1), DT); if (range.fresh) got.push(range.aglM - 1); }
  assert.ok(Math.abs(got.length / 40 - 30) < 1, `${got.length / 40} Hz`);
  assert.ok(Math.abs(rms(got) - 0.03) < 0.003);
  let r; for (let i = 0; i < 100; i++) r = s.read(at(3), DT).range;
  assert.equal(r.aglM, null);
});

test('filter gyro INAV: meneruskan gerakan drone, meredam getaran rotor', () => {
  const gain = (hz) => {
    const f = new GyroFilter(ctl, DT), out = [];
    for (let i = 0; i < 4000; i++) { const g = 50 * Math.sin(2 * Math.PI * hz * i * DT); const o = f.step([g, 0, 0], [0, 0, 0])[0]; if (i > 2000) out.push(o); }
    return rms(out) / (50 / Math.SQRT2);
  };
  assert.ok(gain(3) > 0.95 && gain(3) < 1.1, `3 Hz: ${gain(3)}`);
  assert.ok(gain(200) < 0.7, `200 Hz: ${gain(200)}`);
  // gyro tetap: keluaran sama dengan masukan, tanpa NaN walau tidak ada noise
  const f = new GyroFilter(ctl, DT); let o;
  for (let i = 0; i < 4000; i++) o = f.step([100, -40, 0], [100, 0, 0]);
  assert.ok(Math.abs(o[0] - 100) < 0.5 && Math.abs(o[1] + 40) < 0.5 && o[2] === 0, String(o));
});

test('hover Surface dengan semua noise: ketinggian dan sikap tetap terjaga', () => {
  const cfg = makeCfg(), h = hoverSolution(cfg), fc = new FlightController(ctl, DT), s = new SensorModel(ctl.sensor, { seed: 3 });
  let x = initialState({ p: [0, 0, -0.5], W: [h.W, h.W, h.W, h.W] });
  const rc = { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1550, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'surface' };
  fc.step({ ...rc, throttle: 1000 }, s.read(x, DT));
  const z = [], tilt = [];
  for (let i = 0; i < 8 / DT; i++) {
    x = step(x, { throttle: fc.step(rc, s.read(x, DT)).throttle, wake: s.wakeSignal(DT) }, cfg, DT);
    if (i > 3 / DT) { z.push(-x[2]); tilt.push(2 * Math.hypot(x[7], x[8]) * R2D); }
  }
  assert.ok(Math.max(...z) - Math.min(...z) < 0.08, `goyang ${Math.max(...z) - Math.min(...z)} m`);
  assert.ok(Math.max(...tilt) < 1, `miring ${Math.max(...tilt)}`);
});

test('benturan dinding: memantul, memutar badan, dan tidak menambah energi', () => {
  const mass = massProperties([{ m: 1, r: [0, 0, 0], J: [0.007, 0, 0, 0, 0.007, 0, 0, 0, 0.011] }]);
  // terbang ke batas timur (x = 20) sambil menyusur ke utara, hidung turun 15 derajat ke arah dinding
  const yaw = Math.PI / 2, pitch = -15 / R2D, cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const q = [cy * cp, -sy * sp, cy * sp, sy * cp];
  const at = (x) => initialState({ p: arenaToNed([x, 10, 1]), v: [1.5, 2, 0], q });
  const energy = (s) => 0.5 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2) + 0.5 * (0.007 * (s[10] ** 2 + s[11] ** 2) + 0.011 * s[12] ** 2);
  const before = at(19.85), hit = resolveDroneCollisions(at(19.8), before, arena, { mass });
  const s = hit.state;
  assert.equal(hit.wallCollision, true);
  assert.equal(hit.crashed, false);
  assert.ok(s[4] < 0.2, `kecepatan ke dinding berbalik: ${s[4]}`);
  assert.ok(s[3] < 1.5 && s[3] > 0, 'gesekan mengurangi laju menyusur');
  assert.ok(Math.abs(s[11]) > 0.5, `tepi depan lebih rendah daripada CG, jadi mengangguk: ${s[11]}`);
  assert.ok(Math.abs(s[12]) > 0.5, `gesekan memutar yaw: ${s[12]}`);
  assert.ok(energy(s) < energy(before));
  // tanpa data massa, perilaku lama: kecepatan dipantulkan, badan tidak berputar
  assert.deepEqual(resolveDroneCollisions(at(19.8), at(19.85), arena).state.slice(10, 13), [0, 0, 0]);
});
