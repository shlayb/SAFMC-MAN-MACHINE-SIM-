// SPDX-License-Identifier: GPL-3.0-only
// Demo M4: arena 3D + FPV/chase + input keyboard/gamepad. Fisika SINTETIS (src/data/synthetic.js).
import * as THREE from 'three';
import { IDX, initialState, step } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { makeCfg } from '../src/data/synthetic.js';
import { nedToThree, quatThree } from '../src/render/coords.js';
import { buildArena, buildDroneMesh } from './arena3d.js';

const [arena, control] = await Promise.all([
  fetch('../data/arena.json').then((r) => r.json()),
  fetch('../data/control.json').then((r) => r.json()),
]);
const cfg = makeCfg();
const DT = control.looptime_us.value * 1e-6; // 2000 Hz
const START = { n: 2.5, e: 17.5 }; // launchpad (estimasi), arena (x=E, y=N)

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87a9c8);
scene.add(buildArena(arena));
const droneMesh = buildDroneMesh();
scene.add(droneMesh);
const cam = new THREE.PerspectiveCamera(90, innerWidth / innerHeight, 0.05, 200); // FOV 90 = visual, TBD
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
});

// ---- input ----
const keys = new Set();
let mode = 0, chase = false, armSw = false, killSw = false, linkLoss = false;
const MODES = ['acro', 'angle', 'horizon'];
let kbThrottle = 1000;
addEventListener('keydown', (e) => {
  if (keys.has(e.code)) return;
  keys.add(e.code);
  if (e.code === 'Space') armSw = !armSw;
  if (e.code === 'KeyK') killSw = !killSw;
  if (e.code === 'KeyL') linkLoss = !linkLoss;
  if (e.code === 'KeyM') mode = (mode + 1) % 3;
  if (e.code === 'KeyC') chase = !chase;
  if (e.code === 'KeyR') reset();
});
addEventListener('keyup', (e) => keys.delete(e.code));

// Pemetaan gamepad TX16S (USB joystick): urutan axis TBD, dipakai asumsi AETR (0 roll, 1 pitch, 2 throttle, 3 yaw).
// Sumbu atas = -1 di Gamepad API, jadi raw = 1500 - 500 * axis.
function readSticks(dt) {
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
    pitch: 1500 + 500 * (k('ArrowUp') - k('ArrowDown')), // atas = maju = pitch raw tinggi
    yaw: 1500 + 500 * (k('KeyD') - k('KeyA')),
    throttle: kbThrottle,
    src: 'keyboard',
  };
}

// ---- simulasi ----
let fc, x, simTime;
function reset() {
  fc = new FlightController(control, DT);
  x = initialState({ p: [START.n, START.e, 0] });
  simTime = 0;
  kbThrottle = 1000;
  armSw = killSw = linkLoss = false;
}
reset();

function groundContact() {
  // Kontak lantai SEDERHANA (bukan fisika; kontak lantai di M2 masih tertunda): tahan di D=0 dan diam, yaw dipertahankan.
  if (x[IDX.p + 2] >= 0 && x[IDX.v + 2] >= 0) {
    x[IDX.p + 2] = 0;
    for (let i = 0; i < 3; i++) { x[IDX.v + i] = 0; x[IDX.w + i] = 0; }
    const [qw, qx, qy, qz] = x.slice(IDX.q, IDX.q + 4);
    const yaw = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
    x[IDX.q] = Math.cos(yaw / 2); x[IDX.q + 1] = 0; x[IDX.q + 2] = 0; x[IDX.q + 3] = Math.sin(yaw / 2);
    return true;
  }
  return false;
}

let last = performance.now(), acc = 0, out = null, sticks = null, onGround = true;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  sticks = readSticks(dt);
  acc += dt;
  let n = 0;
  while (acc >= DT && n < 200) {
    out = fc.step({ ...sticks, arm: armSw, kill: killSw, linkOk: !linkLoss, mode: MODES[mode] }, { q: x.slice(IDX.q, IDX.q + 4), w: x.slice(IDX.w, IDX.w + 3) });
    x = step(x, { throttle: out.throttle }, cfg, DT);
    onGround = groundContact();
    acc -= DT; n++; simTime += DT;
  }
  if (n >= 200) acc = 0;

  const p = nedToThree(x.slice(IDX.p, IDX.p + 3));
  droneMesh.position.set(...p);
  droneMesh.quaternion.set(...quatThree(x.slice(IDX.q, IDX.q + 4)));
  if (chase) {
    const back = new THREE.Vector3(0, 0.6, 1.6).applyQuaternion(droneMesh.quaternion);
    cam.position.set(p[0] + back.x, Math.max(0.2, p[1] + back.y), p[2] + back.z);
    cam.lookAt(...p);
  } else {
    cam.position.set(...p);
    cam.quaternion.copy(droneMesh.quaternion); // FPV: tilt kamera TBD (0)
    cam.translateY(0.03);
  }
  renderer.render(scene, cam);
  const w = x.slice(IDX.w, IDX.w + 3).map((v) => ((v * 180) / Math.PI).toFixed(0));
  document.getElementById('hud').textContent =
    `t ${simTime.toFixed(1)} s   mode ${MODES[mode]}   ${out?.armed ? 'ARMED' : 'disarmed'} (${out?.reason})\n` +
    `alt ${(-x[IDX.p + 2]).toFixed(2)} m   v ${Math.hypot(x[3], x[4], x[5]).toFixed(1)} m/s   gyro ${w.join(' / ')} dps\n` +
    `thr ${sticks.throttle.toFixed(0)}  motor ${out?.motorUs.join(' ')}\n` +
    `SA ${armSw ? 'ON' : 'off'}  SB(kill) ${killSw ? 'ON' : 'off'}  link ${linkLoss ? 'LOST' : 'ok'}  input ${sticks.src}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.__sim = { get x() { return x; }, get out() { return out; }, set arm(v) { armSw = v; }, set thr(v) { kbThrottle = v; } };
