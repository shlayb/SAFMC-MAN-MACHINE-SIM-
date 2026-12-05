// Massa, CG, dan tensor inersia dinamis [PRD 6.2b, F-04].
import { add, sub, scale, dot, invert3 } from './math.js';

/**
 * items: [{ m, r: [x,y,z], J?: [9] }]
 *   m  massa (kg), r posisi CG komponen di frame body (m), J inersia di sekitar CG komponen sendiri (kg m^2, default 0).
 * Semua komponen (badan drone, baterai, carrier, payload) masuk satu daftar; payload dianggap kaku terpasang.
 * Hasil: { m, c, J, Jinv } dengan J terhadap CG gabungan c.
 */
export function massProperties(items) {
  const m = items.reduce((s, it) => s + it.m, 0);
  if (!(m > 0)) throw new Error('massa total harus > 0');
  let c = [0, 0, 0];
  for (const it of items) c = add(c, scale(it.r, it.m));
  c = scale(c, 1 / m);

  const J = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const it of items) {
    const d = sub(it.r, c);
    const d2 = dot(d, d);
    const own = it.J ?? [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) {
        J[3 * a + b] += own[3 * a + b] + it.m * ((a === b ? d2 : 0) - d[a] * d[b]);
      }
    }
  }
  return { m, c, J, Jinv: invert3(J) };
}
