// SPDX-License-Identifier: GPL-3.0-only
// Uji lingkaran tertutup: Pilot Virtual menjalankan alur beanbag penuh dengan beban berayun
// (parkir di TOP BASE -> spool -> hook -> antar -> servo) lewat FlightController dan fisika 6-DOF.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runMissionEpisode } from '../src/analysis/benchmark.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
const arena = load('arena'), control = load('control'), missionCfg = load('mission'), winch = load('winch');

for (const [strategy, seed] of [['green_first', 1], ['red_first', 4]]) {
  test(`pilot virtual ${strategy}: 6 beanbag terkait, diantar, dan dilepas servo dalam 1 trip`, () => {
    const ep = runMissionEpisode({ arena, control, missionCfg, winch, strategy, seed, capacity: 6, altMode: 'surface', maxTerrainFollowAltCm: 120, maxSimTimeS: 60 });
    assert.equal(ep.crashed, false);
    assert.equal(ep.score, 6, `skor ${ep.score}`);
    assert.equal(ep.trips, 1);
    assert.equal(ep.violations, 0);
  });
}
