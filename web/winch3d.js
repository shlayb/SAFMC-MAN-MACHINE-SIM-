// SPDX-License-Identifier: GPL-3.0-only
// Tampilan 3D tiga mesin penarik (pantry, ice cream maker, oven) dan unit terbang. Bentuk dari Fusion ARENA V3, Arena Ice Cream, dan Arena Brownies, lengkap dengan mur dan baut (web/models/*.json, Z ke atas);
// posisi dibaca dari WinchSystem sehingga gambar dan fisika memakai angka yang sama.
import * as THREE from 'three';
import { buildGuard } from './guard3d.js';
import { arenaToThree, zUpQuatThree } from '../src/render/coords.js';
import { mulMM } from '../src/world/zup.js';

const RAD = Math.PI / 180;
const Z1 = new THREE.Vector3(0, 0, 1);
const mat = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, ...extra });
const C = {
  house: mat(0x8f98a3), rail: mat(0x6f757d), sledA: mat(0x2a72bf), sledB: mat(0xf2561a), spoolA: mat(0x2a72bf), spoolB: mat(0xf2561a),
  metal: mat(0xb4b9bf), dark: mat(0x3a3d42), string: mat(0xe9dfc0), bagA: mat(0x3f9a4e), bagB: mat(0xc4373a), carrier: mat(0xf1ede1),
  sledC: mat(0x0f8b8d), spoolC: mat(0xd69e2e), spoolD: mat(0x0f8b8d), shoe: mat(0xe2b23a), ball: mat(0xf7fafc), cube: mat(0xed8936),
  copper: mat(0xb8622e), can: mat(0x26282b), propeller: mat(0xf1f1ef),
  servo: mat(0x30343a), hook: mat(0x9a6fd0), lip: mat(0xe2b23a),
};
const PART = {
  frame: mat(0x454a51), metal: C.metal, screw: mat(0x24272b), mount: mat(0x8b9097), elec: C.dark, pcb: mat(0x1f3f6e), rubber: mat(0xe0559b),
  xt60: mat(0xe3b62f), wire: mat(0xc22f2f), wire2: mat(0x1b1c1f), batt: mat(0xdcdad0), xmount: mat(0xc9ccd1), guard: mat(0x2f8a57), bal: mat(0x1b1c1f),
};

// Arena teman memakai model yang sama: berkas dan geometri cukup dibuat sekali.
const files = new Map(), geometries = new WeakMap();
const loadJson = (url) => {
  if (!files.has(url)) files.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); }));
  return files.get(url);
};
const once = (make) => (src, ...rest) => {
  if (!geometries.has(src)) geometries.set(src, make(src, ...rest));
  return geometries.get(src);
};

/** Muka CAD (poligon dengan lubang, atau segitiga t) -> geometri tanpa indeks. k = garis saja, dilewati. */
const facesToGeometry = once((faces) => {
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
});

/** Bagian motor-prop.json (0,01 mm, berindeks) -> geometri. halus: normal dirata-rata, untuk bilah prop. */
const partGeometry = once(({ p, i }, smooth = false) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.map((v) => v / 100), 3));
  g.setIndex(i);
  const o = smooth ? g : g.toNonIndexed();
  o.computeVertexNormals();
  return o;
});
/** Bagian mesin-*.json dan unit-v3.json (0,1 mm, berindeks) -> geometri bersisi datar. */
const cadGeometry = once(({ p, i }) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.map((v) => v / 10), 3));
  g.setIndex(i);
  const o = g.toNonIndexed();
  o.computeVertexNormals();
  return o;
});
const colors = new Map();
/** Mesh satu grup CAD. named: pengganti warna bernama ('kelompok', 'hook'). */
const cadMeshes = (parts, named = {}) => (parts ?? []).map((q) => {
  if (!named[q.color] && !colors.has(q.color)) colors.set(q.color, mat(q.color));
  return new THREE.Mesh(cadGeometry(q), named[q.color] ?? colors.get(q.color));
});
const CAD_FILES = { pantry: 'mesin-pantry.json', ice_cream_maker: 'mesin-es-krim.json', oven: 'mesin-oven.json' };
const UNIT_Z = 156; // muka bawah lengan drone di atas lantai saat parkir (mm), Fusion ARENA V3
// Dudukan motor pada frame drone (mm): poros di (+-92, +-77), muka atas lengan z = 6, pola baut miring 5 derajat
const MOTOR = { x: 92, y: 77, armTop: 6, foot: 6.02, propSeat: 12.2, propR: 65.1 };

// Modul laser 6 x 10,5 mm di tengah X mount, menghadap ke bawah lewat rongga corong. z terhadap origin unit (mm).
const LASER = { top: -16, len: 10.5, r: 3, rangeM: 12 };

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

/** Pengait oval mendatar dengan pusat (x, y). */
function buildLoop(o, x, y) {
  const ring = new THREE.Shape();
  ring.absellipse(x, y, o.a + o.wall, o.b + o.wall, 0, 2 * Math.PI, false, 0);
  const hole = new THREE.Path();
  hole.absellipse(x, y, o.a, o.b, 0, 2 * Math.PI, true, 0);
  ring.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(ring, { depth: o.h, bevelEnabled: false, curveSegments: 24 });
  g.translate(0, 0, o.z - o.h / 2);
  return new THREE.Mesh(g, C.carrier);
}
const rod = (a, b, r, m) => {
  const o = new THREE.Mesh(unitRod, m);
  placeRod(o, new THREE.Vector3(...a), new THREE.Vector3(...b), r);
  return o;
};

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
  g.add(buildLoop(o, o.x, o.y), rod([44, o.y, z1], [o.x + o.a + 1, o.y, o.z], 1.8, C.carrier));
  return g;
}

/** Carrier bola/kubus pada sumbu carrier: x radial sepanjang hook, origin di poros mesin. */
function buildStationCarrier(cfg, st) {
  const g = new THREE.Group(), c = st.carrier, o = cfg.carrier.loop_mm.value, [lx, ly] = cfg.carrier_loop.center_mm.value;
  const [cx, cy, cz] = c.payload_center_mm.value, h = c.size_mm.value / 2, t = c.tray_mm.value;
  const tip = [lx + o.a + 1, ly, o.z];
  if (c.shape.value === 'ball') {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(45, 28, 20), C.ball);
    ball.position.set(cx, cy, cz);
    // alas persegi, dua gelang pemegang, dan rusuk ke pengait
    const eq = new THREE.Mesh(new THREE.TorusGeometry(h, 1.4, 6, 40), C.carrier);
    eq.position.set(cx, cy, cz);
    const up = new THREE.Mesh(new THREE.TorusGeometry(h, 1.4, 6, 40), C.carrier);
    up.position.set(cx, cy, cz);
    up.rotation.x = Math.PI / 2;
    g.add(ball, eq, up, box(t, t, 1.5, cx, cy, 0.75, C.carrier), rod([cx - h * 0.62, cy, cz + h * 0.78], tip, 1.8, C.carrier));
  } else {
    g.add(box(60, 60, 60, cx, cy, cz, C.cube), box(t, t, 1.5, cx, cy, 0.75, C.carrier));
    for (const y of [-h, h]) for (const z of [8, 2 * h - 4]) g.add(box(2 * h, 1.2, 5, cx, cy + y, z, C.carrier));
    for (const x of [-h, h]) for (const z of [8, 2 * h - 4]) g.add(box(1.2, 2 * h, 5, cx + x, cy, z, C.carrier));
    for (const x of [-h, h]) for (const y of [-h, h]) g.add(box(3, 3, 2 * h, cx + x, cy + y, h, C.carrier));
    g.add(rod([cx - h, cy - 12, 2 * h], tip, 1.6, C.carrier), rod([cx - h, cy + 12, 2 * h], tip, 1.6, C.carrier));
  }
  g.add(buildLoop(o, lx, ly));
  return g;
}

/** Satu mesin: BASE, TOP BASE, spool, rail, slider, tali, dan carrier. */
class MachineVisual {
  /** cad: grup dari mesin-*.json, atau null selama belum dimuat (bentuk pengganti). */
  constructor(st, cfg, scene, cad = null) {
    this.st = st;
    this.cfg = cfg;
    this.group = new THREE.Group(); // sumbu mesin (mm, Z atas)
    this.group.scale.setScalar(0.001);
    this.bags = new THREE.Group();
    scene.add(this.group, this.bags);
    this.rails = [];
    this.items = [];
    this.spools = {};
    this.pantry = st.id === 'pantry';
    this.hub = []; // bagian di pusat yang bisa kena laser
    this.railMeshes = [];
    const m = this.group;
    if (cad) { this.buildCad(cad); return; }
    const rimOf = (b) => Math.max(20.5, b.woundMm + 0.8);
    const layout = this.pantry ? [[-1, 10, C.spoolB], [1, 26, C.spoolA]] : [[1, 26, st.id === 'oven' ? C.spoolC : C.spoolD]];
    for (const [g, z, mt] of layout) {
      const q = new THREE.Group(), rings = st.rig.bodies.filter((b) => b.g === g);
      rings.forEach((b, i) => q.add(cyl(b.coreMm / 2, 1.8, z + i * 1.8, mt, 36), cyl(rimOf(b), 0.8, z + i * 1.8, mt, 40)));
      q.add(cyl(22.5, 4.7, z + 10.8, mt, 36), box(18, 3, 0.6, 12, 0, z + 15.8, C.string));
      m.add(q);
      this.spools[g] = q;
    }
    const plate = cyl(35, 5.5, 42, C.metal, 6), motor = cyl(12.2, 31, 70.5, C.dark);
    this.hub.push(plate, motor);
    m.add(plate, cyl(12.4, 23, 47.5, C.metal), motor, cyl(4, 40, 6, C.metal));
    for (let i = 0; i < 6; i++) {
      const q = new THREE.Group();
      q.rotation.z = i * 60 * RAD;
      q.add(box(5, 12, 34, 31, 0, 25, C.metal));
      m.add(q);
    }
    const proto = this.pantry ? buildCarrier(cfg) : buildStationCarrier(cfg, st.station);
    st.rig.bodies.forEach((b, i) => {
      if (this.pantry) this.addPantryRail(b, i % 6);
      else this.addStationRail(b, st.station.rail_offset_mm.value);
      // carrier: geometri dibagi, origin dipindah ke titik berat benda
      const o = new THREE.Group(), c = proto.clone();
      if (this.pantry) {
        const s = -b.g, r1 = cfg.machine.slider_end_mm.value;
        c.getObjectByName('bag').material = b.g > 0 ? C.bagA : C.bagB;
        c.scale.set(0.001, 0.001 * s, 0.001);
        c.position.set((r1 - b.com[0]) / 1000, -b.com[1] / 1000, -b.com[2] / 1000);
      } else {
        c.scale.setScalar(0.001);
        c.position.set(-b.com[0] / 1000, -b.com[1] / 1000, -b.com[2] / 1000);
      }
      o.add(c);
      this.bags.add(o);
      this.items.push(o);
    });
  }

  /** Mesin dari CAD: bagian diam, spool yang berputar, slider di rail, dan carrier yang bisa terbang. */
  buildCad(cad) {
    const { st, group: m } = this, first = this.pantry ? { 1: 'spool', '-1': 'spool-merah' } : { 1: 'spool' };
    this.hub.push(...cadMeshes(cad.pusat));
    this.levers = [cadMeshes(cad['tuas-bebas']), cadMeshes(cad['tuas-tekan'])];
    m.add(...this.hub, ...cadMeshes(cad.diam), ...this.levers.flat());
    for (const [g, name] of Object.entries(first)) {
      this.spools[g] = new THREE.Group();
      this.spools[g].add(...cadMeshes(cad[name]));
      m.add(this.spools[g]);
    }
    const proto = this.pantry ? buildCarrier(this.cfg) : null;
    st.rig.bodies.forEach((b, i) => {
      const q = new THREE.Group(), sled = new THREE.Group(), k = b.dirDeg * RAD, o = new THREE.Group();
      q.rotation.z = k;
      q.add(sled);
      m.add(q);
      let c, tie, side;
      if (this.pantry) {
        const r1 = this.cfg.machine.slider_end_mm.value, z = b.g > 0 ? 13 : 12;
        sled.add(...cadMeshes(cad.slider, { kelompok: b.g > 0 ? C.sledA : C.sledB }));
        sled.scale.y = side = -b.g;
        sled.position.x = r1;
        tie = [r1, -5 * b.g, z];
        c = proto.clone();
        c.getObjectByName('bag').material = b.g > 0 ? C.bagA : C.bagB;
        c.scale.set(0.001, 0.001 * side, 0.001);
        c.position.set((r1 - b.com[0]) / 1000, -b.com[1] / 1000, -b.com[2] / 1000);
        side *= 13.4;
      } else {
        sled.add(...cadMeshes(cad[`slider-${b.variant}`]));
        tie = b.ropeTieMm;
        side = 42 * Math.sign(tie[1]);
        c = new THREE.Group();
        c.add(...cadMeshes(cad[`carrier-${b.variant}`]));
        c.scale.setScalar(0.001);
        c.position.set(-b.com[0] / 1000, -b.com[1] / 1000, -b.com[2] / 1000);
      }
      // rail sudah ada di bagian diam; batang tak terlihat ini hanya sasaran laser
      const rail = rod([90, side, 12.5], [b.travelMm + 230, side, 12.5], 3.9, C.rail);
      rail.visible = false;
      this.railMeshes.push(rail);
      q.add(rail);
      const t = (this.pantry ? (i % 6) * 60 * RAD : Math.atan2(tie[1], tie[0]) + k), z0 = this.pantry ? (b.g > 0 ? 31 : 16) : 31, x0 = sled.position.x;
      const e = this.addRope(b, new THREE.Vector3(21 * Math.cos(t), 21 * Math.sin(t), z0),
        (left) => [(tie[0] + left) * Math.cos(k) - tie[1] * Math.sin(k), (tie[0] + left) * Math.sin(k) + tie[1] * Math.cos(k), tie[2]]);
      e.sled = sled;
      e.move = (left) => { sled.position.x = x0 + left; };
      o.add(c);
      this.bags.add(o);
      this.items.push(o);
    });
  }

  addRope(b, from, start) {
    const rope = new THREE.Mesh(unitRod, C.string);
    this.group.add(rope);
    this.rails.push({ b, sled: null, rope, from, start });
    return this.rails.at(-1);
  }

  addPantryRail(b, j) {
    const q = new THREE.Group(), g = b.g, k = b.k * RAD, r1 = b.com[0] - 72;
    q.rotation.z = k;
    const rail = rod([90, -13.4 * g, 12.5], [820, -13.4 * g, 12.5], 3.9, C.rail);
    this.railMeshes.push(rail);
    q.add(rail, box(25, 25, 25, 817, -13.4 * g, 12.5, C.rail));
    const sled = new THREE.Group();
    sled.scale.y = -g;
    q.add(sled);
    this.group.add(q);
    const t = j * 60 * RAD, z = g > 0 ? 13 : 12, y = -5 * g;
    const e = this.addRope(b, new THREE.Vector3(22 * Math.cos(t), 22 * Math.sin(t), z + (g > 0 ? 18 : 4)),
      (left) => { const r = r1 + left; return [r * Math.cos(k) - y * Math.sin(k), r * Math.sin(k) + y * Math.cos(k), z]; });
    e.sled = sled;
    e.move = (left) => { sled.position.x = r1 + left; };
  }

  /** Rail lurus searah gerak payload, digeser ke samping; sepatu menyambungkannya ke lubang rail BASE terdekat. */
  addStationRail(b, offset) {
    const hub = this.st.station.carrier.payload_center_mm.value[0], d = b.dirDeg * RAD, h = b.yawDeg * RAD, s = b.railSide;
    const ux = Math.cos(d), uy = Math.sin(d), nx = -uy * s, ny = ux * s; // arah rail dan arah samping
    const ex = hub * Math.cos(h) + nx * offset, ey = hub * Math.sin(h) + ny * offset;
    const P = (t, z = 12.5) => [ex + ux * t, ey + uy * t, z];
    // lubang rail BASE: +-6,5 derajat dari tiap lengan (kelipatan 60), jari-jari 91 mm
    let foot = null, best = Infinity;
    for (let i = 0; i < 6; i++) for (const q of [-6.5, 6.5]) {
      const a = (60 * i + q) * RAD, p = [91 * Math.cos(a), 91 * Math.sin(a)];
      const t = Math.max(-95, (p[0] - ex) * ux + (p[1] - ey) * uy), c = P(t), D = Math.hypot(c[0] - p[0], c[1] - p[1]);
      if (D < best) { best = D; foot = { p, c, t }; }
    }
    const rail = rod(foot.c, P(b.travelMm + 62), 3.9, C.rail);
    this.railMeshes.push(rail);
    this.group.add(rail, rod([...foot.p, 12.5], foot.c, 7, C.shoe));
    const post = new THREE.Group(), [px, py] = P(b.travelMm + 58);
    post.position.set(px, py, 0);
    post.rotation.z = d;
    post.add(box(25, 25, 25, 0, 0, 12.5, C.rail));
    this.group.add(post);
    // slider: klip rail + dudukan carrier
    const sled = new THREE.Group(), clip = new THREE.Group(), tray = this.st.station.carrier.tray_mm.value;
    clip.rotation.z = d;
    clip.position.set(nx * offset, ny * offset, 0);
    clip.add(box(90, 13.2, 6, 0, 0, 16, C.sledC), box(90, 3, 16, 0, -5.2 * s, 9, C.sledC), box(90, 3, 12, 0, 5.2 * s, 11, C.sledC));
    const arm = new THREE.Group();
    arm.rotation.z = d;
    arm.add(box(56, offset, 2.4, 0, (offset / 2) * s, 1.2, C.sledC));
    const seat = new THREE.Group();
    seat.rotation.z = h;
    seat.add(box(tray + 6, tray + 6, 1.6, 0, 0, -0.2, C.sledC));
    sled.add(clip, arm, seat);
    this.group.add(sled);
    const a = Math.atan2(foot.p[1], foot.p[0]);
    const e = this.addRope(b, new THREE.Vector3(24 * Math.cos(a), 24 * Math.sin(a), 31), (left) => P(left - 40, 13));
    e.sled = sled;
    e.move = (left) => sled.position.set(hub * Math.cos(h) + ux * left, hub * Math.sin(h) + uy * left, 0);
  }

  sync() {
    const st = this.st, yaw = st.frame.yawDeg * RAD, c = Math.cos(yaw), s = Math.sin(yaw), Rm = [c, -s, 0, s, c, 0, 0, 0, 1];
    const [cx, cy] = st.frame.center;
    this.group.position.set(...arenaToThree([cx, cy, 0]));
    this.group.quaternion.set(...zUpQuatThree(Rm));
    for (const g of st.groups) this.spools[g].rotation.z = -g * st.turned[g];
    if (this.levers) { // limit switch tertekan saat slider mentok
      const hit = st.turned[1] >= st.load.turnRad - 1e-6;
      this.levers.forEach((l, i) => l.forEach((o) => { o.visible = hit === (i === 1); }));
    }
    st.rig.bodies.forEach((b, i) => {
      const r = this.rails[i], left = b.travelMm - Math.min(b.travelMm, st.turned[b.g] * b.rho);
      r.move(left);
      placeRod(r.rope, r.from, TMP.set(...r.start(left)), 0.6);
      const o = this.items[i], [n, e, d] = st.frame.posToNed(b.p);
      o.position.set(...arenaToThree([e, n, -d]));
      o.quaternion.set(...zUpQuatThree(mulMM(Rm, b.R)));
    });
  }

  dispose(scene) { scene.remove(this.group, this.bags); }
}
const TMP = new THREE.Vector3();

export class WinchVisuals {
  /** cfg: data/winch.json. droneMesh: Group pada sumbu badan Three; model unit dipasang sebagai anaknya. */
  constructor(scene, droneMesh, cfg) {
    this.scene = scene;
    this.cfg = cfg;
    this.machines = [];
    this.cad = {};
    this.winch = null;
    this.unit = new THREE.Group(); // sumbu CAD unit (mm, Z atas), origin = origin unit
    this.unit.scale.setScalar(0.001);
    // CAD (Z atas, hidung pada cadForward) -> badan Three (hidung -z, atas +y)
    const toNose = 90 - cfg.flying_unit.cad_forward_deg.value;
    const c = Math.cos(toNose * RAD), s = Math.sin(toNose * RAD);
    this.unit.quaternion.set(...zUpQuatThree([c, -s, 0, s, c, 0, 0, 0, 1]));
    droneMesh.add(this.unit);
    this.hooks = [];
    this.props = [];
    this.buildUnit();
    this.buildLaser();
  }

  /** Bangun ulang mesin sesuai WinchSystem misi (null = tidak ada mesin). */
  attach(winch) {
    for (const m of this.machines) m.dispose(this.scene);
    this.winch = winch;
    this.machines = winch ? winch.stations.map((st) => new MachineVisual(st, this.cfg, this.scene, this.cad[st.id])) : [];
    this.unit.visible = winch !== null;
    this.dot.visible = false;
    this.shade();
  }

  buildUnit() {
    // Motor dan prop: bagian diam (g) dan berputar (b); bentuknya diisi loadModels dari motor-prop.json.
    // s = arah putar terhadap +z: M1 dan M4 searah jarum jam (-1), M2 dan M3 sebaliknya (+1).
    const bodyZ = UNIT_Z - this.cfg.flying_unit.parked_height_mm.value;
    this.guard = buildGuard();
    this.guard.position.z = bodyZ;
    this.unit.add(this.guard);
    for (const x of [1, -1]) {
      for (const y of [1, -1]) {
        const g = new THREE.Group(), b = new THREE.Group(), s = x * y;
        g.position.set(MOTOR.x * x, MOTOR.y * y, bodyZ + MOTOR.armTop + MOTOR.foot);
        g.rotation.z = -5 * s * RAD;
        const disc = new THREE.Mesh(new THREE.CircleGeometry(MOTOR.propR, 48), new THREE.MeshBasicMaterial({ color: 0x9aa0a8, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
        disc.position.z = MOTOR.propSeat + 4;
        disc.visible = false;
        g.add(b, disc);
        this.unit.add(g);
        this.props.push({ g, b, s, disc });
      }
    }
  }

  buildLaser() {
    const L = LASER, z = L.top - L.len;
    this.unit.add(cyl(L.r, L.len, z, C.dark, 16));
    // sinar mengikuti badan drone; titiknya diletakkan di permukaan pertama yang kena
    const red = (o) => new THREE.MeshBasicMaterial({ color: 0xff1414, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide });
    this.beam = new THREE.Mesh(unitRod, red(0.5));
    this.beam.position.z = z;
    this.beam.rotation.x = Math.PI;
    this.unit.add(this.beam);
    this.dot = new THREE.Group();
    for (const [r, o] of [[0.007, 1], [0.018, 0.35]]) this.dot.add(new THREE.Mesh(new THREE.CircleGeometry(r, 24), red(o)));
    this.scene.add(this.dot);
    this.ray = new THREE.Raycaster();
    this.laserHit = null; // { distM, x, y, z } titik jatuh sinar pada denah arena
  }

  /** Hitung titik jatuh laser: lantai, mesin penarik, atau payload, mana yang lebih dulu. */
  syncLaser(on) {
    this.beam.visible = this.dot.visible = on;
    this.laserHit = null;
    if (!on) return;
    this.unit.updateWorldMatrix(true, false);
    const from = this.unit.localToWorld(new THREE.Vector3(0, 0, LASER.top - LASER.len)), dir = new THREE.Vector3(0, 0, -1).transformDirection(this.unit.matrixWorld);
    let dist = dir.y < -0.02 ? Math.min(LASER.rangeM, (from.y - 0.005) / -dir.y) : LASER.rangeM;
    const normal = new THREE.Vector3(0, 1, 0);
    const targets = [], near = (o, r) => Math.hypot(o.position.x - from.x, o.position.z - from.z) < r;
    for (const m of this.machines) {
      // hanya yang bisa berada di bawah sinar: BASE dan TOP BASE di pusat, rail dan slider di sekitarnya, payload terdekat
      const at = Math.hypot(m.group.position.x - from.x, m.group.position.z - from.z);
      if (at < 0.14) targets.push(...m.hub);
      if (at > 0.08 && at < 1.3) targets.push(...m.rails.map((r) => r.sled).filter(Boolean), ...m.railMeshes);
      for (const o of m.items) if (near(o, 0.12)) targets.push(o);
    }
    this.ray.set(from, dir);
    this.ray.far = dist;
    const hit = this.ray.intersectObjects(targets, true)[0];
    if (hit) {
      dist = hit.distance;
      if (hit.face) normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (normal.dot(dir) > 0) normal.negate();
    }
    this.beam.scale.set(0.9, 0.9, dist * 1000);
    this.dot.visible = dist < LASER.rangeM;
    this.dot.position.copy(from).addScaledVector(dir, dist).addScaledVector(normal, 0.0015);
    this.dot.quaternion.setFromUnitVectors(Z1, normal);
    this.laserHit = { distM: dist, x: this.dot.position.x, y: -this.dot.position.z, z: this.dot.position.y, on: hit ? 'mesin' : 'lantai' };
  }

  /** Muat bentuk CAD; simulasi tetap jalan bila gagal (hanya bentuk pengganti yang tampil). */
  async loadModels(base = './models/') {
    const ids = Object.keys(CAD_FILES);
    const [u, r, mp, ...cads] = await Promise.all(['unit-v3.json', 'rakit-v3.json', 'motor-prop.json', ...ids.map((id) => CAD_FILES[id])].map((f) => loadJson(base + f)));
    const origin = this.cfg.flying_unit.parked_height_mm.value;
    ids.forEach((id, i) => { this.cad[id] = cads[i].groups; });
    if (this.winch) this.attach(this.winch);

    // corong, papan ESP32-C3 dengan spacernya, dan semua baut unit
    const cone = new THREE.Group();
    cone.add(...cadMeshes(u.groups.unit), ...cadMeshes(u.groups.papan));
    cone.position.z = -origin;
    this.unit.add(cone);
    const servoG = facesToGeometry(r.servo);
    const [ax, az] = this.cfg.hook.axis_mm.value;
    for (let i = 0; i < 6; i++) {
      const t = (this.cfg.hook.first_azimuth_deg.value + 60 * i) * RAD, c = Math.cos(t), s = Math.sin(t);
      const q = new THREE.Group(), h = new THREE.Group();
      q.matrixAutoUpdate = false;
      q.matrix.set(0, -s, c, ax * c, 0, c, s, ax * s, -1, 0, 0, az - origin, 0, 0, 0, 1);
      h.add(...cadMeshes(u.groups.hook, { hook: C.hook }), box(6.8, 7.6, 2.4, -12.6, 0, 11.6, C.lip));
      q.add(new THREE.Mesh(servoG, C.servo), h);
      this.unit.add(q);
      this.hooks.push(h);
    }
    const body = new THREE.Group();
    body.position.z = UNIT_Z - origin;
    for (const [name, faces] of Object.entries(r.drone)) {
      const g = facesToGeometry(faces), m = PART[name] ?? PART.mount;
      const put = (fn) => { const o = new THREE.Mesh(g, m); fn?.(o); body.add(o); };
      if (name !== 'guard') put(); // ring prop bulat dari CAD unit tidak ditampilkan [Pemilik 2026-12-27]
    }
    this.unit.add(body);

    const M = mp.parts, still = [[partGeometry(M.base), C.dark], [partGeometry(M.winding), C.copper]];
    const spin = [[partGeometry(M.shaft), C.metal], [partGeometry(M.bell), C.metal], [partGeometry(M.can), C.can]];
    const blade = partGeometry(M.prop, true);
    for (const { g, b, s } of this.props) {
      for (const [geo, m] of still) {
        const o = new THREE.Mesh(geo, m);
        o.userData.inner = true; // tertutup bell, tidak perlu bayangan sendiri
        g.add(o);
      }
      for (const [geo, m] of spin) b.add(new THREE.Mesh(geo, m));
      const p = new THREE.Mesh(blade, C.propeller);
      p.position.z = MOTOR.propSeat;
      p.scale.x = -s; // model prop searah jarum jam; motor lawan arah memakai cerminannya
      b.add(p);
    }
    this.shade();
  }

  /** Semua bagian padat menjatuhkan dan menerima bayangan. */
  shade() {
    for (const g of [this.unit, ...this.machines.flatMap((m) => [m.group, m.bags])]) g.traverse((o) => { if (o.isMesh && !o.material.transparent) { o.castShadow = !o.userData.inner; o.receiveShadow = true; } });
  }

  /** Samakan gambar dengan keadaan WinchSystem. armed: putar baling-baling. */
  sync(w, armed, dt, laser = true) {
    for (const m of this.machines) m.sync();
    this.hooks.forEach((h, i) => { h.rotation.z = w.servos.hooks[i].b * RAD; });
    for (const p of this.props) {
      if (armed) p.b.rotation.z += p.s * dt * 55;
      p.disc.visible = armed;
    }
    this.syncLaser(laser);
  }
}
