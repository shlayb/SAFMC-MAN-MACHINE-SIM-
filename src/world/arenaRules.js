// SPDX-License-Identifier: GPL-3.0-only
// Memeriksa sebuah arena terhadap aturan PLAYFIELD booklet v2.1 (bagian 3.2, 3.3.3, 3.3.4). Modul murni tanpa Three.js.
import { closestPointOnSegment2D, segmentsIntersect2D } from './arena.js';
import { ArenaPlanner } from '../pilot/planner.js';

const EPS = 1e-6;
const STATIONS = ['ice_cream_maker', 'oven', 'serving'];
const isStation = (z) => z.id !== 'pickup_pantry' && STATIONS.some((s) => z.id.includes(s));

/** Jarak terdekat dua ruas garis dan kedua titiknya. */
export function segmentGap(a1, a2, b1, b2) {
  if (segmentsIntersect2D(a1, a2, b1, b2)) return { dist: 0, a: a1, b: a1 };
  let best = { dist: Infinity };
  const tryPoint = (p, s1, s2, flip) => {
    const c = closestPointOnSegment2D(p[0], p[1], s1[0], s1[1], s2[0], s2[1]);
    if (c.dist < best.dist) best = flip ? { dist: c.dist, a: [c.cx, c.cy], b: p } : { dist: c.dist, a: p, b: [c.cx, c.cy] };
  };
  tryPoint(a1, b1, b2, false); tryPoint(a2, b1, b2, false);
  tryPoint(b1, a1, a2, true); tryPoint(b2, a1, a2, true);
  return best;
}

/** Celah tersempit antar tembok, dan antara tembok dan jaring. Tembok yang menyambung atau menempel jaring tidak punya celah. */
export function narrowestGaps(arena) {
  const [W, H] = arena.size_m.value, list = arena.walls;
  const net = [[[0, 0], [W, 0]], [[0, H], [W, H]], [[0, 0], [0, H]], [[W, 0], [W, H]]];
  const least = (pairs) => pairs.filter((g) => g.dist > EPS).reduce((m, g) => (g.dist < m.dist ? g : m), { dist: Infinity });
  return {
    wallWall: least(list.flatMap((w, i) => list.slice(i + 1).map((v) => segmentGap(w.p1, w.p2, v.p1, v.p2)))),
    wallNet: least(list.flatMap((w) => net.map(([a, b]) => segmentGap(w.p1, w.p2, a, b)))),
  };
}

const rectOf = (z) => ({ x0: z.center[0] - z.size_m[0] / 2, y0: z.center[1] - z.size_m[1] / 2, x1: z.center[0] + z.size_m[0] / 2, y1: z.center[1] + z.size_m[1] / 2 });
const inside = (r, o) => r.x0 >= o.x0 - EPS && r.y0 >= o.y0 - EPS && r.x1 <= o.x1 + EPS && r.y1 <= o.y1 + EPS;
const overlap = (a, b) => a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.y0 < b.y1 - EPS && b.y0 < a.y1 - EPS;
/** Tembok berada di dalam persegi (menyentuh tepinya boleh). */
const wallCuts = (w, r) => {
  const n = 200;
  for (let i = 0; i <= n; i++) {
    const x = w.p1[0] + ((w.p2[0] - w.p1[0]) * i) / n, y = w.p1[1] + ((w.p2[1] - w.p1[1]) * i) / n;
    if (x > r.x0 + EPS && x < r.x1 - EPS && y > r.y0 + EPS && y < r.y1 - EPS) return true;
  }
  return false;
};

/**
 * Zona di luar pantry yang bisa dilihat langsung oleh orang di belakang garis merah, di dalam maupun di luar jaring.
 * Garis pandang dari belakang garis merah pasti memotong garis itu di satu titik, jadi cukup memeriksa titik-titik di garis merah
 * dan perpanjangannya. Tembok dianggap menutup pandangan penuh.
 */
export function visibleZones(arena, { stepM = 0.1, reachM = 25 } = {}) {
  const yr = arena.red_line.p1[1], [W] = arena.size_m.value, seen = new Set();
  const onLine = arena.walls.filter((w) => w.p1[1] === yr && w.p2[1] === yr);
  const rest = arena.walls.filter((w) => !onLine.includes(w));
  const eyes = [];
  for (let x = -reachM; x <= W + reachM; x += stepM) {
    if (!onLine.some((w) => x >= Math.min(w.p1[0], w.p2[0]) && x <= Math.max(w.p1[0], w.p2[0]))) eyes.push([x + 1e-4, yr]);
  }
  for (const z of arena.zones.filter(isStation)) {
    const r = rectOf(z), pts = [0, 0.5, 1].flatMap((i) => [0, 0.5, 1].map((j) => [r.x0 + (r.x1 - r.x0) * i + 1e-5, r.y0 + (r.y1 - r.y0) * j + 1e-5]));
    if (pts.some((p) => eyes.some((e) => !rest.some((w) => segmentsIntersect2D(e, p, w.p1, w.p2))))) seen.add(z.id);
  }
  return [...seen];
}

/** Rute antar zona untuk drone selebar batas aturan (kurang dari 1 m). null bila tidak ada jalan di sela tembok. */
export function routes(arena, { clearanceM = 0.72 } = {}) {
  const planner = new ArenaPlanner(arena, { clearanceM });
  const at = (id) => arena.zones.find((z) => z.id === id).center;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const serving = mid(at('serving_1'), at('serving_6'));
  const leg = (from, to, a, b) => {
    const path = planner.plan(a, b);
    const ok = path.every((p, i) => !i || !arena.walls.some((w) => segmentsIntersect2D(path[i - 1], p, w.p1, w.p2)));
    return { from, to, path: ok ? path : null, lengthM: ok ? path.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0) : null };
  };
  const pad = arena.launchpad_start.pos;
  // satu putaran lengkap: beanbag ke dua stasiun, lalu hasilnya ke serving counter
  const lap = [
    leg('Launchpad', 'Pantry', pad, at('pickup_pantry')),
    leg('Pantry', 'Ice cream maker', at('pickup_pantry'), at('drop_ice_cream_maker')),
    leg('Drop zone', 'Pickup zone', at('drop_ice_cream_maker'), at('pickup_ice_cream_maker')),
    leg('Ice cream maker', 'Serving counter', at('pickup_ice_cream_maker'), serving),
    leg('Serving counter', 'Pantry', serving, at('pickup_pantry')),
    leg('Pantry', 'Oven', at('pickup_pantry'), at('drop_oven')),
    leg('Drop zone', 'Pickup zone', at('drop_oven'), at('pickup_oven')),
    leg('Oven', 'Serving counter', at('pickup_oven'), serving),
    leg('Serving counter', 'Launchpad', serving, pad),
  ];
  const ends = arena.zones.map((z) => leg('Launchpad', z.id, pad, z.center));
  return { lap, lapM: lap.every((l) => l.path) ? lap.reduce((s, l) => s + l.lengthM, 0) : null, reachable: ends.every((l) => l.path) };
}

const num = (v, d = 1) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Semua pemeriksaan. Tiap baris: { id, ok, text, value, ref }. ref = bagian booklet v2.1. */
export function checkArena(arena) {
  const min = arena.min_gap_wall_m.value, [W, H] = arena.size_m.value, field = { x0: 0, y0: 0, x1: W, y1: H };
  const gaps = narrowestGaps(arena), region = (id) => arena.regions.find((r) => r.id === id)?.rect;
  const zone = (id) => arena.zones.find((z) => z.id === id);
  const sizeOk = (id, s) => { const z = zone(id); return z && z.size_m[0] === s && z.size_m[1] === s; };
  const pad = region('launchpad'), line = arena.red_line.p1[1];
  const homes = { pickup_pantry: 'pantry', pickup_ice_cream_maker: 'ice_cream_maker', drop_ice_cream_maker: 'ice_cream_maker', pickup_oven: 'oven', drop_oven: 'oven' };
  const serving = [1, 2, 3, 4, 5, 6].map((i) => `serving_${i}`);
  const rects = arena.zones.map(rectOf);
  const items = Object.values(arena.payload_start).filter((p) => p?.items);
  const holds = [['pantry_beanbags', 'pickup_pantry', 12], ['ice_cream_maker_foam_balls', 'pickup_ice_cream_maker', 6], ['oven_cubes', 'pickup_oven', 6]];
  const free = [...rects.entries()].every(([i, r]) => !arena.walls.some((w) => wallCuts(w, r)) && rects.every((o, j) => j <= i || !overlap(r, o)));
  const seen = visibleZones(arena), route = routes(arena);
  const onLine = arena.walls.filter((w) => w.p1[1] === line && w.p2[1] === line).map((w) => [Math.min(w.p1[0], w.p2[0]), Math.max(w.p1[0], w.p2[0])]).sort((a, b) => a[0] - b[0]);
  const openings = [];
  let x = 0;
  for (const [a, b] of [...onLine, [W, W]]) { if (a - x > EPS) openings.push([x, a]); x = Math.max(x, b); }
  return {
    gaps, routes: route, openings,
    checks: [
      { id: 'size', ok: W === 20 && H === 20, text: 'Lapangan 20 x 20 m', value: `${W} x ${H} m`, ref: '3.2' },
      { id: 'wall-wall', ok: gaps.wallWall.dist >= min - EPS, text: 'Jarak antar tembok minimal 3 m', value: `${num(gaps.wallWall.dist)} m`, ref: '3.2' },
      { id: 'wall-net', ok: gaps.wallNet.dist >= min - EPS, text: 'Jarak tembok ke jaring minimal 3 m', value: `${num(gaps.wallNet.dist)} m`, ref: '3.2' },
      { id: 'sight', ok: seen.length === 0, text: 'Tim di belakang garis merah tidak melihat stasiun dan counter', value: seen.length ? `${seen.length} zona terlihat` : 'tertutup', ref: '3.2' },
      { id: 'launchpad', ok: pad.x1 - pad.x0 === 5 && pad.y1 - pad.y0 === 5 && pad.y1 <= line, text: 'Launchpad 5 x 5 m di belakang garis merah', value: '5 x 5 m', ref: '3.2' },
      { id: 'zones', ok: ['pantry', 'ice_cream_maker', 'oven'].every((s) => sizeOk(`pickup_${s}`, 2)) && ['ice_cream_maker', 'oven'].every((s) => sizeOk(`drop_${s}`, 1.4)) && serving.every((s) => sizeOk(s, 0.7)), text: 'Tiga pickup zone, dua drop zone, enam counter', value: '2 / 1,4 / 0,7 m', ref: '3.2' },
      { id: 'homes', ok: free && arena.regions.every((r) => inside(r.rect, field) && arena.regions.every((o) => o === r || !overlap(o.rect, r.rect))) && Object.entries(homes).every(([z, r]) => inside(rectOf(zone(z)), region(r))) && serving.every((z) => inside(rectOf(zone(z)), region('serving_counter_region'))), text: 'Tiap zona ada di wilayahnya, tidak tertimpa tembok', value: 'sesuai', ref: '3.2' },
      { id: 'payload', ok: items.length === 3 && holds.every(([k, z, n]) => arena.payload_start[k].items.length === n && arena.payload_start[k].items.every((it) => inside({ x0: it.pos[0], y0: it.pos[1], x1: it.pos[0], y1: it.pos[1] }, rectOf(zone(z))))), text: 'Payload 12 + 6 + 6 di titik yang ditentukan', value: '24 buah', ref: '3.3.4' },
      { id: 'exit', ok: openings.length > 0 && openings.every(([a, b]) => b - a >= min - EPS), text: 'Ada jalan keluar pantry di garis merah', value: openings.length ? `${openings.map(([a, b]) => num(b - a, 0)).join(' dan ')} m` : 'tidak ada', ref: '3.3.1' },
      { id: 'reach', ok: route.reachable && route.lapM !== null, text: 'Semua zona bisa dicapai tanpa lewat atas tembok', value: route.reachable ? 'bisa' : 'buntu', ref: '3.3.3' },
    ],
  };
}
