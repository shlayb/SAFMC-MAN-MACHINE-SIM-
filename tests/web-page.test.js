// SPDX-License-Identifier: GPL-3.0-only
// Halaman web: tiap id, panel, dan ikon yang dipakai kode harus ada di index.html, dan berkas huruf harus ada di repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
const html = read('index.html'), ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);

test('id di index.html unik, dan semua id yang dipakai kode ada', () => {
  assert.equal(new Set(ids).size, ids.length);
  const made = /^s-/; // kontrol Pengaturan dibuat ui.js
  for (const f of ['main.js', 'hud.js', 'remote.js', 'room.js']) {
    for (const [, id] of read(f).matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(made.test(id) || ids.includes(id), `${f}: #${id} tidak ada`);
  }
});

test('tiap tombol melayang punya panel, dan tiap ikon punya gambar', () => {
  const pops = [...html.matchAll(/data-pop="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pops.length >= 6);
  for (const p of pops) assert.match(html, new RegExp(`class="pop" id="${p}"`));
  for (const [, i] of (html + read('main.js')).matchAll(/#(i-\w+)/g)) assert.ok(ids.includes(i), `ikon ${i}`);
});

test('berkas huruf di style.css ada di repo', () => {
  const fonts = [...read('style.css').matchAll(/url\(\.\/(fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.equal(fonts.length, 5);
  for (const f of fonts) assert.ok(existsSync(new URL(`../web/${f}`, import.meta.url)), f);
});

test('halaman pilihan arena: id unik dan semua id yang dipakai kode ada', () => {
  const page = read('arena.html'), have = [...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(have).size, have.length);
  for (const [, id] of read('arena-preview.js').matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(have.includes(id), `#${id} tidak ada`);
});
