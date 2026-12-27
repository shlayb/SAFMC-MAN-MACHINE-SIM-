// SPDX-License-Identifier: GPL-3.0-only
// Gambar pelindung prop (pilihan drone). Bentuk dari models/prop-guard.json: sumbu CAD drone, Z atas, hidung -y.
import * as THREE from 'three';

let pending = null;
const load = () => (pending ??= fetch(new URL('./models/prop-guard.json', import.meta.url)).then((r) => {
  if (!r.ok) throw new Error(`prop-guard.json: ${r.status}`);
  return r.json();
}).then(({ parts }) => parts.map(({ color, p, i }) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.map((v) => v / 100), 3));
  g.setIndex(i);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return [flat, new THREE.MeshLambertMaterial({ color })];
})));

/** Group dalam mm pada sumbu CAD; tersembunyi sampai dipilih. */
export function buildGuard() {
  const group = new THREE.Group();
  group.visible = false;
  load().then((parts) => {
    for (const [g, m] of parts) {
      const o = new THREE.Mesh(g, m);
      o.castShadow = o.receiveShadow = true;
      group.add(o);
    }
  }).catch((e) => console.error('Model pelindung prop gagal dimuat:', e));
  return group;
}

/** Untuk bentuk drone tanpa mesin penarik: badan Three (meter, hidung -z, atas +y). */
export function buildPlainGuard() {
  const holder = new THREE.Group(), guard = buildGuard();
  holder.matrixAutoUpdate = false;
  holder.matrix.set(-0.001, 0, 0, 0, 0, 0, 0.001, -0.003, 0, 0.001, 0, 0, 0, 0, 0, 1);
  holder.add(guard);
  return { holder, guard };
}
