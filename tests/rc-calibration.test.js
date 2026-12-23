// SPDX-License-Identifier: GPL-3.0-only
// Uji kalibrasi remote [PRD C-01] dengan remote tiruan: sumbu acak, terbalik, titik tengah bergeser, rentang tidak penuh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CalibrationWizard, STICKS, SWITCHES, applyCalibration, axisToUs, cameraPosition, parseCalibration, switchOn } from '../src/control/rcCalibration.js';

const DT = 1 / 60;
/** Remote tiruan. map: stick -> { axis, sign, center, span }; perintah stick -1..1, throttle -1 = bawah. */
class FakeRadio {
  constructor(map) { this.map = map; this.cmd = { throttle: -1, yaw: 0, pitch: 0, roll: 0 }; this.sw = { 4: -1, 5: 1, 6: 0 }; this.buttons = Array(8).fill(false); this.k = 0; }
  input() {
    const axes = Array(8).fill(0);
    for (const [id, m] of Object.entries(this.map)) axes[m.axis] = m.center + m.sign * m.span * this.cmd[id] + 0.002 * Math.sin(this.k++ * 1.7);
    for (const [i, v] of Object.entries(this.sw)) axes[i] = v;
    return { axes, buttons: [...this.buttons] };
  }
}
const TX = () => new FakeRadio({
  throttle: { axis: 2, sign: 1, center: 0.02, span: 0.9 },
  yaw: { axis: 0, sign: -1, center: -0.05, span: 0.8 },
  pitch: { axis: 3, sign: 1, center: 0.04, span: 0.85 },
  roll: { axis: 1, sign: -1, center: 0, span: 0.95 },
});
const run = (w, r, s) => { for (let t = 0; t < s; t += DT) w.feed(r.input(), DT); };
const circle = (w, r) => { for (let t = 0; t < 4; t += DT) { const a = t * 3, c = 1.5 * Math.cos(a), s = 1.5 * Math.sin(a), k = (v) => Math.max(-1, Math.min(1, v)); r.cmd = { throttle: k(s), yaw: k(c), pitch: k(s), roll: k(c) }; w.feed(r.input(), DT); } r.cmd = { throttle: -1, yaw: 0, pitch: 0, roll: 0 }; };
function sticks(w, r) {
  run(w, r, 1);
  assert.equal(w.step, 'range');
  assert.equal(w.next(), false, 'belum boleh lanjut sebelum stick diputar');
  circle(w, r);
  assert.equal(w.next(), true);
  for (const { id } of STICKS) {
    run(w, r, 0.3); // kembali diam
    assert.equal(w.current.id, id);
    r.cmd[id] = 1;
    run(w, r, 0.5);
    r.cmd[id] = id === 'throttle' ? -1 : 0;
  }
  run(w, r, 0.2);
  assert.equal(w.step, 'switches');
}
function full(r = TX(), camera = (w, q) => { for (const v of [0, 1, -1]) { q.sw[6] = v; run(w, q, 0.4); } }) {
  const w = new CalibrationWizard();
  sticks(w, r);
  r.sw[4] = 1; run(w, r, 0.3); // arm: sumbu -1 -> 1
  r.sw[5] = -1; run(w, r, 0.3); // kill: sumbu 1 -> -1 (terbalik)
  r.buttons[3] = true; run(w, r, 0.3); // tarik: tombol
  w.next(); // buka hook dilewati
  assert.equal(w.step, 'camera');
  camera(w, r);
  assert.equal(w.step, 'done');
  return { w, r, cal: w.result };
}

test('C-01 kalibrasi mengenali sumbu, arah, dan titik tengah remote yang tidak standar', () => {
  const { r, cal } = full();
  assert.deepEqual(STICKS.map((s) => cal.sticks[s.id].axis), [2, 0, 3, 1]);
  assert.deepEqual(STICKS.map((s) => cal.sticks[s.id].invert), [false, true, false, true]);
  const at = (cmd) => { r.cmd = { throttle: -1, yaw: 0, pitch: 0, roll: 0, ...cmd }; return applyCalibration(r.input(), cal); };
  const rest = at({});
  assert.deepEqual([rest.throttle, rest.yaw, rest.pitch, rest.roll], [1000, 1500, 1500, 1500], 'diam = throttle rendah dan tengah tepat');
  for (const id of ['yaw', 'pitch', 'roll']) {
    assert.equal(at({ [id]: 1 })[id], 2000, `${id} kanan/depan penuh`);
    assert.equal(at({ [id]: -1 })[id], 1000);
    const half = at({ [id]: 0.5 })[id];
    assert.ok(Math.abs(half - 1750) < 12, `${id} setengah = ${half}`);
  }
  assert.equal(at({ throttle: 1 }).throttle, 2000);
  assert.ok(Math.abs(at({ throttle: 0 }).throttle - 1500) < 12);
});

test('C-01 saklar: sumbu, sumbu terbalik, tombol, dan yang dilewati', () => {
  const { r, cal } = full();
  assert.deepEqual([cal.switches.arm.kind, cal.switches.kill.index, cal.switches.pull.kind, cal.switches.drop], ['axis', 5, 'button', null]);
  const sw = () => applyCalibration(r.input(), cal).switches;
  assert.deepEqual(sw(), { arm: true, kill: true, pull: true, drop: null });
  r.sw = { 4: -1, 5: 1, 6: 0 }; r.buttons[3] = false;
  assert.deepEqual(sw(), { arm: false, kill: false, pull: false, drop: null });
  assert.equal(switchOn({ axes: [0.2], buttons: [] }, { kind: 'axis', index: 0, on: 1, off: -1 }), true, 'saklar 3 posisi: paling dekat');
});

test('C-01 salah gerak ditolak: diagonal, stick yang sudah dipakai, dan stick belum dikembalikan', () => {
  const w = new CalibrationWizard(), r = TX();
  run(w, r, 1); circle(w, r); w.next();
  r.cmd = { throttle: 1, yaw: 0, pitch: 0, roll: 0 };
  run(w, r, 1);
  assert.equal(w.index, 0); assert.match(w.warning, /Kembalikan/);
  r.cmd.throttle = -1; run(w, r, 0.2);
  r.cmd = { throttle: 1, yaw: 1, pitch: 0, roll: 0 }; run(w, r, 1);
  assert.equal(w.index, 0); assert.match(w.warning, /bersamaan/);
  r.cmd = { throttle: -1, yaw: 0, pitch: 0, roll: 0 }; run(w, r, 0.2);
  r.cmd.throttle = 1; run(w, r, 0.4); r.cmd.throttle = -1; run(w, r, 0.2);
  assert.equal(w.index, 1);
  r.cmd.throttle = 1; run(w, r, 0.6); // diminta yaw, yang digerakkan throttle
  assert.equal(w.index, 1); assert.match(w.warning, /sudah dipakai/);
});

test('C-01 titik tengah tidak direkam selagi stick bergerak', () => {
  const w = new CalibrationWizard(), r = TX();
  for (let t = 0; t < 2; t += DT) { r.cmd.roll = Math.sin(t * 6); w.feed(r.input(), DT); }
  assert.equal(w.step, 'rest');
  r.cmd.roll = 0; run(w, r, 1.2);
  assert.equal(w.step, 'range');
});

test('C-01 simpan dan muat: bolak-balik utuh, data rusak atau remote lain ditolak', () => {
  const { cal } = full();
  assert.deepEqual(parseCalibration(JSON.stringify(cal), 8), cal);
  assert.equal(parseCalibration(JSON.stringify(cal), 3), null, 'sumbu tidak ada');
  assert.equal(parseCalibration('{rusak'), null);
  assert.equal(parseCalibration(null), null);
  assert.equal(parseCalibration({ ...cal, version: 99 }), null);
  const dup = structuredClone(cal); dup.sticks.yaw.axis = dup.sticks.roll.axis;
  assert.equal(parseCalibration(dup), null, 'dua stick di sumbu yang sama');
  assert.equal(SWITCHES.length, Object.keys(cal.switches).length);
});

test('C-01 keluaran selalu 1000..2000 walau nilai mentah melewati ujung terekam', () => {
  const ch = { axis: 0, min: -0.8, center: 0.1, max: 0.9, invert: false, deadband: 0.02, spring: true };
  for (const v of [-1, -0.8, 0.1, 0.11, 0.9, 1]) { const us = axisToUs(v, ch); assert.ok(us >= 1000 && us <= 2000); }
  assert.deepEqual([axisToUs(-1, ch), axisToUs(0.1, ch), axisToUs(1, ch)], [1000, 1500, 2000]);
});

test('servo kamera: saklar 3 posisi di satu sumbu, urutan selalu dari nilai terendah', () => {
  const { r, cal } = full();
  assert.equal(cal.camera.kind, 'axis');
  assert.equal(cal.camera.index, 6);
  assert.deepEqual([-1, 0, 1].map((v) => { r.sw[6] = v; return applyCalibration(r.input(), cal).camera; }), [0, 1, 2]);
  r.sw[6] = 0.9; assert.equal(applyCalibration(r.input(), cal).camera, 2, 'nilai terdekat');
});

test('servo kamera: saklar 3 posisi sebagai tombol (3POS EdgeTX), dan bisa dilewati', () => {
  const { r, cal } = full(TX(), (w, q) => {
    q.sw[6] = 0;
    for (const on of [5, 6, 7]) { [5, 6, 7].forEach((i) => { q.buttons[i] = i === on; }); run(w, q, 0.4); }
  });
  assert.deepEqual([cal.camera.kind, cal.camera.indices], ['buttons', [5, 6, 7]]);
  assert.deepEqual([5, 6, 7].map((on) => { [5, 6, 7].forEach((i) => { r.buttons[i] = i === on; }); return applyCalibration(r.input(), cal).camera; }), [0, 1, 2]);
  assert.equal(cameraPosition({ axes: [], buttons: Array(8).fill(true) }, cal.camera), null, 'pola tak dikenal');
  assert.equal(full(TX(), (w) => w.next()).cal.camera, null);
});

test('servo kamera: dua posisi saja belum cukup, dan sudut rusak ditolak', () => {
  const w = new CalibrationWizard(), r = TX();
  sticks(w, r);
  for (let i = 0; i < SWITCHES.length; i++) w.next();
  for (const v of [0, 1, 0, 1]) { r.sw[6] = v; run(w, r, 0.4); }
  assert.deepEqual([w.step, w.positions], ['camera', 2]);
  const { cal } = full();
  assert.deepEqual(parseCalibration({ ...cal, cameraAngles: [20, 0, -45] }, 8).cameraAngles, [20, 0, -45]);
  assert.equal(parseCalibration({ ...cal, cameraAngles: [20, 'x', 0] }, 8), null);
  const { camera, cameraAngles, ...old } = cal;
  assert.equal(parseCalibration(old, 8).camera, null, 'kalibrasi tanpa saklar kamera tetap sah');
});
