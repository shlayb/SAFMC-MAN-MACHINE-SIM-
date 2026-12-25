// SPDX-License-Identifier: GPL-3.0-only
// Mengubah layout ringkas di data/arenas.json menjadi arena lengkap berskema sama dengan data/arena.json,
// supaya MissionEngine, ArenaPlanner, dan tampilan bisa memakainya tanpa perubahan.
// Modul murni tanpa Three.js.

const round = (v) => Number(v.toFixed(3));
const polar = ([cx, cy], n, startDeg, r = 0.75) => Array.from({ length: n }, (_, i) => {
  const a = ((startDeg + (360 / n) * i) * Math.PI) / 180;
  return [round(cx + r * Math.sin(a)), round(cy + r * Math.cos(a))]; // searah jarum jam dari atas
});

/** Titik awal payload [booklet 3.3.4.5]: dua lingkaran 1,5 m dan kisi 3x2; arah susunan sama dengan gambar booklet. */
function payloadStart(pickup) {
  const tag = { source: 'aturan', ref: 'booklet v2.1 3.3.4.5 hal. 16-17; posisi pusat: estimasi' };
  const [ox, oy] = pickup.oven;
  return {
    pantry_beanbags: {
      center: pickup.pantry, circle_diameter_m: 1.5, ...tag,
      items: polar(pickup.pantry, 12, 15).map((pos, i) => ({ color: i % 2 ? 'green' : 'red', pos })),
    },
    ice_cream_maker_foam_balls: { center: pickup.ice_cream_maker, circle_diameter_m: 1.5, ...tag, items: polar(pickup.ice_cream_maker, 6, 30).map((pos) => ({ pos })) },
    oven_cubes: { center: pickup.oven, ...tag, items: [0.75, -0.75].flatMap((dy) => [-0.75, 0, 0.75].map((dx) => ({ pos: [round(ox + dx), round(oy + dy)] }))) },
  };
}

/**
 * Arena yang bisa dipilih di simulator: denah booklet, lalu layout yang sudah disetujui pemilik (status acc).
 * booklet: isi data/arena.json, file: isi data/arenas.json. Hasil: Map id -> { id, name, arena }.
 */
export function arenaChoices(booklet, file) {
  const list = [{ id: 'booklet', name: 'Booklet', arena: booklet }, ...file.layouts.filter((l) => l.status === 'acc').map((l) => ({ id: l.id, name: l.name, arena: expandLayout(l) }))];
  return new Map(list.map((it) => [it.id, it]));
}

/** Satu layout ringkas -> arena lengkap. */
export function expandLayout(layout) {
  const rect = ([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 });
  const right = layout.launchpad === 'right';
  const est = { source: 'estimasi', ref: 'usulan layout latihan, bukan dari panitia' };
  const size = (s) => ({ source: 'aturan', ref: `ukuran ${s} m: legenda booklet v2.1 hal. 11; posisi: estimasi` });
  const [sx, sy] = layout.serving.start, along = layout.serving.along;
  return {
    meta: { id: layout.id, name: layout.name, status: 'Usulan layout latihan. Bukan layout resmi panitia.' },
    size_m: { value: [20, 20], source: 'aturan', ref: 'booklet v2.1 3.2' },
    min_gap_wall_m: { value: 3, source: 'aturan', ref: 'booklet v2.1 3.2' },
    wall_height_m: { value: null, source: 'TBD' },
    net: { value: null, source: 'TBD' },
    regions: [
      { id: 'pantry', rect: rect(right ? [0, 0, 15, 5] : [5, 0, 20, 5]), ...est },
      { id: 'launchpad', rect: rect(right ? [15, 0, 20, 5] : [0, 0, 5, 5]), ...size('5x5') },
      ...Object.entries(layout.regions).map(([id, r]) => ({ id, rect: rect(r), ...est })),
    ],
    red_line: { p1: [0, 5], p2: [20, 5], ...est },
    walls: layout.walls.map(([x1, y1, x2, y2], i) => ({ id: `w${i + 1}`, p1: [x1, y1], p2: [x2, y2], ...est })),
    zones: [
      { id: 'pickup_pantry', kind: 'pickup', center: layout.pickup.pantry, size_m: [2, 2], payloads: ['green_beanbag', 'red_beanbag'], ...size('2x2') },
      { id: 'pickup_ice_cream_maker', kind: 'pickup', center: layout.pickup.ice_cream_maker, size_m: [2, 2], payloads: ['foam_ball'], ...size('2x2') },
      { id: 'pickup_oven', kind: 'pickup', center: layout.pickup.oven, size_m: [2, 2], payloads: ['cube_beanbag'], ...size('2x2') },
      { id: 'drop_ice_cream_maker', kind: 'drop', center: layout.drop.ice_cream_maker, size_m: [1.4, 1.4], accepts: ['green_beanbag'], ...size('1,4x1,4') },
      { id: 'drop_oven', kind: 'drop', center: layout.drop.oven, size_m: [1.4, 1.4], accepts: ['red_beanbag'], ...size('1,4x1,4') },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `serving_${i + 1}`, kind: 'drop', size_m: [0.7, 0.7], accepts: ['foam_ball', 'cube_beanbag'], ...size('0,7x0,7'),
        center: along === 'x' ? [round(sx + 0.7 * i), sy] : [sx, round(sy + 0.7 * i)],
      })),
    ],
    payload_start: payloadStart(layout.pickup),
    launchpad_start: { pos: [right ? 17.5 : 2.5, 2.5], yaw_deg: { value: null, source: 'TBD' }, source: 'estimasi', ref: 'tengah Launchpad' },
  };
}
