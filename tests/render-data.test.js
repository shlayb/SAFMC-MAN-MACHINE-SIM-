// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { nedToThree, arenaToThree, bodyRotationThree, quatThree } from '../src/render/coords.js';
import { collectTBD, buildPhysicsCfg } from '../src/data/loader.js';

const J = (p) => JSON.parse(readFileSync(new URL('../data/' + p, import.meta.url), 'utf8'));
const apply = (R, v) => R.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const close = (a, b, e = 1e-9) => a.every((x, i) => Math.abs(x - b[i]) < e);

test('koordinat: NED dan denah arena ke Three', () => {
  assert.deepEqual(nedToThree([1, 2, 3]), [2, -3, -1]); // N depan -> -z, E -> +x, D bawah -> -y
  assert.deepEqual(arenaToThree([4, 5, 6]), [4, 6, -5]); // arena y (N) -> -z
  // konsisten: arena (x,y,z) -> NED (y,x,-z) -> Three
  const [x, y, z] = [3, 7, 1.5];
  assert.deepEqual(nedToThree([y, x, -z]), arenaToThree([x, y, z]));
});

test('koordinat: rotasi identitas dan yaw 90 deg (hidung ke Timur)', () => {
  // identitas: sumbu depan body (FRD x) = Utara -> Three -z
  const I = bodyRotationThree([1, 0, 0, 0]);
  assert.ok(close(apply(I, [0, 0, -1]), [0, 0, -1])); // depan body Three (-z) -> -z world Three (Utara)
  // yaw +90 deg (kanan/searah jarum jam dari atas): depan Utara -> Timur (+x Three)
  const s = Math.SQRT1_2;
  const R = bodyRotationThree([s, 0, 0, s]);
  assert.ok(close(apply(R, [0, 0, -1]), [1, 0, 0]), String(apply(R, [0, 0, -1])));
  // kanan body (Three +x) setelah yaw 90 -> Selatan (+z Three)
  assert.ok(close(apply(R, [1, 0, 0]), [0, 0, 1]));
  // quaternion Three berupa satuan
  const q = quatThree([s, 0, 0, s]);
  assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-9);
});

test('koordinat: pitch hidung naik membuat depan body naik (Three +y)', () => {
  const a = Math.PI / 8; // rotasi sumbu y body (FRD) +, hidung naik
  const R = bodyRotationThree([Math.cos(a / 2), 0, Math.sin(a / 2), 0]);
  assert.ok(apply(R, [0, 0, -1])[1] > 0.3);
});

test('loader: TBD dilaporkan, cfg tidak dikarang', () => {
  const drone = J('drone.json');
  const motor = J('motors/f60-pro-1950kv.json');
  const rep = collectTBD(drone);
  assert.ok(rep.includes('mass_properties.empty_mass_kg'));
  assert.ok(rep.length > 5);
  const { cfg, missing } = buildPhysicsCfg({ drone, motor, prop: J('props/' + readdirSync(new URL('../data/props', import.meta.url))[0]), battery: {} });
  assert.equal(cfg, null);
  assert.ok(missing.includes('drone.mass_properties.empty_mass_kg'));
  assert.ok(missing.includes('battery'));
  assert.ok(!missing.some((k) => k.startsWith('motor.') || k.startsWith('prop.')), 'motor dan prop sudah terisi dari uji pabrikan dan CAD');
});
