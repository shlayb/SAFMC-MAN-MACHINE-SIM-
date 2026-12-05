// SPDX-License-Identifier: GPL-3.0-only
// E-01: stick -> rate target. Nilai acuan DIHITUNG TANGAN dari source INAV 9.0.1 (d44f2cf6),
// bukan hasil menjalankan firmware (harness/SITL: TBD). Ini baru bukti parsial, bukan "setara INAV".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyDeadbandRescaled, rcLookup, getAxisRcCommand, stickToRateTargets } from '../src/control/rc.js';

const cfg = JSON.parse(readFileSync(new URL('../data/control.json', import.meta.url), 'utf8'));

test('E-01a rcLookup expo 80: titik acuan hitung tangan', () => {
  assert.equal(rcLookup(0, 80), 0);
  assert.equal(rcLookup(500, 80), 500); // t=5: (2500+80*0)*5/25
  assert.equal(rcLookup(-500, 80), -500);
  // t=2.5: (2500+80*(6.25-25))*2.5/25 = 1000*0.1 = 100
  assert.equal(rcLookup(250, 80), 100);
});

test('E-01b deadband 2 (rescaled, integer C)', () => {
  assert.equal(applyDeadbandRescaled(1, 2), 0);
  assert.equal(applyDeadbandRescaled(-1, 2), 0);
  assert.equal(applyDeadbandRescaled(500, 2), 500);
  assert.equal(applyDeadbandRescaled(-500, 2), -500);
  // (250-2)*500/498 = 248.99 -> truncate 248
  assert.equal(applyDeadbandRescaled(250, 2), 248);
  // negatif (maths.c:222 scaleRange, a/b C truncate): scaleRange(-248,-498,0,-500,0)
  // = (500*250)/498 + (-500) = 251 - 500 = -249 (asimetris terhadap +248, perilaku INAV asli)
  assert.equal(applyDeadbandRescaled(-250, 2), -249);
});

test('E-01c raw us -> rcCommand', () => {
  // defl 250 -> 248 -> t=2.48: (2500+80*(6.1504-25))*0.0992 = 98.41 -> 98
  assert.equal(getAxisRcCommand(1750, 80, 2), 98);
  assert.equal(getAxisRcCommand(1501, 80, 2), 0);
  assert.equal(getAxisRcCommand(2000, 80, 2), 500);
});

test('E-01d rate target dengan nilai drone (roll/pitch 700 dps, yaw 600 dps, yaw dinegasi)', () => {
  const r = stickToRateTargets({ roll: 2000, pitch: 1000, yaw: 2000 }, cfg);
  assert.equal(r.roll, 700);
  assert.equal(r.pitch, -700);
  assert.equal(r.yaw, -600); // fc_core.c:396 rcCommand[YAW] = -getAxisRcCommand
  const h = stickToRateTargets({ roll: 1750, pitch: 1500, yaw: 1500 }, cfg);
  assert.ok(Math.abs(h.roll - (98 / 500) * 700) < 1e-9); // 137.2 dps
  assert.equal(h.pitch, 0);
});
