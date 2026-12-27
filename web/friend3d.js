// SPDX-License-Identifier: GPL-3.0-only
// Arena teman di sebelah arena sendiri [booklet 3.3.6.8]. Hanya gambar: keadaannya datang dari src/net/snapshot.js.
// Arena sendiri selalu di titik asal, jadi kode kamera dan laser tidak perlu tahu ada arena kedua.
import * as THREE from 'three';
import { arenaToThree, nedToThree, quatThree } from '../src/render/coords.js';
import { arenaToNed } from '../src/world/arena.js';
import { applyView } from '../src/net/snapshot.js';
import { buildArena, buildDroneMesh, PayloadVisuals } from './arena3d.js';
import { WinchVisuals } from './winch3d.js';
import { buildPlainGuard } from './guard3d.js';

/** Jarak antar lapangan dan tinggi jaring: ESTIMASI, booklet hanya menyebut "dipisah jaring". */
const GAP_M = 1, NET_H_M = 4;

/** Jaring di antara kedua lapangan. */
function buildNet(depthM) {
  const pts = [], step = 0.5;
  for (let y = 0; y <= NET_H_M; y += step) pts.push(0, y, 0, 0, y, -depthM);
  for (let z = 0; z <= depthM; z += step) pts.push(0, 0, -z, 0, NET_H_M, -z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaeb6bf, transparent: true, opacity: 0.22, depthWrite: false }));
}

export class FriendArena {
  constructor(scene, arena, winchCfg) {
    this.arena = arena;
    this.scene = scene;
    [this.width, this.depth] = arena.size_m.value;
    this.root = new THREE.Group();
    this.drone = buildDroneMesh();
    this.plain = this.drone.children.filter((o) => o.name !== 'cargo'); // bentuk tanpa mesin penarik
    this.root.add(this.drone);
    this.plainGuard = buildPlainGuard();
    this.drone.add(this.plainGuard.holder);
    this.payloads = new PayloadVisuals(this.root, this.drone);
    this.winch = new WinchVisuals(this.root, this.drone, winchCfg);
    this.winch.loadModels().catch((e) => console.error('Model CAD arena teman gagal dimuat:', e));
    this.net = buildNet(this.depth);
    this.root.add(this.net);
    this.field = null;
    this.mirror = null;
    this.key = '';
  }

  /** side: -1 = di kiri arena sendiri, +1 = di kanan. */
  show(side) {
    this.side = side;
    this.root.position.x = side * (this.width + GAP_M);
    this.net.position.x = side > 0 ? -GAP_M / 2 : this.width + GAP_M / 2;
    this.scene.add(this.root);
  }

  hide() { this.scene.remove(this.root); }

  /** Siapkan awal ronde. makeMission(settings) -> MissionEngine; mirror ini tidak pernah di-step. */
  setup(settings, makeMission) {
    const key = JSON.stringify(settings);
    if (key !== this.key) {
      this.key = key;
      if (this.field) this.root.remove(this.field);
      this.mirror = makeMission(settings);
      this.arena = this.mirror.arena; // arena mengikuti setelan pembuat room
      this.field = buildArena(this.arena, settings.wallHeightM, settings.wallLook === 'solid');
      this.root.add(this.field);
      this.winch.attach(this.mirror.winch);
      for (const o of this.plain) o.visible = !settings.useWinch;
      this.winch.guard.visible = settings.droneId === 'guard';
      this.plainGuard.guard.visible = settings.droneId === 'guard' && !settings.useWinch;
      this.payloads.cargoGroup.position.y = settings.useWinch ? -0.08 : 0;
    } else this.mirror.reset();
    this.payloads.clear();
    this.sync({ p: arenaToNed([...this.arena.launchpad_start.pos, this.mirror.floorZM]), q: [1, 0, 0, 0], armed: false, activeDrone: 0, items: [], turned: null, hooks: null }, 0);
  }

  /** view: hasil RemoteView.sample. */
  sync(view, dt) {
    applyView(view, this.mirror);
    this.drone.position.set(...nedToThree(view.p));
    this.drone.quaternion.set(...quatThree(view.q));
    if (this.mirror.winch) this.winch.sync(this.mirror.winch, view.armed, dt, false);
    this.payloads.sync(this.mirror);
  }

  /** Posisi drone teman di dunia Three, untuk kamera. */
  get at() { const p = this.drone.position; return [p.x + this.root.position.x, p.y, p.z]; }
  /** Tengah kedua lapangan, untuk kamera atas. */
  get middle() { return arenaToThree([this.width / 2 + (this.side * (this.width + GAP_M)) / 2, this.depth / 2, 0]); }
}
