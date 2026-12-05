// SPDX-License-Identifier: GPL-3.0-only
// Perencana jalur 2D untuk pilot virtual (G-9): A* berbasis clearance dinding + penghalusan kurva.
// Bekerja pada koordinat denah arena (x timur, y utara) langsung dari data/arena.json.
// Modul murni tanpa Three.js, deterministik.
import { closestPointOnSegment2D } from '../world/arena.js';

export class ArenaPlanner {
  /**
   * arena: isi data/arena.json
   * opts: { cellM, clearanceM, softMarginM }
   */
  constructor(arena, opts = {}) {
    this.arena = arena;
    this.cellM = opts.cellM ?? 0.25;
    this.clearanceM = opts.clearanceM ?? 0.7;
    this.softMarginM = opts.softMarginM ?? 1.4;
    const [W, H] = arena.size_m.value;
    this.W = W;
    this.H = H;
    this.nx = Math.floor(W / this.cellM);
    this.ny = Math.floor(H / this.cellM);
    this.distGrid = new Float32Array(this.nx * this.ny);
    this.buildGrid();
  }

  wallDistance(x, y) {
    let minD = Math.min(x, this.W - x, y, this.H - y);
    for (const w of this.arena.walls) {
      const { dist } = closestPointOnSegment2D(x, y, w.p1[0], w.p1[1], w.p2[0], w.p2[1]);
      if (dist < minD) minD = dist;
    }
    return minD;
  }

  buildGrid() {
    for (let iy = 0; iy < this.ny; iy++) {
      const y = (iy + 0.5) * this.cellM;
      for (let ix = 0; ix < this.nx; ix++) {
        const x = (ix + 0.5) * this.cellM;
        this.distGrid[iy * this.nx + ix] = this.wallDistance(x, y);
      }
    }
  }

  toCell(x, y) {
    const ix = Math.max(0, Math.min(this.nx - 1, Math.floor(x / this.cellM)));
    const iy = Math.max(0, Math.min(this.ny - 1, Math.floor(y / this.cellM)));
    return [ix, iy];
  }

  cellCenter(ix, iy) {
    return [(ix + 0.5) * this.cellM, (iy + 0.5) * this.cellM];
  }

  /** Pastikan titik berada di sel bebas; jika terlalu dekat dinding, geser ke sel bebas terdekat. */
  nearestFreeCell(x, y) {
    const [sx, sy] = this.toCell(x, y);
    if (this.distGrid[sy * this.nx + sx] >= this.clearanceM) return [sx, sy];
    let best = [sx, sy];
    let bestScore = Infinity;
    for (let r = 1; r <= 8; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const ix = sx + dx, iy = sy + dy;
          if (ix < 0 || ix >= this.nx || iy < 0 || iy >= this.ny) continue;
          if (this.distGrid[iy * this.nx + ix] >= this.clearanceM) {
            const d2 = dx * dx + dy * dy;
            if (d2 < bestScore) { bestScore = d2; best = [ix, iy]; }
          }
        }
      }
      if (bestScore < Infinity) return best;
    }
    return best;
  }

  /** Cek apakah garis lurus dari a ke b aman dari dinding (jarak >= clearance). */
  lineClear(a, b, clearance = this.clearanceM) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(2, Math.ceil(len / (this.cellM * 0.5)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      if (this.wallDistance(x, y) < clearance) return false;
    }
    return true;
  }

  /** Cari jalur halus [ [x, y], ... ] dari startXY ke goalXY. */
  plan(startXY, goalXY) {
    if (Math.hypot(goalXY[0] - startXY[0], goalXY[1] - startXY[1]) < 0.2) {
      return [startXY, goalXY];
    }
    if (this.lineClear(startXY, goalXY, this.clearanceM * 0.95)) {
      return resamplePath([startXY, goalXY], 0.35);
    }

    const [sx, sy] = this.nearestFreeCell(startXY[0], startXY[1]);
    const [gx, gy] = this.nearestFreeCell(goalXY[0], goalXY[1]);
    const N = this.nx * this.ny;
    const startIdx = sy * this.nx + sx;
    const goalIdx = gy * this.nx + gx;

    const gScore = new Float32Array(N).fill(Infinity);
    const fScore = new Float32Array(N).fill(Infinity);
    const parent = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);

    // Binary min-heap sederhana
    const heap = [startIdx];
    const inHeap = new Uint8Array(N);
    gScore[startIdx] = 0;
    fScore[startIdx] = Math.hypot(gx - sx, gy - sy);
    inHeap[startIdx] = 1;

    const push = (idx) => {
      heap.push(idx);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fScore[heap[p]] <= fScore[heap[i]]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let s = i;
          const l = 2 * i + 1, r = 2 * i + 2;
          if (l < heap.length && fScore[heap[l]] < fScore[heap[s]]) s = l;
          if (r < heap.length && fScore[heap[r]] < fScore[heap[s]]) s = r;
          if (s === i) break;
          [heap[i], heap[s]] = [heap[s], heap[i]];
          i = s;
        }
      }
      return top;
    };

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
    ];

    let found = false;
    while (heap.length) {
      const cur = pop();
      if (cur === goalIdx) { found = true; break; }
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cur % this.nx;
      const cy = (cur - cx) / this.nx;

      for (const [dx, dy, cost] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || nx >= this.nx || ny < 0 || ny >= this.ny) continue;
        const ni = ny * this.nx + nx;
        if (closed[ni]) continue;
        const dWall = this.distGrid[ni];
        if (dWall < this.clearanceM) continue;
        // Penalti lunak bila terlalu dekat dinding agar jalur melewati tengah koridor
        const wallPen = dWall < this.softMarginM ? (this.softMarginM - dWall) * 1.8 : 0;
        const ng = gScore[cur] + cost * (1 + wallPen);
        if (ng < gScore[ni]) {
          parent[ni] = cur;
          gScore[ni] = ng;
          fScore[ni] = ng + Math.hypot(gx - nx, gy - ny);
          push(ni);
        }
      }
    }

    if (!found) return [startXY, goalXY];

    // Rekonstruksi jalur mentah
    const raw = [];
    let cur = goalIdx;
    while (cur !== -1) {
      const cx = cur % this.nx;
      const cy = (cur - cx) / this.nx;
      raw.push(this.cellCenter(cx, cy));
      cur = parent[cur];
    }
    raw.reverse();
    raw[0] = [...startXY];
    raw[raw.length - 1] = [...goalXY];

    // 1. String-pulling (pangkas titik redundan)
    const pulled = [raw[0]];
    let i = 0;
    while (i < raw.length - 1) {
      let far = raw.length - 1;
      while (far > i + 1 && !this.lineClear(raw[i], raw[far], this.clearanceM * 0.95)) far--;
      pulled.push(raw[far]);
      i = far;
    }

    // 2. Chaikin corner rounding (2 iterasi) agar belokan melengkung alami seperti pilot manusia
    let smooth = pulled;
    for (let iter = 0; iter < 2; iter++) {
      if (smooth.length < 3) break;
      const next = [smooth[0]];
      for (let k = 0; k < smooth.length - 1; k++) {
        const a = smooth[k], b = smooth[k + 1];
        const q = [0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]];
        const r = [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]];
        if (k > 0) next.push(q);
        if (k < smooth.length - 2) next.push(r);
      }
      next.push(smooth[smooth.length - 1]);
      // Hanya terima jika tetap bebas dinding
      let ok = true;
      for (let k = 0; k < next.length - 1; k++) {
        if (!this.lineClear(next[k], next[k + 1], this.clearanceM * 0.85)) { ok = false; break; }
      }
      if (ok) smooth = next;
    }

    return resamplePath(smooth, 0.35);
  }
}

export function resamplePath(pts, stepM = 0.35) {
  if (pts.length <= 1) return pts;
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / stepM));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}
