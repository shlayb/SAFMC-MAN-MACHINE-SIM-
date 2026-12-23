// SPDX-License-Identifier: GPL-3.0-only
// Aplikasi simulator SAFMC 2027 (M4 + M5 + M5.5 + Game UI & Settings).
// Fisika SINTETIS (src/data/synthetic.js); semua nilai estimasi/TBD ditandai di UI.
import * as THREE from 'three';
import { IDX, initialState, step, powerState, hoverSolution } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { makeCfg } from '../src/data/synthetic.js';
import { nedToThree, quatThree, arenaToThree } from '../src/render/coords.js';
import { arenaToNed } from '../src/world/arena.js';
import { MissionEngine, computeDynamicMass, createServingOrders } from '../src/mission/engine.js';
import { VirtualPilot, MISSION_STRATEGIES } from '../src/pilot/virtualPilot.js';
import { runMissionEpisodeAsync, aggregateAndRank, formatSweepCsv, BATTERY_PRESETS } from '../src/analysis/benchmark.js';
import { flyingUnitItem } from '../src/world/winch.js';
import { buildArena, buildDroneMesh, PayloadVisuals } from './arena3d.js';
import { WinchVisuals } from './winch3d.js';
import { createDefaultSettings, buildSettingsUI, updateStickDots, downloadFlightCsv } from './ui.js';

const [arena, baseControl, missionCfg, winchCfg] = await Promise.all([
  fetch('../data/arena.json').then((r) => r.json()),
  fetch('../data/control.json').then((r) => r.json()),
  fetch('../data/mission.json').then((r) => r.json()),
  fetch('../data/winch.json').then((r) => r.json()),
]);

const DT = baseControl.looptime_us.value * 1e-6; // 2000 Hz
const PILOT_DIV = 20; // 100 Hz

// ---- Three.js Scene ----
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87a9c8);
let arenaGroup = buildArena(arena, 2.0);
scene.add(arenaGroup);
const droneMesh = buildDroneMesh();
scene.add(droneMesh);
const visuals = new PayloadVisuals(scene, droneMesh);
const plainDroneParts = droneMesh.children.filter((o) => o.name !== 'cargo'); // bentuk lama, dipakai bila mesin penarik dimatikan
const winchVisuals = new WinchVisuals(scene, droneMesh, winchCfg);
winchVisuals.loadModels().catch((e) => console.error('Model CAD gagal dimuat, memakai bentuk pengganti:', e));
const cam = new THREE.PerspectiveCamera(95, innerWidth / innerHeight, 0.05, 200);
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
});

// ---- State Pengaturan & Simulasi ----
let settings = createDefaultSettings(baseControl, missionCfg, winchCfg);
let draft = { ...settings };

let playing = false;
let hasStartedOnce = false;
let autopilot = true; // default dipilih di menu start: Pilot Virtual
let camIdx = 2;       // default di menu start: Atas (Arena) agar langsung kelihatan
let simSpeed = 1;
let armSw = false, killSw = false, linkLoss = false;
let kbThrottle = 1000;
let resultShown = false;

let cfg, activeControl, baseMassItems, fc, mission, pilot, x;
let mahUsed = 0, stepCount = 0, pilotOut = null, out = null, sticks = null;
let csvRows = [];

function buildActiveControl(s) {
  const c = structuredClone(baseControl);
  c.rc.rate_roll_x10dps.value = s.rateRollPitch;
  c.rc.rate_pitch_x10dps.value = s.rateRollPitch;
  c.rc.rate_yaw_x10dps.value = s.rateYaw;
  c.rc.rc_expo.value = s.rcExpo;
  c.rc.rc_yaw_expo.value = s.rcYawExpo;
  c.angle_horizon.max_angle_deg.value = s.maxAngleDeg;
  c.angle_horizon.mc_p_level.value = s.mcPLevel;
  c.althold.althold_throttle_type.value = s.altholdThrottleType;
  c.althold.nav_mc_hover_thr.value = s.navMcHoverThr;
  c.althold.max_terrain_follow_alt_cm.value = s.maxTerrainFollowAltCm;
  c.sensor.lidar_3901_max_range_m.value = s.lidarMaxRangeM;
  return c;
}

function buildActivePhysics(s) {
  const c = makeCfg();
  const massRatio = s.droneBaseMassKg / 0.80;
  baseMassItems = s.useWinch ? [flyingUnitItem(winchCfg, s.droneBaseMassKg)] : [{
    m: s.droneBaseMassKg,
    r: [0, 0, 0],
    J: [2e-3 * massRatio, 0, 0, 0, 2e-3 * massRatio, 0, 0, 0, 3.5e-3 * massRatio],
  }];
  c.mass = computeDynamicMass(baseMassItems, []);
  c.battery.capacityAh = s.capacityAh;
  c.battery.rInt = s.rInt;
  c.motor.tauM = s.tauM;
  return c;
}

function rebuildArenaWalls(wallHeightM) {
  scene.remove(arenaGroup);
  arenaGroup = buildArena(arena, wallHeightM);
  scene.add(arenaGroup);
}

function resetDroneAtLaunchpad() {
  fc = new FlightController(activeControl, DT);
  x = initialState({ p: arenaToNed([...arena.launchpad_start.pos, mission.floorZM]) });
  cfg.mass = computeDynamicMass(baseMassItems, []);
  kbThrottle = 1000;
  armSw = killSw = linkLoss = false;
  mahUsed = 0;
  stepCount = 0;
  pilotOut = null;
  out = fc.output();
  sticks = { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000, src: 'keyboard' };
}

function applySettingsAndReset(newSettings) {
  settings = { ...newSettings };
  Object.assign(draft, settings); // objek yang sama dengan yang dipegang panel Settings, agar bisa diterapkan berulang
  cam.fov = settings.fovDeg;
  cam.updateProjectionMatrix();
  rebuildArenaWalls(settings.wallHeightM);

  activeControl = buildActiveControl(settings);
  cfg = buildActivePhysics(settings);
  const hoverSol = hoverSolution(cfg, 1.0);

  mission = new MissionEngine(arena, missionCfg, {
    capacity: settings.capacity,
    tPickupS: settings.tPickupS,
    tDropS: settings.tDropS,
    onePerAction: settings.onePerAction,
    cleanInsideMargin: settings.cleanInsideMargin,
    orders: createServingOrders({ preset: settings.orderPreset, seed: settings.orderSeed }),
    mountBodyM: [settings.mountXcm / 100, settings.mountYcm / 100, settings.mountZcm / 100],
    worldOpts: { wallHeightM: settings.wallHeightM },
    winch: settings.useWinch ? winchCfg : null,
  });
  for (const o of plainDroneParts) o.visible = !settings.useWinch;
  for (const o of [winchVisuals.machine, winchVisuals.bags, winchVisuals.unit]) o.visible = settings.useWinch;
  visuals.cargoGroup.position.y = settings.useWinch ? -0.08 : 0;

  pilot = new VirtualPilot(arena, activeControl, {
    seed: settings.pilotSeed,
    strategy: settings.pilotStrategy,
    altMode: settings.altMode,
    tSwapS: settings.tSwapS,
    allowBatterySwap: true,
    hoverThrottle01: hoverSol.throttle,
    unitMassKg: settings.droneBaseMassKg,
    human: {
      cruiseSpeedMps: settings.cruiseSpeedMps,
      cornerSpeedMps: settings.cornerSpeedMps,
      cruiseAltM: settings.cruiseAltM,
      dropAltM: settings.dropAltM,
      maxTiltCmdDeg: settings.maxTiltCmdDeg,
      reactionDelayS: settings.reactionDelayMs / 1000,
      perceptionPosNoiseM: settings.perceptionPosNoiseM,
      tremorUs: settings.tremorUs,
      stickLpfHz: settings.stickLpfHz,
    },
  });

  visuals.clear();
  csvRows = [];
  resultShown = false;
  document.getElementById('result-overlay').classList.add('hidden');
  resetDroneAtLaunchpad();
  syncButtons();
}

// ---- UI Wiring ----
const $ = (id) => document.getElementById(id);

function syncButtons() {
  const playBtn = $('btn-play');
  playBtn.textContent = playing ? '⏸ Pause' : '▶ Play';
  playBtn.classList.toggle('primary', !playing);
  playBtn.classList.toggle('warn', playing);

  const pBtn = $('btn-pilot');
  pBtn.textContent = autopilot ? '🤖 Pilot Virtual: ON' : '🤖 Pilot Virtual: OFF';
  pBtn.classList.toggle('active', autopilot);

  document.querySelectorAll('#seg-cam .btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.cam) === camIdx));
  document.querySelectorAll('#menu-cam .btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.cam) === camIdx));
  document.querySelectorAll('#seg-speed .btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.speed) === simSpeed));
  document.querySelectorAll('#seg-alt .btn').forEach((b) => b.classList.toggle('active', b.dataset.alt === settings.altMode));

  $('btn-arm').classList.toggle('success', armSw || (autopilot && out?.armed));
  $('btn-kill').classList.toggle('active', killSw);
  $('btn-link').textContent = linkLoss ? 'Link: LOST' : 'Link: OK';
  $('btn-link').classList.toggle('danger', linkLoss);
}

function setPlaying(v) {
  playing = v;
  if (playing) {
    hasStartedOnce = true;
    $('menu-overlay').classList.add('hidden');
  } else {
    $('menu-title').textContent = hasStartedOnce ? 'Simulasi Dijeda' : 'FPV Mission Simulator';
    $('btn-start-game').textContent = hasStartedOnce ? '▶ LANJUTKAN' : '▶ PLAY SIMULASI';
    $('menu-overlay').classList.remove('hidden');
  }
  syncButtons();
}

function openSettings(open) {
  $('settings-drawer').classList.toggle('open', open);
}

// Menu overlay cards & start button
$('pick-auto').addEventListener('click', () => {
  autopilot = true;
  $('pick-auto').classList.add('selected');
  $('pick-manual').classList.remove('selected');
  syncButtons();
});
$('pick-manual').addEventListener('click', () => {
  autopilot = false;
  $('pick-manual').classList.add('selected');
  $('pick-auto').classList.remove('selected');
  syncButtons();
});
$('menu-cam').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cam]');
  if (!b) return;
  camIdx = Number(b.dataset.cam);
  syncButtons();
});
$('btn-start-game').addEventListener('click', () => setPlaying(true));
$('btn-menu-settings').addEventListener('click', () => openSettings(true));

// Topbar buttons
$('btn-play').addEventListener('click', () => setPlaying(!playing));
$('btn-reset').addEventListener('click', () => {
  applySettingsAndReset(settings);
  if (!playing) setPlaying(true);
});
$('btn-pilot').addEventListener('click', () => {
  autopilot = !autopilot;
  if (autopilot) { killSw = false; linkLoss = false; }
  syncButtons();
});
$('seg-cam').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cam]');
  if (!b) return;
  camIdx = Number(b.dataset.cam);
  syncButtons();
});
$('seg-speed').addEventListener('click', (e) => {
  const b = e.target.closest('[data-speed]');
  if (!b) return;
  simSpeed = Number(b.dataset.speed);
  syncButtons();
});
$('seg-alt').addEventListener('click', (e) => {
  const b = e.target.closest('[data-alt]');
  if (!b) return;
  settings.altMode = b.dataset.alt;
  draft.altMode = settings.altMode;
  if (pilot) pilot.altMode = settings.altMode;
  const sel = document.querySelector('#s-altMode');
  if (sel) sel.value = settings.altMode;
  syncButtons();
});
$('btn-settings').addEventListener('click', () => openSettings(!$('settings-drawer').classList.contains('open')));
$('btn-close-settings').addEventListener('click', () => openSettings(false));

// Settings tabs
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.querySelector(`.tab-pane[data-pane="${btn.dataset.tab}"]`)?.classList.add('active');
  });
});

function mountSettingsPanel() {
  buildSettingsUI($('settings-body'), draft, (key, d) => {
    // Beberapa setting bisa berlaku live tanpa reset!
    if (key === 'fovDeg') { settings.fovDeg = d.fovDeg; cam.fov = d.fovDeg; cam.updateProjectionMatrix(); }
    if (key === 'camTiltDeg') { settings.camTiltDeg = d.camTiltDeg; }
    if (key === 'showPath') { settings.showPath = d.showPath; }
    if (key === 'manualMode') { settings.manualMode = d.manualMode; }
    if (key === 'altMode') { settings.altMode = d.altMode; if (pilot) pilot.altMode = d.altMode; syncButtons(); }
    if (key === 'windE') { settings.windE = d.windE; }
    if (key === 'windN') { settings.windN = d.windN; }
  }, winchCfg.carrier.mass_kg.value);
}

$('btn-apply').addEventListener('click', () => {
  applySettingsAndReset(draft);
  openSettings(false);
  if (!playing) setPlaying(true);
});
$('btn-defaults').addEventListener('click', () => {
  draft = createDefaultSettings(baseControl, missionCfg, winchCfg);
  mountSettingsPanel();
});

// Quick action buttons
$('btn-arm').addEventListener('click', () => { armSw = !armSw; syncButtons(); });
$('btn-kill').addEventListener('click', () => { killSw = !killSw; if (killSw) autopilot = false; syncButtons(); });
$('btn-link').addEventListener('click', () => { linkLoss = !linkLoss; syncButtons(); });
$('btn-swap').addEventListener('click', () => {
  const r = mission.swapBattery(x, fc.armed);
  if (r.ok) { x[IDX.soc] = 1.0; mahUsed = 0; }
});
$('btn-drone').addEventListener('click', () => {
  const r = mission.switchToNextDrone();
  if (r.ok) resetDroneAtLaunchpad();
});
$('btn-csv').addEventListener('click', () => downloadFlightCsv(csvRows));

// Result modal
$('btn-res-replay').addEventListener('click', () => {
  applySettingsAndReset(settings);
  setPlaying(true);
});
$('btn-res-csv').addEventListener('click', () => downloadFlightCsv(csvRows));
$('btn-res-close').addEventListener('click', () => $('result-overlay').classList.add('hidden'));

// ---- Optimizer / Batch Modal (M6: G-1..G-3) ----
let optAbort = null;
let optRanked = [];
$('btn-optimizer').addEventListener('click', () => {
  if (playing) setPlaying(false);
  $('menu-overlay').classList.add('hidden');
  $('opt-overlay').classList.remove('hidden');
});
$('btn-opt-close').addEventListener('click', () => {
  optAbort?.abort();
  $('opt-overlay').classList.add('hidden');
});
$('opt-seeds').addEventListener('input', (e) => {
  $('v-opt-seeds').textContent = e.target.value;
});

const SHORT_STRAT = {
  green_first: 'Ice → Oven',
  red_first: 'Oven → Ice',
  mixed_ice_first: 'Campur (Ice→Oven)',
  mixed_oven_first: 'Campur (Oven→Ice)',
};

function renderOptTable(ranked) {
  const tbody = $('opt-tbody');
  if (!ranked.length) return;
  tbody.innerHTML = ranked.map((r, i) => `
    <tr class="${i === 0 ? 'winner' : ''}">
      <td>#${r.rank}</td>
      <td>${SHORT_STRAT[r.strategy] ?? r.strategy}</td>
      <td>${r.capacity}</td>
      <td>${r.battery}</td>
      <td>${r.avgScore}/${r.maxScore}</td>
      <td>${r.completionPct}%</td>
      <td>${r.avgLastScoreTimeS}s</td>
      <td>${r.avgTrips}</td>
      <td>${r.avgSwaps}</td>
      <td>${r.avgMah}</td>
      <td>${r.avgViolations}</td>
      <td>${r.crashes}</td>
    </tr>`).join('');
}

$('btn-opt-run').addEventListener('click', async () => {
  const strategies = [...document.querySelectorAll('input[name="opt-strat"]:checked')].map((i) => i.value);
  const capacities = [...document.querySelectorAll('input[name="opt-cap"]:checked')].map((i) => Number(i.value));
  const batteries = [...document.querySelectorAll('input[name="opt-bat"]:checked')].map((i) => i.value);
  const nSeeds = Number($('opt-seeds').value);
  const altMode = $('opt-alt').value;
  const quick = $('opt-scope').value === 'quick';
  if (!strategies.length || !capacities.length || !batteries.length) {
    $('opt-prog').textContent = 'Pilih minimal 1 strategi, 1 kapasitas, dan 1 baterai.';
    return;
  }

  const jobs = [];
  for (const strategy of strategies) {
    for (const capacity of capacities) {
      for (const battery of batteries) {
        for (let s = 1; s <= nSeeds; s++) jobs.push({ strategy, capacity, battery, altMode, seed: s });
      }
    }
  }
  const orders = quick
    ? [
        { zone: 'serving_1', needs: { foam_ball: 1, cube_beanbag: 1 } },
        { zone: 'serving_2', needs: { foam_ball: 1, cube_beanbag: 1 } },
      ]
    : createServingOrders({ preset: settings.orderPreset, seed: settings.orderSeed });

  optAbort = new AbortController();
  optRanked = [];
  const episodes = [];
  $('btn-opt-run').disabled = true;
  $('btn-opt-stop').disabled = false;
  $('btn-opt-apply').disabled = true;
  $('btn-opt-csv').disabled = true;

  try {
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      $('opt-prog').textContent = `Menjalankan ${i + 1}/${jobs.length}: ${j.strategy} | kap=${j.capacity} | ${j.battery} | seed=${j.seed}...`;
      $('opt-bar').style.width = `${Math.round((i / jobs.length) * 100)}%`;
      const ep = await runMissionEpisodeAsync({
        arena,
        control: activeControl,
        missionCfg,
        ...j,
        orders,
        tPickupS: settings.tPickupS,
        tDropS: settings.tDropS,
        tSwapS: settings.tSwapS,
        winch: settings.useWinch ? winchCfg : null,
        maxTerrainFollowAltCm: Math.max(120, settings.maxTerrainFollowAltCm),
        maxSimTimeS: quick ? 360 : missionCfg.timing.mission_s.value,
      }, { chunkSteps: 14000, signal: optAbort.signal });
      episodes.push(ep);
      optRanked = aggregateAndRank(episodes);
      renderOptTable(optRanked);
    }
    $('opt-bar').style.width = '100%';
    const w = optRanked[0];
    $('opt-prog').textContent = w
      ? `Selesai (${jobs.length} run). Pemenang: ${w.strategy} (kap ${w.capacity}, ${w.battery}) — ${w.avgScore}/${w.maxScore} poin dalam ${w.avgLastScoreTimeS}s!`
      : 'Selesai.';
    $('btn-opt-apply').disabled = !w;
    $('btn-opt-csv').disabled = !optRanked.length;
  } catch (err) {
    $('opt-prog').textContent = err.message === 'aborted' ? `Dihentikan (${episodes.length}/${jobs.length} selesai).` : `Error: ${err.message}`;
    if (optRanked.length) {
      $('btn-opt-apply').disabled = false;
      $('btn-opt-csv').disabled = false;
    }
  } finally {
    $('btn-opt-run').disabled = false;
    $('btn-opt-stop').disabled = true;
  }
});

$('btn-opt-stop').addEventListener('click', () => optAbort?.abort());

$('btn-opt-apply').addEventListener('click', () => {
  const w = optRanked[0];
  if (!w) return;
  const pr = BATTERY_PRESETS[w.battery];
  const next = {
    ...settings,
    pilotStrategy: w.strategy,
    capacity: w.capacity,
    altMode: w.altMode,
    batteryPreset: w.battery,
    ...(pr ? { capacityAh: pr.capacityAh, rInt: pr.rInt, droneBaseMassKg: Number(((settings.useWinch ? settings.massRefKg : 0.80) + pr.massDeltaKg).toFixed(2)) } : {}),
  };
  applySettingsAndReset(next);
  mountSettingsPanel();
  autopilot = true;
  $('opt-overlay').classList.add('hidden');
  setPlaying(true);
});

$('btn-opt-csv').addEventListener('click', () => {
  if (!optRanked.length) return;
  const blob = new Blob([formatSweepCsv(optRanked)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `safmc-optimizer-ranking-${Date.now()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---- Keyboard & Gamepad ----
const keys = new Set();
const MODES = ['acro', 'angle', 'horizon'];

addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (keys.has(e.code)) return;
  keys.add(e.code);
  if (e.code === 'Escape') {
    if ($('settings-drawer').classList.contains('open')) openSettings(false);
    else setPlaying(!playing);
  }
  if (e.code === 'Space') { e.preventDefault(); armSw = !armSw; syncButtons(); }
  if (e.code === 'KeyK') { killSw = !killSw; if (killSw) autopilot = false; syncButtons(); }
  if (e.code === 'KeyL') { linkLoss = !linkLoss; syncButtons(); }
  if (e.code === 'KeyM') {
    const idx = (MODES.indexOf(settings.manualMode) + 1) % 3;
    settings.manualMode = MODES[idx];
    draft.manualMode = settings.manualMode;
  }
  if (e.code === 'KeyC') { camIdx = (camIdx + 1) % 4; syncButtons(); }
  if (e.code === 'KeyP') {
    autopilot = !autopilot;
    if (autopilot) { killSw = false; linkLoss = false; }
    syncButtons();
  }
  if (e.code === 'KeyV') {
    const order = ['off', 'althold', 'surface'];
    settings.altMode = order[(order.indexOf(settings.altMode) + 1) % 3];
    draft.altMode = settings.altMode;
    if (pilot) pilot.altMode = settings.altMode;
    syncButtons();
  }
  if (e.code === 'Digit1') { simSpeed = 1; syncButtons(); }
  if (e.code === 'Digit2') { simSpeed = 2; syncButtons(); }
  if (e.code === 'Digit4') { simSpeed = 4; syncButtons(); }
  if (e.code === 'KeyB') {
    const r = mission.swapBattery(x, fc.armed);
    if (r.ok) { x[IDX.soc] = 1.0; mahUsed = 0; }
  }
  if (e.code === 'KeyN') {
    const r = mission.switchToNextDrone();
    if (r.ok) resetDroneAtLaunchpad();
  }
  if (e.code === 'KeyR') { applySettingsAndReset(settings); }
});
addEventListener('keyup', (e) => keys.delete(e.code));

function readManualSticks(dt) {
  const gp = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.axes.length >= 4);
  if (gp) {
    const us = (a) => 1500 - 500 * a;
    return { roll: 1500 + 500 * gp.axes[0], pitch: us(gp.axes[1]), throttle: us(gp.axes[2]), yaw: 1500 + 500 * gp.axes[3], src: 'TX16S / Gamepad (TBD map)' };
  }
  const k = (c) => (keys.has(c) ? 1 : 0);
  if (k('KeyW')) kbThrottle += 400 * dt;
  if (k('KeyS')) kbThrottle -= 400 * dt;
  kbThrottle = Math.min(2000, Math.max(1000, kbThrottle));
  return {
    roll: 1500 + 500 * (k('ArrowRight') - k('ArrowLeft')),
    pitch: 1500 + 500 * (k('ArrowUp') - k('ArrowDown')),
    yaw: 1500 + 500 * (k('KeyD') - k('KeyA')),
    throttle: kbThrottle,
    src: 'keyboard',
  };
}

// Init
applySettingsAndReset(settings);
mountSettingsPanel();

// ---- Loop Render & Simulasi ----
let last = performance.now(), acc = 0;
function fmtTime(s) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function showResultModal(sum) {
  resultShown = true;
  playing = false;
  syncButtons();
  $('res-kicker').textContent = sum.disqualified ? 'DISKUALIFIKASI' : sum.ordersCompleted === sum.ordersTotal ? 'MISI LENGKAP!' : 'MISI BERAKHIR';
  $('res-title').textContent = `Skor Akhir: ${sum.score} Poin`;
  $('res-grid').innerHTML = `
    <div class="stat-box"><div class="stat-lbl">Waktu Akhir</div><div class="stat-val">${fmtTime(sum.timeS)}</div></div>
    <div class="stat-box"><div class="stat-lbl">Poin Terakhir</div><div class="stat-val accent">${fmtTime(sum.lastScoreTimeS)}</div></div>
    <div class="stat-box"><div class="stat-lbl">Trip</div><div class="stat-val">${sum.trips}/${sum.maxTrips}</div></div>
    <div class="stat-box"><div class="stat-lbl">Pesanan</div><div class="stat-val good">${sum.ordersCompleted}/${sum.ordersTotal}</div></div>
    <div class="stat-box"><div class="stat-lbl">Sisa Baterai</div><div class="stat-val">${(x[IDX.soc] * 100).toFixed(0)}%</div></div>
    <div class="stat-box"><div class="stat-lbl">Pelanggaran</div><div class="stat-val ${sum.violations ? 'bad' : ''}">${sum.violations}</div></div>
  `;
  $('result-overlay').classList.remove('hidden');
}

const cargoLabels = {
  green_beanbag: 'Hijau',
  red_beanbag: 'Merah',
  foam_ball: 'Bola',
  cube_beanbag: 'Kubus',
};

function frame(now) {
  const dtWall = Math.min(0.05, (now - last) / 1000);
  last = now;
  const manual = readManualSticks(dtWall);
  if (!sticks) sticks = manual;

  if (playing) {
    acc += dtWall * simSpeed;
    const maxSub = 200 * simSpeed;
    let n = 0;
    const windNed = [settings.windN, settings.windE, 0];

    while (acc >= DT && n < maxSub) {
      let rcIn;
      let act;
      if (autopilot && !killSw && !linkLoss && !mission.finished) {
        if (stepCount % PILOT_DIV === 0 || !pilotOut) {
          pilotOut = pilot.step(x, DT * PILOT_DIV, mission);
          if (pilotOut.actions?.swapBattery) {
            const sw = mission.swapBattery(x, fc.armed);
            if (sw.ok) { x[IDX.soc] = 1.0; mahUsed = 0; }
          }
        }
        rcIn = pilotOut.rc;
        act = pilotOut.actions;
        sticks = { ...rcIn, src: `Pilot Virtual (seed ${pilot.seed})` };
      } else {
        rcIn = { ...manual, arm: armSw, kill: killSw, linkOk: !linkLoss, mode: settings.manualMode, altMode: settings.altMode };
        const color = keys.has('KeyH') ? 'green_beanbag' : keys.has('KeyJ') ? 'red_beanbag' : null;
        act = { pickup: keys.has('KeyF') || color !== null, preferredPickupType: color, drop: keys.has('KeyG') };
        sticks = manual;
        pilotOut = null;
      }

      out = fc.step(rcIn, {
        q: x.slice(IDX.q, IDX.q + 4),
        w: x.slice(IDX.w, IDX.w + 3),
        p: x.slice(IDX.p, IDX.p + 3),
        v: x.slice(IDX.v, IDX.v + 3),
      });
      const prevX = x;
      x = step(x, { throttle: out.throttle, wind: windNed, ...mission.externalLoad }, cfg, DT);
      const pwr = powerState(x, cfg);
      mahUsed += (pwr.I * DT * 1000) / 3600;

      const mRes = mission.step(prevX, x, DT, { ...act, armed: out.armed, cgBodyM: cfg.mass.c });
      x = mRes.state;
      if (mRes.massChanged) {
        cfg.mass = computeDynamicMass(baseMassItems, mission.carried);
      }
      if (mRes.collision.crashed) {
        fc.disarm('crash');
        armSw = false;
        autopilot = false;
        syncButtons();
      }

      // Rekam CSV pada 10 Hz (setiap 200 langkah 2000 Hz)
      if (stepCount % 200 === 0) {
        csvRows.push([
          mission.timeS.toFixed(2), x[1].toFixed(3), x[0].toFixed(3), (-x[2]).toFixed(3),
          Math.hypot(x[3], x[4], x[5]).toFixed(2), pwr.V.toFixed(2), pwr.I.toFixed(2),
          mahUsed.toFixed(1), x[IDX.soc].toFixed(4), (cfg.mass.m + mission.hangingMassKg).toFixed(3),
          mission.score, mission.trips, mission.carried.length,
          sticks.roll.toFixed(0), sticks.pitch.toFixed(0), sticks.yaw.toFixed(0), sticks.throttle.toFixed(0),
        ]);
      }

      acc -= DT;
      n++;
      stepCount++;
    }
    if (n >= maxSub) acc = 0;

    if (!resultShown && (mission.finished || (autopilot && pilot.phase === 'done'))) {
      showResultModal(mission.summary());
    }
  } else {
    acc = 0;
  }

  // Render scene & kamera
  const p = nedToThree(x.slice(IDX.p, IDX.p + 3));
  droneMesh.position.set(...p);
  droneMesh.quaternion.set(...quatThree(x.slice(IDX.q, IDX.q + 4)));
  if (mission.winch) winchVisuals.sync(mission.winch, playing && out?.armed, dtWall * simSpeed);
  visuals.sync(mission, autopilot && settings.showPath ? pilotOut?.path : null);

  if (camIdx === 0) {
    cam.position.set(...p);
    cam.quaternion.copy(droneMesh.quaternion);
    cam.rotateX((settings.camTiltDeg * Math.PI) / 180);
    if (mission.winch) { cam.translateY(0.04); cam.translateZ(-0.1); } // kamera di hidung unit terbang
    else cam.translateY(0.03);
  } else if (camIdx === 1) {
    const back = new THREE.Vector3(0, 0.7, 1.8).applyQuaternion(droneMesh.quaternion);
    cam.position.set(p[0] + back.x, Math.max(0.25, p[1] + back.y), p[2] + back.z);
    cam.lookAt(...p);
  } else if (camIdx === 3) {
    const [cx, cy] = arena.payload_start.pantry_beanbags.center; // dekat mesin penarik di pantry
    cam.position.set(...arenaToThree([cx + 0.75, cy - 1.0, 0.8]));
    cam.lookAt(...arenaToThree([cx, cy, 0.15]));
  } else {
    const center = arenaToThree([10, 10, 23]);
    cam.position.set(...center);
    cam.lookAt(...arenaToThree([10, 10, 0]));
  }
  renderer.render(scene, cam);

  // Perbarui OSD
  const pwr = powerState(x, cfg);
  const sum = mission.summary();
  $('hud-time').textContent = fmtTime(sum.timeS);
  $('hud-score').textContent = String(sum.score);
  $('hud-trip').textContent = `${sum.trips}/${sum.maxTrips}`;
  $('hud-orders').textContent = `${sum.ordersCompleted}/${sum.ordersTotal}`;
  $('hud-unlock').textContent = `bola ${sum.unlockedFoam} · kubus ${sum.unlockedCube}`;
  $('hud-drone').textContent = `#${sum.activeDrone} (${sum.dronesLeft})`;
  $('hud-overfly').textContent = `${sum.wallOverflies}/3${sum.disqualified ? ' DQ' : ''}`;
  $('hud-viol').textContent = String(sum.violations);

  $('hud-cargo').innerHTML = sum.carried.length
    ? sum.carried.map((t) => `<span class="pill ${t}">${cargoLabels[t] ?? t}</span>`).join('')
    : `<span class="pill empty">kosong (0/${mission.opts.capacity})</span>`;

  const progWrap = $('hud-prog-wrap');
  const progBar = $('hud-prog-bar');
  const winchPull = mission.winch?.motor ? mission.winch.pulled[mission.winch.motor] / mission.winch.load.travelMm : 0;
  if (winchPull > 0) {
    progWrap.classList.add('show');
    progBar.style.background = mission.winch.motor > 0 ? '#22c55e' : '#ef4444';
    progBar.style.width = `${(winchPull * 100).toFixed(0)}%`;
  } else if (mission.pickupTimer > 0) {
    progWrap.classList.add('show');
    progBar.style.background = '#22c55e';
    progBar.style.width = `${Math.min(100, (mission.pickupTimer / mission.opts.tPickupS) * 100).toFixed(0)}%`;
  } else if (mission.dropTimer > 0) {
    progWrap.classList.add('show');
    progBar.style.background = '#f59e0b';
    progBar.style.width = `${Math.min(100, (mission.dropTimer / mission.opts.tDropS) * 100).toFixed(0)}%`;
  } else {
    progWrap.classList.remove('show');
  }

  const socPct = Math.max(0, Math.min(100, x[IDX.soc] * 100));
  $('hud-bat-v').textContent = `${pwr.V.toFixed(2)}V · ${pwr.I.toFixed(1)}A`;
  $('hud-bat-soc').textContent = `${socPct.toFixed(0)}% (${mahUsed.toFixed(0)}mAh)`;
  const batBar = $('hud-bat-bar');
  batBar.style.width = `${socPct.toFixed(1)}%`;
  batBar.style.background = socPct > 40 ? '#22c55e' : socPct > 20 ? '#f59e0b' : '#ef4444';

  $('hud-alt').textContent = `${(-x[IDX.p + 2]).toFixed(2)}m`;
  const ah = out?.althold;
  const lidarEl = $('hud-lidar');
  if (lidarEl && ah) {
    lidarEl.textContent = ah.lidarTrusted ? `OK ${(ah.aglM ?? -x[IDX.p + 2]).toFixed(2)}m` : 'LOST (>2m/tilt)';
    lidarEl.style.color = ah.lidarTrusted ? '#22c55e' : '#f59e0b';
  }
  $('hud-spd').textContent = `${Math.hypot(x[3], x[4], x[5]).toFixed(1)}m/s`;
  $('hud-mass').textContent = `${(cfg.mass.m + mission.hangingMassKg).toFixed(3)}kg`;
  const altTag = settings.altMode === 'off' ? '' : `+${settings.altMode === 'surface' ? 'surf' : 'alt'}`;
  $('hud-mode').textContent = `${autopilot ? 'auto' : settings.manualMode}${altTag}`;
  $('hud-arm').textContent = out?.armed ? 'ARMED' : 'DISARM';
  $('hud-arm').style.color = out?.armed ? '#22c55e' : '#94a3b8';
  $('hud-pilot-status').textContent = autopilot
    ? `🤖 ${pilot.statusText} (seed ${pilot.seed})`
    : `🎮 Input: ${sticks.src}`;

  updateStickDots(sticks);

  const lastEv = mission.events.slice(-5).map((e) => `[${fmtTime(e.t)}] ${e.type}: ${e.detail}`).join('\n');
  $('events').textContent = lastEv || '(belum ada kejadian misi)';

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__sim = {
  get x() { return x; },
  get out() { return out; },
  get mission() { return mission; },
  get pilot() { return pilot; },
  get settings() { return settings; },
  set playing(v) { setPlaying(v); },
  set autopilot(v) { autopilot = v; syncButtons(); },
};
