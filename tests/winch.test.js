// SPDX-License-Identifier: GPL-3.0-only
// Uji mesin penarik beanbag: konversi Z-atas <-> NED/FRD, dok TOP BASE, pengaitan 6 beanbag, beban ke drone, pelepasan servo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, initialState, step, derivative } from '../src/physics/drone.js';
import { cross, mulMV, quatToMatrix } from '../src/physics/math.js';
import { makeCfg } from '../src/data/synthetic.js';
import { arenaToNed } from '../src/world/arena.js';
import { MachineFrame, mulMM, transpose } from '../src/world/zup.js';
import { WinchSystem, flyingUnitItem, winchLoad } from '../src/world/winch.js';
import { MissionEngine, computeDynamicMass } from '../src/mission/engine.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
const arena = load('arena'), missionCfg = load('mission'), winch = load('winch');
const near = (a, b, tol, msg = '') => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tol, `${msg} [${a}] != [${b}]`));
const yawQ = (deg) => [Math.cos((deg * Math.PI) / 360), 0, 0, Math.sin((deg * Math.PI) / 360)];
const WEST = yawQ(-90);

/** Gerakkan unit secara kinematik (posisi, kecepatan, yaw diberikan) melewati MissionEngine. */
function driver({ q = WEST, ...opts } = {}) {
  const eng = new MissionEngine(arena, missionCfg, { winch, capacity: 6, ...opts });
  const dt = 0.0005;
  let p = [10, 2.5, 0.30];
  const go = (to, seconds, actions = {}) => {
    const n = Math.round(seconds / dt), v = to.map((c, i) => (c - p[i]) / seconds);
    for (let i = 0; i < n; i++) {
      const prev = initialState({ p: arenaToNed(p), v: [v[1], v[0], -v[2]], q });
      p = p.map((c, k) => c + v[k] * dt);
      const res = eng.step(prev, initialState({ p: arenaToNed(p), v: [v[1], v[0], -v[2]], q }), dt, { armed: true, ...actions });
      const s = res.state;
      p = [s[1], s[0], -s[2]];
    }
  };
  return { eng, go, pos: () => p };
}

test('data/winch.json: tiap nilai punya label sumber', () => {
  const walk = (o, path) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    if ('value' in o) { assert.ok(['aturan', 'keputusan', 'estimasi', 'datasheet', 'uji'].includes(o.source), `${path} tanpa source`); return; }
    for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
  };
  walk(winch, 'winch');
});

test('konversi: posisi dan vektor Z-atas <-> NED', () => {
  const f = new MachineFrame([10, 2.5], 0, 0); // tanpa putaran: mesin = denah arena
  near(f.posToLocal(arenaToNed([11, 4.5, 0.3])), [1, 2, 0.3], 1e-12, 'timur, utara, atas');
  near(f.vecToLocal([1, 0, 0]), [0, 1, 0], 1e-12, 'utara = +y');
  near(f.vecToLocal([0, 0, 1]), [0, 0, -1], 1e-12, 'bawah = -z');
  const g = new MachineFrame([10, 2.5], 30, -90);
  near(g.posToLocal(arenaToNed([10 + Math.cos(Math.PI / 6), 2.5 + 0.5, 0])), [1, 0, 0], 1e-12, 'mesin diputar 30 derajat');
  near(g.posToNed(g.posToLocal([3, -4, -1.2])), [3, -4, -1.2], 1e-12, 'bolak-balik');
  near(g.vecToNed(g.vecToLocal([0.3, -2, 5])), [0.3, -2, 5], 1e-12, 'bolak-balik');
});

test('konversi: semua peta adalah rotasi murni (det +1), jadi momen boleh dipetakan seperti gaya', () => {
  const f = new MachineFrame([10, 2.5], 30, -90);
  const det = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  for (const m of [f.localFromNed, f.frdFromUnit, f.unitRotation([0.7, 0.1, -0.5, 0.5])]) {
    assert.ok(Math.abs(det(m) - 1) < 1e-12);
  }
  near(mulMM(f.localFromNed, transpose(f.localFromNed)), [1, 0, 0, 0, 1, 0, 0, 0, 1], 1e-12);
  // r x F dihitung di kerangka mesin = dihitung di NED
  const r = [0.1, -0.2, 0.05], F = [1, 2, -3];
  near(f.vecToNed(cross(r, F)), cross(f.vecToNed(r), f.vecToNed(F)), 1e-12);
});

test('konversi: arah hidung unit dan kecepatan sudut', () => {
  const f = new MachineFrame([10, 2.5], 0, -90); // hidung = -y CAD
  near(mulMV(f.unitRotation([1, 0, 0, 0]), [0, -1, 0]), [0, 1, 0], 1e-12, 'yaw 0: hidung ke utara');
  near(mulMV(f.unitRotation(WEST), [0, -1, 0]), [-1, 0, 0], 1e-12, 'yaw -90: hidung ke barat');
  near(mulMV(f.unitRotation(WEST), [0, 0, 1]), [0, 0, 1], 1e-12, 'atas tetap atas');
  // yaw rate positif FRD = searah jarum jam dari atas = -z pada kerangka Z-atas
  const u = f.unitFromState(initialState({ q: WEST, w: [0, 0, 1] }));
  near(u.w, [0, 0, -1], 1e-12);
  assert.ok(Math.abs(f.yawToLocalDeg(f.localDegToYaw(77)) - 77) < 1e-9);
});

test('konversi: beban di depan hidung mendorong drone ke bawah dan menundukkan hidung', () => {
  const f = new MachineFrame([10, 2.5], 30, -90);
  for (const q of [[1, 0, 0, 0], WEST, yawQ(37)]) {
    const x = initialState({ q });
    const u = f.unitFromState(x);
    const arm = mulMV(u.R, [0, -0.1, -0.05]); // 10 cm ke depan (CAD -y), 5 cm ke bawah
    const F = [0, 0, -2]; // 2 N ke bawah
    const w = f.wrenchToPhysics(F, cross(arm, F), q);
    near(w.force, [0, 0, 2], 1e-12, 'NED: +D');
    near(w.moment, [0, -0.2, 0], 1e-12, 'FRD: pitch negatif = hidung turun');
  }
});

test('drone.js: gaya dan momen luar masuk persamaan gerak; tanpa keduanya hasil tidak berubah', () => {
  const cfg = makeCfg();
  const q = [0.9, 0.2, -0.3, 0.1], x = initialState({ q, W: [900, 900, 900, 900] });
  const u = { throttle: [0.3, 0.3, 0.3, 0.3] };
  const a = derivative(x, u, cfg), b = derivative(x, { ...u, force: [1, -2, 3], moment: [0.01, 0.02, -0.03] }, cfg);
  near([0, 1, 2].map((i) => (b[3 + i] - a[3 + i]) * cfg.mass.m), [1, -2, 3], 1e-9);
  near(mulMV(cfg.mass.J, [0, 1, 2].map((i) => b[10 + i] - a[10 + i])), [0.01, 0.02, -0.03], 1e-9);
  assert.deepEqual(step(x, u, cfg, 5e-4), step(x, { ...u, ...null }, cfg, 5e-4));
});

test('denah: 12 rail jatuh di beanbag warna yang sama pada data/arena.json; putaran salah ditolak', () => {
  const eng = new MissionEngine(arena, missionCfg, { winch });
  const ids = new Set(eng.winch.rig.bodies.map((b) => b.item.id));
  assert.equal(ids.size, 12);
  for (const b of eng.winch.rig.bodies) assert.equal(b.item.type, b.g > 0 ? 'green_beanbag' : 'red_beanbag');
  const wrong = structuredClone(winch);
  wrong.machine.machine_yaw_deg.value = 0; // hijau dan merah tertukar
  assert.throws(() => new MissionEngine(arena, missionCfg, { winch: wrong }), /tidak cocok/);
});

test('dok: corong menangkap simpangan kecil, meluruskan yaw, dan menolak yang di luar jangkauan', () => {
  const w = new WinchSystem(arena, winch, missionCfg);
  const lower = (dx, yawDeg) => {
    w.reset();
    let x = initialState({ p: arenaToNed([10 + dx, 2.5, 0.26]), q: yawQ(yawDeg) });
    for (let i = 0; i < 4000 && !w.docked; i++) {
      const prev = x;
      x = x.slice();
      x[2] += 0.2 * 0.0005; x[5] = 0.2;
      w.constrainUnit(prev, x);
    }
    return x;
  };
  const x = lower(0.035, -80); // 3,5 cm dan 10 derajat meleset
  assert.equal(w.docked, true);
  assert.ok(Math.abs(-x[2] - 0.14) < 1e-9, 'tinggi parkir 140 mm');
  assert.ok(Math.hypot(x[1] - 10, x[0] - 2.5) <= w.funnel.gap + 1e-6, 'terpusat sebatas celah corong');
  const yaw = (2 * Math.atan2(x[9], x[6]) * 180) / Math.PI;
  // celah segi enam 3,5 mm pada apotema 65 mm menyisakan kebebasan putar 30 - acos(cos30 (1 + 3,5/65)) = 6 derajat
  assert.ok(Math.abs(yaw + 90) < 6.1, `yaw diluruskan ke -90, dapat ${yaw}`);
  const y = lower(0.07, -90); // 7 cm: bibir corong duduk di puncak TOP BASE
  assert.equal(w.docked, false);
  assert.ok(Math.abs(-y[2] - w.funnel.topZ) < 1e-6);
});

test('motor: hanya menarik saat parkir, 585 mm dalam ~5,9 s, satu warna dulu', () => {
  assert.ok(Math.abs(winchLoad(winch, 0.085).timeS - 5.93) < 0.01);
  const { eng, go } = driver();
  go([10, 2.5, 0.30], 0.2, { pickup: true, preferredPickupType: 'green_beanbag' });
  assert.equal(eng.winch.motor, 0, 'belum parkir: motor diam');
  go([10, 2.5, 0.13], 0.5);
  assert.equal(eng.winch.docked, true);
  go([10, 2.5, 0.139], 3, { pickup: true, preferredPickupType: 'green_beanbag' });
  assert.equal(eng.winch.motor, 1, 'hijau = CW');
  assert.equal(eng.winch.pull('red_beanbag').ok, false, 'merah menunggu hijau diangkat');
  go([10, 2.5, 0.139], 3.1, { pickup: true, preferredPickupType: 'green_beanbag' });
  assert.equal(eng.winch.readyGroup(), 1);
  assert.equal(eng.winch.progress('red_beanbag'), 0);
  assert.equal(eng.carried.length, 0, 'belum terkait sebelum drone naik');
});

for (const type of ['green_beanbag', 'red_beanbag']) {
  test(`pengaitan ${type}: 6 sekaligus, reaksi = berat payload, lepas lewat servo`, () => {
    const { eng, go, pos } = driver();
    go([10, 2.5, 0.13], 0.5);
    go([10, 2.5, 0.139], 6.1, { pickup: true, preferredPickupType: type });
    go([10, 2.5, 0.75], 2.2);
    assert.equal(eng.carried.length, 6);
    assert.ok(eng.carried.every((p) => p.type === type && p.external));
    assert.equal(eng.events.filter((e) => e.type === 'pickup').length, 1, 'satu kejadian untuk 6 beanbag');
    assert.equal(eng.score, 0);

    // Hover: gaya rata-rata pada drone = berat 6 payload ke bawah (NED +D), momen saling meniadakan
    go(pos(), 1.5);
    const sum = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 400; i++) { // 2 s = beberapa periode ayunan (~0,67 s)
      go(pos(), 0.005);
      [...eng.externalLoad.force, ...eng.externalLoad.moment].forEach((v, k) => { sum[k] += v / 400; });
    }
    const W = 6 * (0.085 + winch.carrier.mass_kg.value) * 9.80665;
    assert.ok(Math.abs(sum[2] - W) < 0.03 * W, `gaya ${sum[2]} N, berat ${W} N`);
    near(sum.slice(0, 2), [0, 0], 0.05);
    near(sum.slice(3), [0, 0, 0], 0.005);
    assert.ok(Math.abs(eng.hangingMassKg * 9.80665 - W) < 1e-9);
    // massa kaku tidak ikut dihitung dua kali
    assert.equal(computeDynamicMass([flyingUnitItem(winch)], eng.carried).m, winch.flying_unit.mass_kg.value);

    // Payload berayun: percepatan drone ke timur menimbulkan gaya balik ke barat
    const [x0] = pos();
    go([x0 + 0.12, 2.5, pos()[2]], 0.2);
    assert.ok(eng.externalLoad.force[1] < -0.3, `gaya timur ${eng.externalLoad.force[1]}`);

    // Hook dibuka: semua jatuh di pantry (bukan zona drop) -> tidak ada skor atau unlock
    go(pos(), 1);
    go(pos(), 2.5, { drop: true });
    assert.equal(eng.carried.length, 0);
    assert.equal(eng.dropped.length, 6);
    assert.ok(eng.dropped.every((p) => p.resting && p.scored && p.releasedAirborne));
    assert.equal(eng.score, 0);
    assert.equal(eng.unlockedFoam + eng.unlockedCube, 0);
    assert.equal(eng.events.some((e) => e.type === 'payload_lost'), false);
    near(eng.externalLoad.force, [0, 0, 0], 1e-9, 'beban hilang');
  });
}

// Batas desain sekarang: di atas ~2 derajat (bersama geseran 3,5 mm) sebagian hook meleset, padahal celah corong
// mengizinkan 6 derajat, karena pusat pengait oval ~3 derajat di samping hook. Lihat progress/022.
test('pengaitan tetap 6 saat parkir meleset 3,5 mm dan 2 derajat', () => {
  for (const [yaw, dx] of [[-88, 0.0035], [-92, -0.0035]]) {
    const { eng, go } = driver({ q: yawQ(yaw) });
    go([10 + dx, 2.5, 0.13], 0.5);
    go([10 + dx, 2.5, 0.139], 6.1, { pickup: true, preferredPickupType: 'green_beanbag' });
    go([10 + dx, 2.5, 0.75], 2.2);
    assert.equal(eng.carried.length, 6, `yaw ${yaw}`);
  }
});

test('skor beanbag dari hook memakai aturan yang sama: zona benar +1 dan unlock, salah zona diabaikan', () => {
  const eng = new MissionEngine(arena, missionCfg, { winch });
  const settled = (type, [x, y], radius_m = 0.08) => eng.scoreSettledPayload({ type, p: arenaToNed([x, y, 0.03]), radius_m, releasedAirborne: true, external: true });
  settled('green_beanbag', [2.6, 14.3]);
  settled('red_beanbag', [17.4, 10.9]);
  assert.deepEqual([eng.score, eng.unlockedFoam, eng.unlockedCube], [2, 1, 1]);
  settled('green_beanbag', [17.4, 10.9]); // hijau di oven
  settled('green_beanbag', [2.6 + 0.66, 14.3]); // melewati batas zona
  assert.deepEqual([eng.score, eng.unlockedFoam, eng.unlockedCube], [2, 1, 1]);
});

test('bola foam tetap memakai timer t_pickup walau mesin penarik aktif', () => {
  const eng = new MissionEngine(arena, missionCfg, { winch, tPickupS: 1 });
  eng.deliveredGreen = 1;
  const s = initialState({ p: arenaToNed([2.6, 17.5, 0.5]) });
  for (let i = 0; i < 60; i++) eng.step(s, s, 0.02, { armed: true, pickup: true });
  assert.deepEqual(eng.carried.map((p) => p.type), ['foam_ball']);
  assert.ok(!eng.carried[0].external);
});
