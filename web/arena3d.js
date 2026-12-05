// SPDX-License-Identifier: GPL-3.0-only
// Arena 3D dari data/arena.json (koordinat estimasi). Konversi ke Three hanya lewat src/render/coords.js.
import * as THREE from 'three';
import { arenaToThree } from '../src/render/coords.js';

const WALL_H_VISUAL = 2.0; // tinggi dinding TBD di data; hanya untuk tampilan

export function buildArena(arena) {
  const g = new THREE.Group();
  const [W, H] = arena.size_m.value;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshLambertMaterial({ color: 0x3a3f45 }));
  floor.rotation.x = -Math.PI / 2;
  const c = arenaToThree([W / 2, H / 2, 0]);
  floor.position.set(...c);
  g.add(floor);
  const grid = new THREE.GridHelper(Math.max(W, H), Math.max(W, H), 0x555555, 0x444444);
  grid.position.set(...c);
  grid.position.y += 0.005;
  g.add(grid);

  const colors = { pantry: 0x2d6a4f, launchpad: 0x2b6cb0, ice_cream_maker: 0x9f7aea, oven: 0xc05621, serving_counter_region: 0x718096 };
  for (const r of arena.regions) {
    const { x0, y0, x1, y1 } = r.rect;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), new THREE.MeshBasicMaterial({ color: colors[r.id] ?? 0x888888, transparent: true, opacity: 0.35 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(...arenaToThree([(x0 + x1) / 2, (y0 + y1) / 2, 0.01]));
    g.add(m);
  }
  for (const z of arena.zones) {
    const [sx, sy] = z.size_m;
    const col = z.kind === 'pickup' ? 0x48bb78 : 0xf6e05e;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(...arenaToThree([z.center[0], z.center[1], 0.02]));
    g.add(m);
  }
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e0, transparent: true, opacity: 0.55 });
  for (const w of arena.walls) {
    const [x1, y1] = w.p1, [x2, y2] = w.p2;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, WALL_H_VISUAL, 0.08), wallMat);
    m.position.set(...arenaToThree([(x1 + x2) / 2, (y1 + y2) / 2, WALL_H_VISUAL / 2]));
    m.rotation.y = Math.atan2(y2 - y1, x2 - x1); // arena y -> Three -z, jadi sudut positif memutar searah
    g.add(m);
  }
  const rl = arena.red_line;
  const pts = [new THREE.Vector3(...arenaToThree([...rl.p1, 0.03])), new THREE.Vector3(...arenaToThree([...rl.p2, 0.03]))];
  g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xff3030 })));

  g.add(new THREE.AmbientLight(0xffffff, 0.7));
  const sun = new THREE.DirectionalLight(0xffffff, 0.8);
  sun.position.set(5, 15, 5);
  g.add(sun);
  return g;
}

export function buildDroneMesh() {
  const d = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.18), new THREE.MeshLambertMaterial({ color: 0x222222 }));
  d.add(body);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.05), new THREE.MeshBasicMaterial({ color: 0xff8800 }));
  nose.position.set(0, 0.02, -0.11); // depan body (Three -z)
  d.add(nose);
  // lengan dan motor di posisi FRD sintetis (+-0.08, +-0.08) -> Three (r, 0, -f)
  for (const [f, r] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.01, 16), new THREE.MeshBasicMaterial({ color: 0x66aaff, transparent: true, opacity: 0.5 }));
    m.position.set(r * 0.08, 0.03, -f * 0.08);
    d.add(m);
  }
  return d;
}
