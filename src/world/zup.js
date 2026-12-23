// SPDX-License-Identifier: GPL-3.0-only
// Konversi kerangka mesin penarik (Z ke atas) <-> fisika drone (world NED, body FRD).
//
//   Denah arena  : x timur, y utara, z atas (ENU).  NED = [y, x, -z].
//   Mesin        : ENU dipusatkan di pantry lalu diputar yaw (berlawanan jarum jam dari atas).
//   Unit terbang : sumbu CAD, z atas. Hidung drone pada sudut cadForward dari +x CAD.
//   Badan FLU    : x depan, y kiri, z atas.  FRD = [x, -y, -z].
//
// Semua peta di atas adalah rotasi murni (determinan +1), jadi momen (vektor semu)
// dipetakan sama seperti gaya. Matriks 3x3 = array 9 baris-utama seperti physics/math.js.
import { quatToMatrix, mulMV, transposeMulMV } from '../physics/math.js';

const RAD = Math.PI / 180;

export function mulMM(a, b) {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) o[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j];
  }
  return o;
}
export const transpose = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const rotZ = (deg) => {
  const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
};

const ENU_FROM_NED = [0, 1, 0, 1, 0, 0, 0, 0, -1];
const FRD_FROM_FLU = [1, 0, 0, 0, -1, 0, 0, 0, -1];

export class MachineFrame {
  /** centerXY: pusat mesin di denah arena (m); yawDeg: putaran mesin; cadForwardDeg: arah hidung pada sumbu CAD unit. */
  constructor(centerXY, yawDeg, cadForwardDeg) {
    this.center = [centerXY[0], centerXY[1]];
    this.yawDeg = yawDeg;
    this.cadForwardDeg = cadForwardDeg;
    this.localFromNed = mulMM(rotZ(-yawDeg), ENU_FROM_NED);
    this.frdFromUnit = mulMM(FRD_FROM_FLU, rotZ(-cadForwardDeg));
  }

  // --- posisi ---
  posToLocal([n, e, d]) { return mulMV(this.localFromNed, [n - this.center[1], e - this.center[0], d]); }
  posToNed(p) {
    const v = transposeMulMV(this.localFromNed, p);
    return [v[0] + this.center[1], v[1] + this.center[0], v[2]];
  }
  // --- vektor bebas: kecepatan, gaya, momen, kecepatan sudut ---
  vecToLocal(v) { return mulMV(this.localFromNed, v); }
  vecToNed(v) { return transposeMulMV(this.localFromNed, v); }

  /** Rotasi unit(CAD, z atas) -> mesin(z atas) dari kuaternion fisika body(FRD)->world(NED). */
  unitRotation(q) { return mulMM(mulMM(this.localFromNed, quatToMatrix(q)), this.frdFromUnit); }

  /**
   * State fisika drone (18 angka) -> unit di kerangka mesin.
   * p = pusat massa drone, o = origin unit; cgBody = posisi CG terhadap origin badan (FRD).
   */
  unitFromState(x, cgBody = [0, 0, 0]) {
    const q = [x[6], x[7], x[8], x[9]];
    const Rb = quatToMatrix(q);
    const p = this.posToLocal([x[0], x[1], x[2]]);
    const off = this.vecToLocal(mulMV(Rb, cgBody));
    return {
      p,
      o: [p[0] - off[0], p[1] - off[1], p[2] - off[2]],
      v: this.vecToLocal([x[3], x[4], x[5]]),
      w: this.vecToLocal(mulMV(Rb, [x[10], x[11], x[12]])),
      R: mulMM(mulMM(this.localFromNed, Rb), this.frdFromUnit),
    };
  }

  /** Gaya dan momen (terhadap CG) di kerangka mesin -> { force: NED, moment: badan FRD } untuk physics/drone.js. */
  wrenchToPhysics(F, T, q) {
    return { force: this.vecToNed(F), moment: transposeMulMV(quatToMatrix(q), this.vecToNed(T)) };
  }

  /** Yaw NED (rad) -> azimut hidung di kerangka mesin (derajat, berlawanan jarum jam dari +x mesin). */
  yawToLocalDeg(yawRad) { return 90 - yawRad / RAD - this.yawDeg; }
  localDegToYaw(deg) { return (90 - deg - this.yawDeg) * RAD; }
}
