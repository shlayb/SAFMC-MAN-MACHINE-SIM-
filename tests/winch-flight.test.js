// SPDX-License-Identifier: GPL-3.0-only
// Uji lingkaran tertutup: Pilot Virtual menjalankan alur penuh dengan beban berayun
// (parkir di TOP BASE -> spool -> hook -> antar -> servo) lewat FlightController dan fisika 6-DOF.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runMissionEpisode } from '../src/analysis/benchmark.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
const arena = load('arena'), control = load('control'), missionCfg = load('mission'), winch = load('winch');

// Satu berkas per misi penuh supaya keduanya berjalan paralel; lihat winch-flight-red.test.js
test('pilot virtual green_first: misi penuh lewat tiga mesin dalam 2 trip', () => {
  const ep = runMissionEpisode({ arena, control, missionCfg, winch, strategy: 'green_first', seed: 7, altMode: 'surface', maxTerrainFollowAltCm: 120, maxSimTimeS: 300 });
  assert.equal(ep.crashed, false);
  assert.equal(ep.trips, 2);
  assert.equal(ep.violations, 0);
  // tiap payload jatuh dengan sebaran acak, jadi satu dua boleh meleset
  assert.ok(ep.score >= 40, `skor ${ep.score}`);
});
