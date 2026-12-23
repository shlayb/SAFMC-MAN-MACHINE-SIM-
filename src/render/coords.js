// SPDX-License-Identifier: GPL-3.0-only
// Konversi koordinat HANYA di lapisan render [PRD 6.1].
// Fisika: world NED (N,E,D), body FRD (f,r,d), q [w,x,y,z] body->world.
// Three.js: x kanan, y atas, z ke arah penonton (kamera default melihat -z).
// Peta world: Three = (E, -D, -N). Peta body: Three_body = (r, -d, -f).
// Denah arena (arena.json): x kanan, y atas, z atas; N = y, E = x, D = -z  => Three = (x, z, -y).

export const nedToThree = ([n, e, d]) => [e, -d, -n];
export const arenaToThree = ([x, y, z = 0]) => [x, z, -y];

// matriks 3x3 baris-mayor
const Mw = [[0, 1, 0], [0, 0, -1], [-1, 0, 0]]; // world NED -> Three
const Mb = [[0, 1, 0], [0, 0, -1], [-1, 0, 0]]; // body FRD -> Three body (matriks sama)

const mul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const tr = (A) => [0, 1, 2].map((i) => [A[0][i], A[1][i], A[2][i]]);

export function quatToMat([w, x, y, z]) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

/** Rotasi body(Three) -> world(Three) dari quaternion fisika. */
export function bodyRotationThree(q) {
  return mul(mul(Mw, quatToMat(q)), tr(Mb));
}

/** Matriks 3x3 ke kuaternion [x,y,z,w] (urutan Three.js). */
export function matToQuatXYZW(m) {
  const t = m[0][0] + m[1][1] + m[2][2];
  let w, x, y, z;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    w = 0.25 * s; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    w = (m[2][1] - m[1][2]) / s; x = 0.25 * s; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = 0.25 * s; z = (m[1][2] + m[2][1]) / s;
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
    w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = 0.25 * s;
  }
  return [x, y, z, w];
}

export const quatThree = (q) => matToQuatXYZW(bodyRotationThree(q));

// Kerangka Z-atas (denah arena, mesin penarik, CAD unit) -> Three: (x, z, -y).
const Mz = [[1, 0, 0], [0, 0, 1], [0, -1, 0]];

/** Matriks 9 baris-utama benda Z-atas (relatif denah arena) -> kuaternion Three untuk mesh yang dibuat pada sumbu Z-atas. */
export function zUpQuatThree(m) {
  return matToQuatXYZW(mul(Mz, [[m[0], m[1], m[2]], [m[3], m[4], m[5]], [m[6], m[7], m[8]]]));
}
