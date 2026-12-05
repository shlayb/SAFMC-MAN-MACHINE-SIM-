// SPDX-License-Identifier: GPL-3.0-only
// Uji INAV 9.0.1 NAV ALTHOLD & SURFACE (Matek 3901-L0X LiDAR VL53L0X + SPL06).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, initialState, step, hoverSolution } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { sqrtControllerApply, readMatek3901Lidar } from '../src/control/althold.js';
import { makeCfg } from '../src/data/synthetic.js';

const baseCtl = JSON.parse(readFileSync(new URL('../data/control.json', import.meta.url), 'utf8'));
const DT = 0.0005;

test('Matek 3901-L0X: trusted di bawah 2 m & tilt kecil, hilang sinyal di luar jangkauan / miring ekstrem', () => {
  const level = [1, 0, 0, 0];
  assert.equal(readMatek3901Lidar(1.2, level).trusted, true);
  assert.equal(readMatek3901Lidar(2.3, level).trusted, false); // > 2 m VL53L0X
  // Miring 45 deg (> 35 deg batas)
  const a = (45 * Math.PI) / 180;
  const q45 = [Math.cos(a / 2), Math.sin(a / 2), 0, 0];
  assert.equal(readMatek3901Lidar(0.8, q45).trusted, false);
});

test('sqrtControllerApply: linier dekat target, akar kuadrat saat error besar', () => {
  // kp=0.5, accel=200 -> linearDist = 200 / 0.25 = 800 cm
  assert.ok(Math.abs(sqrtControllerApply(100, 50, 0.5, -200, 200, 200) - 25) < 1e-9);
  assert.equal(sqrtControllerApply(2000, 0, 0.5, -200, 200, 200), 200);
});

test('INAV SURFACE (3901-L0X): throttle langsung memetakan ketinggian AGL dan menahannya stabil', () => {
  const ctl = structuredClone(baseCtl);
  ctl.althold.max_terrain_follow_alt_cm.value = 150; // 1.5 m
  const cfg = makeCfg();
  const fc = new FlightController(ctl, DT);
  const h = hoverSolution(cfg);
  let x = initialState({ p: [0, 0, -0.5], W: [h.W, h.W, h.W, h.W] });
  const getS = (s) => ({ q: s.slice(IDX.q, IDX.q + 4), w: s.slice(IDX.w, IDX.w + 3), p: s.slice(0, 3), v: s.slice(3, 6) });
  // Arming
  fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'surface' }, getS(x));
  // Stick throttle di 60% rentang [1100..2000] = 1640 -> target ~0.90 m AGL
  let out;
  for (let i = 0; i < Math.round(6.0 / DT); i++) {
    out = fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle: 1640, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'surface' }, getS(x));
    x = step(x, { throttle: out.throttle }, cfg, DT);
  }
  const altM = -x[2];
  assert.equal(out.althold.lidarTrusted, true);
  assert.ok(Math.abs(altM - 0.90) < 0.12, `SURFACE harus menahan ~0.90 m, dapat ${altM.toFixed(3)} m`);
});

test('INAV SURFACE: saat di atas jangkauan LiDAR (>2 m), turun halus -50 cm/s sampai mengunci LiDAR lagi', () => {
  const ctl = structuredClone(baseCtl);
  ctl.althold.max_terrain_follow_alt_cm.value = 150;
  const cfg = makeCfg();
  const fc = new FlightController(ctl, DT);
  const h = hoverSolution(cfg);
  let x = initialState({ p: [0, 0, -2.6], W: [h.W, h.W, h.W, h.W] }); // 2.6 m -> di luar VL53L0X
  const getS = (s) => ({ q: s.slice(IDX.q, IDX.q + 4), w: s.slice(IDX.w, IDX.w + 3), p: s.slice(0, 3), v: s.slice(3, 6) });
  fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'surface' }, getS(x));
  let out, trustedAtHalfSec = true;
  for (let i = 0; i < Math.round(2.0 / DT); i++) {
    out = fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle: 1800, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'surface' }, getS(x));
    x = step(x, { throttle: out.throttle }, cfg, DT);
    if (i === Math.round(0.4 / DT)) trustedAtHalfSec = out.althold.lidarTrusted;
  }
  assert.equal(trustedAtHalfSec, false, 'di atas 2 m LiDAR belum terkunci');
  assert.ok(-x[2] < 2.0, `harus turun masuk ke jangkauan LiDAR (<2 m), alt=${(-x[2]).toFixed(2)}`);
  assert.equal(out.althold.lidarTrusted, true, 'setelah turun <2 m LiDAR mengunci lagi');
});

test('INAV NAV ALTHOLD: dorong throttle naik lalu lepas ke tengah mengunci ketinggian baru', () => {
  const ctl = structuredClone(baseCtl);
  ctl.althold.althold_throttle_type.value = 'MID_STICK';
  const cfg = makeCfg();
  const fc = new FlightController(ctl, DT);
  const h = hoverSolution(cfg);
  let x = initialState({ p: [0, 0, -0.8], W: [h.W, h.W, h.W, h.W] });
  const getS = (s) => ({ q: s.slice(IDX.q, IDX.q + 4), w: s.slice(IDX.w, IDX.w + 3), p: s.slice(0, 3), v: s.slice(3, 6) });
  fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'althold' }, getS(x));
  // Naik 1.5 detik (throttle 1750), lalu tahan di tengah (1500) selama 3.5 detik
  for (let i = 0; i < Math.round(1.5 / DT); i++) {
    const out = fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle: 1750, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'althold' }, getS(x));
    x = step(x, { throttle: out.throttle }, cfg, DT);
  }
  const altAfterClimb = -x[2];
  assert.ok(altAfterClimb > 1.2, `harus naik di atas 1.2 m, dapat ${altAfterClimb.toFixed(2)}`);

  for (let i = 0; i < Math.round(3.5 / DT); i++) {
    const out = fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle: 1500, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'althold' }, getS(x));
    x = step(x, { throttle: out.throttle }, cfg, DT);
  }
  const altLocked = -x[2];
  const vzEnd = -x[5];
  assert.ok(Math.abs(vzEnd) < 0.15, `kecepatan vertikal harus mendekati 0, dapat ${vzEnd.toFixed(3)}`);
  assert.ok(altLocked > 1.2, `ketinggian tetap terkunci di atas 1.2 m, dapat ${altLocked.toFixed(2)}`);
});
