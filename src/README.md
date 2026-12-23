Kode simulator.
- `physics/` (M2): modul murni tanpa Three.js, bisa diuji di Node.
  - `math.js` vektor/kuaternion/matriks 3x3
  - `mass.js` massa, CG, inersia dinamis (F-04)
  - `battery.js` SoC dan voltage sag (F-03)
  - `unitContact.js` kontak badan drone dengan lantai, BASE, dan TOP BASE
  - `hookRig.js` carrier benda tegar + kontak hook (Z ke atas); mengembalikan gaya/momen reaksi ke drone
  - `drone.js` dinamika 6-DOF + motor + drag, RK4 (F-01, F-02); `step`, `derivative`, `hoverSolution`
- `control/rcCalibration.js`: kalibrasi remote USB dan saklar 3 posisi kamera (tanpa DOM; tampilannya di `web/remote.js`)
- Uji: `../tests/`, `npm test`. `tests/fixture.js` berisi nilai SINTETIS, bukan spesifikasi drone.
