// SPDX-License-Identifier: GPL-3.0-only
// Kamera yang mengikuti drone tidak boleh berada di balik tembok padat.

/** Jarak kamera dari permukaan tembok (m). */
const MARGIN_M = 0.15;
/** Kamera naik bila tersisa kurang dari jarak ini (m), paling tinggi MAX_EL. */
const ROOM_M = 1.4, MAX_EL = (80 * Math.PI) / 180, STEP_EL = (6 * Math.PI) / 180;

/**
 * Jarak kamera terjauh (m) dari sasaran tanpa terhalang tembok.
 * target, cam: [x, y, z] pada denah arena (z ke atas). walls: arena.walls. heightM: tinggi tembok.
 */
export function clearDistance(target, cam, walls, heightM, minM = 0.5) {
  const d = cam.map((v, i) => v - target[i]), full = Math.hypot(...d), flat = Math.hypot(d[0], d[1]);
  let best = full;
  for (const { p1, p2 } of walls) {
    const ex = p2[0] - p1[0], ey = p2[1] - p1[1], det = d[0] * ey - d[1] * ex;
    if (Math.abs(det) < 1e-9) continue; // sejajar
    const wx = p1[0] - target[0], wy = p1[1] - target[1];
    const s = (wx * ey - wy * ex) / det, u = (wx * d[1] - wy * d[0]) / det; // s: sepanjang garis pandang, u: sepanjang tembok
    if (s <= 0 || u < 0 || u > 1) continue;
    const cross = Math.abs(det) / (Math.hypot(ex, ey) * (flat || 1)); // sinus sudut datang
    const at = s * full - (MARGIN_M / Math.max(cross, 0.2)) * (full / (flat || 1));
    if (at < best && target[2] + s * d[2] < heightM) best = at;
  }
  return Math.max(Math.min(minM, full), best);
}

/** Arah kamera pada denah arena. az, el: radian, sama dengan ORBIT di web/main.js. */
export const orbitDir = (az, el) => [Math.cos(el) * Math.sin(az), -Math.cos(el) * Math.cos(az), Math.sin(el)];

/** Sudut naik terkecil (rad, mulai dari el) yang memberi ruang cukup bagi kamera berjarak dist. */
export function clearElevation(target, az, el, dist, walls, heightM) {
  for (let e = el; e < MAX_EL; e += STEP_EL) {
    if (clearDistance(target, target.map((v, i) => v + dist * orbitDir(az, e)[i]), walls, heightM, 0) >= Math.min(dist, ROOM_M)) return e;
  }
  return Math.max(el, MAX_EL);
}
