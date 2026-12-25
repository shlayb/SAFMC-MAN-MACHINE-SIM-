# Sesi 038 - Payload tidak lagi menembus tembok
Tanggal: 2026-12-25
## Masalah
- Pemilik: beanbag yang dilempar menembus tembok.
- Sebab: payload mesin penarik (bawaan) dihitung `src/physics/hookRig.js`, yang belum mengenal tembok maupun batas lapangan. Drone dan payload mode lama (tanpa mesin) punya pemeriksaan sendiri, jadi tidak kena.
## Dikerjakan
- Tembok jadi balok padat bagi beanbag, bola foam, dan kubus: setebal dan setinggi gambarnya, mengikuti Pengaturan > Tinggi dinding. Berlaku saat dilempar maupun masih tergantung di hook. Batas lapangan 20 x 20 m menahan di semua ketinggian, sama dengan drone.
- Memakai impuls dan koreksi posisi, bukan pegas seperti lantai, karena pegas lantai amblas beberapa cm pada lemparan cepat (tebal tembok 8 cm).
- Pantulan dan gesekan memakai angka ESTIMASI yang sudah ada di `src/world/payload.js`; belum ada angka baru.
- Payload boleh berhenti di puncak tembok.
- Perbaikan ikutan: putaran di atas 50 rad/s (habis membentur tembok) menambah energinya sendiri sampai hitungan rusak (NaN). Energinya sekarang dijaga di `spin()`.
## Hasil
| | Sebelum | Sesudah |
|---|---|---|
| Lemparan acak 1 sampai 20 m/s ke semua tembok, ujung, dan puncak | 291 dari 300 tembus, 143 keluar lapangan | 0 dari 4800 |
| Halaman web, 6 beanbag dilempar 6 m/s dari pantry | 6 tembus | 0 tembus |
| Pilot Virtual, mesin penarik, 8 seed: hijau dulu / merah dulu | 8/8 / 6/8 skor penuh | sama persis, termasuk waktunya |
- `npm test`: 114 tes lulus (6 baru).
## File diubah
- Baru: `tests/payload-wall.test.js`
- Diubah: `src/physics/hookRig.js`, `src/world/winch.js`, `src/mission/engine.js`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Tidak ada keputusan baru dari pemilik.
## Belum selesai / masalah
- Pantulan dan gesekan terhadap tembok belum diukur. Bahan dan tinggi tembok asli masih TBD.
- Tabrakan drone dengan tembok memakai titik tengah drone: pada tinggi 2,0 sampai 2,1 m corongnya (10,6 cm di bawah titik itu) masih bisa memotong puncak tembok. Terbang di sana sudah dihitung pelanggaran overfly.
- Tabrakan antar beanbag dan antar kubus belum dimodelkan.
## Langkah berikutnya
- Pemilik mencoba lempar beanbag ke tembok secara manual.
