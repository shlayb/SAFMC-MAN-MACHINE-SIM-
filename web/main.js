// SPDX-License-Identifier: GPL-3.0-only
// Aplikasi simulator SAFMC 2027 (M4 + M5 + M5.5 + Game UI & Settings).
// Fisika SINTETIS (src/data/synthetic.js); semua nilai estimasi/TBD ditandai di UI.
import * as THREE from 'three';
import { IDX, initialState, step, powerState, hoverSolution } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { makeCfg } from '../src/data/synthetic.js';
import { nedToThree, quatThree, arenaToThree } from '../src/render/coords.js';
import { clearDistance, clearElevation, orbitDir } from '../src/render/cameraClear.js';
import { arenaToNed } from '../src/world/arena.js';
import { arenaChoices } from '../src/world/layouts.js';
import { MissionEngine, computeDynamicMass, createServingOrders } from '../src/mission/engine.js';
import { VirtualPilot, MISSION_STRATEGIES } from '../src/pilot/virtualPilot.js';
import { runMissionEpisodeAsync, aggregateAndRank, formatSweepCsv, BATTERY_PRESETS } from '../src/analysis/benchmark.js';
import { flyingUnitItem } from '../src/world/winch.js';
import { SensorModel } from '../src/physics/disturbances.js';
import { buildArena, buildDroneMesh, PayloadVisuals } from './arena3d.js';
import { WinchVisuals } from './winch3d.js';
import { buildPlainGuard } from './guard3d.js';
import { Remote } from './remote.js';
import { createDefaultSettings, buildSettingsUI, updateStickDots, downloadFlightCsv } from './ui.js';
import { Pops, Toasts, drawOrders, drawReticle } from './hud.js';
import { RoomUI } from './room.js';

const [booklet, arenaFile, baseControl, missionCfg, winchCfg, droneCfg] = await Promise.all([
  fetch('../data/arena.json').then((r) => r.json()),
  fetch('../data/arenas.json').then((r) => r.json()),
  fetch('../data/control.json').then((r) => r.json()),
  fetch('../data/mission.json').then((r) => r.json()),
  fetch('../data/winch.json').then((r) => r.json()),
  fetch('../data/drone.json').then((r) => r.json()),
]);

const ARENAS = arenaChoices(booklet, arenaFile);
const arenaChoice = (s) => ARENAS.get(s.arenaId) ?? ARENAS.get('booklet');
let arena = booklet; // arena yang sedang dipakai; berganti lewat settings.arenaId

const DT = baseControl.looptime_us.value * 1e-6; // 2000 Hz
const PILOT_DIV = 20; // 100 Hz

// ---- Three.js Scene ----
const $ = (id) => document.getElementById(id);
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
view.prepend(renderer.domElement);

const scene = new THREE.Scene(); // latar transparan: warna halaman terlihat
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1.7));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun, sun.target);
let arenaGroup = buildArena(arena, 2.0);
scene.add(arenaGroup);
const droneMesh = buildDroneMesh();
scene.add(droneMesh);
const visuals = new PayloadVisuals(scene, droneMesh);
const plainDroneParts = droneMesh.children.filter((o) => o.name !== 'cargo'); // bentuk lama, dipakai bila mesin penarik dimatikan
const winchVisuals = new WinchVisuals(scene, droneMesh, winchCfg);
winchVisuals.loadModels().catch((e) => console.error('Model CAD gagal dimuat, memakai bentuk pengganti:', e));
const plainGuard = buildPlainGuard();
droneMesh.add(plainGuard.holder);
const GUARD = droneCfg.prop_guard;
const cam = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
new ResizeObserver(() => {
  renderer.setSize(view.clientWidth, view.clientHeight);
  cam.aspect = view.clientWidth / view.clientHeight;
  cam.updateProjectionMatrix();
}).observe(view);

const pops = new Pops(), toasts = new Toasts($('toasts'));
let room = null; // RoomUI, dibuat setelah semua siap

// Kamera selain FPV mengitari satu titik: seret untuk memutar, roda untuk mendekat.
const deg = Math.PI / 180;
const ORBIT = {
  1: { az: 0, el: 24, dist: 2.6 },    // ikuti drone; az relatif terhadap hidung
  2: { az: 0, el: 89.9, dist: 40 },   // atas; arena muat di antara OSD atas dan bawah
  3: { az: 32, el: 34, dist: 2.7 },   // pantry
  4: { az: 32, el: 34, dist: 2.7 },   // ice cream maker
  5: { az: 32, el: 36, dist: 3.3 },   // oven
  6: { az: 0, el: 24, dist: 2.6 },    // drone teman, hanya di room
};
let drag = null;
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
renderer.domElement.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; renderer.domElement.setPointerCapture(e.pointerId); });
renderer.domElement.addEventListener('pointermove', (e) => {
  const o = ORBIT[camIdx];
  if (!drag || !o) return;
  o.az -= (e.clientX - drag[0]) * 0.35;
  o.el = Math.min(89.9, Math.max(4, o.el + (e.clientY - drag[1]) * 0.3));
  drag = [e.clientX, e.clientY];
});
for (const t of ['pointerup', 'pointercancel']) renderer.domElement.addEventListener(t, () => { drag = null; });
renderer.domElement.addEventListener('wheel', (e) => {
  const o = ORBIT[camIdx];
  if (!o) return;
  e.preventDefault();
  o.dist = Math.min(45, Math.max(0.7, o.dist * Math.exp(e.deltaY * 0.001)));
}, { passive: false });

// ---- State Pengaturan & Simulasi ----
let settings = { ...createDefaultSettings(baseControl, missionCfg, winchCfg), guardMassKg: GUARD.mass_kg.value };
let draft = { ...settings };

let playing = false;
let hasStartedOnce = false;
let autopilot = true; // default dipilih di menu start: Pilot Virtual
let camIdx = 3;       // pantry: mesin penarik jadi latar layar mulai
let camTouched = false; // kamera sudah dipilih pengguna; kalau belum, saat misi mulai pindah ke Ikuti drone
let simSpeed = 1;
let armSw = false, killSw = false, linkLoss = false;
let kbThrottle = 1000;
let resultShown = false;

let cfg, activeControl, baseMassItems, fc, sensors, mission, pilot, x;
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
  if (s.droneId === 'guard') {
    const [jr, jp, jy] = GUARD.inertia_kgm2.value;
    baseMassItems.push({ m: GUARD.mass_kg.value, r: [0, 0, 0], J: [jr, 0, 0, 0, jp, 0, 0, 0, jy] });
  }
  c.mass = computeDynamicMass(baseMassItems, []);
  c.battery.capacityAh = s.capacityAh;
  c.battery.rInt = s.rInt;
  c.motor.rotorInertia = s.rotorInertiaGcm2 * 1e-7;
  if (s.useWinch) c.aero.cdA = winchCfg.flying_unit.cda_m2.value;
  return c;
}

/** data/winch.json sesuai Settings: tanpa bagian stations, bola dan kubus kembali memakai timer lama. */
function activeWinch(s) {
  if (!s.useWinch) return null;
  return s.useWinchServe ? winchCfg : { ...winchCfg, stations: {} };
}

function rebuildArenaWalls() {
  scene.remove(arenaGroup);
  arenaGroup = buildArena(arena, settings.wallHeightM, settings.wallLook === 'solid');
  scene.add(arenaGroup);
}

function resetDroneAtLaunchpad() {
  fc = new FlightController(activeControl, DT);
  sensors = new SensorModel(activeControl.sensor, { seed: settings.pilotSeed, scale: settings.noiseScale });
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

function makeMission(s) {
  return new MissionEngine(arenaChoice(s).arena, missionCfg, {
    capacity: s.capacity,
    tPickupS: s.tPickupS,
    tDropS: s.tDropS,
    onePerAction: s.onePerAction,
    cleanInsideMargin: s.cleanInsideMargin,
    orders: createServingOrders({ preset: s.orderPreset, seed: s.orderSeed }),
    mountBodyM: [s.mountXcm / 100, s.mountYcm / 100, s.mountZcm / 100],
    worldOpts: { wallHeightM: s.wallHeightM, ...(s.droneId === 'guard' ? { droneRadiusM: GUARD.radius_m.value } : {}) },
    winch: activeWinch(s),
  });
}

function applySettingsAndReset(newSettings) {
  settings = { ...newSettings };
  Object.assign(draft, settings); // objek yang sama dengan yang dipegang panel Settings, agar bisa diterapkan berulang
  arena = arenaChoice(settings).arena;
  $('gate-arena').value = arenaChoice(settings).id;
  rebuildArenaWalls();

  activeControl = buildActiveControl(settings);
  cfg = buildActivePhysics(settings);
  const hoverSol = hoverSolution(cfg, 1.0);

  mission = makeMission(settings);
  for (const o of plainDroneParts) o.visible = !settings.useWinch;
  winchVisuals.attach(mission.winch);
  winchVisuals.guard.visible = settings.droneId === 'guard';
  plainGuard.guard.visible = settings.droneId === 'guard' && !settings.useWinch;
  $('gate-drone').value = settings.droneId;
  visuals.cargoGroup.position.y = settings.useWinch ? -0.08 : 0;

  pilot = new VirtualPilot(arena, activeControl, {
    seed: settings.pilotSeed,
    strategy: settings.pilotStrategy,
    altMode: settings.altMode,
    tSwapS: settings.tSwapS,
    allowBatterySwap: true,
    hoverThrottle01: hoverSol.throttle,
    unitMassKg: settings.droneBaseMassKg + (settings.droneId === 'guard' ? GUARD.mass_kg.value : 0),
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
  $('result-overlay').classList.add('hidden');
  resetDroneAtLaunchpad();
  syncButtons();
}

// ---- UI Wiring ----
const press = (sel, key, value) => document.querySelectorAll(`${sel} button`).forEach((b) => b.setAttribute('aria-pressed', b.dataset[key] === String(value)));

function syncButtons() {
  const state = playing ? 'play' : !hasStartedOnce ? 'start' : resultShown ? 'done' : 'pause';
  document.body.dataset.state = state;
  $('btn-play').textContent = state === 'start' ? 'Mulai misi' : 'Lanjutkan';
  $('btn-play').hidden = state === 'done' && mission.finished;
  $('btn-reset').textContent = state === 'done' ? 'Ulang misi' : 'Ulang';
  $('btn-reset').classList.toggle('main', $('btn-play').hidden);
  $('gate-title').textContent = { pause: 'Dijeda', done: 'Misi selesai' }[state] ?? 'Simulator SAFMC 2027';
  $('btn-pause').setAttribute('aria-label', playing ? 'Jeda' : 'Lanjutkan');
  $('btn-pause').querySelector('use').setAttribute('href', playing ? '#i-jeda' : '#i-main');
  document.querySelectorAll('[data-pilot]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.pilot === 'auto') === autopilot));
  press('#seg-cam', 'cam', camIdx);
  $('btn-speed').textContent = `${simSpeed}x`;
  press('#seg-alt', 'alt', settings.altMode);
  $('btn-arm').setAttribute('aria-pressed', armSw || (autopilot && out?.armed === true));
  $('btn-kill').setAttribute('aria-pressed', killSw);
  $('btn-link').setAttribute('aria-pressed', linkLoss);
}

/** Mulai, jeda, atau lanjut. Di dalam room hanya room yang mengaturnya. */
function setPlaying(v) {
  if (room?.active) return;
  playing = v;
  if (playing && !hasStartedOnce) {
    hasStartedOnce = true;
    if (!camTouched) camIdx = 1;
  }
  syncButtons();
}

function setCamera(i) {
  camIdx = i;
  camReach = Infinity;
  camLift = 0;
  camTouched = true;
  syncButtons();
}

function setAutopilot(v) {
  if (room?.active) return; // main bareng selalu manual
  autopilot = v;
  if (v) { killSw = false; linkLoss = false; }
  syncButtons();
}
document.querySelectorAll('[data-pilot]').forEach((b) => b.addEventListener('click', () => setAutopilot(b.dataset.pilot === 'auto')));
// Setelah diklik tetikus, fokus dilepas supaya Spasi tetap berarti Arm, bukan menekan tombol tadi lagi
addEventListener('click', (e) => { if (e.detail) e.target.closest('main button')?.blur(); });

$('gate-arena').replaceChildren(...[...ARENAS.values()].map((it) => new Option(it.name, it.id)));
$('gate-arena').addEventListener('change', () => {
  if (room.active) return; // di room, arena mengikuti Pengaturan pembuat room
  applySettingsAndReset({ ...settings, arenaId: $('gate-arena').value });
  if (!hasStartedOnce && !camTouched) { camIdx = 2; syncButtons(); } // perlihatkan denahnya; saat mulai pindah ke Ikuti drone
  mountSettingsPanel();
});
$('gate-drone').addEventListener('change', () => {
  if (room.active) return; // di room, drone mengikuti pembuat room
  applySettingsAndReset({ ...settings, droneId: $('gate-drone').value });
  if (!hasStartedOnce && !camTouched) { camIdx = 1; syncButtons(); } // perlihatkan drone yang dipilih
  mountSettingsPanel();
});
$('btn-play').addEventListener('click', () => setPlaying(true));
$('btn-pause').addEventListener('click', () => setPlaying(!playing));
$('btn-full').addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()));
$('btn-reset').addEventListener('click', () => {
  applySettingsAndReset(settings);
  if (!playing) setPlaying(true);
});
$('seg-cam').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cam]');
  if (b) setCamera(Number(b.dataset.cam));
});
function setSpeed(v) {
  if (room?.active) return;
  simSpeed = v;
  syncButtons();
}
$('btn-speed').addEventListener('click', () => setSpeed({ 1: 2, 2: 4, 4: 1 }[simSpeed]));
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
    if (key === 'fovDeg') { settings.fovDeg = d.fovDeg; }
    if (key === 'camTiltDeg') { settings.camTiltDeg = d.camTiltDeg; camServo.pos = null; }
    if (key === 'showPath') { settings.showPath = d.showPath; }
    if (key === 'manualMode') { settings.manualMode = d.manualMode; }
    if (key === 'altMode') { settings.altMode = d.altMode; if (pilot) pilot.altMode = d.altMode; syncButtons(); }
    if (key === 'laserOn') { settings.laserOn = d.laserOn; }
    if (key === 'wallLook') { settings.wallLook = d.wallLook; rebuildArenaWalls(); }
    if (key === 'windE') { settings.windE = d.windE; }
    if (key === 'windN') { settings.windN = d.windN; }
  }, winchCfg.carrier.mass_kg.value, [...ARENAS.values()]);
  room?.lockInputs($('settings-body'));
}

$('btn-apply').addEventListener('click', () => {
  if (room.active) { room.applyDraft(draft); return; }
  applySettingsAndReset(draft);
  pops.show(null);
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
$('btn-cta').addEventListener('click', () => { if (linkLoss) { linkLoss = false; syncButtons(); } else nextDrone(); });
$('btn-swap').addEventListener('click', () => {
  const r = mission.swapBattery(x, fc.armed);
  if (r.ok) { x[IDX.soc] = 1.0; mahUsed = 0; }
});
/** Jatuh di pantry/Launchpad: drone yang sama dikembalikan ke Launchpad. Selain itu pindah ke drone cadangan. */
function nextDrone() {
  const r = mission.unitDown && mission.recoverDrone().ok ? { ok: true } : mission.switchToNextDrone();
  if (r.ok) resetDroneAtLaunchpad();
  syncButtons();
}
$('btn-drone').addEventListener('click', nextDrone);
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
  pops.show(null);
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
  green_first: 'Es krim, lalu oven',
  red_first: 'Oven, lalu es krim',
  mixed_ice_first: 'Campur, es krim dulu',
  mixed_oven_first: 'Campur, oven dulu',
};
const SHORT_BAT = { synth_1500: '1500 mAh', est_1300: '1300 mAh', est_2000: '2000 mAh', est_5000: '5000 mAh' };

function renderOptTable(ranked) {
  const tbody = $('opt-tbody');
  if (!ranked.length) return;
  tbody.innerHTML = ranked.map((r, i) => `
    <tr class="${i === 0 ? 'winner' : ''}">
      <td>${r.rank}</td>
      <td>${SHORT_STRAT[r.strategy] ?? r.strategy}</td>
      <td>${r.capacity}</td>
      <td>${SHORT_BAT[r.battery] ?? r.battery}</td>
      <td>${r.avgScore}/${r.maxScore}</td>
      <td>${r.completionPct}%</td>
      <td>${r.avgLastScoreTimeS} s</td>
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
    $('opt-prog').textContent = 'Pilih minimal satu urutan, satu kapasitas, dan satu baterai.';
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
      $('opt-prog').textContent = `Menjalankan ${i + 1} dari ${jobs.length}: ${SHORT_STRAT[j.strategy]}, ${SHORT_BAT[j.battery]}, seed ${j.seed}.`;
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
        winch: activeWinch(settings),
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
      ? `Selesai. Terbaik: ${SHORT_STRAT[w.strategy]}, ${w.avgScore} dari ${w.maxScore} poin dalam ${w.avgLastScoreTimeS} detik.`
      : 'Selesai.';
    $('btn-opt-apply').disabled = !w;
    $('btn-opt-csv').disabled = !optRanked.length;
  } catch (err) {
    $('opt-prog').textContent = err.message === 'aborted' ? `Dihentikan setelah ${episodes.length} dari ${jobs.length}.` : `Gagal: ${err.message}`;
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
  if (remote.isOpen) { if (e.code === 'Escape') remote.close(); return; }
  if (room.overlayOpen) { if (e.code === 'Escape') room.hide(); return; }
  if (keys.has(e.code)) return;
  keys.add(e.code);
  if (e.code.startsWith('Arrow') && !autopilot) e.preventDefault(); // jangan menggulir panel saat menerbangkan drone
  if (e.code === 'Escape') {
    if (pops.open) pops.show(null);
    else if (!$('opt-overlay').classList.contains('hidden')) $('btn-opt-close').click();
    else if (!$('result-overlay').classList.contains('hidden')) $('result-overlay').classList.add('hidden');
    else if (room.inMatch) pops.show('pop-room'); // ronde tidak bisa dijeda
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
  if (e.code === 'KeyE') camServo.pos = camServo.pos === null ? 0 : (camServo.pos + 1) % 3;
  if (e.code === 'KeyX') {
    settings.laserOn = draft.laserOn = !settings.laserOn;
    const box = $('s-laserOn');
    if (box) box.checked = settings.laserOn;
  }
  if (e.code === 'KeyC') setCamera((camIdx + 1) % (room.active ? 7 : 6));
  if (e.code === 'KeyP') setAutopilot(!autopilot);
  if (e.code === 'KeyV') {
    const order = ['off', 'althold', 'surface'];
    settings.altMode = order[(order.indexOf(settings.altMode) + 1) % 3];
    draft.altMode = settings.altMode;
    if (pilot) pilot.altMode = settings.altMode;
    syncButtons();
  }
  if (e.code === 'Digit1') setSpeed(1);
  if (e.code === 'Digit2') setSpeed(2);
  if (e.code === 'Digit4') setSpeed(4);
  if (e.code === 'KeyB') {
    const r = mission.swapBattery(x, fc.armed);
    if (r.ok) { x[IDX.soc] = 1.0; mahUsed = 0; }
  }
  if (e.code === 'KeyN') nextDrone();
  if (e.code === 'KeyR' && !room.active) applySettingsAndReset(settings);
});
addEventListener('keyup', (e) => keys.delete(e.code));

const remote = new Remote({ onOpen: () => setPlaying(false), cameraAngles: droneCfg.camera_fpv.servo.angles_deg.value });

// Servo kamera FPV: pos = posisi saklar (0..2) atau null (sudut dari Pengaturan); deg = sudut sekarang
const camServo = { pos: null, deg: null, speed: droneCfg.camera_fpv.servo.speed_dps.value };
function stepCamServo(position, dt) {
  if (position !== null && position !== undefined) camServo.pos = position; // saklar remote selalu menentukan
  const goal = camServo.pos === null ? settings.camTiltDeg : remote.cameraAngles[camServo.pos];
  camServo.deg ??= goal;
  camServo.deg += Math.max(-camServo.speed * dt, Math.min(camServo.speed * dt, goal - camServo.deg));
}
let remoteUsed = null, lastSwitch = {}; // remoteUsed: pengenal remote yang sedang dipakai
/** Saklar remote bekerja saat berpindah posisi, jadi tombol di layar dan keyboard tetap bisa dipakai. */
function applyRemoteSwitches(sw) {
  if (!sw) return;
  const moved = (k) => sw[k] !== null && lastSwitch[k] !== undefined && lastSwitch[k] !== sw[k];
  if (moved('arm')) { armSw = sw.arm; syncButtons(); }
  if (moved('kill')) { killSw = sw.kill; if (killSw) autopilot = false; syncButtons(); }
  lastSwitch = sw;
}

function readManualSticks(dt) {
  const rc = remote.read(), key = rc?.key ?? null;
  // kabel lepas saat terbang manual = sinyal putus, bukan pindah diam-diam ke keyboard atau remote lain
  if (remoteUsed !== key) {
    lastSwitch = {};
    if (remoteUsed && playing && !autopilot && out?.armed) { linkLoss = true; syncButtons(); }
    remoteUsed = key;
  }
  if (rc) {
    applyRemoteSwitches(rc.switches);
    return rc;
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

// ---- Main bareng ----
/** Kembali ke Launchpad, belum berjalan. */
function standBy(s) {
  playing = false;
  autopilot = false;
  simSpeed = 1;
  applySettingsAndReset(s);
  mountSettingsPanel();
}
room = new RoomUI({
  scene, arena, winchCfg, pops, toasts, makeMission,
  settings: () => settings,
  arenaName: (s) => arenaChoice(s).name,
  applySettings: standBy,
  prepare(s) {
    pops.show(null);
    standBy(s);
    hasStartedOnce = true;
    if (!camTouched) camIdx = 1;
    syncButtons();
  },
  begin() {
    mission.started = true; // jam misi jalan sejak hitung mundur selesai, bukan sejak arm
    playing = true;
    syncButtons();
  },
  stop() { playing = false; syncButtons(); },
  leave(s) {
    standBy(s);
    hasStartedOnce = false;
    autopilot = true;
    if (camIdx === 6) camIdx = 1;
    syncButtons();
  },
});
$('btn-room-rc').addEventListener('click', () => $('btn-rc').click());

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
  pops.show(null);
  syncButtons();
  $('res-title').textContent = `Skor ${sum.score}`;
  $('res-kicker').textContent = sum.disqualified ? 'Didiskualifikasi karena tiga kali lewat di atas dinding.'
    : sum.ordersCompleted === sum.ordersTotal ? 'Semua pesanan terkirim.' : 'Misi berakhir sebelum semua pesanan terkirim.';
  $('res-grid').innerHTML = [
    ['Poin terakhir', fmtTime(sum.lastScoreTimeS)], ['Waktu akhir', fmtTime(sum.timeS)], ['Trip', `${sum.trips} dari ${sum.maxTrips}`],
    ['Pesanan lengkap', `${sum.ordersCompleted} dari ${sum.ordersTotal}`], ['Sisa baterai', `${(x[IDX.soc] * 100).toFixed(0)}%`],
    ['Pelanggaran', sum.violations, sum.violations > 0],
  ].map(([k, v, bad]) => `<dt>${k}</dt><dd class="${bad ? 'bad' : ''}">${v}</dd>`).join('');
  $('result-overlay').classList.remove('hidden');
}

const PAYLOAD_NAME = { green_beanbag: 'beanbag hijau', red_beanbag: 'beanbag merah', foam_ball: 'bola', cube_beanbag: 'kubus' };
const STATION_NAME = { pantry: 'pantry', ice_cream_maker: 'es krim', oven: 'oven' };
const num = (v, d = 0) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Catatan MissionEngine -> kalimat singkat untuk layar. Kejadian lain tampil apa adanya. */
function eventText({ type, detail }) {
  const named = detail.replace(/green_beanbag|red_beanbag|foam_ball|cube_beanbag/g, (t) => PAYLOAD_NAME[t]).replace(/serving_(\d)/g, 'counter $1');
  const dock = /TOP BASE (\w+)/.exec(detail);
  switch (type) {
    case 'dock': return `Parkir di mesin ${STATION_NAME[dock?.[1]] ?? ''}`;
    case 'trip': return `Trip ke-${detail.replace(/\D/g, '')} keluar pantry`;
    case 'winch': return named.replace(/^motor/, 'Motor');
    case 'pickup': return `Terkait: ${named.replace(' terkait di hook', '')}`;
    case 'score': return named.replace(/ \(unlock.*\)/, '');
    case 'order_bonus': return named.replace('pesanan ', 'bonus, ');
    case 'crash_pantry': return /tipped/.test(detail) ? 'Drone terguling' : 'Drone jatuh';
    case 'payload_back': return `${named.split(' ')[0] === 'beanbag' ? named.split(' ').slice(0, 2).join(' ') : named.split(' ')[0]} lepas, bisa dikait lagi`.replace(/^./, (c) => c.toUpperCase());
    case 'drone_reset': return 'Drone kembali ke Launchpad';
    case 'violation': return `Pelanggaran, ${named}`;
    default: return named.charAt(0).toUpperCase() + named.slice(1);
  }
}

// Nama tempat pada kamera atas
const placesOf = (a) => {
  const [s1, s6] = ['serving_1', 'serving_6'].map((id) => a.zones.find((z) => z.id === id).center);
  return [
    ['Launchpad', a.launchpad_start.pos, 0],
    ['Pantry', a.payload_start.pantry_beanbags.center, 1.4],
    ['Ice cream maker', a.payload_start.ice_cream_maker_foam_balls.center, -1.4],
    ['Oven', a.payload_start.oven_cubes.center, 1.4],
    ['Serving counter', [(s1[0] + s6[0]) / 2, Math.max(s1[1], s6[1])], 0.8],
  ];
};
const PLACES = placesOf(booklet).map(([name]) => {
  const el = document.createElement('span');
  el.textContent = name;
  $('labs').append(el);
  return { el, at: new THREE.Vector3() };
});
let placesArena = null;
const tmpV = new THREE.Vector3();
function placeLabels() {
  $('labs').hidden = camIdx !== 2;
  if (camIdx !== 2) return;
  if (placesArena !== arena) {
    placesArena = arena;
    placesOf(arena).forEach(([, [ax, ay], dy], i) => PLACES[i].at.set(...arenaToThree([ax, ay + dy, 0])));
  }
  for (const { el, at } of PLACES) {
    tmpV.copy(at).project(cam);
    el.style.transform = `translate(${((tmpV.x + 1) / 2) * view.clientWidth}px, ${((1 - tmpV.y) / 2) * view.clientHeight}px) translate(-50%, -50%)`;
  }
}

let camReach = Infinity, camLift = 0; // jarak dan tambahan sudut kamera saat terhalang tembok; kembali semula pelan-pelan
/** Atur kamera; semua selain FPV memakai ORBIT. */
function placeCamera(p, dt) {
  const fov = camIdx === 0 ? settings.fovDeg : 40;
  const nearM = camIdx === 0 ? 0.05 : Math.max(0.05, ORBIT[camIdx].dist * 0.08); // bidang dekat ikut jarak supaya lantai tidak berkedip
  if (cam.fov !== fov || cam.near !== nearM) { cam.fov = fov; cam.near = nearM; cam.updateProjectionMatrix(); }
  view.classList.toggle('plan', camIdx === 2);
  if (camIdx === 0) { // FPV
    cam.position.set(...p);
    cam.quaternion.copy(droneMesh.quaternion);
    cam.rotateX((camServo.deg * Math.PI) / 180);
    if (mission.winch) { cam.translateY(0.04); cam.translateZ(-0.1); } // kamera di hidung unit terbang
    else cam.translateY(0.03);
    return;
  }
  const o = ORBIT[camIdx];
  let t, az = o.az * deg;
  if (camIdx === 1) {
    t = [p[0], p[1] - 0.08, p[2]];
    const f = tmpV.set(0, 0, -1).applyQuaternion(droneMesh.quaternion);
    az += Math.atan2(-f.x, -f.z);
  } else if (camIdx === 6) {
    t = room.friend.at;
    const f = tmpV.set(0, 0, -1).applyQuaternion(room.friend.drone.quaternion);
    az += Math.atan2(-f.x, -f.z);
  } else if (camIdx === 2) t = room.active ? room.friend.middle : arenaToThree([10, 10, 0]);
  else t = arenaToThree([...arena.payload_start[['pantry_beanbags', 'ice_cream_maker_foam_balls', 'oven_cubes'][camIdx - 3]].center, 0.12]);
  // layar sempit: mundur supaya lebar objek tetap muat
  let d = o.dist * Math.max(1, (camIdx === 2 ? (room.active ? 1.8 : 1.05) : 1.15) / cam.aspect), el = o.el * deg;
  if (camIdx !== 2 && settings.wallLook === 'solid') {
    const x0 = t[0] - (camIdx === 6 ? room.friend.root.position.x : 0); // arena teman digeser ke samping
    const at = [x0, -t[2], t[1]], lift = clearElevation(at, az, el, d, arena.walls, settings.wallHeightM) - el;
    camLift += (lift - camLift) * Math.min(1, dt * 6);
    el += camLift;
    const dir = orbitDir(az, el), free = clearDistance(at, at.map((v, i) => v + d * dir[i]), arena.walls, settings.wallHeightM, 0.35);
    camReach = free < camReach ? free : Math.min(free, camReach + Math.max(0.3, d) * 2 * dt);
    d = Math.min(d, camReach);
  }
  const [ax, ay, up] = orbitDir(az, el);
  cam.position.set(t[0] + d * ax, Math.max(0.06, t[1] + d * up), t[2] - d * ay);
  cam.lookAt(...t);
}

let lastDroneBtn = 'Drone cadangan', lastCargo = null, lastRc = '', lastStatus = null, lastCta = '', lastEvents = null, lastEvCount = -1;
/** Status pilot virtual tanpa nama teknis. */
function pilotText(s) {
  const t = s.replace(/green_beanbag|red_beanbag|foam_ball|cube_beanbag/g, (k) => PAYLOAD_NAME[k]).replace(/serving_(\d)/g, 'counter $1')
    .replace(/TOP BASE (pantry|ice_cream_maker|oven)/, (_, k) => `mesin ${STATION_NAME[k]}`).replace(' -> ', ' ke ').replace('Ice Cream Maker', 'es krim').replace('Oven', 'oven');
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
}

/** Petunjuk saat parkir manual di mesin penarik; kosong bila tidak parkir. */
function dockText() {
  const st = mission.winch?.docked;
  if (!st) return '';
  if (st.motor) return 'Mesin sedang menarik payload.';
  if (st.readyGroup()) return 'Payload sudah di pusat. Naik untuk mengait.';
  return `Parkir di mesin ${STATION_NAME[st.id]}. ${st.id === 'pantry' ? 'Tekan H untuk hijau atau J untuk merah.' : 'Tekan F untuk menarik.'}`;
}

/** Arah hidung terhadap rail mesin di bawah drone, atau null bila tidak di atas mesin. waiting = ada payload yang menunggu dikait. */
function noseGuide() {
  const q = x.slice(IDX.q, IDX.q + 4), yaw = Math.atan2(2 * (q[0] * q[3] + q[1] * q[2]), 1 - 2 * (q[2] ** 2 + q[3] ** 2));
  const st = mission.winch?.stations.find((s) => Math.hypot(x[1] - s.frame.center[0], x[0] - s.frame.center[1]) < 0.6);
  if (!st || -x[2] > 1.2) return null;
  const g = st.motor || st.readyGroup() || st.leftGroup(), err = st.noseError(yaw);
  return { err, safe: st.noseSafe(err, g || (err < 0 ? 1 : -1)), waiting: g !== 0 && !mission.carried.length };
}

function frame(now) {
  const dtWall = Math.min(0.05, (now - last) / 1000);
  last = now;
  const manual = readManualSticks(dtWall);
  if (!sticks) sticks = manual;
  stepCamServo(manual.camera, dtWall);
  if (!hasStartedOnce && !drag && !calmMotion.matches) ORBIT[3].az += dtWall * 5; // layar mulai: mesin berputar pelan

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
        const sw = manual.switches;
        act = { pickup: keys.has('KeyF') || color !== null || sw?.pull === true, preferredPickupType: color, drop: keys.has('KeyG') || sw?.drop === true };
        sticks = manual;
        pilotOut = null;
      }

      out = fc.step(rcIn, sensors.read(x, DT));
      const prevX = x;
      x = step(x, { throttle: out.throttle, wind: windNed, wake: sensors.wakeSignal(DT), ...mission.externalLoad }, cfg, DT);
      const pwr = powerState(x, cfg, out.throttle);
      mahUsed += (pwr.I * DT * 1000) / 3600;

      const mRes = mission.step(prevX, x, DT, { ...act, armed: out.armed, cgBodyM: cfg.mass.c, mass: cfg.mass });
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

    if (!room.active && !resultShown && (mission.finished || (autopilot && pilot.phase === 'done'))) {
      showResultModal(mission.summary());
    }
  } else {
    acc = 0;
  }

  room.frame({ mission, x, armed: out.armed, at: now }, dtWall);

  // Render scene & kamera
  const p = nedToThree(x.slice(IDX.p, IDX.p + 3));
  droneMesh.position.set(...p);
  droneMesh.quaternion.set(...quatThree(x.slice(IDX.q, IDX.q + 4)));
  if (mission.winch) winchVisuals.sync(mission.winch, playing && out?.armed, dtWall * simSpeed, settings.laserOn);
  visuals.sync(mission, autopilot && settings.showPath ? pilotOut?.path : null);

  placeCamera(p, dtWall);
  // bayangan tajam di sekitar yang sedang dilihat saja
  const near = camIdx === 2 ? null : camIdx === 6 ? room.friend.at : camIdx >= 3 ? arenaToThree([...arena.payload_start[['pantry_beanbags', 'ice_cream_maker_foam_balls', 'oven_cubes'][camIdx - 3]].center, 0]) : p;
  const c = near ?? arenaToThree([10, 10, 0]), w = near ? 1.9 : 13;
  if (sun.userData.w !== w) {
    sun.userData.w = w;
    Object.assign(sun.shadow.camera, { left: -w, right: w, top: w, bottom: -w, near: 0.5, far: near ? 14 : 60 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = near ? 0.004 : 0.03;
  }
  sun.target.position.set(c[0], 0, c[2]);
  sun.position.set(c[0] - 0.35 * w * 2.4, w * 2.4, c[2] + 0.55 * w * 2.4);
  renderer.render(scene, cam);
  placeLabels();
  room.placeTag(cam, view.clientWidth, view.clientHeight);
  drawReticle(cam, nedToThree(x.slice(IDX.v, IDX.v + 3)), view.clientWidth, view.clientHeight, camIdx === 0);

  // Perbarui OSD
  const pwr = powerState(x, cfg, out.throttle);
  const sum = mission.summary();
  $('hud-time').textContent = fmtTime(sum.timeS);
  const leftS = mission.missionDurationS - sum.timeS;
  $('hud-limit').textContent = `/ ${fmtTime(mission.missionDurationS)}`;
  $('clock').className = `osd ${leftS < 60 ? 'last' : leftS < 180 ? 'low' : ''}`;
  $('hud-score').textContent = String(sum.score);
  $('hud-trip').textContent = `${sum.trips}/${sum.maxTrips}`;
  $('hud-orders').textContent = `${sum.ordersCompleted}/${sum.ordersTotal}`;
  $('hud-unlock').textContent = `${sum.unlockedFoam} bola, ${sum.unlockedCube} kubus`;
  $('hud-drone').textContent = `${sum.activeDrone}, sisa ${sum.dronesLeft}`;
  $('hud-overfly').textContent = `${sum.wallOverflies} dari 3`;
  drawOrders($('orders'), mission.orders);
  $('hud-overfly').className = sum.wallOverflies ? 'bad' : '';
  $('hud-viol').textContent = String(sum.violations);
  $('hud-viol').className = sum.violations ? 'bad' : '';

  const cargo = sum.carried.join();
  if (cargo !== lastCargo) {
    lastCargo = cargo;
    $('hud-hooks').innerHTML = Array.from({ length: 6 }, (_, i) => `<span class="${sum.carried[i] ? `full ${sum.carried[i]}` : ''}"><s></s></span>`).join('');
    const kinds = [...new Set(sum.carried)];
    $('hud-cargo').textContent = kinds.map((k) => `${sum.carried.filter((c) => c === k).length} ${PAYLOAD_NAME[k]}`).join(', ') || 'Hook kosong';
  }

  const pulling = mission.winch?.pulling ?? null;
  const [progName, prog, progColor] = pulling ? ['Spool', pulling.turned[pulling.motor] / pulling.load.turnRad, pulling.motor > 0 ? 'var(--b)' : 'var(--a)']
    : mission.pickupTimer > 0 ? ['Ambil', mission.pickupTimer / mission.opts.tPickupS, 'var(--b)']
      : mission.dropTimer > 0 ? ['Lepas', mission.dropTimer / mission.opts.tDropS, 'var(--a)'] : ['Spool', 0, 'var(--b)'];
  const pct = Math.min(100, Math.round(prog * 100));
  $('prog').hidden = !(pulling || pct > 0);
  $('hud-prog-name').textContent = progName;
  $('hud-prog-bar').style.width = `${pct}%`;
  $('hud-prog-bar').style.background = progColor;
  $('hud-prog-val').textContent = `${pct}%`;

  const socPct = Math.max(0, Math.min(100, x[IDX.soc] * 100));
  $('hud-bat-v').textContent = `${num(pwr.V, 1)} V, ${num(pwr.I, 1)} A`;
  $('hud-bat-soc').textContent = `${socPct.toFixed(0)}%`;
  $('hud-volt').textContent = `${num(pwr.V, 1)} V`;
  $('hud-bat-bar').setAttribute('width', (34 * socPct / 100).toFixed(1));
  $('batt').className = socPct <= 20 ? 'empty' : socPct <= 35 ? 'low' : '';
  $('hud-src').textContent = linkLoss ? 'Sinyal putus' : autopilot ? 'Pilot virtual' : manual.src === 'keyboard' ? 'Keyboard' : manual.src;
  $('hud-src').className = linkLoss ? 'bad' : '';

  $('hud-alt').textContent = `${num(Math.max(0, -x[IDX.p + 2]), 1)} m`;
  $('hud-dist').textContent = `${num(Math.hypot(x[1] - arena.launchpad_start.pos[0], x[0] - arena.launchpad_start.pos[1]), 1)} m`;
  $('hud-vs').textContent = `${num(Math.abs(x[5]) < 0.05 ? 0 : -x[5], 1)} m/s`;
  const ah = out?.althold;
  $('hud-lidar').textContent = !ah || ah.lidarTrusted ? `${num(-x[IDX.p + 2], 2)} m` : 'di luar jangkauan';
  $('hud-cam').textContent = `${Math.round(camServo.deg)}°`;
  $('hud-spd').textContent = `${num(Math.hypot(x[3], x[4]), 1)} m/s`;
  $('hud-mass').textContent = `${num(cfg.mass.m + mission.hangingMassKg, 2)} kg`;
  const altTag = { off: '', althold: ', AltHold', surface: ', Surface' }[settings.altMode];
  $('hud-mode').textContent = `${autopilot ? 'Angle' : settings.manualMode.charAt(0).toUpperCase() + settings.manualMode.slice(1)}${altTag}${out?.armed ? '' : ', motor mati'}`;
  const nose = noseGuide();
  $('hud-nose').textContent = !nose ? 'tidak di mesin' : Math.abs(nose.err) < 0.5 ? 'lurus' : `${Math.round(Math.abs(nose.err))}° ke ${nose.err > 0 ? 'kanan' : 'kiri'}`;
  $('hud-nose').style.color = nose && !nose.safe ? 'var(--bad)' : '';
  (out?.throttle ?? [0, 0, 0, 0]).forEach((v, i) => { $('hud-thr').children[i].firstChild.style.height = `${Math.round(v * 100)}%`; });
  $('hud-arm').textContent = out?.armed ? 'Menyala' : 'Mati';
  const canRecover = mission.unitDown && mission.droneStatus[mission.activeDrone] === 'active';
  const droneBtn = canRecover ? 'Kembali ke Launchpad' : 'Drone cadangan';
  const [status, warn] = !playing ? ['', false] // layar mulai dan jeda sudah menjelaskan
    : room.status() ?? (mission.unitDown ? [mission.events.some((e) => e.type.startsWith('crash') && /tipped/.test(e.detail)) ? 'Drone terguling' : 'Drone jatuh', true]
      : linkLoss ? ['Sinyal putus, motor mati. Sambungkan lagi, lalu arm ulang.', true]
        : autopilot ? [pilotText(pilot.statusText), false]
          : mission.winch?.perched ? ['Corong tersangkut di ujung TOP BASE. Motor sedang menahan guling. Naik dulu, lalu geser ke tengah.', true]
            : nose && !nose.safe && nose.waiting ? [`Hook tidak akan kena. Putar hidung ${Math.round(Math.abs(nose.err))}° ke ${nose.err > 0 ? 'kiri' : 'kanan'} sebelum naik.`, true]
              : [dockText(), false]);
  const cta = !playing ? '' : mission.unitDown && (canRecover || mission.droneStatus.includes('standby')) ? `${droneBtn} (N)` : linkLoss ? 'Sambungkan sinyal (L)' : '';
  if (droneBtn !== lastDroneBtn) $('btn-drone').textContent = lastDroneBtn = droneBtn;
  const rcText = !remote.pad ? 'Remote belum terhubung' : manual.calibrated ? `${remote.name} siap`
    : manual.key ? `${remote.name} siap, susunan gamepad standar` : `${remote.name} belum dikalibrasi, masih memakai keyboard`;
  if (rcText !== lastRc) $('rc-status').textContent = lastRc = rcText;
  if (status !== lastStatus) {
    $('hud-pilot-status').textContent = lastStatus = status;
    $('hud-pilot-status').classList.toggle('warn', warn);
  }
  if (cta !== lastCta) {
    lastCta = cta;
    $('btn-cta').hidden = !cta;
    $('btn-cta').textContent = cta;
  }

  updateStickDots(sticks);

  if (mission.events !== lastEvents || mission.events.length !== lastEvCount) {
    if (mission.events !== lastEvents) { lastEvCount = 0; toasts.clear(); }
    for (const e of mission.events.slice(lastEvCount)) if (!e.type.startsWith('crash') && (autopilot || e.type !== 'dock')) toasts.add(eventText(e)); // jatuh dan parkir manual sudah tampil sebagai status
    lastEvents = mission.events;
    lastEvCount = mission.events.length;
    $('events').replaceChildren(...(lastEvCount ? mission.events.slice(-30).reverse().map((e) => {
      const li = document.createElement('li'), t = document.createElement('time');
      t.textContent = fmtTime(e.t);
      li.append(t, eventText(e));
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'soft', textContent: 'Belum ada kejadian.' })]));
  }

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__sim = {
  get x() { return x; },
  get out() { return out; },
  get mission() { return mission; },
  get pilot() { return pilot; },
  get settings() { return settings; },
  get laser() { return winchVisuals.laserHit; },
  get camera() { return { ...camServo }; },
  set playing(v) { setPlaying(v); },
  set autopilot(v) { setAutopilot(v); },
  get room() { return room; },
  get draws() { return renderer.info.render.calls; },
};
