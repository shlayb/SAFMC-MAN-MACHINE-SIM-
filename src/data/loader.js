// SPDX-License-Identifier: GPL-3.0-only
// Pemuat data/*.json. Tidak mengarang nilai: field berlabel TBD / null dilaporkan, bukan diisi.
// Fungsi murni; pembacaan file dilakukan pemanggil (Node: fs, browser: fetch).

/** Kumpulkan path semua field TBD (source === 'TBD' atau value === null) di objek JSON. */
export function collectTBD(obj, path = '', out = []) {
  if (obj && typeof obj === 'object') {
    if (!Array.isArray(obj) && ('value' in obj || obj.source === 'TBD') && (obj.value === null || obj.source === 'TBD')) {
      out.push(path || '(root)');
      return out;
    }
    for (const [k, v] of Object.entries(obj)) collectTBD(v, path ? `${path}.${k}` : k, out);
  }
  return out;
}

const val = (o) => (o && typeof o === 'object' && 'value' in o ? o.value : o);

/**
 * Rakit cfg fisika dari data drone. Mengembalikan { cfg, missing }.
 * cfg = null bila ada field wajib yang masih TBD. Frame FRD (x depan, y kanan, z bawah).
 */
export function buildPhysicsCfg({ drone, motor, prop, battery }) {
  const need = {
    'drone.mass_properties.empty_mass_kg': val(drone.mass_properties.empty_mass_kg),
    'drone.mass_properties.inertia_kgm2': val(drone.mass_properties.inertia_kgm2),
    'drone.motor_layout.positions_body_m': val(drone.motor_layout.positions_body_m),
    'motor.kv_rpm_per_v': val(motor.kv_rpm_per_v),
    'motor.effective_resistance_ohm': val(motor.effective_resistance_ohm),
    'motor.rotor_inertia_kgm2': val(motor.rotor_inertia_kgm2),
    'prop.kT': val(prop.kT),
    'prop.kQ': val(prop.kQ),
    'battery': battery && Object.keys(battery).length ? 1 : null,
  };
  const missing = Object.entries(need).filter(([, v]) => v === null || v === undefined).map(([k]) => k);
  if (missing.length) return { cfg: null, missing };
  // Semua field ada: perakitan penuh ditambahkan saat data M1.5 tersedia (skema thrust_table/baterai belum final).
  return { cfg: null, missing: ['perakitan cfg penuh belum diimplementasikan (skema baterai/prop menunggu M1.5)'] };
}

/** Ringkasan kelengkapan data. */
export function dataReport(files) {
  const rep = {};
  for (const [name, obj] of Object.entries(files)) rep[name] = collectTBD(obj);
  return rep;
}
