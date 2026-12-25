// SPDX-License-Identifier: GPL-3.0-only
// Kamera pengikut maju bila tembok padat ada di antara kamera dan drone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clearDistance, clearElevation, orbitDir } from '../src/render/cameraClear.js';

const walls = [{ p1: [0, 5], p2: [10, 5] }];
const reach = (from, to, h = 2) => clearDistance(from, to, walls, h);

test('tembok di antara kamera dan drone memendekkan jarak, dengan sela dari permukaannya', () => {
  assert.ok(Math.abs(reach([5, 4, 1], [5, 8, 1]) - 0.85) < 1e-9);
  const d = reach([5, 3, 0.9], [7, 6, 1.8]), k = d / Math.hypot(2, 3, 0.9);
  assert.ok(3 + 3 * k < 5 - 0.1, 'kamera masih di sisi drone');
});

test('tidak berubah bila tembok tidak menghalangi', () => {
  assert.equal(reach([5, 4, 1], [5, 1, 1]), 3); // membelakangi tembok
  assert.equal(reach([12, 4, 1], [12, 8, 1]), 4); // lewat ujung tembok
  assert.equal(reach([5, 4, 1], [5, 4.5, 1]), 0.5); // belum sampai tembok
  assert.equal(reach([5, 4.5, 1], [5, 5.5, 4.0]), Math.hypot(1, 3)); // memandang dari atas puncak tembok
});

test('drone yang menempel di tembok tetap terlihat dari jarak paling dekat', () => {
  assert.equal(reach([5, 4.95, 1], [5, 8, 1]), 0.5);
});

test('drone membelakangi tembok dari dekat: kamera naik dan melihat lewat atas tembok', () => {
  const el = 0.42, dist = 2.6, at = [5, 4.6, 0.9], az = Math.PI; // az 180 derajat: kamera di sisi +y, di balik tembok
  assert.ok(orbitDir(az, el)[1] > 0.9);
  const e = clearElevation(at, az, el, dist, walls, 2), dir = orbitDir(az, e);
  assert.ok(e > el + 0.5 && e < 1.4, `sudut ${e}`);
  assert.ok(clearDistance(at, at.map((v, i) => v + dist * dir[i]), walls, 2, 0) >= 1.4);
  assert.equal(clearElevation(at, 0, el, dist, walls, 2), el, 'sisi yang bebas tidak berubah');
});
