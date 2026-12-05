# Sesi 015 - Keputusan: acuan 9.0.1, tanpa SITL
Tanggal: 2026-12-05
## Dikerjakan
- Pemilik memutuskan: acuan INAV 9.0.1 (d44f2cf6); tanpa SITL INAV terpisah; kendali JS di src/control menjadi satu-satunya flight controller di simulator.
- PRD 10.1 diperbarui: E-01..E-04 = perhitungan tangan dari source 9.0.1; E-05 dibatalkan.
## File diubah
- docs/PRD.md, HANDOFF.md, progress/015
## Keputusan
- Tidak ada uji terhadap keluaran firmware. Klaim tetap "INAV control-law approximation".
## Belum selesai / masalah
- Gap pemodelan (filter gyro, Kalman, D-boost, rc smoothing) lihat progress/014; tanpa SITL, dampaknya hanya bisa dinilai lewat uji terbang pemilik.
## Langkah berikutnya
- M4: render Three.js dan pemuat data/*.json ke fisika.
