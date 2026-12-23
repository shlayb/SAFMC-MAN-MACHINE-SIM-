# Sesi 031 - Oval beanbag digeser 6 mm supaya segaris hook
Tanggal: 2026-12-23
## Keputusan pemilik
- Pusat oval carrier beanbag: y -22 menjadi -28 mm (koordinat slider kelompok CCW; kelompok CW cerminannya).
## Dikerjakan
- `data/winch.json`: `loop_mm.y` -28, `dock_yaw_bias_deg` 0, `nose_window_deg` [-6, 6].
- Halaman Mesin penarik: oval di `mesin-sim.js`, dan penopang di dinding ujung carrier dilebarkan dari 37 ke 43 mm dengan kemiringan 45 derajat yang sama.
## Hasil (simulasi, bukan alat asli)
- Hijau dan merah terkait 6 dari 6 pada -7 sampai +7 derajat, 0 pada +-8. Celah corong hanya mengizinkan sekitar +-6,3 derajat.
- Beanbag yang tergantung miring ke samping 7,5 derajat (dulu 4,1), karena titik berat sekarang sekitar 12 mm di samping oval.
- Pilot Virtual, 7 misi mode Surface: 6 mencapai 48/48, seed 15 mendapat 44 (satu kubus meleset). Sebelumnya 5 dari 7.
- `npm test`: 82 tes lulus.
## Belum selesai / masalah
- CAD asli carrier perlu diubah oleh pemilik; berkas asli di folder induk tidak disentuh.
