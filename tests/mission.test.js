// SPDX-License-Identifier: GPL-3.0-only
// Uji M5: tabrakan dinding/lantai, lintasan payload (M-08), dan aturan misi & skoring (T-08).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialState, IDX } from '../src/physics/drone.js';
import { arenaToNed, resolveDroneCollisions, crossedRedLineOut, getRegionAt, getZoneAt } from '../src/world/arena.js';
import { spawnDroppedPayload, stepPayload } from '../src/world/payload.js';
import { MissionEngine, computeDynamicMass, createServingOrders, validateMTOW } from '../src/mission/engine.js';

const arena = JSON.parse(readFileSync(new URL('../data/arena.json', import.meta.url), 'utf8'));
const missionCfg = JSON.parse(readFileSync(new URL('../data/mission.json', import.meta.url), 'utf8'));

function stateAt(x, y, z, vx = 0, vy = 0, vz = 0) {
  // arena (x,y,z) -> NED (y,x,-z)
  return initialState({ p: arenaToNed([x, y, z]), v: [vy, vx, -vz] });
}

test('A-04 tabrakan dinding: menolak tembus & menandai crash di atas ambang kecepatan', () => {
  // w_pantry_top ada di y=5, x=4..20. Gerak ke utara dari (10, 4.7, 1) ke (10, 5.1, 1)
  const prev = stateAt(10, 4.7, 1, 0, 1.0, 0);
  const next = stateAt(10, 5.1, 1, 0, 1.0, 0);
  const res = resolveDroneCollisions(prev, next, arena);
  assert.equal(res.wallCollision, true);
  assert.equal(res.crashed, false); // 1 m/s < 3 m/s
  assert.ok(res.state[IDX.p] < 5.0 - 0.18, `harus tertahan di selatan dinding, N=${res.state[IDX.p]}`);

  // Kecepatan tinggi -> crash
  const fast = resolveDroneCollisions(stateAt(10, 4.7, 1, 0, 5.0, 0), stateAt(10, 5.1, 1, 0, 5.0, 0), arena);
  assert.equal(fast.crashed, true);
  assert.equal(fast.crashReason, 'wall_crash');
});

test('M-08 lintasan payload: kecepatan awal mencakup rotasi drone, memantul lalu berhenti', () => {
  const ds = initialState({ p: arenaToNed([10, 2.5, 1.2]), v: [0, 1.5, 0], w: [0, 2.0, 0] });
  const pl = spawnDroppedPayload({ id: 'p1', type: 'foam_ball', droneState: ds, mountBodyM: [0, 0, 0.1] });
  // w x r = [0,2,0] x [0,0,0.1] = [0.2, 0, 0] (N = +0.2)
  assert.ok(Math.abs(pl.v[0] - 0.2) < 1e-9, `vN=${pl.v[0]}`);
  assert.ok(Math.abs(pl.v[1] - 1.5) < 1e-9, `vE=${pl.v[1]}`);

  const dt = 0.002;
  for (let i = 0; i < 3000 && !pl.resting; i++) stepPayload(pl, arena, dt);
  assert.equal(pl.resting, true, 'payload harus berhenti');
  assert.ok(pl.p[1] > 10.4, `harus bergeser ke timur karena vE awal, E=${pl.p[1]}`);
  assert.ok(Math.abs(-pl.p[2] - pl.radius_m) < 1e-6, 'berhenti di permukaan lantai');
});

test('T-08a aturan trip red line & unlock (hijau->bola, merah->kubus) & skoring lengkap', () => {
  const eng = new MissionEngine(arena, missionCfg, { tPickupS: 1.0, tDropS: 0.5, capacity: 6 });
  const dt = 0.02;

  // 1. Ambil 1 beanbag hijau dan 1 beanbag merah di pickup_pantry (10, 2.5)
  let s = stateAt(10, 2.5, 0.1);
  for (let i = 0; i < 60; i++) {
    s = eng.step(s, s, dt, { armed: true, pickup: true, preferredPickupType: 'green_beanbag' }).state;
  }
  assert.equal(eng.carried.length, 1);
  assert.equal(eng.carried[0].type, 'green_beanbag');

  for (let i = 0; i < 60; i++) {
    s = eng.step(s, s, dt, { armed: true, pickup: true, preferredPickupType: 'red_beanbag' }).state;
  }
  assert.equal(eng.carried.length, 2);

  // 2. Lintasi red line keluar pantry (x=2, y: 4.8 -> 5.2) -> trip = 1
  const sBefore = stateAt(2, 4.8, 1.0);
  const sAfter = stateAt(2, 5.2, 1.0);
  eng.step(sBefore, sAfter, dt, { armed: true });
  assert.equal(eng.trips, 1);

  // 3. Sebelum antar hijau, tidak bisa ambil foam_ball di pickup_ice_cream_maker (2.6, 17.5)
  assert.equal(eng.unlockedFoam, 0);
  const sIcePick = stateAt(2.6, 17.5, 0.2);
  for (let i = 0; i < 80; i++) eng.step(sIcePick, sIcePick, dt, { armed: true, pickup: true });
  assert.equal(eng.carried.length, 2, 'foam_ball masih terkunci sebelum hijau dikirim');

  // 4. Lepas beanbag hijau di atas drop_ice_cream_maker (2.6, 14.3, z=0.8)
  const sIceDrop = stateAt(2.6, 14.3, 0.8);
  for (let i = 0; i < 30; i++) eng.step(sIceDrop, sIceDrop, dt, { armed: true, drop: true, preferredDropType: 'green_beanbag' });
  assert.equal(eng.carried.length, 1);
  // Tunggu payload jatuh dan berhenti
  for (let i = 0; i < 200; i++) eng.step(sIceDrop, sIceDrop, dt, { armed: true });
  assert.equal(eng.score, 1, 'beanbag hijau = +1 poin');
  assert.equal(eng.unlockedFoam, 1, '1 hijau membuka 1 bola foam');

  // 5. Sekarang bisa ambil 1 foam_ball (tapi tidak 2)
  for (let i = 0; i < 150; i++) eng.step(sIcePick, sIcePick, dt, { armed: true, pickup: true });
  assert.equal(eng.carried.filter((p) => p.type === 'foam_ball').length, 1);

  // 6. Antar beanbag merah ke drop_oven (17.4, 10.9) -> +1 poin, unlock 1 kubus
  const sOvenDrop = stateAt(17.4, 10.9, 0.8);
  for (let i = 0; i < 30; i++) eng.step(sOvenDrop, sOvenDrop, dt, { armed: true, drop: true, preferredDropType: 'red_beanbag' });
  for (let i = 0; i < 200; i++) eng.step(sOvenDrop, sOvenDrop, dt, { armed: true });
  assert.equal(eng.score, 2);
  assert.equal(eng.unlockedCube, 1);

  // 7. Ambil 1 kubus di pickup_oven (17.4, 7.7)
  const sOvenPick = stateAt(17.4, 7.7, 0.2);
  for (let i = 0; i < 60; i++) eng.step(sOvenPick, sOvenPick, dt, { armed: true, pickup: true });
  assert.equal(eng.carried.filter((p) => p.type === 'cube_beanbag').length, 1);

  // 8. Antar bola + kubus ke serving_1 (7.25, 18.5) -> +2 +2 +2 bonus pesanan = +6 (total 8)
  const sSrv1 = stateAt(7.25, 18.5, 0.6);
  for (let i = 0; i < 60; i++) eng.step(sSrv1, sSrv1, dt, { armed: true, drop: true });
  for (let i = 0; i < 300; i++) eng.step(sSrv1, sSrv1, dt, { armed: true });
  assert.equal(eng.carried.length, 0);
  assert.equal(eng.score, 8, `skor harus 1+1+2+2+2(bonus)=8, dapat ${eng.score}`);
  assert.equal(eng.orders[0].completed, true);
  assert.ok(eng.lastScoreTimeS > 0);
});

test('T-08b salah antar diabaikan tanpa pengurangan & drop di lantai tidak sah', () => {
  const eng = new MissionEngine(arena, missionCfg, { tPickupS: 0.1, tDropS: 0.1 });
  const dt = 0.02;
  // Ambil 2 hijau (10 * 0.02 = 0.2 s -> 2 item dengan tPickupS = 0.1)
  const sPick = stateAt(10, 2.5, 0.1);
  for (let i = 0; i < 11; i++) eng.step(sPick, sPick, dt, { armed: true, pickup: true, preferredPickupType: 'green_beanbag' });
  assert.equal(eng.carried.length, 2);

  // Drop hijau di drop_oven (salah zona!) -> diabaikan, skor tetap 0
  const sOven = stateAt(17.4, 10.9, 0.7);
  for (let i = 0; i < 8; i++) eng.step(sOven, sOven, dt, { armed: true, drop: true });
  for (let i = 0; i < 150; i++) eng.step(sOven, sOven, dt, { armed: true });
  assert.equal(eng.score, 0);

  // Drop di lantai (tidak airborne) di drop_ice_cream_maker -> tidak sah
  const sGround = stateAt(2.6, 14.3, 0.0);
  for (let i = 0; i < 10; i++) eng.step(sGround, sGround, dt, { armed: true, drop: true, allowGroundDropForTest: true });
  for (let i = 0; i < 100; i++) eng.step(sGround, sGround, dt, { armed: true });
  assert.equal(eng.score, 0);
});

test('T-08c pelanggaran: 3x wall overfly = DQ, kontak lantai terlarang, crash di luar pantry, battery swap', () => {
  const eng = new MissionEngine(arena, missionCfg);
  const dt = 0.02;

  // 3x overfly dinding w_pantry_top (y=5, x=10) di z=2.5 m (> 2 m)
  for (let k = 0; k < 3; k++) {
    eng.step(stateAt(10, 4.8, 2.5), stateAt(10, 5.2, 2.5), dt, { armed: true });
  }
  assert.equal(eng.wallOverflies, 3);
  assert.equal(eng.disqualified, true);
  assert.equal(eng.dqReason, 'wall_overfly');

  // Engine baru: floor contact di lorong tengah (terlarang) & swap baterai
  const eng2 = new MissionEngine(arena, missionCfg);
  // terbang dulu lalu sentuh lantai di (8, 7)
  eng2.step(stateAt(8, 7, 1.0), stateAt(8, 7, 1.0), dt, { armed: true });
  eng2.step(stateAt(8, 7, 0.1), stateAt(8, 7, 0.0), dt, { armed: true });
  assert.ok(eng2.violations.some((v) => v.type === 'floor_contact'));

  // Swap baterai gagal saat armed atau di luar launchpad, berhasil saat disarm di launchpad
  assert.equal(eng2.swapBattery(stateAt(17.5, 2.5, 0), true).ok, false);
  assert.equal(eng2.swapBattery(stateAt(10, 2.5, 0), false).ok, false);
  assert.equal(eng2.swapBattery(stateAt(17.5, 2.5, 0), false).ok, true);

  // Crash di luar pantry -> drone #1 hilang, pindah ke drone #2
  eng2.step(stateAt(8, 7, 0.5, 0, 0, -6.0), stateAt(8, 7, -0.1, 0, 0, -6.0), dt, { armed: true });
  assert.equal(eng2.droneStatus[0], 'lost');
  assert.equal(eng2.switchToNextDrone().ok, true);
  assert.equal(eng2.activeDrone, 1);
});

test('F-04 & K-02: massa dinamis payload dan validasi MTOW + pesanan acak deterministik', () => {
  const base = [{ m: 0.8, r: [0, 0, 0], J: [2e-3, 0, 0, 0, 2e-3, 0, 0, 0, 3.5e-3] }];
  const m0 = computeDynamicMass(base, []);
  const m1 = computeDynamicMass(base, [{ mass_kg: 0.085, mountBodyM: [0, 0, 0.06] }]);
  assert.ok(Math.abs(m1.m - 0.885) < 1e-9);
  assert.ok(m1.c[2] > m0.c[2]); // CG bergeser ke bawah (+z FRD)
  assert.equal(validateMTOW(0.5, 0.3, 0.2, 0.51).ok, true);
  assert.equal(validateMTOW(1.5, 0.5, 0.25, 0.51).ok, false);

  const o1 = createServingOrders({ preset: 'random', seed: 123 });
  const o2 = createServingOrders({ preset: 'random', seed: 123 });
  assert.deepEqual(o1, o2);
  const totalFoam = o1.reduce((s, o) => s + o.needs.foam_ball, 0);
  const totalCube = o1.reduce((s, o) => s + o.needs.cube_beanbag, 0);
  assert.equal(totalFoam, 6);
  assert.equal(totalCube, 6);
});
