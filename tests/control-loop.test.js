// SPDX-License-Identifier: GPL-3.0-only
// M3 kendali: T-03, T-04, T-05, T-07a, T-07b (lingkaran tertutup dengan fisika memakai nilai SINTETIS tests/fixture.js)
// dan E-02..E-04 (perhitungan tangan dari source INAV 9.0.1; harness/SITL firmware TBD, jadi BUKAN bukti "setara INAV").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, initialState, step, hoverSolution } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { Mixer } from '../src/control/mixer.js';
import { RatePid } from '../src/control/pid.js';
import { LevelController } from '../src/control/level.js';
import { makeCfg } from './fixture.js';

const ctl = JSON.parse(readFileSync(new URL('../data/control.json', import.meta.url), 'utf8'));
const DT = 0.0005;
const R2D = 180 / Math.PI;

function hoverRawThrottle(cfg) {
  const h = hoverSolution(cfg).throttle;
  const cmd = 1000 + 1000 * h; // motor us
  return 1100 + (900 * (cmd - 1080)) / 920; // balik kurva throttle linier (idle 1080..2000, stick 1100..2000)
}

function sim({ cfg = makeCfg(), T = 2, inputFn, x0, onStep } = {}) {
  const fc = new FlightController(ctl, DT);
  const h = hoverSolution(cfg);
  let x = x0 ?? initialState({ W: [h.W, h.W, h.W, h.W] });
  const base = { roll: 1500, pitch: 1500, yaw: 1500, throttle: hoverRawThrottle(cfg), arm: true, kill: false, linkOk: true, mode: 'acro' };
  const log = [];
  const n = Math.round(T / DT);
  // arming: throttle rendah dulu satu langkah
  fc.step({ ...base, throttle: 1000 }, { q: x.slice(IDX.q, IDX.q + 4), w: x.slice(IDX.w, IDX.w + 3) });
  for (let i = 0; i < n; i++) {
    const t = i * DT;
    const inp = { ...base, ...(inputFn ? inputFn(t, x) : {}) };
    const out = fc.step(inp, { q: x.slice(IDX.q, IDX.q + 4), w: x.slice(IDX.w, IDX.w + 3) });
    x = step(x, { throttle: out.throttle }, cfg, DT);
    log.push({ t, x, out });
    if (onStep) onStep(t, x, out);
  }
  return { x, log, fc };
}

test('T-03 arah mixer: tiap input memutar sumbu yang benar (INAV: roll+ kanan, pitch+ hidung turun, yaw)', () => {
  const cfg = makeCfg();
  const m = new Mixer(ctl);
  const h = hoverSolution(cfg).throttle;
  const hoverUs = 1000 + 1000 * h;
  for (const [axis, vec] of [['roll', [100, 0, 0]], ['pitch', [0, 100, 0]], ['yaw', [0, 0, 100]]]) {
    const us = m.mix(vec, hoverUs).slice();
    let x = initialState({ W: [0, 0, 0, 0].map(() => hoverSolution(cfg).W) });
    for (let i = 0; i < 100; i++) x = step(x, { throttle: Mixer.toThrottle01(us) }, cfg, DT);
    const w = x.slice(IDX.w, IDX.w + 3);
    if (axis === 'roll') assert.ok(w[0] > 0.1 && Math.abs(w[1]) < 1e-6, `roll ${w}`); // kanan turun
    if (axis === 'pitch') assert.ok(w[1] < -0.1 && Math.abs(w[0]) < 1e-6, `pitch ${w}`); // hidung turun
    if (axis === 'yaw') assert.ok(w[2] < -0.001 && Math.abs(w[0]) < 1e-6, `yaw ${w}`); // INAV yaw gyro = -wz positif
  }
});

test('T-04 step rate ~200 deg/s: stabil, tidak berosilasi', () => {
  // cari stick yang memberi ~200 dps (roll_rate 700 dps penuh, expo 80)
  let raw = 1500;
  const fc0 = new FlightController(ctl, DT);
  for (raw = 1500; raw < 2000; raw++) {
    const rcc = fc0.constructor && null;
    const t = (() => { const d = Math.max(0, raw - 1500 - 2); const dd = Math.trunc((d * 500) / 498) / 100; return Math.round(((2500 + 80 * (dd * dd - 25)) * dd) / 25) / 500 * 700; })();
    if (t >= 200) break;
  }
  const { log } = sim({ T: 1.5, inputFn: (t) => (t > 0.2 ? { roll: raw } : {}) });
  const rate = log.map((l) => l.x[IDX.w] * R2D);
  const final = rate[rate.length - 1];
  const peak = Math.max(...rate);
  assert.ok(Math.abs(final - 200) < 12, `rate akhir ${final}`);
  assert.ok(peak < 200 * 1.2, `overshoot ${peak}`);
  // tidak berosilasi: setelah 0.6 s simpangan dari rata-rata kecil
  const tail = rate.slice(Math.round(0.8 / DT));
  assert.ok(Math.max(...tail) - Math.min(...tail) < 10, 'osilasi');
});

test('T-05 Angle 45 deg: sudut tercapai tanpa melampaui batas jauh', () => {
  let maxRoll = 0;
  const { log } = sim({
    T: 3,
    inputFn: (t) => ({ mode: 'angle', ...(t > 0.2 ? { roll: 2000 } : {}) }),
    onStep: (t, x) => {
      const [w, qx, qy, qz] = x.slice(IDX.q, IDX.q + 4);
      const r = Math.atan2(2 * (w * qx + qy * qz), 1 - 2 * (qx * qx + qy * qy)) * R2D;
      maxRoll = Math.max(maxRoll, Math.abs(r));
    },
  });
  const [w, qx, qy, qz] = log[log.length - 1].x.slice(IDX.q, IDX.q + 4);
  const roll = Math.atan2(2 * (w * qx + qy * qz), 1 - 2 * (qx * qx + qy * qy)) * R2D;
  assert.ok(Math.abs(roll - 45) < 2, `roll akhir ${roll}`);
  assert.ok(maxRoll < 45 + 6, `overshoot maks ${maxRoll}`);
});

for (const [id, kind] of [['T-07a', 'kill'], ['T-07b', 'linkloss']]) {
  test(`${id} ${kind} saat terbang: motor 0 pada langkah berikutnya, tanpa stabilisasi, RPM meluruh`, () => {
    const cfg = makeCfg();
    const tTrig = 1.0;
    const Ws = [];
    let firstStopStep = null;
    const { log } = sim({
      cfg,
      T: 2.5, // ESC mati: rotor hanya direm udara dan gesekan, jadi butuh sekitar 1 detik untuk berhenti
      inputFn: (t) => (t >= tTrig ? (kind === 'kill' ? { kill: true } : { linkOk: false }) : {}),
      onStep: (t, x, out) => {
        if (t >= tTrig) {
          if (firstStopStep === null) firstStopStep = t;
          Ws.push(x.slice(IDX.W, IDX.W + 4));
        }
      },
    });
    const pre = log.find((l) => l.t < tTrig && l.t > tTrig - 0.01);
    assert.ok(pre.out.armed, 'harus armed sebelum trigger');
    const after = log.filter((l) => l.t >= tTrig);
    for (const l of after) {
      assert.deepEqual(l.out.motorUs, [1000, 1000, 1000, 1000]);
      assert.deepEqual(l.out.throttle, [0, 0, 0, 0]);
      assert.equal(l.out.armed, false);
    }
    assert.equal(after[0].out.reason, kind === 'kill' ? 'kill' : 'linkloss');
    // RPM meluruh monoton
    for (let i = 1; i < Ws.length; i++) for (let k = 0; k < 4; k++) assert.ok(Ws[i][k] <= Ws[i - 1][k] + 1e-9);
    assert.ok(Ws[Ws.length - 1][0] < Ws[0][0] * 0.05);
  });
}

test('E-02 rate PID satu langkah: P, CD, I (iterm relax) sama dengan hitung tangan source', () => {
  const pid = new RatePid(ctl, DT);
  pid.step([100, 0, 0], [0, 0, 0], 1000, 0);
  const t = pid.terms[0];
  const P = (100 * 36) / 31;
  const RC3 = 1 / (2 * (1 / Math.sqrt(Math.pow(2, 1 / 3) - 1)) * Math.PI * 30);
  const k3 = DT / (RC3 + DT);
  const kCD = (80 / 7270) / DT;
  const CD = 100 * k3 ** 3 * kCD;
  assert.ok(Math.abs(t.P - P) / P < 1e-6);
  assert.ok(Math.abs(t.CD - CD) / CD < 1e-6);
  assert.equal(t.I, 0); // iterm relax: |100 - 4.5| > 40 -> factor 0
  assert.equal(t.D, 0);
  assert.ok(Math.abs(pid.out[0] - (P + CD)) < 1e-9);
});

test('E-02b D-term PT2 105 Hz: langkah gyro 0 -> 50 dps', () => {
  const pid = new RatePid(ctl, DT);
  pid.step([0, 0, 0], [0, 0, 0], 1000, 0);
  pid.step([0, 0, 0], [50, 0, 0], 1000, 0);
  const RC2 = 1 / (2 * (1 / Math.sqrt(Math.pow(2, 1 / 2) - 1)) * Math.PI * 105);
  const k2 = DT / (RC2 + DT);
  const D = -50 * k2 * k2 * (24 / 1905) / DT;
  assert.ok(Math.abs(pid.terms[0].D - D) / Math.abs(D) < 1e-6, `${pid.terms[0].D} vs ${D}`);
  // P roll = (0-50)*36/31
  assert.ok(Math.abs(pid.terms[0].P - (-50 * 36) / 31) < 1e-9);
});

test('E-02c batas pidSum: yaw 400, roll/pitch 500', () => {
  const pid = new RatePid(ctl, DT);
  const out = pid.step([700, 700, 600], [0, 0, 0], 1000, 0);
  assert.equal(out[0], 500);
  assert.equal(out[1], 500);
  assert.equal(out[2], 400);
});

test('E-03 mixer: tanpa saturasi dan dengan saturasi (hitung tangan mixer.c)', () => {
  const m = new Mixer(ctl);
  assert.equal(m.idle, 1080); // 1000 + (2000-1000)*8/100
  // throttle 1500, roll 100: rpy = [-100,-100,+100,+100], range 200 -> tMin 1180, tMax 1900
  assert.deepEqual(m.mix([100, 0, 0], 1500), [1400, 1400, 1600, 1600]);
  assert.ok(Math.abs(m.motorMixRange - 200 / 920) < 1e-12);
  // saturasi: throttle 2000, roll 500, pitch 200 -> rpy = [-300,-700,700,300], range 1400 > 920
  const o = m.mix([500, 200, 0], 2000);
  assert.ok(m.motorMixRange > 1 && Math.abs(m.motorMixRange - 1400 / 920) < 1e-12);
  // rpy/1.5217 = [-197,-460,460,197]; tMin=1388, tMax=1999 -> [1802,1539,2000,2000] (toleransi 1 us untuk float32 firmware)
  const exp = [1802, 1539, 2000, 2000];
  o.forEach((v, i) => assert.ok(Math.abs(v - exp[i]) <= 1, `M${i + 1} ${v} vs ${exp[i]}`));
  // yaw: -yawMult*yaw*m.yaw; yaw +100 -> [+100,-100,-100,+100] relatif ke throttle
  assert.deepEqual(m.mix([0, 0, 100], 1500), [1600, 1400, 1400, 1600]);
});

test('E-04 Angle: rate target langkah pertama (hitung tangan pid.c pidLevel)', () => {
  const lv = new LevelController(ctl, DT);
  const r = lv.step({ roll: 250, pitch: 0 }, [0, 0], { rollDeg: 0, pitchDeg: 0 }, false);
  // target = 250/500*450 = 225 decideg = 22.5 deg; rate = 22.5 * 20/6.56 = 68.598; PT1 15 Hz
  const RC = 1 / (2 * Math.PI * 15);
  const k = DT / (RC + DT);
  const exp = ((22.5 * 20) / 6.56) * k;
  assert.ok(Math.abs(r[0] - exp) < 1e-9);
  assert.equal(r[1], 0);
  // batas rate: error 45 deg -> 45*20/6.56 = 137 dps < 700, tidak terpotong; terpotong hanya jika > 700
  const lv2 = new LevelController(ctl, DT);
  for (let i = 0; i < 5000; i++) lv2.step({ roll: 500, pitch: 0 }, [0, 0], { rollDeg: -300, pitchDeg: 0 }, false);
  const big = lv2.step({ roll: 500, pitch: 0 }, [0, 0], { rollDeg: -300, pitchDeg: 0 }, false);
  assert.ok(Math.abs(big[0] - 700) < 1e-6); // dibatasi roll_rate*10
});
