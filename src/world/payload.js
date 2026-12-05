// SPDX-License-Identifier: GPL-3.0-only
// Fisika lintasan payload terlepas [PRD 6.7b, M-08].
// Awal: p_p = p + R (r_p - c), v_p = v + R (w x (r_p - c)).
// Gerak: v_p' = [0, 0, g] - (rho CdA / (2 m)) |v_p| v_p.
// Tumbukan lantai & dinding: restitusi dan gesekan (estimasi sampai uji jatuh M1.5 selesai).
// Modul murni tanpa Three.js.
import { add, sub, cross, mulMV, quatToMatrix } from '../physics/math.js';
import { closestPointOnSegment2D, DEFAULT_WORLD_PARAMS } from './arena.js';

// Parameter estimasi per jenis payload (restitution, friction, cdA masih TBD di data/mission.json).
export const PAYLOAD_PHYSICS_ESTIMATE = {
  green_beanbag: { mass_kg: 0.085, radius_m: 0.06, restitution: 0.15, friction: 0.65, cdA: 0.012, source: 'estimasi' },
  red_beanbag: { mass_kg: 0.085, radius_m: 0.06, restitution: 0.15, friction: 0.65, cdA: 0.012, source: 'estimasi' },
  foam_ball: { mass_kg: 0.042, radius_m: 0.045, restitution: 0.52, friction: 0.25, cdA: 0.005, source: 'estimasi' },
  cube_beanbag: { mass_kg: 0.030, radius_m: 0.03, restitution: 0.18, friction: 0.60, cdA: 0.004, source: 'estimasi' },
};

export const REST_CRITERIA_ESTIMATE = {
  speedMps: 0.05, // TBD di data/mission.json
  timeS: 0.25,    // TBD di data/mission.json
  source: 'estimasi',
};

const RHO = 1.225;
const G = 9.80665;

/**
 * Buat objek payload jatuh dari state drone (array 18 angka, NED/FRD).
 * mountBodyM: posisi pasang payload di body FRD (m); cgBodyM: CG drone saat ini di body FRD.
 */
export function spawnDroppedPayload({ id, type, droneState, mountBodyM = [0, 0, 0.06], cgBodyM = [0, 0, 0], releasedAirborne = true, spec }) {
  const est = PAYLOAD_PHYSICS_ESTIMATE[type] ?? PAYLOAD_PHYSICS_ESTIMATE.green_beanbag;
  const props = { ...est, ...(spec ?? {}) };
  const p = [droneState[0], droneState[1], droneState[2]];
  const v = [droneState[3], droneState[4], droneState[5]];
  const q = [droneState[6], droneState[7], droneState[8], droneState[9]];
  const w = [droneState[10], droneState[11], droneState[12]];
  const R = quatToMatrix(q);
  const rel = sub(mountBodyM, cgBodyM);
  const p0 = add(p, mulMV(R, rel));
  const v0 = add(v, mulMV(R, cross(w, rel)));
  // pastikan mulai di atas lantai
  if (p0[2] > -props.radius_m) p0[2] = -props.radius_m;

  return {
    id,
    type,
    p: p0, // NED [N, E, D]
    v: v0, // NED [vN, vE, vD]
    ...props,
    releasedAirborne,
    restTimer: 0,
    resting: false,
    scored: false,
    flightTime: 0,
  };
}

function accelPayload(v, m, cdA, g = G) {
  const spd = Math.hypot(v[0], v[1], v[2]);
  const k = (RHO * cdA) / (2 * m);
  return [-k * spd * v[0], -k * spd * v[1], g - k * spd * v[2]];
}

/** Majukan satu payload terlepas selama dt detik (RK4 + tumbukan lantai/dinding). */
export function stepPayload(pl, arena, dt, opts = {}) {
  if (pl.resting) return pl;
  const restSpeed = opts.restSpeedMps ?? REST_CRITERIA_ESTIMATE.speedMps;
  const restTime = opts.restTimeS ?? REST_CRITERIA_ESTIMATE.timeS;
  const wallHeight = arena.wall_height_m?.value ?? opts.wallHeightM ?? DEFAULT_WORLD_PARAMS.wallHeightM.value;
  const wallHalfT = opts.wallHalfThicknessM ?? DEFAULT_WORLD_PARAMS.wallHalfThicknessM.value;
  const [W, H] = arena.size_m.value;

  // RK4 untuk [p, v]
  const m = pl.mass_kg;
  const cdA = pl.cdA;
  const p = pl.p;
  const v = pl.v;
  const a1 = accelPayload(v, m, cdA);
  const v2 = [v[0] + 0.5 * dt * a1[0], v[1] + 0.5 * dt * a1[1], v[2] + 0.5 * dt * a1[2]];
  const a2 = accelPayload(v2, m, cdA);
  const v3 = [v[0] + 0.5 * dt * a2[0], v[1] + 0.5 * dt * a2[1], v[2] + 0.5 * dt * a2[2]];
  const a3 = accelPayload(v3, m, cdA);
  const v4 = [v[0] + dt * a3[0], v[1] + dt * a3[1], v[2] + dt * a3[2]];
  const a4 = accelPayload(v4, m, cdA);

  for (let i = 0; i < 3; i++) {
    p[i] += (dt / 6) * (v[i] + 2 * v2[i] + 2 * v3[i] + v4[i]);
    v[i] += (dt / 6) * (a1[i] + 2 * a2[i] + 2 * a3[i] + a4[i]);
  }
  pl.flightTime += dt;

  // Konversi sementara ke arena (x=E, y=N, z=-D)
  let ax = p[1], ay = p[0], az = -p[2];
  let vx = v[1], vy = v[0], vz = -v[2];
  const r = pl.radius_m;

  // Batas arena
  if (ax < r) { ax = r; vx = Math.abs(vx) * pl.restitution; }
  if (ax > W - r) { ax = W - r; vx = -Math.abs(vx) * pl.restitution; }
  if (ay < r) { ay = r; vy = Math.abs(vy) * pl.restitution; }
  if (ay > H - r) { ay = H - r; vy = -Math.abs(vy) * pl.restitution; }

  // Dinding interior
  const minDist = r + wallHalfT;
  if (az < wallHeight) {
    for (const w of arena.walls) {
      const { cx, cy, dist } = closestPointOnSegment2D(ax, ay, w.p1[0], w.p1[1], w.p2[0], w.p2[1]);
      if (dist < minDist) {
        const nx = dist > 1e-6 ? (ax - cx) / dist : 0;
        const ny = dist > 1e-6 ? (ay - cy) / dist : 1;
        ax = cx + nx * minDist;
        ay = cy + ny * minDist;
        const vn = vx * nx + vy * ny;
        if (vn < 0) {
          vx -= (1 + pl.restitution) * vn * nx;
          vy -= (1 + pl.restitution) * vn * ny;
        }
      }
    }
  }

  // Lantai (z = r)
  let onFloor = false;
  const minBounceV = Math.max(0.2, 2.0 * G * dt);
  if (az <= r) {
    az = r;
    onFloor = true;
    if (vz < -minBounceV) {
      // pantulan + impuls gesekan tangensial
      const jn = -(1 + pl.restitution) * vz;
      vz = -vz * pl.restitution;
      const vt = Math.hypot(vx, vy);
      if (vt > 1e-6) {
        const dv = Math.min(vt, pl.friction * jn);
        const s = (vt - dv) / vt;
        vx *= s;
        vy *= s;
      }
    } else {
      vz = 0;
      // gesekan luncur/gelinding di lantai
      const vt = Math.hypot(vx, vy);
      if (vt > 1e-6) {
        const dv = pl.friction * G * dt;
        const s = Math.max(0, vt - dv) / vt;
        vx *= s;
        vy *= s;
      }
    }
  }

  p[0] = ay; p[1] = ax; p[2] = -az;
  v[0] = vy; v[1] = vx; v[2] = -vz;

  const spd = Math.hypot(vx, vy, vz);
  if (onFloor && spd <= restSpeed) {
    pl.restTimer += dt;
    if (pl.restTimer >= restTime) {
      pl.resting = true;
      v[0] = 0; v[1] = 0; v[2] = 0;
    }
  } else {
    pl.restTimer = 0;
  }
  return pl;
}
