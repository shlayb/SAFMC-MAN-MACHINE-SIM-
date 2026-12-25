# Sesi 043 - Kelancaran kiriman dan jeda gambar teman
Tanggal: 2026-12-25
## Cara mengukur
- Permintaan pemilik: main dengan dua pemain otomatis, periksa kelancaran kiriman, dan kurangi jeda bila bisa.
- Dua Chromium terpisah, masing-masing diterbangkan Pilot Virtual selama 36 s di halaman asli (berangkat, parkir, mengait 6 beanbag). Paket UDP WebRTC lewat relay yang memberi jeda, naik turun, dan paket hilang. Yang tampil di satu laptop dibandingkan dengan posisi sebenarnya di laptop lain.
- Jaringannya TIRUAN; angka jeda dan paket hilang adalah asumsi. Gambar 3D dimatikan supaya 60 fps seperti komputer dengan GPU. Alat ukurnya tidak disimpan di repo.
## Hasil (versi lama -> baru, dijalankan bersamaan)
| Jaringan tiruan (RTT, paket hilang) | Gambar teman tertinggal | Frame macet | Salah posisi terbesar |
|---|---|---|---|
| Bagus (30 ms, 0,1%) | 164 -> 48 ms | 0,0 -> 0,0% | 4,4 -> 0,8 cm |
| Antar rumah (70 ms, 0,3%) | 176 -> 76 ms | 0,5 -> 0,0% | 29 -> 2,4 cm |
| Hotspot (120 ms, 1,8%) | 200 -> 128 ms | 8,1 -> 0,0% | 71 -> 3,1 cm |
| Buruk (290 ms, 3,6%) | 244 -> 352 ms | 23,5 -> 4,5% | 194 -> 83 cm |
- Kiriman naik dari 9 menjadi 23 kB/s per arah.
- `npm test`: 139 tes lulus (2 baru).
## Dikerjakan
- Potret arena lewat kanal WebRTC kedua yang boleh kehilangan paket. Sebelumnya satu paket hilang menahan semua paket di belakangnya sampai 0,3 sampai 0,9 s.
- Payload dikirim ulang sampai teman mengonfirmasi, jadi potret yang hilang tidak merusak arena teman.
- Potret dikirim tiap frame (paling cepat 80 per detik), sebelumnya 17 per detik.
- Penyangga gambar mengikuti jaringan (20 sampai 300 ms, cukup untuk 90% potret terakhir), sebelumnya tetap 150 ms. Potret yang terlambat ditebak paling lama 80 ms.
- Cap waktu potret memakai jam frame, bukan jam kirim; sentakan per frame (p95) turun dari sekitar 12 menjadi 2 mm.
- Skor, spool, dan hook tidak lagi dikirim di setiap potret.
- `PROTOCOL` 2: kedua pemain harus memuat ulang halaman.
## Bug yang diperbaiki
- Ronde bisa ditutup dengan skor sebelum poin terakhir masuk, bila pesan teman tiba di antara dua frame. Sudah ada sejak sesi 040.
## File diubah
- `src/net/{snapshot,room,peer}.js`, `web/{main,room}.js`, `tests/net-room.test.js`, `tests/net-snapshot.test.js`, `HANDOFF.md`
## Keputusan
- Tidak ada keputusan baru dari pemilik.
## Belum selesai / masalah
- Belum diukur di dua laptop dan dua jaringan sungguhan.
- Di jaringan buruk gambar sengaja lebih terlambat supaya lebih mulus, dan masih kadang macet.
## Langkah berikutnya
- Pemilik mencoba dengan teman di dua jaringan berbeda dan mengirim angka ping.
