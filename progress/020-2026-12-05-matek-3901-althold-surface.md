# Sesi 020 - Matek 3901-L0X dan mode INAV NAV ALTHOLD / SURFACE
Tanggal: 2026-12-05
## Dikerjakan
- Pemilik mengonfirmasi sensor **Matek 3901-L0X** (PMW3901 optical flow + VL53L0X LiDAR via MSP) dan pemakaian mode **NAV ALTHOLD** / **SURFACE**. Dikonfirmasi cocok dengan `docs/inav-diff-all-9.0.1.txt` (`rangefinder_hardware=MSP`, `opflow_hardware=MSP`, `opflow_scale=9.148`, `baro_hardware=SPL06`, serta `aux 1..4`: ANGLE, NAV ALTHOLD + SURFACE, NAV POSHOLD).
- Membaca source INAV 9.0.1 (`navigation_multicopter.c`, `navigation.c`, `sqrt_controller.c`, `fp_pid.c`, `fc_msp_box.c`, `settings.yaml`) dan memperbarui `data/drone.json` serta `data/control.json` dengan sensor 3901-L0X, SPL06, dan parameter default INAV 9.0.1 (`nav_mc_pos_z_p=50`, `nav_mc_vel_z_pid=[100,50,10]`, `nav_mc_hover_thr=1300`, `climb_rate=200 cm/s`, `alt_hold_deadband=50`, `max_terrain_follow_alt_cm=100`).
- Baru: `src/control/althold.js` (`AltitudeController`, `sqrtControllerApply`, `readMatek3901Lidar`):
  - **SURFACE:** stick throttle memetakan target AGL `0..max_terrain_follow_alt_cm`; jika LiDAR VL53L0X valid (`slantRange <= maxRangeM` dan `tilt <= 35 deg`), kejar target AGL; jika sinyal LiDAR hilang atau target <= 10 cm, turun halus `-50 cm/s` seperti INAV asli.
  - **NAV ALTHOLD:** stick di luar `alt_hold_deadband` mengatur climb/descent rate sampai `+-200 cm/s`; lepas ke posisi netral mengunci ketinggian saat ini.
  - Kaskade Z INAV (50 Hz): `sqrtController` posisi -> batas percepatan (+0,5 G / -0,8 G) -> PID kecepatan + anti-windup + PT1 4 Hz + `nav_mc_hover_thr`.
- Integrasi ke `src/control/controller.js` (`input.altMode`: `'off' | 'althold' | 'surface'`), `src/pilot/virtualPilot.js` (mendukung pilot virtual di ketiga mode ketinggian), dan `web/` (tombol `Thr | AltHold | Surface` di topbar + shortcut `V`, indikator status LiDAR `3901-L0X` di HUD, serta pengaturan AltHold/Surface di tab `INAV/Cam` Settings).
- Uji baru `tests/althold.test.js`: 5 tes lulus (model LiDAR 3901-L0X, `sqrtControllerApply`, SURFACE tahan target, SURFACE turun halus saat >2 m sampai mengunci lagi, NAV ALTHOLD naik & kunci). Uji Pilot Virtual closed-loop di mode `surface` & `althold` juga lolos (`score 5, 0 crash, 0 overfly, 0 pelanggaran`). `npm test`: 38 tes lulus, 0 gagal.
- Verifikasi browser (subagen, screenshot): 0 JS console error, mode default `Surface` aktif (`auto+surf`, `3901-L0X OK`), pindah ke `AltHold` (`auto+alt`) lancar, dan bagian Settings `AltHold & Surface (Matek 3901-L0X)` tampil rapi.
## File diubah
- Baru: `src/control/althold.js`, `tests/althold.test.js`, `progress/020-2026-12-05-matek-3901-althold-surface.md`
- Diubah: `data/drone.json`, `data/control.json`, `src/control/controller.js`, `src/pilot/virtualPilot.js`, `web/index.html`, `web/ui.js`, `web/main.js`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Jangkauan VL53L0X (2,0 m) dan batas kemiringan (35 deg) diberi label `estimasi` dan bisa diatur di Settings.
- Default `nav_max_terrain_follow_alt` mengikuti INAV 9.0.1 (`100 cm`) di `data/control.json`, bisa dinaikkan sampai `200 cm` di Settings.
## Belum selesai / masalah
- `NAV POSHOLD` (optical flow PMW3901 untuk tahan posisi XY, ada di `aux 2` diff drone) belum diimplementasikan; baru ketinggian (Althold & Surface).
- Fisika tetap SINTETIS (M1.5 masih TBD).
## Langkah berikutnya
- Tanyakan apakah pemilik juga memakai `NAV POSHOLD` (optical flow XY) di dalam arena, dan apakah ingin lanjut M6 (batch runner multi-seed untuk G-1..G-5 + layar perbandingan baterai/strategi).
