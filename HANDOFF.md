# Handoff
## Status (2026-12-05)
- Dokumentasi selesai: PRD v1.1 (misi G-1..G-8), ringkasan arena, spek, referensi fisika dan INAV, log di progress/.
- M1 selesai: data/*.json (arena asumsi, mission, drone, control, motor, prop, baterai), tiap nilai berlabel sumber. Nilai komponen masih banyak TBD.
- M2 selesai: src/physics (6-DOF, motor, baterai, massa dinamis, RK4); `npm test` 6 tes lulus (T-01, T-02, T-06, dll). Memakai nilai SINTETIS di tests/fixture.js, bukan data drone.
- Lisensi repo: GPL-3.0 (LICENSE).
- `diff all` drone diterima: INAV 9.0.1 (docs/inav-diff-all-9.0.1.txt), ringkasan dan risiko di docs/control-inav.md.
- M3 sebagian: src/control/rc.js + tests/control.test.js (E-01 hitung tangan; npm test 10 lulus). Tanda pitch INAV terverifikasi (positif = hidung turun).
- Belum ada: pemuat data/*.json ke fisika, sisa kendali (PID, mixer, Angle, arm/kill), render/arena 3D (M4), misi (M5).

## Keputusan
- Teknologi Three.js; kendali mengacu INAV (tanpa tujuan tuning PID drone asli).
- Frame dan prop 5 inch (kisaran 51xx), motor F60 Pro 1950KV, DJI O4 Lite, radio TX16S.
- Mekanisme payload ditunda, diganti variabel waktu.
- Aturan mengacu booklet v1.0.
- Frame arena.json: x ke kanan, y ke atas, z ke atas; NED: N = y, E = x, D = -z. Koordinat dinding/zona = estimasi dari gambar booklet (tidak berskala).
- Kode: JS ESM tanpa dependensi, Node 22+, uji dengan node:test. State fisika berupa array datar (IDX di drone.js).
- Lisensi GPL-3.0 (`GPL-3.0-only`).


## Langkah berikutnya
1. Konfirmasi acuan INAV 9.0.1 (dipakai sebagai default sesi 012). Arm = SA, kill = SB (diputuskan).
2. M3 lanjut: src/control/rc.js selesai (stick -> rate/angle, E-01 parsial hitung tangan). Berikutnya satu modul per sesi: rate PID + filter (pid.c), mixer + saturasi, Angle/Horizon, arm/kill. Detail di progress/013.
3. Review data/arena.json terhadap layout tim.
4. Konfirmasi arti "6 payload" dan t_pickup/t_drop (estimasi 5 s / 2 s).
5. Data kalibrasi (M1.5): berat, wheelbase, thrust test, baterai, tipe prop, susunan sel EVE 50PL.
6. Fisika tertunda: pemuat data JSON, batas arus ESC, kontak lantai, f(J_adv).
7. Konfirmasi booklet v2.0. Format pesanan serving counter, tinggi dinding, letak net: TBD.




