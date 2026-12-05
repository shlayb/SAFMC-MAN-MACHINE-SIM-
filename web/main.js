// SPDX-License-Identifier: GPL-3.0-only
// Demo M5 + M5.5: arena 3D, tabrakan, misi/skoring, payload M-08, OSD baterai, dan Pilot Virtual (G-9).
// Fisika SINTETIS (src/data/synthetic.js).
import * as THREE from 'three';
import { IDX, initialState, step, powerState } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { makeCfg } from '../src/data/synthetic.js';
import { nedToThree, quatThree, arenaToThree } from '../src/render/coords.js';
import { arenaToNed } from '../src/world/arena.js';
import { MissionEngine, computeDynamicMass } from '../src/mission/engine.js';
import { VirtualPilot } from '../src/pilot/virtualPilot.js';
import { buildArena, buildDroneMesh, PayloadVisuals } from './arena3d.js';

const [arena, control, missionCfg] = await Promise.all([
  fetch('../data/arena.json').then((r) => r.json()),
  fetch('../data/control.json').then((r) => r.json()),
  fetch('../data/mission.json').then((r) => r.json()),
]);

const BASE_MASS_ITEMS = [{ m: 0.8, r: [0, 0, 0], J: [2e-3, 0, 0, 0, 2e-3, 0, 0, 0, 3.5e-3] }];
const cfg = makeCfg();
const DT = control.looptime_us.value * 1e-6; // 2000 Hz
const PILOT_DIV = 20; // pilot dipanggil 100 Hz

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87a9c8);
scene.add(buildArena(arena));
const droneMesh = buildDroneMesh();
scene.add(droneMesh);
const visuals = new PayloadVisuals(scene, droneMesh);
const cam = new THREE.PerspectiveCamera(90, innerWidth / innerHeight, 0.05, 200); // FOV 90 = visual, TBD
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
});

// ---- input & kontrol UI ----
const keys = new Set();
const MODES = ['acro', 'angle', 'horizon'];
const CAMS = ['FPV', 'chase', 'atas'];
let mode = 1; // default angle agar ramah demo
let camIdx = 0;
let armSw = false, killSw = false, linkLoss = false;
let autopilot = false;
let simSpeed = 1;
let pilotSeed = 1;
let kbThrottle = 1000;

addEventListener('keydown', (e) => {
  if (keys.has(e.code)) return;
  keys.add(e.code);
  if (e.code === 'Space') armSw = !armSw;
  if (e.code === 'KeyK') { killSw = !killSw; if (killSw) autopilot = false; }
  if (e.code === 'KeyL') linkLoss = !linkLoss;
  if (e.code === 'KeyM') mode = (mode + 1) % 3;
  if (e.code === 'KeyC') camIdx = (camIdx + 1) % 3;
  if (e.code === 'KeyP') {
    autopilot = !autopilot;
    if (autopilot) { killSw = false; linkLoss = false; mode = 1; }
  }
  if (e.code === 'Digit1') simSpeed = 1;
  if (e.code === 'Digit2') simSpeed = 2;
  if (e.code === 'Digit4') simSpeed = 4;
  if (e.code === 'KeyB') {
    const r = mission.swapBattery(x, fc.armed);
    if (r.ok) { x[IDX.soc] = 1.0; mahUsed = 0; }
  }
  if (e.code === 'KeyN') {
    const r = mission.switchToNextDrone();
    if (r.ok) resetDroneAtLaunchpad();
  }
  if (e.code === 'KeyR') resetMission();
});
addEventListener('keyup', (e) => keys.delete(e.code));

// Pemetaan gamepad TX16S (USB joystick): urutan axis TBD, dipakai asumsi AETR.
function readManualSticks(dt) {
  const gp = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.axes.length >= 4);
  if (gp) {
    const us = (a) => 1500 - 500 * a;
    return { roll: 1500 + 500 * gp.axes[0], pitch: us(gp.axes[1]), throttle: us(gp.axes[2]), yaw: 1500 + 500 * gp.axes[3], src: 'gamepad(TBD map)' };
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

// ---- simulasi ----
let fc, mission, pilot, x, mahUsed, stepCount, pilotOut, out, sticks;

function resetDroneAtLaunchpad() {
  fc = new FlightController(control, DT);
  x = initialState({ p: arenaToNed([...arena.launchpad_start.pos, 0]) });
  cfg.mass = computeDynamicMass(BASE_MASS_ITEMS, []);
  kbThrottle = 1000;
  armSw = killSw = linkLoss = false;
  mahUsed = 0;
  stepCount = 0;
  pilotOut = null;
  out = fc.output();
  sticks = { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000, src: 'keyboard' };
}

function resetMission() {
  mission = new MissionEngine(arena, missionCfg);
  pilot = new VirtualPilot(arena, control, { seed: pilotSeed++ });
  visuals.clear();
  resetDroneAtLaunchpad();
  autopilot = false;
}
resetMission();

let last = performance.now(), acc = 0;
function fmtTime(s) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function frame(now) {
  const dtWall = Math.min(0.05, (now - last) / 1000);
  last = now;
  const manual = readManualSticks(dtWall);
  if (!sticks) sticks = manual;
  acc += dtWall * simSpeed;
  const maxSub = 200 * simSpeed;
  let n = 0;

  while (acc >= DT && n < maxSub) {
    let rcIn;
    let act;
    if (autopilot && !killSw && !linkLoss && !mission.finished) {
      if (stepCount % PILOT_DIV === 0 || !pilotOut) {
        pilotOut = pilot.step(x, DT * PILOT_DIV, mission);
      }
      rcIn = pilotOut.rc;
      act = pilotOut.actions;
      sticks = { ...rcIn, src: `pilot-virtual (seed ${pilot.seed})` };
    } else {
      rcIn = { ...manual, arm: armSw, kill: killSw, linkOk: !linkLoss, mode: MODES[mode] };
      act = { pickup: keys.has('KeyF'), drop: keys.has('KeyG') };
      sticks = manual;
      pilotOut = null;
    }

    out = fc.step(rcIn, { q: x.slice(IDX.q, IDX.q + 4), w: x.slice(IDX.w, IDX.w + 3) });
    const prevX = x;
    x = step(x, { throttle: out.throttle }, cfg, DT);
    const pwr = powerState(x, cfg);
    mahUsed += (pwr.I * DT * 1000) / 3600;

    const mRes = mission.step(prevX, x, DT, { ...act, armed: out.armed, cgBodyM: cfg.mass.c });
    x = mRes.state;
    if (mRes.massChanged) {
      cfg.mass = computeDynamicMass(BASE_MASS_ITEMS, mission.carried);
    }
    if (mRes.collision.crashed) {
      fc.disarm('crash');
      armSw = false;
      autopilot = false;
    }

    acc -= DT;
    n++;
    stepCount++;
  }
  if (n >= maxSub) acc = 0;

  const p = nedToThree(x.slice(IDX.p, IDX.p + 3));
  droneMesh.position.set(...p);
  droneMesh.quaternion.set(...quatThree(x.slice(IDX.q, IDX.q + 4)));
  visuals.sync(mission, autopilot ? pilotOut?.path : null);

  if (camIdx === 0) {
    cam.position.set(...p);
    cam.quaternion.copy(droneMesh.quaternion); // FPV: tilt TBD (0)
    cam.translateY(0.03);
  } else if (camIdx === 1) {
    const back = new THREE.Vector3(0, 0.7, 1.8).applyQuaternion(droneMesh.quaternion);
    cam.position.set(p[0] + back.x, Math.max(0.25, p[1] + back.y), p[2] + back.z);
    cam.lookAt(...p);
  } else {
    const center = arenaToThree([10, 10, 23]);
    cam.position.set(...center);
    cam.lookAt(...arenaToThree([10, 10, 0]));
  }
  renderer.render(scene, cam);

  const pwr = powerState(x, cfg);
  const sum = mission.summary();
  const pickStr = mission.pickupTimer > 0 ? ` PICK ${(mission.pickupTimer / mission.opts.tPickupS * 100).toFixed(0)}%` : '';
  const dropStr = mission.dropTimer > 0 ? ` DROP ${(mission.dropTimer / mission.opts.tDropS * 100).toFixed(0)}%` : '';
  document.getElementById('hud').textContent =
    `MISI ${fmtTime(sum.timeS)} / 15:00   SKOR ${sum.score}   TRIP ${sum.trips}/${sum.maxTrips}   PESANAN ${sum.ordersCompleted}/${sum.ordersTotal}\n` +
    `BAWA [${sum.carried.length}/${mission.opts.capacity}] ${sum.carried.join(', ') || '-'}${pickStr}${dropStr}\n` +
    `UNLOCK bola:${sum.unlockedFoam} kubus:${sum.unlockedCube}   DRONE #${sum.activeDrone} (sisa ${sum.dronesLeft})   OVERFLY ${sum.wallOverflies}/3${sum.disqualified ? ' [DQ]' : ''}\n` +
    `BATERAI ${pwr.V.toFixed(2)}V  ${pwr.I.toFixed(1)}A  ${mahUsed.toFixed(0)}mAh  SoC ${(x[IDX.soc] * 100).toFixed(0)}%   MASSA ${cfg.mass.m.toFixed(3)}kg\n` +
    `ALT ${(-x[IDX.p + 2]).toFixed(2)}m   V ${Math.hypot(x[3], x[4], x[5]).toFixed(1)}m/s   THR ${sticks.throttle.toFixed(0)}   MODE ${autopilot ? 'PILOT VIRTUAL (Angle)' : MODES[mode]}   CAM ${CAMS[camIdx]}  ${simSpeed}x\n` +
    `STATUS ${out?.armed ? 'ARMED' : 'disarmed'} (${out?.reason})${autopilot ? ' | ' + pilot.statusText : ''}   INPUT ${sticks.src}`;

  const lastEv = mission.events.slice(-5).map((e) => `[${fmtTime(e.t)}] ${e.type}: ${e.detail}`).join('\n');
  document.getElementById('events').textContent = lastEv || '(belum ada kejadian misi)';

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.__sim = {
  get x() { return x; },
  get out() { return out; },
  get mission() { return mission; },
  get pilot() { return pilot; },
  set autopilot(v) { autopilot = v; },
  set simSpeed(v) { simSpeed = v; },
  set camIdx(v) { camIdx = v; },
};
