// SPDX-License-Identifier: GPL-3.0-only
// Uji M6 benchmark / optimizer urutan misi (G-1, G-3): semua 4 strategi berjalan, deterministik, dan terurut benar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runMissionEpisode, runBatchSweep, formatSweepCsv } from '../src/analysis/benchmark.js';

const arena = JSON.parse(readFileSync(new URL('../data/arena.json', import.meta.url), 'utf8'));
const control = JSON.parse(readFileSync(new URL('../data/control.json', import.meta.url), 'utf8'));
const missionCfg = JSON.parse(readFileSync(new URL('../data/mission.json', import.meta.url), 'utf8'));

test('G-1 benchmark: 4 strategi urutan berjalan bersih & mengembalikan ranking + CSV', () => {
  const shortOrders = [
    { zone: 'serving_1', needs: { foam_ball: 1, cube_beanbag: 1 } },
  ];
  const configs = [
    { strategy: 'green_first', capacity: 2, battery: 'synth_1500', altMode: 'surface' },
    { strategy: 'red_first', capacity: 2, battery: 'synth_1500', altMode: 'surface' },
    { strategy: 'mixed_ice_first', capacity: 2, battery: 'synth_1500', altMode: 'surface' },
    { strategy: 'mixed_oven_first', capacity: 2, battery: 'synth_1500', altMode: 'surface' },
  ];
  const { episodes, ranked } = runBatchSweep({
    arena,
    control,
    missionCfg,
    configs,
    seeds: [1],
    commonOpts: { orders: shortOrders, tPickupS: 1.0, tDropS: 0.5, maxSimTimeS: 170 },
  });

  assert.equal(episodes.length, 4);
  assert.equal(ranked.length, 4);
  for (const ep of episodes) {
    assert.equal(ep.crashed, false, `${ep.strategy} tidak boleh crash`);
    assert.equal(ep.wallOverflies, 0, `${ep.strategy} overfly harus 0`);
    assert.equal(ep.score, 8, `${ep.strategy} harus cetak 8/8 poin, dapat ${ep.score} (t=${ep.finishTimeS}s)`);
    assert.equal(ep.completedAll, true, `${ep.strategy} harus selesai semua pesanan`);
  }
  // Ranking terurut dari tercepat (avgLastScoreTimeS terkecil untuk skor sama)
  for (let i = 1; i < ranked.length; i++) {
    assert.ok(ranked[i - 1].avgLastScoreTimeS <= ranked[i].avgLastScoreTimeS);
  }
  const csv = formatSweepCsv(ranked);
  assert.ok(csv.startsWith('rank,strategy,capacity,battery,'));
  assert.equal(csv.trim().split('\n').length, 5);
});

test('G-1 benchmark: deterministik untuk seed sama', () => {
  const shortOrders = [{ zone: 'serving_1', needs: { foam_ball: 1, cube_beanbag: 0 } }];
  const opts = { arena, control, missionCfg, strategy: 'green_first', capacity: 2, seed: 5, orders: shortOrders, tPickupS: 1, tDropS: 0.5, maxSimTimeS: 95 };
  const a = runMissionEpisode(opts);
  const b = runMissionEpisode(opts);
  assert.deepEqual(a, b);
});
