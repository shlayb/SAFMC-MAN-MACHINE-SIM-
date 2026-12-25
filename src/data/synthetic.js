// NILAI SINTETIS (dipakai uji dan demo render). Bukan spesifikasi drone SAFMC dan tidak boleh dipakai untuk perbandingan baterai/prop.
// Dipakai hanya untuk memeriksa kebenaran persamaan; data asli ada di data/*.json (banyak yang masih TBD).
import { massProperties } from '../physics/mass.js';

const a = 0.08; // setengah jarak lengan (m), sintetis

/**
 * Inersia satu rotor (bagian motor yang berputar + prop), kg m^2. ESTIMASI, belum diukur:
 * prop 5 inch ~5 g dengan jari-jari girasi ~0,03 m, ditambah bell motor ~15 g pada ~12,5 mm; kisaran wajar 4e-6..8e-6.
 * Tanpa ini yaw hanya mengandalkan torsi drag prop yang lambat, dan drone berayun lama setelah stick yaw dilepas (sesi 036).
 */
export const ROTOR_INERTIA = 6e-6;

export function makeCfg({ flatBattery = false, rotorInertia = ROTOR_INERTIA } = {}) {
  const mass = massProperties([{ m: 0.8, r: [0, 0, 0], J: [2e-3, 0, 0, 0, 2e-3, 0, 0, 0, 3.5e-3] }]);
  return {
    mass,
    motors: [
      { pos: [-a, +a, 0], spin: +1 }, // M1 belakang-kanan, CW
      { pos: [+a, +a, 0], spin: -1 }, // M2 depan-kanan, CCW
      { pos: [-a, -a, 0], spin: -1 }, // M3 belakang-kiri, CCW
      { pos: [+a, -a, 0], spin: +1 }, // M4 depan-kiri, CW
    ],
    motor: { kv: 1950, etaLoad: 0.8, kT: 1.1e-6, kQ: 1.5e-8, tauM: 0.03, rotorInertia },
    battery: flatBattery
      ? { cellsSeries: 6, capacityAh: 1.5, rInt: 0, ocvTable: [[0, 3.8], [1, 3.8]], efficiency: 0.8, avionicsA: 0 }
      : { cellsSeries: 6, capacityAh: 1.5, rInt: 0.02, ocvTable: [[0, 3.3], [1, 4.2]], efficiency: 0.8, avionicsA: 0.5 },
    aero: { rho: 1.225, cdA: [0, 0, 0], kRotor: 0 },
    g: 9.80665,
  };
}

