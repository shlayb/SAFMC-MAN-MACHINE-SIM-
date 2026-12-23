// SPDX-License-Identifier: GPL-3.0-only
// Tampilan 3D mesin penarik beanbag dan unit terbang. Bentuk dari ARENA V3 (web/models/*.json, mm, Z ke atas);
// posisi dibaca dari WinchSystem sehingga gambar dan fisika memakai angka yang sama.
import * as THREE from 'three';
import { arenaToThree, zUpQuatThree } from '../src/render/coords.js';
import { mulMM } from '../src/world/zup.js';

const RAD = Math.PI / 180;
const Z1 = new THREE.Vector3(0, 0, 1);
const mat = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, ...extra });
const C = {
  house: mat(0x8f98a3), rail: mat(0x6f757d), sledA: mat(0x2a72bf), sledB: mat(0xf2561a), spoolA: mat(0x2a72bf), spoolB: mat(0xf2561a),
  metal: mat(0xb4b9bf), dark: mat(0x3a3d42), string: mat(0xe9dfc0), bagA: mat(0x3f9a4e), bagB: mat(0xc4373a), carrier: mat(0xf1ede1),
  servo: mat(0x30343a), hook: mat(0x9a6fd0), lip: mat(0xe2b23a), prop: mat(0x17181a),
};
const PART = {
  frame: mat(0x454a51), metal: C.metal, screw: mat(0x24272b), mount: mat(0x8b9097), elec: C.dark, pcb: mat(0x1f3f6e), rubber: mat(0xe0559b),
  xt60: mat(0xe3b62f), wire: mat(0xc22f2f), wire2: mat(0x1b1c1f), batt: mat(0xdcdad0), leg: mat(0xc9ccd1), guard: mat(0x2f8a57), bal: mat(0x1b1c1f),
};

/** Muka CAD (poligon dengan lubang, atau segitiga t) -> geometri tanpa indeks. k = garis saja, dilewati. */
function facesToGeometry(faces) {
  const pos = [];
  const n = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3(), t = new THREE.Vector3();
  for (const F of faces) {
    if (F.t) { for (const v of F.t) pos.push(v); continue; }
    if (F.k) continue;
    const loops = (F.l ?? F).map((a) => {
      const o = [];
      for (let i = 0; i < a.length; i += 3) o.push(new THREE.Vector3(a[i], a[i + 1], a[i + 2]));
      return o;
    });
    let flat;
    if (F.u) {
      flat = F.u.map((a) => { const o = []; for (let i = 0; i < a.length; i += 2) o.push(new THREE.Vector2(a[i], a[i + 1])); return o; });
    } else {
      n.set(0, 0, 0);
      loops[0].forEach((q, i) => n.add(t.crossVectors(q, loops[0][(i + 1) % loops[0].length])));
      n.normalize();
      u.crossVectors(Math.abs(n.z) < 0.9 ? Z1 : new THREE.Vector3(1, 0, 0), n).normalize();
      w.crossVectors(n, u);
      flat = loops.map((l) => l.map((q) => new THREE.Vector2(q.dot(u), q.dot(w))));
    }
    const all = loops.flat();
    for (const tri of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) for (const i of tri) pos.push(all[i].x, all[i].y, all[i].z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const box = (sx, sy, sz, x, y, z, m) => {
  const o = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m);
  o.position.set(x, y, z);
  return o;
};
const cyl = (r, h, z, m, seg = 24) => {
  const g = new THREE.CylinderGeometry(r, r, h, seg);
  g.rotateX(Math.PI / 2);
  const o = new THREE.Mesh(g, m);
  o.position.z = z + h / 2;
  return o;
};
const unitRod = new THREE.CylinderGeometry(1, 1, 1, 6);
unitRod.rotateX(Math.PI / 2);
unitRod.translate(0, 0, 0.5);
const dir = new THREE.Vector3();
function placeRod(o, a, b, r) {
  dir.subVectors(b, a);
  const L = dir.length();
  o.position.copy(a);
  o.quaternion.setFromUnitVectors(Z1, dir.divideScalar(L));
  o.scale.set(r, r, L);
}

/** Carrier + beanbag pada koordinat slider kelompok CCW; kelompok CW memakai cerminannya. */
function buildCarrier(cfg) {
  const g = new THREE.Group();
  const [x0, x1, y0, y1, , z1] = cfg.carrier.box_mm.value, o = cfg.carrier.loop_mm.value;
  const bag = box(120, 24.5, 60, 75, (y0 + y1) / 2, 31.2, C.bagA);
  bag.name = 'bag';
  g.add(bag);
  // rangka keranjang: alas, dinding ujung, dan strip samping
  g.add(box(x1 - x0, y1 - y0, 1.2, (x0 + x1) / 2, (y0 + y1) / 2, 0.6, C.carrier));
  for (const x of [x0, x1]) g.add(box(1.5, y1 - y0, z1, x, (y0 + y1) / 2, z1 / 2, C.carrier));
  for (const y of [y0, y1]) for (const z of [6, z1 - 3]) g.add(box(x1 - x0, 1.2, 5, (x0 + x1) / 2, y, z, C.carrier));
  // pengait oval mendatar dan penopangnya
  const ring = new THREE.Shape();
  ring.absellipse(o.x, o.y, o.a + o.wall, o.b + o.wall, 0, 2 * Math.PI, false, 0);
  const hole = new THREE.Path();
  hole.absellipse(o.x, o.y, o.a, o.b, 0, 2 * Math.PI, true, 0);
  ring.holes.push(hole);
  const rg = new THREE.ExtrudeGeometry(ring, { depth: o.h, bevelEnabled: false, curveSegments: 24 });
  rg.translate(0, 0, o.z - o.h / 2);
  g.add(new THREE.Mesh(rg, C.carrier));
  const rib = new THREE.Mesh(unitRod, C.carrier);
  placeRod(rib, new THREE.Vector3(44, o.y, z1), new THREE.Vector3(o.x + o.a + 1, o.y, o.z), 1.8);
  g.add(rib);
  return g;
}

export class WinchVisuals {
  /** cfg: data/winch.json. droneMesh: Group pada sumbu badan Three; model unit dipasang sebagai anaknya. */
  constructor(scene, droneMesh, cfg) {
    this.cfg = cfg;
    this.machine = new THREE.Group(); // sumbu mesin (mm, Z atas)
    this.machine.scale.setScalar(0.001);
    scene.add(this.machine);
    this.bags = new THREE.Group();
    scene.add(this.bags);
    this.unit = new THREE.Group(); // sumbu CAD unit (mm, Z atas), origin = origin unit
    this.unit.scale.setScalar(0.001);
    // CAD (Z atas, hidung pada cadForward) -> badan Three (hidung -z, atas +y)
    const toNose = 90 - cfg.flying_unit.cad_forward_deg.value;
    const c = Math.cos(toNose * RAD), s = Math.sin(toNose * RAD);
    this.unit.quaternion.set(...zUpQuatThree([c, -s, 0, s, c, 0, 0, 0, 1]));
    droneMesh.add(this.unit);
    this.sleds = [];
    this.items = [];
    this.hooks = [];
    this.props = [];
    this.buildMachine();
    this.buildUnit();
  }

  buildMachine() {
    const m = this.machine, core = this.cfg.machine.spool_core_mm.value;
    this.spools = {};
    for (const [g, z, mt] of [[-1, 10, C.spoolB], [1, 26, C.spoolA]]) {
      const q = new THREE.Group();
      q.add(cyl(core / 2, 15.5, z, mt));
      for (let i = 0; i < 7; i++) q.add(cyl(20.5, 0.8, z + i * 1.8, mt, 36));
      q.add(cyl(22.5, 3.5, z + 12, mt, 36), box(18, 3, 0.6, 12, 0, z + 15.8, C.string));
      m.add(q);
      this.spools[g] = q;
    }
    m.add(cyl(35, 5.5, 42, C.metal, 6), cyl(12.4, 23, 47.5, C.metal), cyl(12.2, 31, 70.5, C.dark), cyl(4, 40, 6, C.metal));
    for (let i = 0; i < 6; i++) {
      const q = new THREE.Group();
      q.rotation.z = i * 60 * RAD;
      q.add(box(5, 12, 34, 31, 0, 25, C.metal));
      m.add(q);
    }
    for (const g of [1, -1]) {
      for (let j = 0; j < 6; j++) {
        const q = new THREE.Group(), k = (60 * j + 15 * g) * RAD;
        q.rotation.z = k;
        const rail = new THREE.Mesh(unitRod, C.rail);
        placeRod(rail, new THREE.Vector3(90, -13.4 * g, 12.5), new THREE.Vector3(820, -13.4 * g, 12.5), 3.9);
        q.add(rail, box(25, 25, 25, 817, -13.4 * g, 12.5, C.rail));
        const sled = new THREE.Group();
        sled.scale.y = -g;
        q.add(sled);
        const rope = new THREE.Mesh(unitRod, C.string);
        m.add(q, rope);
        this.sleds.push({ g, j, k, sled, rope });
      }
    }
    // 12 beanbag dalam carrier; geometri dibagi, hanya warna yang beda
    const proto = buildCarrier(this.cfg), com = this.cfg.carrier.com_mm.value;
    for (const { g } of this.sleds) {
      const o = new THREE.Group(), i = proto.clone(), s = -g;
      i.getObjectByName('bag').material = g > 0 ? C.bagA : C.bagB;
      i.scale.set(0.001, 0.001 * s, 0.001);
      i.position.set(-com[0] / 1000, (-com[1] * s) / 1000, -com[2] / 1000);
      o.add(i);
      this.bags.add(o);
      this.items.push(o);
    }
  }

  buildUnit() {
    // motor dan baling-baling: bentuk pengganti (tidak ada di file arena)
    for (const x of [1, -1]) {
      for (const y of [1, -1]) {
        const g = new THREE.Group(), b = new THREE.Group();
        g.position.set(92 * x, 77 * y, 2);
        g.add(cyl(14, 17, 0, C.metal), cyl(4, 24, 0, C.dark));
        for (let i = 0; i < 3; i++) {
          const l = new THREE.Group();
          l.rotation.z = (i * 2 * Math.PI) / 3;
          const blade = box(58, 11, 1.2, 34, 0, 0, C.prop);
          blade.rotation.x = 0.3;
          l.add(blade);
          b.add(l);
        }
        b.position.z = 21;
        g.add(b);
        this.unit.add(g);
        this.props.push({ b, s: x * y });
      }
    }
  }

  /** Muat bentuk CAD; simulasi tetap jalan bila gagal (hanya bentuk pengganti yang tampil). */
  async loadModels(base = './models/') {
    const get = (f) => fetch(base + f).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.json(); });
    const [a, r] = await Promise.all([get('arena-v3.json'), get('rakit-v3.json')]);
    const origin = this.cfg.flying_unit.parked_height_mm.value;
    this.machine.add(new THREE.Mesh(facesToGeometry(a.base), C.house), new THREE.Mesh(facesToGeometry(a.top), C.house));
    const sg = facesToGeometry(a.sled);
    for (const q of this.sleds) q.sled.add(new THREE.Mesh(sg, q.g > 0 ? C.sledA : C.sledB));

    const cone = new THREE.Mesh(facesToGeometry(a.cor), C.house);
    cone.position.z = -origin;
    this.unit.add(cone);
    const servoG = facesToGeometry(r.servo), hookG = facesToGeometry(r.hook);
    const [ax, az] = this.cfg.hook.axis_mm.value;
    for (let i = 0; i < 6; i++) {
      const t = (this.cfg.hook.first_azimuth_deg.value + 60 * i) * RAD, c = Math.cos(t), s = Math.sin(t);
      const q = new THREE.Group(), h = new THREE.Group();
      q.matrixAutoUpdate = false;
      q.matrix.set(0, -s, c, ax * c, 0, c, s, ax * s, -1, 0, 0, az - origin, 0, 0, 0, 1);
      h.add(new THREE.Mesh(hookG, C.hook), box(6.8, 7.6, 2.4, -12.6, 0, 11.6, C.lip));
      q.add(new THREE.Mesh(servoG, C.servo), h);
      this.unit.add(q);
      this.hooks.push(h);
    }
    const body = new THREE.Group();
    body.position.z = 136 - origin;
    for (const [name, faces] of Object.entries(r.drone)) {
      const g = facesToGeometry(faces), m = PART[name] ?? PART.mount;
      const put = (fn) => { const o = new THREE.Mesh(g, m); fn?.(o); body.add(o); };
      if (name === 'guard') { for (const x of [1, -1]) for (const y of [1, -1]) put((o) => o.scale.set(x, y, 1)); }
      else if (name === 'leg') { for (let i = 0; i < 4; i++) put((o) => { o.rotation.z = (i * Math.PI) / 2; }); }
      else put();
    }
    this.unit.add(body);
  }

  /** Samakan gambar dengan keadaan WinchSystem. armed: putar baling-baling. */
  sync(w, armed, dt) {
    const yaw = w.frame.yawDeg * RAD, c = Math.cos(yaw), s = Math.sin(yaw), Rm = [c, -s, 0, s, c, 0, 0, 0, 1];
    const [cx, cy] = w.frame.center;
    this.machine.position.set(...arenaToThree([cx, cy, 0]));
    this.machine.quaternion.set(...zUpQuatThree(Rm));
    this.spools[1].rotation.z = -w.spoolAngle[1];
    this.spools[-1].rotation.z = w.spoolAngle[-1];
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (const q of this.sleds) {
      const r = w.r0 - w.pulled[q.g], y = -5 * q.g, z = q.g > 0 ? 13 : 12;
      q.sled.position.x = r;
      const ck = Math.cos(q.k), sk = Math.sin(q.k), t = q.j * 60 * RAD;
      placeRod(q.rope, a.set(22 * Math.cos(t), 22 * Math.sin(t), z + (q.g > 0 ? 18 : 4)), b.set(r * ck - y * sk, r * sk + y * ck, z), 0.6);
    }
    w.rig.bodies.forEach((body, i) => {
      const o = this.items[i], [n, e, d] = w.frame.posToNed(body.p);
      o.position.set(...arenaToThree([e, n, -d]));
      o.quaternion.set(...zUpQuatThree(mulMM(Rm, body.R)));
    });
    this.hooks.forEach((h, i) => { h.rotation.z = w.rig.hooks[i].b * RAD; });
    if (armed) for (const p of this.props) p.b.rotation.z += p.s * dt * 55;
  }
}
