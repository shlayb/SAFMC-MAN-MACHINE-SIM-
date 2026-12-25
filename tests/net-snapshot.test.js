// SPDX-License-Identifier: GPL-3.0-only
// Arena teman: potret dari simulasi asli (Pilot Virtual + mesin penarik) harus menghasilkan gambar yang sama di laptop lain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDX, initialState, step, hoverSolution } from '../src/physics/drone.js';
import { FlightController } from '../src/control/controller.js';
import { makeCfg } from '../src/data/synthetic.js';
import { arenaToNed } from '../src/world/arena.js';
import { MissionEngine, computeDynamicMass } from '../src/mission/engine.js';
import { VirtualPilot } from '../src/pilot/virtualPilot.js';
import { SensorModel } from '../src/physics/disturbances.js';
import { flyingUnitItem } from '../src/world/winch.js';
import { RemoteView, SnapshotEncoder, applyView } from '../src/net/snapshot.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
const arena = load('arena'), control = load('control'), missionCfg = load('mission'), winch = load('winch');
const DT = control.looptime_us.value * 1e-6;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Terbangkan Pilot Virtual selama seconds; onSnap dipanggil tiap 50 ms misi. */
function fly(seconds, onSnap) {
  const cfg = makeCfg(), base = [flyingUnitItem(winch)];
  cfg.mass = computeDynamicMass(base, []);
  const ctl = structuredClone(control);
  ctl.althold.althold_throttle_type.value = 'MID_STICK';
  ctl.althold.max_terrain_follow_alt_cm.value = 120;
  const mission = new MissionEngine(arena, missionCfg, { winch }), fc = new FlightController(ctl, DT), sensors = new SensorModel(ctl.sensor, { seed: 7 });
  const pilot = new VirtualPilot(arena, ctl, { seed: 7, strategy: 'green_first', altMode: 'surface', hoverThrottle01: hoverSolution(cfg, 1).throttle, unitMassKg: cfg.mass.m });
  let x = initialState({ p: arenaToNed([...arena.launchpad_start.pos, mission.floorZM]) }), out = null;
  for (let i = 0; i * DT < seconds; i++) {
    if (i % 20 === 0) out = pilot.step(x, DT * 20, mission);
    const f = fc.step(out.rc, sensors.read(x, DT)), prev = x;
    x = step(x, { throttle: f.throttle, wake: sensors.wakeSignal(DT), ...mission.externalLoad }, cfg, DT);
    x = mission.step(prev, x, DT, { ...out.actions, armed: f.armed, cgBodyM: cfg.mass.c, mass: cfg.mass }).state;
    if (i % 100 === 0) onSnap(mission, x, f.armed, i * DT * 1000);
  }
  return mission;
}

test('satu perjalanan penuh dari pantry: arena cermin sama dengan aslinya, dan kirimannya kecil', () => {
  const view = new RemoteView({ delayMs: 0 }), mirror = new MissionEngine(arena, missionCfg, { winch });
  let enc = null, bytes = 0, peak = 0, n = 0, worst = 0, hooked = 0;
  const mission = fly(75, (m, x, armed, ts) => {
    enc ??= new SnapshotEncoder(m);
    const text = JSON.stringify(enc.encode(x, armed, ts));
    if (n > 0) { bytes += text.length; peak = Math.max(peak, text.length); }
    n++;
    assert.ok(view.push(JSON.parse(text), ts + 5000), 'potret diterima');
    if (n % 10) return;
    const v = view.sample(ts + 5000);
    applyView(v, mirror);
    assert.ok(dist(v.p, x.slice(IDX.p, IDX.p + 3)) < 0.001);
    assert.equal(v.armed, armed);
    const a = [...m.winch.bodies()], b = [...mirror.winch.bodies()];
    a.forEach((p, i) => {
      worst = Math.max(worst, dist(p.p, b[i].p), ...p.R.map((r, k) => Math.abs(r - b[i].R[k]) * 0.1)); // sudut dihitung sebagai geser di jarak 10 cm
      assert.equal(p.item.state, b[i].item.state);
    });
    hooked = Math.max(hooked, mirror.carried.length);
    m.winch.stations.forEach((st, i) => { for (const g of st.groups) assert.ok(Math.abs(st.turned[g] - mirror.winch.stations[i].turned[g]) < 1e-3); });
    m.winch.servos.hooks.forEach((h, i) => assert.ok(Math.abs(h.b - mirror.winch.servos.hooks[i].b) < 0.06));
  });
  assert.ok(mission.score > 0, 'sudah ada payload yang terkirim');
  assert.equal(hooked, 6);
  assert.ok(worst < 0.0011, `selisih terbesar ${(worst * 1000).toFixed(2)} mm`);
  const rate = bytes / n * 20 / 1000;
  assert.ok(rate < 15, `${rate.toFixed(1)} kB/s`);
  assert.ok(peak < 4000, `potret terbesar ${peak} byte`);
  console.log(`# ${rate.toFixed(1)} kB/s, potret terbesar ${peak} byte, selisih ${(worst * 1000).toFixed(2)} mm, skor ${mission.score}`);
});

test('payload mode timer (tanpa mesin penarik) ikut tampil', () => {
  const m = new MissionEngine(arena, missionCfg, {}), mirror = new MissionEngine(arena, missionCfg, {}), view = new RemoteView({ delayMs: 0 });
  const [a, b] = m.fieldPayloads, x = initialState();
  a.state = b.state = 'carried';
  m.carried = [{ id: a.id, type: a.type, mass_kg: a.mass_kg }];
  m.dropped = [{ id: b.id, type: b.type, p: [1, 2, -0.5], resting: false }];
  view.push(JSON.parse(JSON.stringify(new SnapshotEncoder(m).encode(x, false, 0))), 0);
  applyView(view.sample(0), mirror);
  assert.deepEqual(mirror.carried.map((c) => c.id), [a.id]);
  assert.deepEqual(mirror.dropped.map((d) => [d.id, d.p]), [[b.id, [1, 2, -0.5]]]);
  assert.equal(mirror.fieldPayloads[2].state, 'field');
});

test('gerakan tetap mulus walau jeda jaringan naik turun', () => {
  const view = new RemoteView(), q = [10000, 0, 0, 0];
  const jitter = [30, 80, 35, 60, 90, 30, 45], arrive = [];
  let prev = 0;
  for (let k = 0; k < 200; k++) { prev = Math.max(prev, k * 50 + jitter[k % 7]); arrive.push([prev, { ts: k * 50, p: [k * 50, 0, 0], q, a: 1, i: [], f: k ? 0 : 1 }]); } // 1 m/s
  let last = null, worst = 0;
  for (let t = 0; t < 9000; t += 16) {
    while (arrive.length && arrive[0][0] <= t) view.push(arrive.shift()[1], t);
    const v = view.sample(t);
    if (t > 1000) worst = Math.max(worst, Math.abs(v.p[0] - last - 0.016));
    last = v?.p[0];
  }
  assert.ok(worst < 0.002, `loncatan terbesar ${worst * 1000} mm per frame`);
});

test('potret rusak atau tanpa potret lengkap pertama ditolak; pindah ke Launchpad tidak digeser pelan', () => {
  const view = new RemoteView({ delayMs: 0 }), ok = { ts: 0, p: [0, 0, 0], q: [1e4, 0, 0, 0], i: [], f: 1 };
  assert.equal(view.push({ ...ok, f: 0 }, 0), false);
  for (const bad of [{ p: [1, 2] }, { q: null }, { ts: null }, { i: 3 }, { i: [[1e9, 0]] }, { i: [[0, 7]] }, { i: [[0, 0, 'a', 0, 0]] }]) assert.equal(view.push({ ...ok, ...bad }, 0), false);
  assert.equal(view.push(ok, 0), true);
  view.push({ ...ok, f: 0, ts: 50, p: [8000, 0, 0] }, 50);
  assert.deepEqual(view.sample(25).p, [0, 0, 0]);
  assert.deepEqual(view.sample(50).p, [8, 0, 0]);
});
