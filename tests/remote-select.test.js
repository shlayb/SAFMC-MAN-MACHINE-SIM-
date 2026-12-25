// SPDX-License-Identifier: GPL-3.0-only
// Uji pemakaian bermacam remote [PRD C-01]: pemilihan perangkat, gamepad standar, dan throttle berpegas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CalibrationWizard, STICKS, applyCalibration } from '../src/control/rcCalibration.js';
import { GAMEPAD_DEADBAND, STANDARD_CAL, choosePad, padKey } from '../src/control/remoteSelect.js';

const pad = (index, id, axes = 8, mapping = '') => ({ index, id, axes: Array(axes).fill(0), mapping });
const A = pad(0, 'Remote A'), B = pad(1, 'Remote B', 4), X = pad(2, 'Gamepad X', 4, 'standard'), SMALL = pad(3, 'Joystick kecil', 2);
const calA = (p) => p.id === A.id;

test('C-01 pilih otomatis: terkalibrasi, lalu gamepad standar, lalu yang pertama; kurang dari 4 sumbu dilewati', () => {
  assert.equal(choosePad([]), null);
  assert.equal(choosePad([SMALL]), null);
  assert.equal(choosePad([SMALL, B]), B);
  assert.equal(choosePad([B, X]), X);
  assert.equal(choosePad([B, X, A], { isCalibrated: calA }), A);
});

test('C-01 pilihan pengguna menang atas remote yang sudah dikalibrasi, juga setelah halaman dimuat ulang', () => {
  const o = { isCalibrated: calA, currentKey: padKey(A) };
  assert.equal(choosePad([A, B], { ...o, chosenKey: padKey(B), chosenId: B.id }), B);
  assert.equal(choosePad([A, B], { ...o, chosenId: B.id }), B, 'hanya id yang tersimpan');
  assert.equal(choosePad([A], { ...o, chosenKey: padKey(B), chosenId: B.id }), A, 'pilihan sedang tidak terhubung');
  const twin = pad(4, A.id);
  assert.equal(choosePad([A, twin], { ...o, chosenKey: padKey(twin), chosenId: A.id }), twin, 'dua remote yang sama persis');
});

test('C-01 remote yang sedang dipakai tidak diganti oleh remote yang baru dicolok', () => {
  assert.equal(choosePad([A, X], { isCalibrated: calA, currentKey: padKey(X) }), X);
  assert.equal(choosePad([A, B], { isCalibrated: calA, currentKey: padKey(B) }), A, 'B belum bisa dipakai terbang');
  assert.equal(choosePad([A, B], { isCalibrated: calA, currentKey: padKey(B), hold: true }), B, 'B sedang dikalibrasi');
});

test('C-01 gamepad standar langsung terpasang Mode 2 (Y negatif = ke atas)', () => {
  const at = (...axes) => { const o = applyCalibration({ axes, buttons: [] }, STANDARD_CAL); return [o.throttle, o.yaw, o.pitch, o.roll]; };
  assert.deepEqual(at(0.05, -0.05, 0.05, -0.05), [1500, 1500, 1500, 1500], 'sisa simpangan kecil diabaikan');
  assert.deepEqual(at(0, -1, 0, 0), [2000, 1500, 1500, 1500]);
  assert.deepEqual(at(0, 1, 0, 0), [1000, 1500, 1500, 1500]);
  assert.deepEqual(at(1, 0, 0, 0), [1500, 2000, 1500, 1500]);
  assert.deepEqual(at(0, 0, 0, -1), [1500, 1500, 2000, 1500]);
  assert.deepEqual(at(0, 0, 1, 0), [1500, 1500, 1500, 2000]);
});

test('C-01 kalibrasi remote 4 sumbu tanpa tombol dengan throttle berpegas', () => {
  const w = new CalibrationWizard({ deadband: GAMEPAD_DEADBAND }), axes = [0, 0.03, 0, 0], AX = { throttle: 1, yaw: 0, pitch: 3, roll: 2 };
  const run = (s) => { for (let t = 0; t < s; t += 1 / 60) w.feed({ axes: [...axes], buttons: [] }, 1 / 60); };
  run(1);
  for (let i = 0; i < 4; i++) { const c = axes[i]; for (const v of [1, -1, c]) { axes[i] = v; run(0.1); } }
  assert.equal(w.next(), true);
  for (const { id } of STICKS) { const i = AX[id], c = axes[i]; run(0.2); axes[i] = id === 'throttle' || id === 'pitch' ? -1 : 1; run(0.5); axes[i] = c; }
  while (w.step !== 'done') assert.equal(w.next(), true);
  const at = (v) => applyCalibration({ axes: [0, v, 0, 0], buttons: [] }, w.result).throttle;
  assert.deepEqual([at(0.03), at(0.08), at(-1), at(1)], [1500, 1500, 2000, 1000], 'throttle dilepas = tepat di tengah');
  assert.deepEqual(STICKS.map((s) => w.result.sticks[s.id].axis), [1, 0, 3, 2]);
});
