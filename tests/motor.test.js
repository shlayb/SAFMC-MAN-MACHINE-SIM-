// SPDX-License-Identifier: GPL-3.0-only
// Model motor, baterai, dan aerodinamika: dibandingkan dengan uji pabrikan F60 Pro dan dengan perhitungan tangan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, derivative, groundEffectGain, hoverSolution, initialState, powerState, step, wakeDepth } from '../src/physics/drone.js';
import { electrical, ocvPerCell } from '../src/physics/battery.js';
import { AERO, MOTOR_F60, ROTOR_INERTIA, makeCfg } from '../src/data/synthetic.js';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = load('motors/f60-pro-1950kv'), prop = load('props/prop-51xx-tbd');
const DT = 1 / 2000, G = 9.80665, RPM = Math.PI / 30;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a / b - 1) <= tol, `${msg}: ${a} vs ${b}`);

/** Satu motor pada alat uji bertegangan tetap: throttle dicari sampai thrust sama dengan data. */
function bench(volt, thrustG) {
  const m = MOTOR_F60, Ke = 1 / (m.kv * RPM), W = Math.sqrt((thrustG * 1e-3 * G) / m.kT), i = (m.kQ * W * W) / Ke + m.i0;
  const u = (W * Ke + i * m.R) / volt;
  return { u, rpm: W / RPM, supplyA: u * i };
}

test('motor: rpm dan arus mengikuti lima titik uji pabrikan F60 Pro', () => {
  const rows = data.test_table.rows;
  assert.equal(rows.length, 5);
  rows.forEach(([pct, volt, amp, rpm, g]) => {
    const b = bench(volt, g);
    near(b.rpm, rpm, 0.06, `rpm pada gas ${pct}%`);
    near(b.supplyA, amp, pct === 80 ? 0.13 : 0.05, `arus pada gas ${pct}%`);
  });
  const full = bench(rows[4][1], rows[4][4]);
  assert.ok(Math.abs(full.u - 1) < 0.03, `gas penuh pabrikan = throttle ${full.u}`);
});

test('motor: nilai di data JSON sama dengan yang dipakai fisika', () => {
  assert.deepEqual([data.kv_rpm_per_v.value, data.effective_resistance_ohm.value, data.loss_current_a.value, data.rotor_inertia_kgm2.value], [MOTOR_F60.kv, MOTOR_F60.R, MOTOR_F60.i0, ROTOR_INERTIA]);
  assert.deepEqual([prop.kT.value, prop.kQ.value], [MOTOR_F60.kT, MOTOR_F60.kQ]);
});

test('motor: throttle hover menahan rotor pada putaran hover, dan arusnya sama dengan powerState', () => {
  const cfg = makeCfg(), h = hoverSolution(cfg), x = initialState({ W: [h.W, h.W, h.W, h.W] }), thr = Array(4).fill(h.throttle);
  const d = derivative(x, { throttle: thr }, { ...cfg, aero: makeCfg({ ideal: true }).aero });
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(d[IDX.W + i]) < 1e-6);
  const p = powerState(x, cfg, thr);
  near(p.I, h.I, 1e-9, 'arus'); near(p.V, h.V, 1e-9, 'tegangan');
});

test('ESC: arus motor dibatasi, dan tegangan tetap memenuhi V = E - I R', () => {
  const { battery, motor } = makeCfg(), cur = [0, 0, 0, 0], W = [1200, 1200, 1200, 1200];
  const { V, I } = electrical(battery, motor, 1, [1, 1, 0.3, 0], W, cur);
  assert.deepEqual([cur[0], cur[1], cur[3]], [55, 55, 0]);
  assert.ok(cur[2] > -55 && cur[2] < 55);
  near(V, 6 * 4.2 - I * battery.rInt, 1e-9, 'V');
  near(I, 55 + 55 + 0.3 * cur[2] + battery.avionicsA, 1e-9, 'I');
});

test('baterai habis: tegangan runtuh dan drone jatuh', () => {
  const table = makeCfg().battery.ocvTable;
  assert.equal(ocvPerCell(table, 0), 3.3);
  assert.ok(ocvPerCell(table, -0.02) < 2 && ocvPerCell(table, -0.04) === 0 && ocvPerCell(table, -1) === 0);
  const cfg = makeCfg(), h = hoverSolution(cfg, 0.02);
  let x = initialState({ p: [0, 0, -2], W: [h.W, h.W, h.W, h.W], soc: 0.005 });
  for (let i = 0; i < 40 / DT && x[2] < -0.1; i++) x = step(x, { throttle: Array(4).fill(h.throttle) }, cfg, DT);
  assert.ok(x[2] >= -0.1, `ketinggian ${-x[2]} m`);
  assert.ok(x[IDX.soc] > -0.05, `SoC berhenti turun: ${x[IDX.soc]}`);
});

test('drag: melaju miring 10 derajat mencapai kecepatan tetap yang sesuai hitungan', () => {
  const cfg = makeCfg(), a = (10 * Math.PI) / 180, m = cfg.mass.m;
  cfg.aero.ground = cfg.aero.wake = cfg.aero.advance = undefined;
  // sikap ditahan, rotor pada putaran tetap yang menahan berat
  const W = Math.sqrt((m * G) / (4 * cfg.motor.kT * Math.cos(a))), q = [Math.cos(-a / 2), 0, Math.sin(-a / 2), 0];
  let v = [0, 0, 0];
  for (let i = 0; i < 60 / 0.01; i++) {
    const d = derivative(initialState({ p: [0, 0, -5], v, q, W: [W, W, W, W] }), { throttle: [0, 0, 0, 0] }, cfg);
    v = [v[0] + 0.01 * d[3], 0, 0];
  }
  const vb = v[0] * Math.cos(a), drag = 4 * cfg.aero.kRotor * W * vb * Math.cos(a) + 0.5 * cfg.aero.rho * v[0] * (cfg.aero.cdA[0] * vb * Math.cos(a) + cfg.aero.cdA[2] * v[0] * Math.sin(a) ** 2);
  near(drag, m * G * Math.tan(a), 1e-3, 'gaya hambat = gaya dorong mendatar');
  assert.ok(v[0] > 3 && v[0] < 8, `kecepatan ${v[0]} m/s`);
});

test('ground effect: Cheeseman-Bennett di atas, dibatasi dekat lantai, hilang saat tinggi', () => {
  const g = AERO.ground, R = AERO.propRadius, k = (h) => groundEffectGain(h, R, g);
  near(k(0.2), 1 / (1 - ((g.radiusFactor * R) / 0.8) ** 2) - 1, 1e-12, 'rumus');
  assert.equal(k(0.01), g.maxGain);
  assert.ok(k(1) < 0.002);
  for (let h = 0.02; h < 1; h += 0.01) assert.ok(k(h) >= k(h + 0.01));
});

test('thrust berkurang saat naik, dan goyah saat turun di hembusan sendiri', () => {
  const cfg = makeCfg(), h = hoverSolution(cfg), W = [h.W, h.W, h.W, h.W];
  const thrust = (vDown, wake) => {
    const d = derivative(initialState({ p: [0, 0, -10], v: [0, 0, vDown], W }), { throttle: [0, 0, 0, 0], wake }, { ...cfg, aero: { ...cfg.aero, cdA: [0, 0, 0] } });
    return (cfg.g - d[5]) / cfg.g;
  };
  near(thrust(0), 1, 2e-3, 'hover');
  assert.ok(thrust(-3) < 0.95, 'naik 3 m/s');
  assert.ok(thrust(1) > 1 && thrust(1) < 1.09, 'turun pelan');
  const deep = thrust(8, [0, 0, 0, 0]);
  assert.ok(deep < 0.95, `turun secepat hembusan: ${deep}`);
  assert.ok(thrust(8, [1, 1, 1, 1]) < deep && thrust(8, [-1, -1, -1, -1]) > deep);
  assert.deepEqual([wakeDepth(0.2), wakeDepth(3)], [0, 0]);
});
