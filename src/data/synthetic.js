// Parameter fisika bawaan simulator. BELUM TERKALIBRASI terhadap drone SAFMC: motor dan prop dicocokkan ke tabel uji pabrikan,
// sisanya ESTIMASI. Jangan dipakai untuk memilih baterai atau prop sebelum drone ditimbang dan diuji (M1.5).
import { massProperties } from '../physics/mass.js';

const a = 0.08; // setengah jarak lengan (m), sintetis

/**
 * F60 Pro 1950KV, dicocokkan ke 5 titik uji pabrikan (gas 20..100%) di data/motors/f60-pro-1950kv.json: tests/motor.test.js.
 * Bobot terbesar di 260 g per motor, dekat hover. kT, kQ, R, i0: hasil pencocokan.
 * R = hambatan efektif motor + ESC + komutasi. i0 = arus untuk rugi gesekan dan inti; pabrikan menulis 1 A pada 10 V,
 * rugi inti lebih besar pada 25 V.
 * iMax: rating ESC 55 A (data/drone.json).
 */
export const MOTOR_F60 = { kv: 1950, R: 0.160, i0: 2.0, iMax: 55, kT: 1.64e-6, kQ: 1.94e-8 };

/**
 * Inersia satu rotor (kg m^2), dihitung dari CAD pemilik (web/models/motor-prop.json) x massa jenis bahan (ESTIMASI bahan):
 * prop polikarbonat 4,1 g = 3,1e-6; can baja + magnet 8,2 g = 1,45e-6; bell dan poros = 0,07e-6. Timbang prop dan bell untuk memastikan.
 * Tanpa inersia rotor, drone berayun lama setelah stick yaw dilepas (sesi 036).
 */
export const ROTOR_INERTIA = 4.6e-6;

/**
 * Aerodinamika, semuanya ESTIMASI.
 * kRotor: drag rotor; pada hover 1 kg memberi perlambatan sekitar 0,25 v per detik.
 * advance: pitch prop 4,6 inch per putaran (T5146-3). ground: kenaikan paling besar 20%, seperti hasil ukur Conyers dkk. untuk susunan quad.
 */
export const AERO = {
  rho: 1.225, cdA: [0.010, 0.010, 0.015], kRotor: 5e-5, propRadius: 0.0651, advance: 0.0186,
  ground: { floorD: 0, radiusFactor: 2, maxGain: 0.2 },
  wake: { loss: 0.2, turbulence: 0.25 },
};

/** ideal: tanpa efek udara selain thrust dan torsi prop, untuk memeriksa persamaan (tests/fixture.js). */
export function makeCfg({ flatBattery = false, rotorInertia = ROTOR_INERTIA, ideal = false } = {}) {
  const mass = massProperties([{ m: 0.8, r: [0, 0, 0], J: [2e-3, 0, 0, 0, 2e-3, 0, 0, 0, 3.5e-3] }]);
  return {
    mass,
    motors: [
      { pos: [-a, +a, 0], spin: +1 }, // M1 belakang-kanan, CW
      { pos: [+a, +a, 0], spin: -1 }, // M2 depan-kanan, CCW
      { pos: [-a, -a, 0], spin: -1 }, // M3 belakang-kiri, CCW
      { pos: [+a, -a, 0], spin: +1 }, // M4 depan-kiri, CW
    ],
    motor: { ...MOTOR_F60, rotorInertia },
    battery: flatBattery
      ? { cellsSeries: 6, capacityAh: 1.5, rInt: 0, ocvTable: [[0, 3.8], [1, 3.8]], avionicsA: 0 }
      : { cellsSeries: 6, capacityAh: 1.5, rInt: 0.02, ocvTable: [[0, 3.3], [1, 4.2]], avionicsA: 0.5 },
    aero: ideal ? { rho: 1.225, cdA: [0, 0, 0], kRotor: 0 } : structuredClone(AERO),
    g: 9.80665,
  };
}
