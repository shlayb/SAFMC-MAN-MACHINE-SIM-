// SPDX-License-Identifier: GPL-3.0-only
// Uji tembok terhadap payload mesin penarik: beanbag, bola, dan kubus yang dilempar atau masih tergantung tidak boleh menembus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialState } from '../src/physics/drone.js';
import { makeRng } from '../src/physics/random.js';
import { MissionEngine } from '../src/mission/engine.js';
import { arenaToNed, closestPointOnSegment2D, segmentsIntersect2D } from '../src/world/arena.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
const arena = load('arena'), missionCfg = load('mission'), winch = load('winch');
const DOCK = winch.flying_unit.parked_height_mm.value / 1000;
const TYPES = ['green_beanbag', 'red_beanbag', 'foam_ball', 'cube_beanbag'];
const HALF = 0.04, TOP = 2.0; // tebal dan tinggi tembok bawaan
const FAR = { o: [99, 99, 9], p: [99, 99, 9], v: [0, 0, 0], w: [0, 0, 0], R: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
const engine = (worldOpts = {}) => new MissionEngine(arena, missionCfg, { winch, capacity: 6, worldOpts });

/** Titik-titik benda di denah arena [x, y, z]. */
const outline = (st, b) => b.outline.map((l) => {
  const R = b.R, [n, e, d] = st.frame.posToNed([0, 3, 6].map((k, i) => b.p[i] + R[k] * l[0] + R[k + 1] * l[1] + R[k + 2] * l[2]));
  return [e, n, -d];
});
/** Dalamnya titik terdalam di dalam tembok mana pun (m). */
function depthInWalls(points, top = TOP) {
  let max = 0;
  for (const [x, y, z] of points) {
    if (z >= top) continue;
    for (const w of arena.walls) {
      const L = Math.hypot(w.p2[0] - w.p1[0], w.p2[1] - w.p1[1]), ux = (w.p2[0] - w.p1[0]) / L, uy = (w.p2[1] - w.p1[1]) / L;
      const t = (x - w.p1[0]) * ux + (y - w.p1[1]) * uy, s = Math.abs((y - w.p1[1]) * ux - (x - w.p1[0]) * uy);
      max = Math.max(max, Math.min(HALF - s, t, L - t, top - z));
    }
  }
  return max;
}

/** Lempar satu payload dari posisi arena `from` dengan kecepatan arena `vel` sampai diam. */
function toss(eng, type, from, vel, spin = [0, 0, 0], maxS = 8) {
  const st = eng.winch.stationFor(type), rig = st.rig, b = rig.bodies.find((q) => q.type === type);
  rig.place(b, 0);
  b.dyn = true;
  b.p = st.frame.posToLocal(arenaToNed(from));
  b.v = st.frame.vecToLocal([vel[1], vel[0], -vel[2]]);
  b.w = [...spin];
  const r = { crossed: false, depth: 0, t: 0, st, b };
  let prev = st.bodyArenaXY(b);
  for (let i = 0; r.t < maxS && b.rest < 0.25; i++, r.t += 0.001) {
    rig.stepBody(b, 0.001, FAR);
    const q = st.bodyArenaXY(b);
    if (b.p[2] < rig.walls.height && arena.walls.some((w) => segmentsIntersect2D(prev, q, w.p1, w.p2))) r.crossed = true;
    if (i % 5 === 0) r.depth = Math.max(r.depth, depthInWalls(outline(st, b), rig.walls.height));
    prev = q;
  }
  r.end = [...prev, b.p[2]];
  return r;
}

test('alat ukur kedalaman mengenali titik di dalam tembok', () => {
  assert.ok(Math.abs(depthInWalls([[12, 5.01, 1]]) - 0.03) < 1e-9);
  assert.equal(depthInWalls([[12, 5.05, 1], [12, 5, 2.1], [2, 5, 1]]), 0); // di luar, di atas tembok, di celah pantry
});

test('payload yang dilempar ke tembok pantry tertahan di sisi pelempar', () => {
  const eng = engine();
  for (const type of TYPES) {
    for (const v of [1, 3, 6, 12, 20]) {
      const a = toss(eng, type, [12, 4, 1.2], [0, v, 1]), b = toss(eng, type, [12, 6, 1.2], [0, -v, 1]);
      assert.ok(a.end[1] < 5 - HALF && !a.crossed, `${type} ${v} m/s dari pantry berhenti di y ${a.end[1].toFixed(2)}`);
      assert.ok(b.end[1] > 5 + HALF && !b.crossed, `${type} ${v} m/s dari luar berhenti di y ${b.end[1].toFixed(2)}`);
    }
  }
});

test('lemparan acak ke semua tembok, ujung, sudut, dan puncaknya: tidak tembus, tidak keluar lapangan, selalu diam', () => {
  const eng = engine(), rng = makeRng(7), rnd = (a, b) => a + (b - a) * rng();
  for (let i = 0; i < 160; i++) {
    const w = arena.walls[i % arena.walls.length], f = rnd(-0.03, 1.03), ang = rnd(0, 2 * Math.PI), d = rnd(0.4, 1.5), sp = rnd(1, 20);
    const x = w.p1[0] + f * (w.p2[0] - w.p1[0]) + d * Math.cos(ang), y = w.p1[1] + f * (w.p2[1] - w.p1[1]) + d * Math.sin(ang);
    const clear = arena.walls.every((q) => closestPointOnSegment2D(x, y, ...q.p1, ...q.p2).dist > 0.25);
    if (!clear || Math.min(x, y, 20 - x, 20 - y) < 0.25) continue;
    const vz = Math.max(-8, Math.min(8, ((rnd(0.1, 2.15) - 1.2) * sp) / d + (4.9 * d) / sp)), type = TYPES[Math.floor(rng() * 4)];
    const r = toss(eng, type, [x, y, 1.2], [-sp * Math.cos(ang), -sp * Math.sin(ang), vz], [rnd(-15, 15), rnd(-15, 15), rnd(-15, 15)]);
    const msg = `#${i} ${type} ke ${w.id} ${sp.toFixed(1)} m/s`;
    assert.equal(r.crossed, false, `${msg}: tembus`);
    assert.ok(r.depth < 0.001, `${msg}: masuk tembok ${(r.depth * 1000).toFixed(1)} mm`);
    assert.ok(r.t < 8, `${msg}: tidak pernah diam`);
    assert.ok(r.end.slice(0, 2).every((c) => c > 0 && c < 20), `${msg}: keluar lapangan`);
  }
});

test('tinggi tembok mengikuti Pengaturan: lemparan setinggi 1,5 m lewat di atas tembok 1 m, tertahan tembok 2 m', () => {
  const y = (wallHeightM) => toss(engine({ wallHeightM }), 'green_beanbag', [12, 4, 1.5], [0, 6, 1]).end[1];
  assert.ok(y(1.0) > 5, 'tembok 1 m');
  assert.ok(y(2.0) < 5, 'tembok 2 m');
});

test('putaran cepat saat melayang tidak menambah energi', () => {
  const eng = engine(), st = eng.winch.pantry, b = st.rig.bodies[0], h = 0.001;
  st.rig.place(b, 0);
  b.w = [150, 200, 120];
  const L = () => Math.hypot(...b.w);
  const w0 = L();
  for (let i = 0; i < 2000; i++) st.rig.spin(b, [0, 0, 0], h);
  // tanpa redaman, laju putar hanya boleh berpindah antar sumbu (paling besar akar perbandingan inersia)
  assert.ok(L() < w0 * Math.sqrt(Math.max(...b.I) / Math.min(...b.I)) * 1.001, `${w0.toFixed(0)} -> ${L().toFixed(0)} rad/s`);
});

test('beanbag yang masih tergantung ditahan tembok saat drone menempel, tetap terkait', () => {
  const eng = engine(), dt = 0.0005, q = [Math.SQRT1_2, 0, 0, -Math.SQRT1_2]; // hidung ke barat
  let p = [10, 2.5, 0.3], depth = 0, touched = false, load = 0;
  const go = (to, s, actions = {}) => {
    const n = Math.round(s / dt), v = to.map((c, i) => (c - p[i]) / s);
    for (let i = 0; i < n; i++) {
      const prev = initialState({ p: arenaToNed(p), v: [v[1], v[0], -v[2]], q });
      p = p.map((c, k) => c + v[k] * dt);
      const x = eng.step(prev, initialState({ p: arenaToNed(p), v: [v[1], v[0], -v[2]], q }), dt, { armed: true, ...actions }).state;
      p = [x[1], x[0], -x[2]];
      if (p[1] < 4 || i % 10) continue;
      const pts = eng.carriedBodies().flatMap(({ b, st }) => outline(st, b));
      depth = Math.max(depth, depthInWalls(pts));
      touched ||= pts.some((c) => c[1] > 5 - HALF - 0.001);
      load = Math.max(load, Math.hypot(...eng.winch.payloadWrench.force));
    }
  };
  go([10, 2.5, DOCK - 0.01], 0.5);
  go([10, 2.5, DOCK - 0.001], 6.1, { pickup: true, preferredPickupType: 'green_beanbag' });
  go([10, 2.5, 0.75], 2.2);
  assert.equal(eng.carried.length, 6);
  go([10, 4.4, 0.75], 3);
  go([10, 5.2, 0.75], 1.5); // didorong terus ke tembok; drone sendiri tertahan di y 4,78
  go([10, 5.2, 0.75], 1);
  assert.ok(p[1] > 4.7 && p[1] < 4.79, `drone di y ${p[1].toFixed(3)}`);
  assert.ok(touched, 'beanbag harus menyentuh tembok, kalau tidak tes ini tidak menguji apa pun');
  assert.ok(depth < 0.001, `masuk tembok ${(depth * 1000).toFixed(1)} mm`);
  assert.ok(load < 60, `gaya ke drone ${load.toFixed(0)} N`);
  assert.equal(eng.carried.length, 6, 'tidak ada yang lepas');
});
