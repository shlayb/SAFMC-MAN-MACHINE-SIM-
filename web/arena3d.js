// SPDX-License-Identifier: GPL-3.0-only
// Arena 3D, drone, visual payload, dan garis lintasan dari data/arena.json.
// Konversi ke Three hanya lewat src/render/coords.js.
import * as THREE from 'three';
import { arenaToThree, nedToThree } from '../src/render/coords.js';

const WALL_H_VISUAL = 2.0; // tinggi dinding TBD di data; hanya untuk tampilan

/** Warna dari style.css, sehingga arena ikut tema terang/gelap. */
function cssColor(name) {
  const el = document.createElement('i');
  el.style.color = `var(${name})`;
  document.body.append(el);
  const c = new THREE.Color().setStyle(getComputedStyle(el).color);
  el.remove();
  return c;
}

/** solid: tembok padat; false = tembus pandang. */
export function buildArena(arena, wallHeightM = WALL_H_VISUAL, solid = true) {
  const g = new THREE.Group();
  const [W, H] = arena.size_m.value, c = arenaToThree([W / 2, H / 2, 0]);
  const col = Object.fromEntries(['floor', 'grid', 'wall', 'zone', 'a', 'b', 'red', 'line'].map((k) => [k, cssColor(`--${k}`)]));
  const flat = (w, h, x, y, z, m) => {
    const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    o.rotation.x = -Math.PI / 2;
    o.position.set(...arenaToThree([x, y, z]));
    o.receiveShadow = true;
    g.add(o);
    return o;
  };
  flat(W, H, W / 2, H / 2, 0, new THREE.MeshLambertMaterial({ color: col.floor }));
  const grid = new THREE.GridHelper(Math.max(W, H), Math.max(W, H), col.grid, col.grid);
  grid.position.set(c[0], 0.001, c[2]);
  g.add(grid);

  // wilayah hanya diberi garis tepi; zona ambil biru, zona antar oranye
  for (const r of arena.regions) {
    const { x0, y0, x1, y1 } = r.rect;
    const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => new THREE.Vector3(...arenaToThree([x, y, 0.004])));
    g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col.zone })));
  }
  const tint = col.floor.getHSL({}).l > 0.4 ? { pickup: 0.2, drop: 0.42 } : { pickup: 0.09, drop: 0.2 }; // tema gelap cukup warna tipis
  for (const z of arena.zones) {
    const [sx, sy] = z.size_m, k = z.kind === 'pickup' ? col.b : col.a;
    flat(sx - 0.03, sy - 0.03, z.center[0], z.center[1], 0.003, new THREE.MeshLambertMaterial({ color: col.floor.clone().lerp(k, tint[z.kind]) })); // tipis, di bawah rail dan slider
  }
  const wallMat = new THREE.MeshLambertMaterial(solid ? { color: col.wall } : { color: col.wall, transparent: true, opacity: 0.32, depthWrite: false });
  const edgeMat = new THREE.LineBasicMaterial({ color: col.wall });
  for (const w of arena.walls) {
    const [x1, y1] = w.p1, [x2, y2] = w.p2;
    const geo = new THREE.BoxGeometry(Math.hypot(x2 - x1, y2 - y1), wallHeightM, 0.08);
    const m = new THREE.Mesh(geo, wallMat);
    m.position.set(...arenaToThree([(x1 + x2) / 2, (y1 + y2) / 2, wallHeightM / 2]));
    m.rotation.y = Math.atan2(y2 - y1, x2 - x1);
    m.receiveShadow = solid;
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
    g.add(m);
  }
  const rl = arena.red_line, L = Math.hypot(rl.p2[0] - rl.p1[0], rl.p2[1] - rl.p1[1]);
  flat(L, 0.05, (rl.p1[0] + rl.p2[0]) / 2, (rl.p1[1] + rl.p2[1]) / 2, 0.005, new THREE.MeshBasicMaterial({ color: col.red }));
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
      new THREE.LineBasicMaterial({ color: 0xd94300 })
    );
    scene.add(this.pathLine);
  }

  sync(mission, pathXY = null) {
    for (const item of mission.fieldPayloads) {
      if (item.external) continue; // payload di mesin penarik digambar winch3d.js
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
