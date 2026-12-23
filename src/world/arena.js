// SPDX-License-Identifier: GPL-3.0-only
// Geometri arena, deteksi tabrakan dinding/lantai, overfly dinding, zona, dan red line [PRD A-01..A-04, 6.7, S-02..S-04].
// Modul murni tanpa Three.js.
// Konvensi:
//   Denah arena (data/arena.json): x ke kanan (Timur), y ke atas (Utara), z ke atas (m).
//   Fisika world NED: p = [N, E, D] = [y, x, -z].

export const DEFAULT_WORLD_PARAMS = {
  // Parameter belum ada di data/arena.json atau drone.json; diberi label estimasi.
  wallHeightM: { value: 2.0, source: 'estimasi', note: 'wall_height_m TBD di data/arena.json; sama dengan visual M4' },
  wallHalfThicknessM: { value: 0.04, source: 'estimasi', note: 'tebal dinding 8 cm' },
  droneRadiusM: { value: 0.18, source: 'estimasi', note: 'radius pendekatan quad 5 inch' },
  droneHalfHeightM: { value: 0.05, source: 'estimasi', note: 'tinggi bawah frame ke pusat' },
  floorCrashSpeedMps: { value: 4.5, source: 'estimasi', note: 'ambang benturan lantai = crash' },
  wallCrashSpeedMps: { value: 3.0, source: 'estimasi', note: 'ambang benturan dinding = crash' },
  maxLandingTiltDeg: { value: 60, source: 'estimasi', note: 'miring ekstrem saat menyentuh lantai = crash' },
};

export const nedToArena = ([n, e, d]) => [e, n, -d];
export const arenaToNed = ([x, y, z = 0]) => [y, x, -z];

/** Titik terdekat pada segmen 2D AB dari titik P. */
export function closestPointOnSegment2D(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  let t = 0;
  if (len2 > 1e-12) t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / len2));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return { cx, cy, dist: Math.hypot(px - cx, py - cy), t };
}

/** Cek apakah dua segmen 2D (p1-p2) dan (q1-q2) saling berpotongan. */
export function segmentsIntersect2D(p1, p2, q1, q2) {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return false;
}

export function pointInRect(x, y, rect) {
  return x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1;
}

export function pointInZone(x, y, zone, margin = 0) {
  const hx = zone.size_m[0] / 2 - margin;
  const hy = zone.size_m[1] / 2 - margin;
  return Math.abs(x - zone.center[0]) <= hx && Math.abs(y - zone.center[1]) <= hy;
}

export function getRegionAt(arena, x, y) {
  for (const r of arena.regions) {
    if (pointInRect(x, y, r.rect)) return r.id;
  }
  return null;
}

export function getZoneAt(arena, x, y, margin = 0) {
  for (const z of arena.zones) {
    if (pointInZone(x, y, z, margin)) return z;
  }
  return null;
}

/** Apakah kontak lantai diperbolehkan di (x, y) [booklet 3.3.3.4, S-02]. */
export function isFloorContactAllowed(arena, allowedIds, x, y) {
  const reg = getRegionAt(arena, x, y);
  if (reg && allowedIds.includes(reg)) return true;
  const z = getZoneAt(arena, x, y);
  if (z && allowedIds.includes(z.id)) return true;
  return false;
}

/**
 * Apakah gerak dari prevXY ke currXY melintasi red_line ke arah keluar pantry (+y).
 * Booklet 3.3.1: trip dihitung tiap drone melintasi garis merah keluar dari pantry.
 */
export function crossedRedLineOut(prevXY, currXY, arena) {
  const rl = arena.red_line;
  const yLine = rl.p1[1];
  if (prevXY[1] < yLine && currXY[1] >= yLine) {
    const t = (yLine - prevXY[1]) / (currXY[1] - prevXY[1]);
    const xCross = prevXY[0] + t * (currXY[0] - prevXY[0]);
    const xMin = Math.min(rl.p1[0], rl.p2[0]);
    const xMax = Math.max(rl.p1[0], rl.p2[0]);
    return xCross >= xMin && xCross <= xMax;
  }
  return false;
}

/**
 * Daftar dinding yang terlewati di atasnya (z >= wallHeight) antara prevXY dan currXY [S-03].
 */
export function detectWallOverflies(prevXY, currXY, z, arena, wallHeight = DEFAULT_WORLD_PARAMS.wallHeightM.value) {
  const h = arena.wall_height_m?.value ?? wallHeight;
  if (z < h) return [];
  const hits = [];
  for (const w of arena.walls) {
    if (segmentsIntersect2D(prevXY, currXY, w.p1, w.p2)) hits.push(w.id);
  }
  return hits;
}

/** Sudut kemiringan (tilt) terhadap vertikal dari kuaternion body(FRD)->world(NED) dalam derajat. */
export function tiltAngleDeg(q) {
  const [w, x, y, z] = q;
  // cos(tilt) = R[2][2] = 1 - 2*(x^2 + y^2)
  const cosT = Math.max(-1, Math.min(1, 1 - 2 * (x * x + y * y)));
  return (Math.acos(cosT) * 180) / Math.PI;
}

/**
 * Terapkan kontak lantai dan tabrakan dinding pada state fisika 18 angka (in-place pada salinan).
 * opts.floorZM: tinggi origin drone saat menyentuh lantai (default 0; unit terbang bercorong lebih tinggi).
 * Mengembalikan { state, onGround, wallCollision, crashed, crashReason, impactSpeed, overflies }.
 */
export function resolveDroneCollisions(prevX, nextX, arena, opts = {}) {
  const x = nextX.slice();
  const wallHeight = arena.wall_height_m?.value ?? opts.wallHeightM ?? DEFAULT_WORLD_PARAMS.wallHeightM.value;
  const wallHalfT = opts.wallHalfThicknessM ?? DEFAULT_WORLD_PARAMS.wallHalfThicknessM.value;
  const radius = opts.droneRadiusM ?? DEFAULT_WORLD_PARAMS.droneRadiusM.value;
  const floorCrashV = opts.floorCrashSpeedMps ?? DEFAULT_WORLD_PARAMS.floorCrashSpeedMps.value;
  const wallCrashV = opts.wallCrashSpeedMps ?? DEFAULT_WORLD_PARAMS.wallCrashSpeedMps.value;
  const maxTilt = opts.maxLandingTiltDeg ?? DEFAULT_WORLD_PARAMS.maxLandingTiltDeg.value;
  const floorZ = opts.floorZM ?? 0;
  const [W, H] = arena.size_m.value;

  const prevXY = [prevX[1], prevX[0]];
  let ax = x[1]; // E
  let ay = x[0]; // N
  let az = -x[2]; // -D
  let vx = x[4]; // vE
  let vy = x[3]; // vN
  let vz = -x[5]; // -vD

  let onGround = false;
  let wallCollision = false;
  let crashed = false;
  let crashReason = null;
  let impactSpeed = 0;

  // 1. Batas luar arena 20x20 m (dinding/net batas)
  const clampBound = (pos, vel, lo, hi) => {
    if (pos < lo) {
      const vn = -vel;
      wallCollision = true;
      if (vn > impactSpeed) impactSpeed = vn;
      if (vn > wallCrashV) { crashed = true; crashReason = 'wall_crash'; }
      return [lo, Math.max(0, -0.25 * vel)];
    }
    if (pos > hi) {
      const vn = vel;
      wallCollision = true;
      if (vn > impactSpeed) impactSpeed = vn;
      if (vn > wallCrashV) { crashed = true; crashReason = 'wall_crash'; }
      return [hi, Math.min(0, -0.25 * vel)];
    }
    return [pos, vel];
  };
  [ax, vx] = clampBound(ax, vx, radius, W - radius);
  [ay, vy] = clampBound(ay, vy, radius, H - radius);

  // 2. Dinding interior (jika di bawah tinggi dinding)
  const minDist = radius + wallHalfT;
  if (az < wallHeight) {
    for (const w of arena.walls) {
      const crossed = segmentsIntersect2D(prevXY, [ax, ay], w.p1, w.p2);
      const { cx, cy, dist } = closestPointOnSegment2D(ax, ay, w.p1[0], w.p1[1], w.p2[0], w.p2[1]);
      if (crossed || dist < minDist) {
        let nx, ny;
        if (crossed || dist <= 1e-6) {
          // Dorong kembali ke sisi posisi sebelumnya agar tidak menembus dinding tipis
          const pClosest = closestPointOnSegment2D(prevXY[0], prevXY[1], w.p1[0], w.p1[1], w.p2[0], w.p2[1]);
          const dx = prevXY[0] - pClosest.cx;
          const dy = prevXY[1] - pClosest.cy;
          const dl = Math.hypot(dx, dy);
          if (dl > 1e-6) { nx = dx / dl; ny = dy / dl; }
          else {
            const wx = w.p2[0] - w.p1[0], wy = w.p2[1] - w.p1[1];
            const wl = Math.hypot(wx, wy) || 1;
            nx = -wy / wl; ny = wx / wl;
          }
          ax = pClosest.cx + nx * minDist;
          ay = pClosest.cy + ny * minDist;
        } else {
          nx = (ax - cx) / dist;
          ny = (ay - cy) / dist;
          ax = cx + nx * minDist;
          ay = cy + ny * minDist;
        }
        const vn = -(vx * nx + vy * ny); // kecepatan masuk ke dinding
        if (vn > 0 || crossed) {
          wallCollision = true;
          const imp = Math.max(0, vn);
          if (imp > impactSpeed) impactSpeed = imp;
          if (imp > wallCrashV) { crashed = true; crashReason = 'wall_crash'; }
          if (vn > 0) {
            // pantulan teredam
            vx += 1.25 * vn * nx;
            vy += 1.25 * vn * ny;
          }
          // redam gesekan tangensial
          vx *= 0.85;
          vy *= 0.85;
        }
      }
    }
  }

  // 3. Overfly dinding (saat di atas tinggi dinding)
  const overflies = detectWallOverflies(prevXY, [ax, ay], az, arena, wallHeight);

  // 4. Kontak lantai (z <= floorZ, default 0)
  if (!opts.softFloor && az <= floorZ) { // softFloor: lantai ditangani kontak gaya (physics/unitContact.js)
    onGround = true;
    const vDown = -vz;
    const tilt = tiltAngleDeg([x[6], x[7], x[8], x[9]]);
    if (vDown > impactSpeed) impactSpeed = vDown;
    if (vDown > floorCrashV || (tilt > maxTilt && prevX[2] < -0.05 - floorZ)) {
      crashed = true;
      crashReason = crashReason ?? 'floor_crash';
    }
    az = floorZ;
    if (vz < 0) vz = 0;
    // gesekan lantai: hentikan gerak horizontal dan sudut saat mendarat
    vx = 0;
    vy = 0;
    x[10] = 0; x[11] = 0; x[12] = 0;
    const [qw, qx, qy, qz] = [x[6], x[7], x[8], x[9]];
    const yaw = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
    x[6] = Math.cos(yaw / 2); x[7] = 0; x[8] = 0; x[9] = Math.sin(yaw / 2);
  }

  x[0] = ay; x[1] = ax; x[2] = -az;
  x[3] = vy; x[4] = vx; x[5] = -vz;

  return { state: x, onGround, wallCollision, crashed, crashReason, impactSpeed, overflies };
}
