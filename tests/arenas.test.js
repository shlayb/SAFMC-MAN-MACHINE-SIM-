// SPDX-License-Identifier: GPL-3.0-only
// Sepuluh layout latihan di data/arenas.json: patuh aturan PLAYFIELD booklet v2.1 dan bisa dimuat mesin misi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arenaChoices, expandLayout } from '../src/world/layouts.js';
import { checkArena, segmentGap } from '../src/world/arenaRules.js';
import { applyMatchSettings, pickMatchSettings } from '../src/net/matchSettings.js';
import { MissionEngine } from '../src/mission/engine.js';

const J = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const booklet = J('data/arena.json'), mission = J('data/mission.json'), winch = J('data/winch.json');
const { layouts } = J('data/arenas.json');
const failed = (arena) => checkArena(arena).checks.filter((c) => !c.ok).map((c) => c.id);
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-3);

test('ada 10 layout, id dan namanya unik, susunannya berbeda', () => {
  assert.equal(layouts.length, 10);
  for (const f of [(l) => l.id, (l) => l.name, (l) => JSON.stringify(l.walls)]) assert.equal(new Set(layouts.map(f)).size, 10);
});

test('simulator hanya menawarkan booklet dan layout yang sudah ACC', () => {
  const list = arenaChoices(booklet, { layouts });
  assert.deepEqual([...list.keys()], ['booklet', 'tiga-bilik', 'dua-kamar', 'kincir', 'dapur-berhadapan', 'tiga-rak', 'cerobong', 'spiral-pendek', 'dua-sayap', 'teluk', 'empat-sudut']);
  assert.equal(list.get('booklet').arena, booklet);
  assert.ok(!arenaChoices(booklet, { layouts: [{ ...layouts[0], status: 'usulan' }] }).has(layouts[0].id));
  const own = { arenaId: 'booklet', fovDeg: 95 }; // id arena lolos penyaring setelan room dan mengikuti pembuat room
  for (const id of list.keys()) assert.equal(applyMatchSettings(own, pickMatchSettings({ arenaId: id, fovDeg: 60 })).arenaId, id);
});

test('denah booklet lolos pemeriksa yang sama', () => assert.deepEqual(failed(booklet), []));

for (const l of layouts) {
  test(`${l.name}: sesuai aturan dan bisa dimuat mesin misi`, () => {
    const a = expandLayout(l);
    assert.deepEqual(failed(a), []);
    assert.deepEqual(a.zones.map((z) => z.id), booklet.zones.map((z) => z.id));
    assert.deepEqual(a.regions.map((r) => r.id).sort(), booklet.regions.map((r) => r.id).sort());
    // tembok lurus searah sumbu, dan zona diberi ruang 1 m dari tembok (pilihan desain, bukan aturan)
    for (const w of a.walls) {
      assert.ok(w.p1[0] === w.p2[0] || w.p1[1] === w.p2[1]);
      for (const z of a.zones) {
        const [cx, cy] = z.center, h = z.size_m[0] / 2, c = [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]];
        for (let i = 0; i < 4; i++) assert.ok(segmentGap(c[i], c[(i + 1) % 4], w.p1, w.p2).dist >= 1 - 1e-6, `${z.id} terlalu dekat ${w.id}`);
      }
    }
    const m = new MissionEngine(a, mission, { winch });
    assert.equal(m.fieldPayloads.length, 24);
  });
}

test('titik awal payload sama dengan data/arena.json bila pusatnya sama', () => {
  const p = booklet.payload_start, a = expandLayout({ ...layouts[0], pickup: { pantry: p.pantry_beanbags.center, ice_cream_maker: p.ice_cream_maker_foam_balls.center, oven: p.oven_cubes.center } }).payload_start;
  for (const k of ['pantry_beanbags', 'ice_cream_maker_foam_balls', 'oven_cubes']) {
    a[k].items.forEach((it, i) => { assert.ok(near(it.pos, p[k].items[i].pos), `${k} ${i}`); assert.equal(it.color, p[k].items[i].color); });
  }
});

test('pemeriksa menolak layout yang melanggar', () => {
  const [bilik] = layouts;
  const change = (o) => failed(expandLayout({ ...bilik, ...o }));
  const walls = (f) => ({ walls: bilik.walls.map(f) });
  assert.ok(change(walls((w, i) => (i === 2 ? [4, 7.5, 16, 7.5] : w))).includes('wall-wall')); // penghalang 2,5 m dari tembok pantry
  assert.ok(change({ walls: [...bilik.walls, [2, 1, 4, 1]] }).includes('wall-net')); // 1 m dari jaring bawah
  assert.deepEqual(change({ walls: bilik.walls.filter((_, i) => i !== 2) }), ['sight']); // tanpa penghalang, tim bisa melihat counter
  const shut = change(walls((w, i) => (i === 0 ? [0, 5, 12, 5] : w)));
  assert.ok(shut.includes('exit') && shut.includes('reach')); // pintu pantry tertutup
  assert.ok(change({ pickup: { ...bilik.pickup, oven: [14.5, 17.6] } }).includes('homes')); // zona menimpa tembok
});
