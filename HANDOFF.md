# Handoff
## Status (2026-12-05)
- Dokumentasi selesai: PRD v1.1 (misi G-1..G-8), ringkasan arena, spek, referensi fisika dan INAV, log di progress/.
- M1 selesai: data/*.json (arena asumsi, mission, drone, control, motor, prop, baterai), tiap nilai berlabel sumber. Nilai komponen masih banyak TBD.
- M2 selesai: src/physics (6-DOF, motor, baterai, massa dinamis, RK4); `npm test` 6 tes lulus (T-01, T-02, T-06, dll). Memakai nilai SINTETIS di tests/fixture.js, bukan data drone.
- Keputusan 2026-12-05: pilot virtual (G-9, M5.5) setelah M5; mulai mode Angle, Acro menyusul.`r`n- Keputusan 2026-12-05: acuan INAV 9.0.1, tanpa SITL; src/control satu-satunya flight controller.`r`n- Lisensi repo: GPL-3.0 (LICENSE).
- `diff all` drone diterima: INAV 9.0.1 (docs/inav-diff-all-9.0.1.txt), ringkasan dan risiko di docs/control-inav.md.
- M3 selesai (sesi 014): src/control (rc, filters, pid, level, mixer, controller); T-03/T-04/T-05/T-07a/T-07b lulus pada fisika sintetis; E-01..E-04 lulus sebagai HITUNG TANGAN dari source (bukan firmware). `npm test` 20 lulus. Sebut "INAV control-law approximation", bukan "setara INAV".
- M4 tahap 1 (sesi 016): web/ arena 3D + FPV/chase + keyboard/gamepad (demo, fisika sintetis), src/render/coords.js, src/data/loader.js (lapor TBD). Jalankan: node serve.js lalu buka http://localhost:8080/web/index.html. npm test 24 lulus.`r`n- Belum ada: cfg fisika dari data drone (masih TBD), tabrakan dinding, pemetaan TX16S terverifikasi, misi (M5), uji kesetaraan terhadap firmware (SITL/harness TBD), filter gyro/Kalman/D-boost.

## Keputusan
- Teknologi Three.js; kendali mengacu INAV (tanpa tujuan tuning PID drone asli).
- Frame dan prop 5 inch (kisaran 51xx), motor F60 Pro 1950KV, DJI O4 Lite, radio TX16S.
- Mekanisme payload ditunda, diganti variabel waktu.
- Aturan mengacu booklet v1.0.
- Frame arena.json: x ke kanan, y ke atas, z ke atas; NED: N = y, E = x, D = -z. Koordinat dinding/zona = estimasi dari gambar booklet (tidak berskala).
- Kode: JS ESM tanpa dependensi, Node 22+, uji dengan node:test. State fisika berupa array datar (IDX di drone.js).
- Lisensi GPL-3.0 (`GPL-3.0-only`).


## Langkah berikutnya
1. (Selesai sesi 015) Acuan INAV 9.0.1, tanpa SITL; E-01..E-04 = hitung tangan.
2. M4 lanjut: uji terbang manual + pemetaan TX16S (axis, switch SA/SB) oleh pemilik; tabrakan dinding/batas arena; lalu M5 (tabrakan dinding, pickup/drop, skor), kemudian M5.5 pilot virtual (G-9).
3. Review data/arena.json terhadap layout tim.
4. Konfirmasi arti "6 payload" dan t_pickup/t_drop (estimasi 5 s / 2 s).
5. Data kalibrasi (M1.5): berat, wheelbase, thrust test, baterai, tipe prop, susunan sel EVE 50PL.
6. Fisika tertunda: batas arus ESC, kontak lantai, f(J_adv). Kendali tertunda: filter gyro, Kalman, D-boost, rc smoothing.
7. Konfirmasi booklet v2.0 dan arah putar prop drone asli (tanda yaw). Format pesanan serving counter, tinggi dinding, letak net: TBD.



