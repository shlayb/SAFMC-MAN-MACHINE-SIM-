# Sesi 030 - Payload tidak nyantol: arah hidung dan pengaitan ulang
Tanggal: 2026-12-23
## Masalah
- Pemilik melaporkan (terbang manual dengan TX16S MK3): 6 beanbag hijau sudah di pusat, drone naik dan parkir lagi beberapa kali, tidak ada yang terkait. Layar juga menulis "Drone jatuh" padahal drone sedang melayang.
## Penyebab
- Bug: sekali unit naik lebih dari 20 cm, kelompok itu ditandai "sudah diangkat" dan payload yang tertinggal dibekukan. Parkir ulang tidak pernah bisa mengait.
- Bug: status jatuh menempel sampai tombol N ditekan, walau drone terbang lagi setelah mendarat keras.
- Desain: celah corong mengizinkan yaw duduk sampai +-6,3 derajat, tetapi oval beanbag berada di samping hook. Hijau terkait 6 dari 6 hanya pada -5 sampai +7 derajat (+ = searah jarum jam), merah kebalikannya. Di luar itu 0 dari 6. Stick yaw yang tersenggol saat naik (1540 us) juga menghasilkan 0.
## Dikerjakan
- Payload yang tertinggal bangun lagi saat unit mendekat, dan dipasangkan ulang ke hook terdekat (`tendLeft`, `pairHook`).
- Payload yang lepas di zona pickup-nya sendiri kembali jadi payload lapangan (`payload_back`). ASUMSI: aturan lomba tentang ini belum dicek.
- Saklar lepas tanpa muatan membuka semua hook.
- Layar: "Arah hidung ke rail", merah bila tidak aman, dan perintah putar kiri/kanan. Batas di `hook.nose_window_deg`.
- Status jatuh hilang setelah terbang lagi 0,5 detik.
## Hasil
- Percobaan kedua dengan hidung lurus: 6 dari 6, hijau dan merah. Hook yang dibuka saat turun justru lebih buruk (4 sampai 5 dari 6).
- Bola terkait pada -7 sampai +7 derajat, kubus -6 sampai +6.
- Pilot Virtual seed 7, 11, 12, 14: 43, 40, 48, 48, sama seperti sesi 029.
- `npm test`: 81 tes lulus.
## Belum selesai / masalah
- USUL untuk alat asli: geser oval beanbag 6 mm supaya segaris hook (y -22 menjadi -28). Di simulasi, kedua warna lalu terkait 6 dari 6 pada seluruh rentang -7 sampai +7 derajat. Diterapkan di sesi 031.
- Miring (stick pitch/roll) saat naik masih bisa membuat 1 sampai 4 payload tertinggal.
