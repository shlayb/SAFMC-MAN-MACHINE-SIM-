// SPDX-License-Identifier: GPL-3.0-only
// Arena 3D, drone, visual payload, dan garis lintasan dari data/arena.json.
// Konversi ke Three hanya lewat src/render/coords.js.
import * as THREE from 'three';
import { arenaToThree, nedToThree } from '../src/render/coords.js';

const WALL_H_VISUAL = 2.0; // tinggi dinding TBD di data; hanya untuk tampilan

export function buildArena(arena, wallHeightM = WALL_H_VISUAL) {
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
    m.position.set(...arenaToThree([(x0 + x1) / 2, (y0 + y1) / 2, 0.007]));
    g.add(m);
  }
  for (const z of arena.zones) {
    const [sx, sy] = z.size_m;
    const col = z.kind === 'pickup' ? 0x48bb78 : 0xf6e05e;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.6 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(...arenaToThree([z.center[0], z.center[1], 0.009])); // di bawah rail mesin penarik (tinggi 8,6 mm ke atas)
    g.add(m);
  }
  const wallMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e0, transparent: true, opacity: 0.55 });
  for (const w of arena.walls) {
    const [x1, y1] = w.p1, [x2, y2] = w.p2;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, wallHeightM, 0.08), wallMat);
    m.position.set(...arenaToThree([(x1 + x2) / 2, (y1 + y2) / 2, wallHeightM / 2]));
    m.rotation.y = Math.atan2(y2 - y1, x2 - x1);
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
  for (const [f, r] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.01, 16), new THREE.MeshBasicMaterial({ color: 0x66aaff, transparent: true, opacity: 0.5 }));
    m.position.set(r * 0.08, 0.03, -f * 0.08);
    d.add(m);
  }
  const cargo = new THREE.Group();
  cargo.name = 'cargo';
  d.add(cargo);
  return d;
}

function makePayloadMesh(type) {
  if (type === 'foam_ball') {
    return new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 12), new THREE.MeshLambertMaterial({ color: 0xf7fafc }));
  }
  if (type === 'cube_beanbag') {
    return new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), new THREE.MeshLambertMaterial({ color: 0xed8936 }));
  }
  const col = type === 'green_beanbag' ? 0x2f855a : 0xe53e3e;
  return new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.12), new THREE.MeshLambertMaterial({ color: col }));
}

export class PayloadVisuals {
  constructor(scene, droneMesh) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.cargoGroup = droneMesh.getObjectByName('cargo');
    this.fieldMeshes = new Map();
    this.droppedMeshes = new Map();
    this.lastCarriedSig = '';
    this.pathLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x00e5ff })
    );
    scene.add(this.pathLine);
  }

  sync(mission, pathXY = null) {
    for (const item of mission.fieldPayloads) {
      if (item.external) continue; // beanbag di mesin penarik digambar winch3d.js
      let mesh = this.fieldMeshes.get(item.id);
      if (!mesh) {
        mesh = makePayloadMesh(item.type);
        const h = item.type === 'foam_ball' ? 0.045 : item.type === 'cube_beanbag' ? 0.03 : 0.025;
        mesh.position.set(...arenaToThree([item.pos[0], item.pos[1], h]));
        this.group.add(mesh);
        this.fieldMeshes.set(item.id, mesh);
      }
      mesh.visible = item.state === 'field';
    }

    const activeIds = new Set();
    for (const pl of mission.dropped) {
      if (pl.external) continue;
      activeIds.add(pl.id);
      let mesh = this.droppedMeshes.get(pl.id);
      if (!mesh) {
        mesh = makePayloadMesh(pl.type);
        this.group.add(mesh);
        this.droppedMeshes.set(pl.id, mesh);
      }
      mesh.position.set(...nedToThree(pl.p));
    }
    for (const [id, mesh] of this.droppedMeshes) {
      if (!activeIds.has(id)) {
        this.group.remove(mesh);
        this.droppedMeshes.delete(id);
      }
    }

    const rigid = mission.carried.filter((c) => !c.external);
    const sig = rigid.map((c) => c.type).join(',');
    if (sig !== this.lastCarriedSig) {
      this.lastCarriedSig = sig;
      while (this.cargoGroup.children.length) this.cargoGroup.remove(this.cargoGroup.children[0]);
      rigid.forEach((c, i) => {
        const m = makePayloadMesh(c.type);
        m.scale.setScalar(0.75);
        m.position.set((i % 2 === 0 ? -0.03 : 0.03), -0.05 - Math.floor(i / 2) * 0.04, 0);
        this.cargoGroup.add(m);
      });
    }

    if (pathXY && pathXY.length >= 2) {
      const pts = pathXY.map(([x, y]) => new THREE.Vector3(...arenaToThree([x, y, 0.9])));
      this.pathLine.geometry.dispose();
      this.pathLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      this.pathLine.visible = true;
    } else {
      this.pathLine.visible = false;
    }
  }

  clear() {
    for (const m of this.fieldMeshes.values()) this.group.remove(m);
    for (const m of this.droppedMeshes.values()) this.group.remove(m);
    this.fieldMeshes.clear();
    this.droppedMeshes.clear();
    this.lastCarriedSig = '';
    while (this.cargoGroup.children.length) this.cargoGroup.remove(this.cargoGroup.children[0]);
  }
}
