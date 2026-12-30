// SPDX-License-Identifier: GPL-3.0-only
// Uji mesin penarik payload: konversi Z-atas <-> NED/FRD, dok TOP BASE, pengaitan 6 beanbag, beban ke drone, pelepasan servo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, initialState, step, derivative } from '../src/physics/drone.js';
import { cross, mulMV, quatToMatrix } from '../src/physics/math.js';
import { makeCfg } from '../src/data/synthetic.js';
import { arenaToNed } from '../src/world/arena.js';
import { MachineFrame, mulMM, transpose } from '../src/world/zup.js';
import { WinchSystem, flyingUnitItem } from '../src/world/winch.js';
import { MissionEngine, computeDynamicMass } from '../src/mission/engine.js';
import { FlightController } from '../src/control/controller.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
const arena = load('arena'), missionCfg = load('mission'), winch = load('winch');
const PARKED = winch.flying_unit.parked_height_mm.value / 1000, GEAR = winch.flying_unit.gear_height_mm.value / 1000;
const near = (a, b, tol, msg = '') => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tol, `${msg} [${a}] != [${b}]`));
const yawQ = (deg) => [Math.cos((deg * Math.PI) / 360), 0, 0, Math.sin((deg * Math.PI) / 360)];
const WEST = yawQ(-90);

/** Gerakkan unit secara kinematik (posisi, kecepatan, yaw diberikan) melewati MissionEngine. */
function driver({ q = WEST, start = [10, 2.5, 0.30], prep = null, ...opts } = {}) {
  const eng = new MissionEngine(arena, missionCfg, { winch, capacity: 6, ...opts });
  const dt = 0.0005;
  prep?.(eng);
  let p = start;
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
  const ids = new Set(eng.winch.pantry.rig.bodies.map((b) => b.item.id));
  assert.equal(ids.size, 12);
  for (const b of eng.winch.pantry.rig.bodies) assert.equal(b.item.type, b.g > 0 ? 'green_beanbag' : 'red_beanbag');
  const wrong = structuredClone(winch);
  wrong.machine.machine_yaw_deg.value = 0; // hijau dan merah tertukar
  assert.throws(() => new MissionEngine(arena, missionCfg, { winch: wrong }), /tidak cocok/);
});

/** Lepaskan unit dengan fisika penuh (motor diberi throttle tetap) dan jalankan t detik. */
function release({ dx = 0, dy = 0, z = 0.26, yaw = -90, throttle = 0, seconds = 3, at = [10, 2.5], armed = false }) {
  const eng = new MissionEngine(arena, missionCfg, { winch }), cfg = makeCfg();
  cfg.mass = computeDynamicMass([flyingUnitItem(winch)], []);
  let x = initialState({ p: arenaToNed([at[0] + dx, at[1] + dy, z]), q: yawQ(yaw) });
  const log = { crashes: 0, maxSpeed: 0 };
  for (let i = 0; i < seconds / 5e-4; i++) {
    const prev = x;
    x = step(x, { throttle: Array(4).fill(throttle), ...eng.externalLoad }, cfg, 5e-4);
    const r = eng.step(prev, x, 5e-4, { armed, cgBodyM: cfg.mass.c });
    x = r.state;
    if (r.collision.crashed) log.crashes++;
    log.maxSpeed = Math.max(log.maxSpeed, Math.hypot(x[3], x[4], x[5]));
  }
  const tilt = (Math.acos(Math.min(1, 1 - 2 * (x[7] ** 2 + x[8] ** 2))) * 180) / Math.PI;
  const yawEnd = (Math.atan2(2 * (x[6] * x[9] + x[7] * x[8]), 1 - 2 * (x[8] ** 2 + x[9] ** 2)) * 180) / Math.PI;
  return { eng, x, tilt, yaw: yawEnd, z: -x[2], off: Math.hypot(x[1] - at[0], x[0] - at[1]), speed: Math.hypot(x[3], x[4], x[5]), ...log };
}

test('dok: corong memandu simpangan 3,5 cm dan 10 derajat sampai duduk rata', () => {
  const r = release({ dx: 0.035, yaw: -80 });
  assert.equal(r.eng.winch.docked?.id, 'pantry');
  assert.ok(Math.abs(r.z - PARKED) < 0.002 && r.tilt < 0.5, `z ${r.z}, miring ${r.tilt}`);
  assert.ok(r.off < r.eng.winch.pantry.funnel.gap + 0.001, 'terpusat sebatas celah corong');
  // celah segi enam 3,5 mm pada apotema 65 mm menyisakan kebebasan putar 6 derajat
  assert.ok(Math.abs(r.yaw + 90) < 6.5, `yaw ${r.yaw}`);
  assert.equal(r.crashes, 0);
});

test('dok meleset 7 cm: bertumpu di satu sisi, jadi terguling dan tidak berdiri di ujung TOP BASE', () => {
  for (const [dx, dy] of [[0.07, 0], [-0.07, 0], [0.05, -0.05]]) {
    for (const throttle of [0, 0.08]) { // motor mati, dan motor menyala di throttle terbawah
      const r = release({ dx, dy, z: PARKED + 0.095, throttle, armed: throttle > 0 });
      assert.ok(r.tilt > 40, `geser ${dx},${dy} throttle ${throttle}: miring hanya ${r.tilt.toFixed(1)}`);
      assert.equal(r.eng.winch.docked, null);
      assert.equal(r.crashes, 1, 'satu jatuh = satu kejadian');
      assert.ok(r.eng.events.some((e) => e.type === 'crash_pantry' && /tipped_over/.test(e.detail)));
    }
  }
});

test('dok: dari arah mana pun unit tidak pernah diam tegak di ujung TOP BASE', () => {
  // di beberapa arah unit miring lalu merosot masuk ke corong, di arah lain terguling; yang tidak boleh adalah berdiri
  for (const deg of [0, 45, 90, 135, 225, 300]) {
    const a = (deg * Math.PI) / 180, r = release({ dx: 0.07 * Math.cos(a), dy: 0.07 * Math.sin(a), z: PARKED + 0.095, seconds: 2.5 });
    assert.ok(r.eng.winch.docked !== null || r.tilt > 40, `arah ${deg}: z ${r.z.toFixed(3)} miring ${r.tilt.toFixed(1)}`);
  }
});

test('lantai datar: berdiri rata di bibir corong, gaya tumpu = berat, dan tidak menambah energi', () => {
  const r = release({ at: [6, 7], z: 0.3 });
  assert.ok(Math.abs(r.z - GEAR) < 0.002 && r.tilt < 0.2 && r.speed < 0.005);
  assert.equal(r.crashes, 0);
  const { force, moment } = r.eng.externalLoad, W = winch.flying_unit.mass_kg.value * 9.80665;
  near(force, [0, 0, -W], 0.03 * W, 'gaya lantai ke atas');
  near(moment, [0, 0, 0], 0.02);
  assert.ok(r.maxSpeed <= Math.sqrt(2 * 9.80665 * (0.3 - GEAR)) + 0.02, `laju maksimum ${r.maxSpeed}`);
});

test('setelah terguling di pantry, drone yang sama bisa kembali ke Launchpad; di luar pantry tidak [S-04]', () => {
  const { eng } = release({ dx: 0.07, z: PARKED + 0.095 });
  assert.equal(eng.unitDown, true);
  assert.deepEqual([eng.recoverDrone().ok, eng.activeDrone, eng.unitDown], [true, 0, false]);
  assert.equal(eng.recoverDrone().ok, false, 'hanya bila sedang jatuh');
  const out = release({ at: [8, 7], z: 1.8 });
  assert.equal(out.eng.unitDown, true, `laju ${out.maxSpeed.toFixed(1)} m/s di atas ambang jatuh`);
  assert.equal(out.eng.droneStatus[0], 'lost');
  assert.equal(out.eng.recoverDrone().ok, false);
});

test('motor: hanya menarik saat parkir, 585 mm dalam ~5,9 s, satu warna dulu', () => {
  assert.ok(Math.abs(new WinchSystem(arena, winch, missionCfg).pantry.load.timeS - 5.93) < 0.01);
  const { eng, go } = driver();
  go([10, 2.5, 0.30], 0.2, { pickup: true, preferredPickupType: 'green_beanbag' });
  assert.equal(eng.winch.pantry.motor, 0, 'belum parkir: motor diam');
  go([10, 2.5, PARKED - 0.001], 0.5);
  go([10, 2.5, PARKED - 0.001], 0.1);
  assert.equal(eng.winch.pantry.docked, true);
  go([10, 2.5, PARKED - 0.001], 3, { pickup: true, preferredPickupType: 'green_beanbag' });
  assert.equal(eng.winch.pantry.motor, 1, 'hijau = CW');
  assert.equal(eng.winch.pantry.pull('red_beanbag').ok, false, 'merah menunggu hijau diangkat');
  go([10, 2.5, PARKED - 0.001], 3.1, { pickup: true, preferredPickupType: 'green_beanbag' });
  assert.equal(eng.winch.pantry.readyGroup(), 1);
  assert.equal(eng.winch.pantry.progress('red_beanbag'), 0);
  assert.equal(eng.carried.length, 0, 'belum terkait sebelum drone naik');
});

for (const type of ['green_beanbag', 'red_beanbag']) {
  test(`pengaitan ${type}: 6 sekaligus, reaksi = berat payload, lepas lewat servo`, () => {
    const { eng, go, pos } = driver();
    go([10, 2.5, PARKED - 0.01], 0.5);
    go([10, 2.5, PARKED - 0.001], 6.1, { pickup: true, preferredPickupType: type });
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

    // Hook dibuka: semua jatuh di pantry (bukan zona drop) -> tidak ada skor atau unlock, dan boleh dikait lagi
    go(pos(), 1);
    go(pos(), 2.5, { drop: true });
    assert.equal(eng.carried.length, 0);
    assert.equal(eng.dropped.length, 0);
    assert.equal(eng.events.filter((e) => e.type === 'payload_back').length, 6);
    assert.equal(eng.score, 0);
    assert.equal(eng.unlockedFoam + eng.unlockedCube, 0);
    assert.equal(eng.events.some((e) => e.type === 'payload_lost'), false);
    near(eng.externalLoad.force, [0, 0, 0], 1e-9, 'beban hilang');
  });
}

// Oval segaris hook (sesi 031): salah arah parkir sampai batas celah corong tetap terkait semua, kedua warna.
for (const type of ['green_beanbag', 'red_beanbag']) test(`pengaitan tetap 6 ${type} saat hidung meleset 6 derajat, atau 3,5 mm dan 4 derajat`, () => {
  for (const [yaw, dx] of [[-84, 0], [-96, 0], [-86, 0.0035], [-94, -0.0035]]) {
    const { eng, go } = driver({ q: yawQ(yaw) });
    go([10 + dx, 2.5, PARKED - 0.01], 0.5);
    go([10 + dx, 2.5, PARKED - 0.001], 6.1, { pickup: true, preferredPickupType: type });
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

test('tanpa mesin di ice cream maker, bola foam tetap memakai timer t_pickup', () => {
  const eng = new MissionEngine(arena, missionCfg, { winch: { ...winch, stations: {} }, tPickupS: 1 });
  eng.deliveredGreen = 1;
  const s = initialState({ p: arenaToNed([2.6, 17.5, 0.5]) });
  for (let i = 0; i < 60; i++) eng.step(s, s, 0.02, { armed: true, pickup: true });
  assert.deepEqual(eng.carried.map((p) => p.type), ['foam_ball']);
  assert.ok(!eng.carried[0].external);
});

// ---- Mesin bola foam (ice cream maker) dan kubus (oven) ----
const ICE = [2.6, 17.5], OVEN = [17.4, 7.7];
const STATIONS = [
  { id: 'ice_cream_maker', type: 'foam_ball', at: ICE, q: WEST, mass: 0.042, unlock: (e, n) => { e.deliveredGreen = n; } },
  { id: 'oven', type: 'cube_beanbag', at: OVEN, q: yawQ(0), mass: 0.030, unlock: (e, n) => { e.deliveredRed = n; } },
];
/** Parkir, tarik, lalu naik di satu mesin. */
function pickAt(s, unlocked, extra = {}) {
  const d = driver({ q: s.q, start: [...s.at, 0.3], prep: (e) => s.unlock(e, unlocked) });
  d.go([...s.at, PARKED - 0.01], 0.5);
  d.go([...s.at, PARKED - 0.001], 6.4, { pickup: true, ...extra });
  d.go([...s.at, PARKED - 0.001], 0.2);
  d.go([...s.at, 0.75], 2.2);
  return d;
}

test('rail bola dan kubus: ujung luar tepat di titik booklet, enam hook berbeda, tiba bersamaan', () => {
  const w = new WinchSystem(arena, winch, missionCfg);
  const items = (key, type) => arena.payload_start[key].items.map((it) => ({ type, pos: it.pos }));
  for (const [id, key, type] of [['ice_cream_maker', 'ice_cream_maker_foam_balls', 'foam_ball'], ['oven', 'oven_cubes', 'cube_beanbag']]) {
    const st = w.stations.find((s) => s.id === id);
    assert.equal(new Set(st.matchField(items(key, type), 0.025)).size, 6, 'titik berat <= 25 mm dari tanda silang (lengan pengait menggesernya ke dalam)');
    assert.equal(new Set(st.rig.bodies.map((b) => ((b.k % 360) + 360) % 360)).size, 6);
    for (const b of st.rig.bodies) {
      assert.ok(Math.abs(b.travelMm - st.load.turnRad * b.rho) < 1e-6, 'mentok pada putaran yang sama');
      assert.ok(b.woundMm + 0.8 < winch.machine.max_ring_radius_mm.value, `ring dan lilitan ${b.woundMm.toFixed(1)} mm muat di dalam tiang rangka`);
      const rail = b.travelMm / 1000 + 0.35;
      assert.ok(rail < 1.4);
    }
  }
  const oven = w.stations.find((s) => s.id === 'oven').rig.bodies;
  assert.deepEqual([...new Set(oven.map((b) => Math.round(b.coreMm)))].sort(), [30, 50], 'dua ukuran ring');
});

test('carrier bola dan kubus dalam batas booklet: 20 cm, 250 g, titik terendah <= 1 cm', () => {
  const w = new WinchSystem(arena, winch, missionCfg);
  for (const st of w.stations.slice(1)) {
    const b = st.rig.bodies[0], pts = [...b.pts, ...b.loop];
    for (const k of [0, 1, 2]) assert.ok(Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k])) < 200);
    assert.ok(Math.min(...pts.map((p) => p[2])) <= 10);
    assert.ok(winch.stations[st.id].carrier.mass_kg.value < 0.25);
  }
});

for (const s of STATIONS) {
  test(`${s.type}: 6 terkait, reaksi = berat, dilepas satu per satu`, () => {
    const { eng, go, pos } = pickAt(s, 6);
    assert.equal(eng.carried.length, 6);
    assert.equal(s.type === 'foam_ball' ? eng.takenFoam : eng.takenCube, 6);
    go(pos(), 1);
    let fz = 0;
    for (let i = 0; i < 200; i++) { go(pos(), 0.01); fz += eng.externalLoad.force[2] / 200; }
    const W = 6 * (s.mass + winch.stations[s.id].carrier.mass_kg.value) * 9.80665;
    assert.ok(Math.abs(fz - W) < 0.03 * W, `gaya ${fz} N, berat ${W} N`);
    go(pos(), 1, { drop: true }); // ditahan: tetap hanya satu
    assert.equal(eng.carried.length, 5);
    go(pos(), 0.1);
    go(pos(), 1, { drop: true }); // ditekan lagi: satu lagi
    assert.equal(eng.carried.length, 4);
    const id = eng.carried[2].id;
    go(pos(), 1, { drop: true, dropItemId: id });
    assert.equal(eng.carried.some((c) => c.id === id), false);
    assert.equal(eng.carried.length, 3);
    assert.equal(eng.events.some((e) => e.type === 'payload_lost'), false);
  });

  test(`${s.type}: mesin mengikuti aturan unlock`, () => {
    const locked = pickAt(s, 0);
    assert.equal(locked.eng.winch.pulling, null);
    assert.equal(locked.eng.carried.length, 0, 'masih terkunci: motor tidak jalan');
    const part = pickAt(s, 4);
    assert.equal(part.eng.carried.length, 4, 'hanya 4 terbuka: 2 hook diputar turun');
    assert.equal(part.eng.events.some((e) => e.type === 'pickup_missed'), false);
    assert.equal(part.eng.violations.length, 0);
  });
}

test('pengaitan bola dan kubus tahan salah parkir 3,5 mm dan 4 derajat', () => {
  for (const s of STATIONS) for (const sg of [1, -1]) {
    const yaw = (s.id === 'oven' ? 0 : -90) + 4 * sg;
    const { eng } = pickAt({ ...s, at: [s.at[0] + 0.0035 * sg, s.at[1]], q: yawQ(yaw) }, 6);
    assert.equal(eng.carried.length, 6, `${s.type} yaw ${yaw}`);
  }
});

test('tersangkut dengan motor menyala: pengendali menahan guling dengan motor; begitu disarm, terguling', () => {
  const ctl = load('control'), fc = new FlightController(ctl), eng = new MissionEngine(arena, missionCfg, { winch }), cfg = makeCfg();
  cfg.mass = computeDynamicMass([flyingUnitItem(winch)], []);
  assert.equal(ctl.failsafe.airmode.type, 'THROTTLE_THRESHOLD', 'setelan drone: stabilisasi penuh walau throttle terbawah');
  let x = initialState({ p: arenaToNed([10 - 0.085, 2.5, PARKED + 0.092]), q: WEST });
  const force = [0, 0, 0, 0];
  const tilt = () => (Math.acos(Math.min(1, 1 - 2 * (x[7] ** 2 + x[8] ** 2))) * 180) / Math.PI;
  const fly = (seconds, throttle, arm, tally = false) => {
    for (let i = 0; i < seconds / 5e-4; i++) {
      const o = fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle, arm, kill: false, linkOk: true, mode: 'angle', altMode: 'off' }, { q: x.slice(6, 10), w: x.slice(10, 13), p: x.slice(0, 3), v: x.slice(3, 6) });
      const prev = x;
      x = step(x, { throttle: o.throttle, ...eng.externalLoad }, cfg, 5e-4);
      x = eng.step(prev, x, 5e-4, { armed: o.armed, cgBodyM: [0, 0, 0] }).state;
      if (tally) for (let k = 0; k < 4; k++) force[k] += (cfg.motor.kT * x[IDX.W + k] ** 2) / (seconds / 5e-4);
    }
  };
  fly(0.002, 1000, true);
  fly(0.05, 1200, true); // melewati ambang airmode 1150
  fly(1.5, 1000, true);
  fly(0.5, 1000, true, true);
  assert.ok(tilt() < 5, `ditahan rata, miring ${tilt()}`);
  assert.equal(eng.winch.perched, true);
  assert.equal(eng.winch.docked, null);
  // hidung ke barat dan unit di barat TOP BASE: sisi depan menggantung, jadi M2 dan M4 yang mendorong
  assert.ok(force[1] > 1.5 && force[3] > 1.5 && force[0] < 0.5 && force[2] < 0.5, `gaya motor ${force.map((f) => f.toFixed(1))}`);
  fly(1.5, 1000, false);
  assert.ok(tilt() > 40, `setelah disarm miring ${tilt()}`);
  assert.equal(eng.unitDown, true);
});

/** Unit diterbangkan pengendali di mesin pantry: parkir, tarik, lalu putar hidung noseDeg (+ = searah jarum jam) sebelum naik. */
function flight() {
  const fc = new FlightController(load('control')), eng = new MissionEngine(arena, missionCfg, { winch }), cfg = makeCfg();
  fc.reset?.();
  cfg.mass = computeDynamicMass([flyingUnitItem(winch)], []);
  const S = { eng, x: initialState({ p: arenaToNed([10.003, 2.5, PARKED]), q: WEST }) };
  S.nose = (deg) => { const a = ((-90 + deg) * Math.PI) / 360; S.x[6] = Math.cos(a); S.x[7] = S.x[8] = 0; S.x[9] = Math.sin(a); };
  S.fly = (seconds, throttle, act = {}, stop = null) => {
    for (let i = 0; i < seconds / 5e-4 && !stop?.(); i++) {
      const x = S.x;
      const o = fc.step({ roll: 1500, pitch: 1500, yaw: 1500, throttle, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: 'surface' }, { q: x.slice(6, 10), w: x.slice(10, 13), p: x.slice(0, 3), v: x.slice(3, 6) });
      S.x = eng.step(x, step(x, { throttle: o.throttle, ...eng.externalLoad }, cfg, 5e-4), 5e-4, { armed: o.armed, cgBodyM: [0, 0, 0], ...act }).state;
    }
  };
  S.center = () => { S.x[0] = 2.5; S.x[1] = 10; S.x[3] = S.x[4] = 0; };
  S.high = () => -S.x[2] > 0.42;
  return S;
}

// Pengaitan ulang tidak pernah andal 6 dari 6: diukur pada 16 posisi awal (sesi 037), fisika lama dan baru sama-sama
// biasanya 4 dari 6, karena oval payload sudah tergeser oleh percobaan pertama. Yang dijaga: payload yang tertinggal bisa dikait lagi.
for (const [type, g] of [['green_beanbag', 1], ['red_beanbag', -1]]) {
  test(`hidung meleset: ${type} tidak terkait, lalu parkir ulang dengan hidung lurus mengait sebagian besar`, () => {
    for (const dx of [0.003, 0, -0.003]) {
      const S = flight(), st = S.eng.winch.pantry;
      S.x[1] = 10 + dx;
      S.fly(0.4, 1000);
      S.fly(6.2, 1000, { pickup: true, preferredPickupType: type });
      S.nose(-12 * g);
      const err = st.noseError((-90 - 12 * g) * Math.PI / 180);
      near([err], [-12 * g], 1e-6, 'arah hidung');
      assert.equal(st.noseSafe(err, g), false);
      S.fly(5, 1800, {}, S.high);
      assert.equal(S.eng.winch.hooked(), 0);
      assert.equal(st.leftGroup(), g, 'masih menunggu di pusat');
      S.fly(1.2, 1500);
      S.nose(0);
      S.center(); // pilot meluruskan posisi sebelum turun
      assert.equal(st.noseSafe(st.noseError(-Math.PI / 2), g), true);
      S.fly(5, 1200, {}, () => -S.x[2] < PARKED + 0.1); // turun pelan, lalu gas rendah supaya benar-benar mendarat
      S.fly(2.5, 1000);
      assert.ok(S.eng.winch.docked);
      S.fly(6, 1700, {}, S.high);
      assert.ok(S.eng.carried.length >= 3, `percobaan kedua, awal ${dx * 1000} mm: ${S.eng.carried.length} dari 6`);
    }
  });
}

test('payload yang lepas di pantry kembali jadi payload lapangan, bukan hilang', () => {
  const S = flight();
  S.fly(0.4, 1000);
  S.fly(6.2, 1000, { pickup: true, preferredPickupType: 'green_beanbag' });
  S.fly(5, 1800, {}, S.high);
  assert.equal(S.eng.carried.length, 6);
  S.fly(0.3, 1500, { drop: true });
  S.fly(3, 1500);
  const items = S.eng.winch.pantry.rig.bodies.filter((b) => b.g === 1).map((b) => b.item.state);
  assert.deepEqual([...new Set(items)], ['field']);
  assert.equal(S.eng.dropped.length, 0);
  assert.equal(S.eng.score, 0);
});

test('mendarat keras lalu terbang lagi: status jatuh hilang', () => {
  const S = flight();
  S.eng.unitDown = true;
  S.fly(0.3, 1000);
  assert.equal(S.eng.unitDown, true, 'masih di mesin');
  S.fly(5, 1800, {}, S.high);
  S.fly(0.6, 1500);
  assert.equal(S.eng.unitDown, false);
});
