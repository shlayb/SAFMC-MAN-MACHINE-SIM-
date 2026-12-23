// Fisika drone lawan data acuan NASA (tests/nasa/). Batas sekitar dua kali selisih terbesar yang terukur (sesi 033).
// Laju timur meleset 0,0008 ft/s dari 2,1 ft/s karena simulator memakai bumi datar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CASES, runCase, eulerMatrix, attitudeGap } from './nasa/cases.js';

const ref = JSON.parse(readFileSync(new URL('./nasa/reference.json', import.meta.url), 'utf8'));
const LIMIT = { altFt: 0.02, vD: 0.003, vE: 0.002, rate: 0.003, attitude: 0.01 };

for (const [id, c] of Object.entries(CASES)) {
  test(`NASA kasus ${id}: ${c.name}`, () => {
    const r = ref.cases[id];
    runCase(id).forEach((s, i) => {
      const at = `t = ${s.t.toFixed(0)} s`, close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what} ${at}: ${a}, NASA ${b}`);
      for (const k of ['altFt', 'vD', 'vE']) close(s[k], r[k][i], LIMIT[k], k);
      s.rates.forEach((v, j) => close(v, r.rates[j][i], LIMIT.rate, `putaran ${'pqr'[j]}`));
      const gap = attitudeGap(s.R, eulerMatrix(...r.euler[i]));
      assert.ok(gap <= LIMIT.attitude, `sikap ${at} meleset ${gap} derajat`);
    });
  });
}
