// Baterai: SoC, voltage sag [PRD 6.6, F-03].
//   V = Ns*OCV(SoC) - I*R_int
//   I = P_mek / (eta * V) + I_avionik
//   SoC' = -I / (3600 * C_Ah)
// V dan I saling bergantung; kuadratik di bawah diselesaikan langsung (tanpa iterasi):
//   V^2 - (E - R*I_av) V + R*P_el = 0,  E = Ns*OCV,  P_el = P_mek/eta
// Bila daya diminta melebihi yang bisa disalurkan (diskriminan < 0), diskriminan dijepit ke 0.
// Batas arus ESC 55 A belum diterapkan (menunggu verifikasi datasheet, lihat HANDOFF).

/** Interpolasi linier OCV per sel dari tabel [[soc, volt], ...] terurut naik; di luar rentang dijepit. */
export function ocvPerCell(table, soc) {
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

/**
 * bat: { cellsSeries, capacityAh, rInt, ocvTable, efficiency, avionicsA }
 * Mengembalikan { V, I } untuk SoC dan daya mekanis poros total (W) tertentu.
 */
export function batteryOutput(bat, soc, mechPowerW) {
  const E = bat.cellsSeries * ocvPerCell(bat.ocvTable, soc);
  const R = bat.rInt;
  const Iav = bat.avionicsA ?? 0;
  const Pel = mechPowerW / bat.efficiency;
  const b = E - R * Iav;
  const disc = Math.max(0, b * b - 4 * R * Pel);
  const V = (b + Math.sqrt(disc)) / 2;
  const I = Pel / V + Iav;
  return { V, I };
}
