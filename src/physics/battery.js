// Baterai dan motor listrik: SoC, voltage sag, arus motor [PRD 6.3, 6.6, F-03].
//   V = Ns*OCV(SoC) - I*R_int
//   i_j = (u_j V - e_j) / R_m, dijepit +-iMax (batas ESC); e_j = ggl balik = W_j / Kv; u_j = 0 -> ESC mati, i_j = 0
//   I = sum u_j i_j + I_avionik            (arus baterai; negatif sesaat saat rotor direm)
//   SoC' = -I / (3600 * C_Ah)
// Selama tidak ada motor yang terjepit, V diselesaikan langsung:
//   V (1 + R_int/R_m sum u^2) = E - R_int I_av + R_int/R_m sum(u e)
// Motor yang terjepit diperlakukan sebagai arus tetap, lalu V dihitung ulang.

/** Di bawah SoC 0 tegangan sel runtuh sampai nol setelah kapasitas terlampaui sebanyak ini (ESTIMASI). */
export const COLLAPSE_SOC = 0.04;
/** Di bawah tegangan pack ini FC dan ESC mati, motor berhenti didorong (ESTIMASI). */
export const BROWNOUT_V = 9;

/** Interpolasi linier OCV per sel dari tabel [[soc, volt], ...] terurut naik; di atas rentang dijepit, di bawah 0 runtuh. */
export function ocvPerCell(table, soc) {
  if (soc < 0) return table[0][1] * Math.max(0, 1 + soc / COLLAPSE_SOC);
  if (soc <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (soc >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    if (soc <= table[i][0]) {
      const [s0, v0] = table[i - 1];
      const [s1, v1] = table[i];
      return v0 + ((v1 - v0) * (soc - s0)) / (s1 - s0);
    }
  }
  return last[1];
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Tegangan pack V, arus pack I, dan arus tiap motor (ditulis ke cur) untuk throttle 0..1 dan putaran rotor W (rad/s).
 * bat: { cellsSeries, capacityAh, rInt, ocvTable, avionicsA }, motor: { kv (rpm/V), R, iMax }
 */
export function electrical(bat, motor, soc, throttle, W, cur = [0, 0, 0, 0]) {
  const E = bat.cellsSeries * ocvPerCell(bat.ocvTable, soc);
  if (E < BROWNOUT_V) { cur[0] = cur[1] = cur[2] = cur[3] = 0; return { V: E, I: 0 }; }
  const Ke = 60 / (2 * Math.PI * motor.kv), Rb = bat.rInt, Iav = bat.avionicsA ?? 0, lim = motor.iMax ?? Infinity;
  let capped = 0, V = E;
  for (let pass = 0; pass < 4; pass++) {
    let suu = 0, sue = 0, fixed = Iav;
    for (let j = 0; j < 4; j++) {
      const u = clamp01(throttle[j]);
      if (capped & (1 << j)) fixed += u * cur[j];
      else { suu += u * u; sue += u * W[j] * Ke; }
    }
    V = Math.max(0, (E - Rb * fixed + (Rb / motor.R) * sue) / (1 + (Rb / motor.R) * suu));
    let more = false;
    for (let j = 0; j < 4; j++) {
      if (capped & (1 << j)) continue;
      const u = clamp01(throttle[j]), i = u > 0 ? (u * V - W[j] * Ke) / motor.R : 0;
      cur[j] = i > lim ? lim : i < -lim ? -lim : i;
      if (cur[j] !== i) { capped |= 1 << j; more = true; }
    }
    if (!more) break;
  }
  let I = Iav;
  for (let j = 0; j < 4; j++) I += clamp01(throttle[j]) * cur[j];
  return { V, I };
}
