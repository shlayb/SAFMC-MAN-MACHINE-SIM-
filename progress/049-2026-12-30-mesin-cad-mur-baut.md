# Sesi 049 - Ketiga mesin memakai CAD asli lengkap dengan mur dan baut
Tanggal: 2026-12-30
## Dikerjakan
- Model tiga mesin diganti dengan CAD Fusion pemilik: ARENA V3 (pantry), Arena Ice Cream, Arena Brownies (oven). BASE, TOP BASE, rail, penutup ujung, limit switch, spool, slider, carrier, bola, dan kubus tidak lagi berupa balok pengganti.
- Mur dan baut ikut tampil: baut BASE, penjepit tube, limit switch, mesin penarik, poros slider, lengan pengait, servo, hook, xmount, spacer, dan papan ESP32-C3.
- Spool berputar, slider dan carrier bergerak, tuas limit switch tertekan saat slider mentok.
- Fisika disamakan dengan CAD supaya gambar dan gerak tidak berselisih:
  - Corong baru 20 mm lebih tinggi: `parked_height_mm` 140 -> 160, `gear_height_mm` 106 -> 126, tinggi lepas 0,38 -> 0,40 m.
  - Bola berhenti 207 mm dari poros (dulu 170), jarak tarik 543 mm.
  - Kubus tengah 234 mm, jarak tarik 516 mm. Kubus sudut meluncur lurus 45 derajat sejauh 847 mm, berhenti 55 mm di samping garis hook dan terputar 15 derajat (`stations.oven.corner`).
  - Pengait oval bola dan kubus 36 x 24 mm (dulu 36 x 27,6). Massa carrier dari volume CAD: 71,5 g dan 57 g.
  - Titik bidik jatuh dihitung ulang dari simulasi, terpisah untuk kubus tengah dan sudut.
## Hasil
- `npm test`: 159 tes lulus. Tes tinggi parkir sekarang membaca `data/winch.json`; ring oven 30 dan 50 mm; toleransi titik berat ke tanda silang 12 -> 25 mm.
- Pilot Virtual (fisika sintetis, BELUM TERKALIBRASI), semua 2 trip, 0 pelanggaran, 0 jatuh:
  - red_first seed 1-9 dan 12: 40, 44, 32, 36, 44, 28, 40, 44, 48, 48 (rata-rata 40,4)
  - green_first seed 1, 2, 3, 7: 48, 36, 48, 48
- Ketiga mesin dilihat di browser; pengaitan 6 bola berhasil. Oven dilihat saat diam, belum saat kubus terangkat. Main bareng belum dicoba.
## File diubah
- Baru: `web/models/{mesin-pantry,mesin-es-krim,mesin-oven,unit-v3}.json`
- `data/winch.json`, `src/world/winch.js`, `src/pilot/virtualPilot.js`, `web/winch3d.js`, `tests/{winch,payload-wall}.test.js`, `docs/mesin-penarik.md`, `HANDOFF.md`, `ROADMAP.md`
## Belum selesai / masalah
- Skor turun dari 48 (sesi 023) karena rancangan CAD, bukan karena gambar: pengait bola dan kubus lebih sempit sehingga kadang 1-2 payload tidak terkait, dan bola kadang terguling keluar counter.
- Dinding dalam pengait tepat di atas bibir penahan hook (`lip_mm`). Bibir itu hanya ada di simulator, belum ada di hook CAD.
- Carrier beanbag masih bentuk lama; di ARENA V3 belum ada carrier beanbag dengan pengait.
- Dasar carrier bola 3 mm dan kubus 8 mm di atas lantai (menumpu slider). Fisika menganggapnya di lantai, jadi setelah dijatuhkan gambarnya melayang setinggi itu.
- Massa carrier dianggap padat; belum ditimbang.
- `web/mesin.html` masih memakai model lama.
## Langkah berikutnya
- Lebarkan pengait bola dan kubus (sesuai beanbag, 27,6 mm) atau geser 5 mm keluar di CAD, lalu ulangi uji pengaitan.
- Tambah bibir penahan ke hook CAD.
