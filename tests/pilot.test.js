// SPDX-License-Identifier: GPL-3.0-only
// Uji G-9 / M5.5: perencana jalur bebas dinding & pilot virtual terbang lingkaran tertutup
// lewat FlightController (INAV Angle) + fisika sintetis + MissionEngine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, initialState, step } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { makeCfg } from '../src/data/synthetic.js';
import { arenaToNed } from '../src/world/arena.js';
import { MissionEngine, computeDynamicMass } from '../src/mission/engine.js';
import { ArenaPlanner } from '../src/pilot/planner.js';
import { VirtualPilot } from '../src/pilot/virtualPilot.js';

const arena = JSON.parse(readFileSync(new URL('../data/arena.json', import.meta.url), 'utf8'));
const control = JSON.parse(readFileSync(new URL('../data/control.json', import.meta.url), 'utf8'));
const missionCfg = JSON.parse(readFileSync(new URL('../data/mission.json', import.meta.url), 'utf8'));

test('G-9a ArenaPlanner: jalur bebas dinding dari Launchpad ke semua zona kunci', () => {
  const planner = new ArenaPlanner(arena);
  const start = arena.launchpad_start.pos;
  for (const id of ['pickup_pantry', 'drop_ice_cream_maker', 'pickup_ice_cream_maker', 'drop_oven', 'pickup_oven', 'serving_1', 'serving_6']) {
    const z = arena.zones.find((zz) => zz.id === id);
    const path = planner.plan(start, z.center);
    assert.ok(path.length >= 2, `jalur ke ${id} harus ditemukan`);
    for (let i = 0; i < path.length - 1; i++) {
      assert.ok(planner.lineClear(path[i], path[i + 1], 0.55), `segmen jalur ke ${id} menabrak dinding`);
    }
  }
});

test('G-9b pilot virtual: terbang otomatis lewat FlightController, ambil beanbag, lintas red line, antar & cetak skor tanpa overfly/crash', () => {
  const DT = control.looptime_us.value * 1e-6; // 2000 Hz
  const baseCfg = makeCfg();
  const baseMassItems = [{ m: 0.8, r: [0, 0, 0], J: [2e-3, 0, 0, 0, 2e-3, 0, 0, 0, 3.5e-3] }];
  const cfg = { ...baseCfg };

  const fc = new FlightController(control, DT);
  // 1 pesanan singkat (1 bola + 1 kubus) dan timer cepat agar uji di Node selesai dalam beberapa detik
  const orders = [
    { zone: 'serving_1', needs: { foam_ball: 1, cube_beanbag: 0 } },
  ];
  const mission = new MissionEngine(arena, missionCfg, {
    tPickupS: 1.0,
    tDropS: 0.5,
    capacity: 2,
    orders,
  });
  const pilot = new VirtualPilot(arena, control, { seed: 7 });

  let x = initialState({ p: arenaToNed([...arena.launchpad_start.pos, 0]) });
  let maxRollDeg = 0;
  let yawChange = 0;
  let prevYaw = 0;

  // Simulasi maksimal 85 detik waktu sim (di 2000 Hz; pilot dipanggil 100 Hz)
  const PILOT_DIV = 20; // 100 Hz
  let pOut = null;
  for (let i = 0; i < Math.round(85 / DT); i++) {
    if (i % PILOT_DIV === 0) {
      pOut = pilot.step(x, DT * PILOT_DIV, mission);
    }
    const fcOut = fc.step(pOut.rc, { q: x.slice(IDX.q, IDX.q + 4), w: x.slice(IDX.w, IDX.w + 3) });
    const prevX = x;
    x = step(x, { throttle: fcOut.throttle }, cfg, DT);
    const mRes = mission.step(prevX, x, DT, { ...pOut.actions, armed: fcOut.armed, cgBodyM: cfg.mass.c });
    x = mRes.state;
    if (mRes.massChanged) {
      cfg.mass = computeDynamicMass(baseMassItems, mission.carried);
    }

    // Catat kelincahan & non-linearitas (miring & yaw berubah saat berbelok)
    if (i % 100 === 0) {
      const [qw, qx, qy, qz] = x.slice(IDX.q, IDX.q + 4);
      const roll = Math.abs(Math.atan2(2 * (qw * qx + qy * qz), 1 - 2 * (qx * qx + qy * qy)) * 180 / Math.PI);
      if (roll > maxRollDeg) maxRollDeg = roll;
      const yaw = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
      if (i > 0) {
        let dy = yaw - prevYaw;
        while (dy > Math.PI) dy -= 2 * Math.PI;
        while (dy < -Math.PI) dy += 2 * Math.PI;
        yawChange += Math.abs(dy);
      }
      prevYaw = yaw;
    }

    assert.equal(mRes.collision.crashed, false, `pilot tidak boleh crash di t=${(i * DT).toFixed(2)}s (${mRes.collision.crashReason}), status=${pOut.status}`);
    if (mission.score >= 5) break; // 1 (green) + 2 (foam) + 2 (order bonus) = 5!
  }

  assert.equal(mission.wallOverflies, 0, 'tidak boleh melintasi atas dinding');
  assert.equal(mission.disqualified, false);
  assert.ok(mission.trips >= 1, `minimal 1 trip lintas red line, dapat ${mission.trips}`);
  assert.ok(mission.score >= 5, `pilot harus menyelesaikan 1 pesanan (skor >= 5), dapat ${mission.score}, status=${pilot.statusText}, pos=[${x[1].toFixed(1)},${x[0].toFixed(1)},${(-x[2]).toFixed(1)}]`);
  // Pastikan gerak non-linear (benar-benar banking & yaw FPV)
  assert.ok(maxRollDeg > 3, `harus ada banking/roll saat belok, maxRoll=${maxRollDeg.toFixed(1)}`);
  assert.ok(yawChange > 2.0, `harus memutar yaw menghadap arah FPV, total yawChange=${yawChange.toFixed(2)} rad`);
});

test('G-9c deterministik untuk seed sama & bervariasi antar seed', () => {
  const runBrief = (seed) => {
    const p = new VirtualPilot(arena, control, { seed });
    const x = initialState({ p: arenaToNed([10, 2.5, 1.0]) });
    const outs = [];
    for (let i = 0; i < 40; i++) outs.push(p.step(x, 0.01, null, { waypointXY: [2, 7] }).rc.roll);
    return outs;
  };
  assert.deepEqual(runBrief(99), runBrief(99));
  assert.notDeepEqual(runBrief(99), runBrief(100));
});
