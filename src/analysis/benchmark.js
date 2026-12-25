// SPDX-License-Identifier: GPL-3.0-only
// Runner eksperimen batch multi-seed untuk G-1 (strategi & urutan tercepat), G-2 (baterai), G-3 (kapasitas).
// Menggunakan fisika 6-DOF SINTETIS + kendali INAV 9.0.1 + MissionEngine + VirtualPilot (lingkaran tertutup).
// Semua hasil harus ditandai "BELUM TERKALIBRASI (fisika sintetis, menunggu M1.5)" [PRD 11].
// Modul murni tanpa Three.js; bisa berjalan di Node CLI maupun Browser.
import { IDX, initialState, step, powerState, hoverSolution } from '../physics/drone.js';
import { FlightController } from '../control/controller.js';
import { makeCfg } from '../data/synthetic.js';
import { arenaToNed } from '../world/arena.js';
import { MissionEngine, computeDynamicMass, createServingOrders } from '../mission/engine.js';
import { VirtualPilot } from '../pilot/virtualPilot.js';
import { flyingUnitItem } from '../world/winch.js';
import { SensorModel } from '../physics/disturbances.js';

export const BATTERY_PRESETS = {
  synth_1500: { label: 'Sintetis 6S 1500mAh (default)', cellsSeries: 6, capacityAh: 1.5, rInt: 0.02, massDeltaKg: 0.0, source: 'sintetis' },
  est_1300: { label: 'Estimasi CNHL 6S 1300mAh (ringan)', cellsSeries: 6, capacityAh: 1.3, rInt: 0.024, massDeltaKg: -0.04, source: 'estimasi' },
  est_2000: { label: 'Estimasi CNHL 6S 2000mAh (sedang)', cellsSeries: 6, capacityAh: 2.0, rInt: 0.018, massDeltaKg: +0.08, source: 'estimasi' },
  est_5000: { label: 'Estimasi EVE 50PL 6S 5000mAh (berat)', cellsSeries: 6, capacityAh: 5.0, rInt: 0.035, massDeltaKg: +0.26, source: 'estimasi' },
};

/** winch: isi data/winch.json; bila ada, massa dan inersia dasar memakai unit terbang (drone + corong + servo + hook). */
function makeSimPhysics(batteryKey = 'synth_1500', winch = null, baseMassKg = winch ? winch.flying_unit.mass_kg.value : 0.80) {
  const pr = BATTERY_PRESETS[batteryKey] ?? BATTERY_PRESETS.synth_1500;
  const totalBase = Number((baseMassKg + pr.massDeltaKg).toFixed(3));
  const massRatio = totalBase / 0.80;
  const baseItems = winch ? [flyingUnitItem(winch, totalBase)] : [{
    m: totalBase,
    r: [0, 0, 0],
    J: [2e-3 * massRatio, 0, 0, 0, 2e-3 * massRatio, 0, 0, 0, 3.5e-3 * massRatio],
  }];
  const cfg = makeCfg();
  cfg.mass = computeDynamicMass(baseItems, []);
  cfg.battery.cellsSeries = pr.cellsSeries;
  cfg.battery.capacityAh = pr.capacityAh;
  cfg.battery.rInt = pr.rInt;
  if (winch) cfg.aero.cdA = winch.flying_unit.cda_m2.value;
  return { cfg, baseItems };
}

function setupEpisode(opts) {
  const {
    arena, control, missionCfg,
    strategy = 'green_first',
    capacity = 6,
    battery = 'synth_1500',
    altMode = 'surface',
    seed = 1,
    tPickupS = missionCfg.timing.t_pickup_s.value,
    tDropS = missionCfg.timing.t_drop_s.value,
    tSwapS = 15.0,
    maxTerrainFollowAltCm = 150,
    orders = createServingOrders({ preset: 'balanced' }),
    maxSimTimeS = missionCfg.timing.mission_s.value,
    human = {},
    noiseScale = 1, // noise sensor: 0 = sempurna, 1 = sesuai data/control.json
    winch = null, // isi data/winch.json: beanbag diambil mesin penarik + hook, bukan t_pickup
  } = opts;

  const ctl = structuredClone(control);
  if (ctl.althold) {
    ctl.althold.althold_throttle_type.value = 'MID_STICK';
    ctl.althold.max_terrain_follow_alt_cm.value = maxTerrainFollowAltCm;
  }
  const DT = ctl.looptime_us.value * 1e-6; // 2000 Hz
  const PILOT_DIV = 20; // 100 Hz
  const { cfg, baseItems } = makeSimPhysics(battery, winch);
  const hoverSol = hoverSolution(cfg, 1.0);
  const fc = new FlightController(ctl, DT);
  const sensors = new SensorModel(ctl.sensor, { seed, scale: noiseScale });
  const mission = new MissionEngine(arena, missionCfg, {
    capacity,
    tPickupS,
    tDropS,
    orders,
    winch,
  });
  const pilot = new VirtualPilot(arena, ctl, {
    seed,
    strategy,
    altMode,
    tSwapS,
    allowBatterySwap: true,
    hoverThrottle01: hoverSol.throttle,
    unitMassKg: cfg.mass.m,
    human,
  });
  const x0 = initialState({ p: arenaToNed([...arena.launchpad_start.pos, mission.floorZM]) });
  const maxScore = orders.reduce((s, o) => {
    const f = o.needs.foam_ball ?? 0;
    const c = o.needs.cube_beanbag ?? 0;
    return s + f * 3 + c * 3 + 2; // 1 beanbag + 2 bola/kubus + 2 bonus pesanan
  }, 0);

  return {
    DT, PILOT_DIV, cfg, baseItems, fc, sensors, mission, pilot,
    x: x0, pOut: null, mahUsed: 0, maxSpeed: 0, crashed: false, crashReason: null,
    totalSteps: Math.round(maxSimTimeS / DT), stepIdx: 0,
    meta: { strategy, capacity, battery, altMode, seed, maxScore },
  };
}

function advanceEpisodeChunk(st, maxSteps) {
  const { DT, PILOT_DIV, cfg, baseItems, fc, sensors, mission, pilot } = st;
  const end = Math.min(st.totalSteps, st.stepIdx + maxSteps);
  for (; st.stepIdx < end; st.stepIdx++) {
    if (st.stepIdx % PILOT_DIV === 0 || !st.pOut) {
      st.pOut = pilot.step(st.x, DT * PILOT_DIV, mission);
      if (st.pOut.actions?.swapBattery) {
        const sw = mission.swapBattery(st.x, fc.armed);
        if (sw.ok) st.x[IDX.soc] = 1.0;
      }
    }
    const fcOut = fc.step(st.pOut.rc, sensors.read(st.x, DT));
    const prevX = st.x;
    st.x = step(st.x, { throttle: fcOut.throttle, wake: sensors.wakeSignal(DT), ...mission.externalLoad }, cfg, DT);
    if (st.stepIdx % 20 === 0) {
      const pwr = powerState(st.x, cfg, fcOut.throttle);
      st.mahUsed += (pwr.I * DT * 20 * 1000) / 3600;
      const spd = Math.hypot(st.x[3], st.x[4], st.x[5]);
      if (spd > st.maxSpeed) st.maxSpeed = spd;
    }
    const mRes = mission.step(prevX, st.x, DT, { ...st.pOut.actions, armed: fcOut.armed, cgBodyM: cfg.mass.c, mass: cfg.mass });
    st.x = mRes.state;
    if (mRes.massChanged) {
      cfg.mass = computeDynamicMass(baseItems, mission.carried);
    }
    if (mRes.collision.crashed) {
      st.crashed = true;
      st.crashReason = mRes.collision.crashReason;
      break;
    }
    if (mission.finished || (mission.allOrdersCompleted() && pilot.phase === 'done')) {
      break;
    }
  }
  return st.crashed || st.stepIdx >= st.totalSteps || st.mission.finished || (st.mission.allOrdersCompleted() && st.pilot.phase === 'done');
}

function finalizeEpisode(st) {
  const sum = st.mission.summary();
  return {
    ...st.meta,
    score: sum.score,
    completedAll: st.mission.allOrdersCompleted(),
    ordersCompleted: sum.ordersCompleted,
    ordersTotal: sum.ordersTotal,
    lastScoreTimeS: Number(sum.lastScoreTimeS.toFixed(2)),
    finishTimeS: Number(sum.timeS.toFixed(2)),
    trips: sum.trips,
    batterySwaps: st.mission.batterySwaps,
    finalSoc: Number((st.x[IDX.soc] * 100).toFixed(1)),
    totalMahUsed: Number(st.mahUsed.toFixed(1)),
    wallOverflies: sum.wallOverflies,
    violations: sum.violations,
    disqualified: sum.disqualified,
    crashed: st.crashed,
    crashReason: st.crashReason,
    maxSpeedMps: Number(st.maxSpeed.toFixed(2)),
  };
}

/** Jalankan satu episode misi penuh secara sinkron (cepat di Node CLI & tes). */
export function runMissionEpisode(opts) {
  const st = setupEpisode(opts);
  advanceEpisodeChunk(st, st.totalSteps);
  return finalizeEpisode(st);
}

/** Jalankan satu episode secara bertahap/asinkron agar UI browser tetap responsif. */
export async function runMissionEpisodeAsync(opts, { chunkSteps = 12000, signal = null } = {}) {
  const st = setupEpisode(opts);
  while (true) {
    if (signal?.aborted) throw new Error('aborted');
    const done = advanceEpisodeChunk(st, chunkSteps);
    if (done) break;
    await new Promise((r) => setTimeout(r, 0));
  }
  return finalizeEpisode(st);
}

/** Agregasi hasil multi-seed dan urutkan (skor tertinggi -> selesai penuh -> waktu poin terakhir tercepat). */
export function aggregateAndRank(episodes) {
  const groups = new Map();
  for (const ep of episodes) {
    const key = `${ep.strategy}|${ep.capacity}|${ep.battery}|${ep.altMode}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ep);
  }
  const rows = [];
  for (const list of groups.values()) {
    const n = list.length;
    const avg = (fn) => list.reduce((s, e) => s + fn(e), 0) / n;
    const completed = list.filter((e) => e.completedAll);
    rows.push({
      strategy: list[0].strategy,
      capacity: list[0].capacity,
      battery: list[0].battery,
      altMode: list[0].altMode,
      runs: n,
      avgScore: Number(avg((e) => e.score).toFixed(1)),
      minScore: Math.min(...list.map((e) => e.score)),
      maxScore: list[0].maxScore,
      completionPct: Math.round((completed.length / n) * 100),
      avgLastScoreTimeS: Number(avg((e) => e.lastScoreTimeS).toFixed(1)),
      bestLastScoreTimeS: Number(Math.min(...list.map((e) => e.lastScoreTimeS)).toFixed(1)),
      avgFinishTimeS: Number(avg((e) => e.finishTimeS).toFixed(1)),
      avgTrips: Number(avg((e) => e.trips).toFixed(1)),
      avgSwaps: Number(avg((e) => e.batterySwaps).toFixed(1)),
      avgMah: Number(avg((e) => e.totalMahUsed).toFixed(0)),
      avgSocPct: Number(avg((e) => e.finalSoc).toFixed(1)),
      avgViolations: Number(avg((e) => e.violations).toFixed(1)),
      crashes: list.filter((e) => e.crashed).length,
    });
  }
  rows.sort((a, b) => {
    if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
    if (b.completionPct !== a.completionPct) return b.completionPct - a.completionPct;
    if (a.avgLastScoreTimeS !== b.avgLastScoreTimeS) return a.avgLastScoreTimeS - b.avgLastScoreTimeS;
    return a.avgMah - b.avgMah;
  });
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}

/** Jalankan sapuan banyak kombinasi strategi x kapasitas x baterai x seed secara sinkron. */
export function runBatchSweep({ arena, control, missionCfg, configs, seeds = [1, 2, 3], commonOpts = {}, onEpisodeDone = null }) {
  const episodes = [];
  const total = configs.length * seeds.length;
  let idx = 0;
  for (const c of configs) {
    for (const seed of seeds) {
      idx++;
      const ep = runMissionEpisode({
        arena, control, missionCfg,
        ...commonOpts,
        ...c,
        seed,
      });
      episodes.push(ep);
      onEpisodeDone?.(ep, idx, total);
    }
  }
  return { episodes, ranked: aggregateAndRank(episodes) };
}

/** Format hasil ranking menjadi CSV siap ekspor (G-8 / K-04). */
export function formatSweepCsv(ranked) {
  const cols = [
    'rank', 'strategy', 'capacity', 'battery', 'altMode', 'runs',
    'avgScore', 'maxScore', 'completionPct', 'avgLastScoreTimeS', 'bestLastScoreTimeS',
    'avgFinishTimeS', 'avgTrips', 'avgSwaps', 'avgMah', 'avgSocPct', 'avgViolations', 'crashes',
  ];
  return [cols.join(','), ...ranked.map((r) => cols.map((k) => r[k]).join(','))].join('\n') + '\n';
}
