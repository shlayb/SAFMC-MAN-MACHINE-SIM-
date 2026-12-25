// SPDX-License-Identifier: GPL-3.0-only
// Geometri arena, deteksi tabrakan dinding/lantai, overfly dinding, zona, dan red line [PRD A-01..A-04, 6.7, S-02..S-04].
// Modul murni tanpa Three.js.
// Konvensi:
//   Denah arena (data/arena.json): x ke kanan (Timur), y ke atas (Utara), z ke atas (m).
//   Fisika world NED: p = [N, E, D] = [y, x, -z].

import { quatToMatrix } from '../physics/math.js';

export const DEFAULT_WORLD_PARAMS = {
  // Parameter belum ada di data/arena.json atau drone.json; diberi label estimasi.
  wallHeightM: { value: 2.0, source: 'estimasi', note: 'wall_height_m TBD di data/arena.json; sama dengan visual M4' },
  wallHalfThicknessM: { value: 0.04, source: 'estimasi', note: 'tebal dinding 8 cm' },
  droneRadiusM: { value: 0.18, source: 'estimasi', note: 'radius pendekatan quad 5 inch' },
  droneHalfHeightM: { value: 0.05, source: 'estimasi', note: 'tinggi bawah frame ke pusat' },
  floorCrashSpeedMps: { value: 4.5, source: 'estimasi', note: 'ambang benturan lantai = crash' },
  wallCrashSpeedMps: { value: 3.0, source: 'estimasi', note: 'ambang benturan dinding = crash' },
  wallRestitution: { value: 0.25, source: 'estimasi', note: 'pantulan rangka pada dinding' },
  wallFriction: { value: 0.3, source: 'estimasi', note: 'gesekan rangka atau prop pada dinding' },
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
 * Impuls benturan dinding pada badan tegar: tepi rangka yang paling dekat ke dinding ditolak dan digesek di titik sentuhnya,
 * sehingga benturan ikut memutar drone. x diubah di tempat. n: normal dinding [E, N] menjauhi dinding.
 * mass: { m, J, Jinv } dari massProperties; radius: jarak pusat ke tepi rangka (m).
 */
export function wallImpulse(x, n, mass, radius, e = DEFAULT_WORLD_PARAMS.wallRestitution.value, mu = DEFAULT_WORLD_PARAMS.wallFriction.value) {
  const R = quatToMatrix(x.slice(6, 10)), nw = [n[1], n[0], 0]; // NED
  // arah tepi rangka di bidang rotor yang paling menghadap dinding
  const bx = -(R[0] * nw[0] + R[3] * nw[1]), by = -(R[1] * nw[0] + R[4] * nw[1]), bl = Math.hypot(bx, by) || 1;
  const rb = [(radius * bx) / bl, (radius * by) / bl, 0], toBody = (v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
  const pointVel = () => { // kecepatan titik sentuh, kerangka badan
    const v = toBody([x[3], x[4], x[5]]), [wx, wy, wz] = [x[10], x[11], x[12]];
    return [v[0] - wz * rb[1], v[1] + wz * rb[0], v[2] + wx * rb[1] - wy * rb[0]];
  };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const mul = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const invMass = (d) => 1 / mass.m + dot(d, cross(mul(mass.Jinv, cross(rb, d)), rb));
  const push = (d, j) => {
    const dw = mul(mass.Jinv, cross(rb, d));
    for (let i = 0; i < 3; i++) {
      x[3 + i] += (j / mass.m) * (R[3 * i] * d[0] + R[3 * i + 1] * d[1] + R[3 * i + 2] * d[2]);
      x[10 + i] += j * dw[i];
    }
  };
  const nb = toBody(nw), vn = dot(pointVel(), nb);
  if (vn >= 0) return;
  const jn = (-(1 + e) * vn) / invMass(nb);
  push(nb, jn);
  const v = pointVel(), s = dot(v, nb), t = [v[0] - s * nb[0], v[1] - s * nb[1], v[2] - s * nb[2]], tl = Math.sqrt(dot(t, t));
  if (tl > 1e-6) {
    const d = t.map((c) => c / tl);
    push(d, -Math.min(mu * jn, tl / invMass(d)));
  }
}

/**
 * Terapkan kontak lantai dan tabrakan dinding pada state fisika 18 angka (in-place pada salinan).
 * opts.mass: { m, J, Jinv }; bila ada, benturan dinding ikut memutar drone (wallImpulse), bila tidak hanya kecepatannya yang dipantulkan.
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

  /** Pantulan di dinding bernormal [nx, ny] (E, N) lewat impuls badan tegar, lalu ambil kembali kecepatannya. */
  const bounce = (nx, ny) => {
    x[3] = vy; x[4] = vx; x[5] = -vz;
    wallImpulse(x, [nx, ny], opts.mass, radius);
    vx = x[4]; vy = x[3]; vz = -x[5];
  };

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
      return [lo, opts.mass ? vel : Math.max(0, -0.25 * vel), vn > 0 ? 1 : 0];
    }
    if (pos > hi) {
      const vn = vel;
      wallCollision = true;
      if (vn > impactSpeed) impactSpeed = vn;
      if (vn > wallCrashV) { crashed = true; crashReason = 'wall_crash'; }
      return [hi, opts.mass ? vel : Math.min(0, -0.25 * vel), vn > 0 ? -1 : 0];
    }
    return [pos, vel, 0];
  };
  let hitX, hitY;
  [ax, vx, hitX] = clampBound(ax, vx, radius, W - radius);
  [ay, vy, hitY] = clampBound(ay, vy, radius, H - radius);
  if (opts.mass && hitX) bounce(hitX, 0);
  if (opts.mass && hitY) bounce(0, hitY);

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
          if (opts.mass) {
            if (vn > 0) bounce(nx, ny);
            continue;
          }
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
