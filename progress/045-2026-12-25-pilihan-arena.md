# Sesi 045 - Sepuluh usulan arena untuk dinilai
Tanggal: 2026-12-25
## Dikerjakan
- Permintaan pemilik: baca PLAYFIELD di booklet v2.1 (22 Des 2026), buat 10 arena lain yang sesuai aturan, tampilkan dulu dalam 3D untuk disetujui.
- `data/arenas.json`: 10 usulan layout (Tiga Bilik, Ular Mendatar, Ular Tegak, Spiral, Dua Kamar, Dua Gerbang, Pulau Tengah, Kincir, Dapur Berhadapan, Panel Bebas). Semua berlabel estimasi, bukan layout resmi panitia.
- `src/world/layouts.js` mengubahnya menjadi arena berskema sama dengan `data/arena.json`; `src/world/arenaRules.js` memeriksa 10 butir aturan.
- `web/arena.html`: penampil 3D dengan sudut 3D, atas, dan terbang menyusuri rute; tombol ACC/Revisi, catatan, dan salin hasil.
- Denah di booklet v2.1 sama dengan v1.0, jadi `data/arena.json` tidak berubah.
## Hasil
- Semua layout lolos: jarak antar tembok minimal 3,2 m, tembok ke jaring minimal 3,2 m, stasiun dan counter tidak terlihat dari belakang garis merah, semua zona bisa dicapai tanpa lewat atas tembok. Denah booklet lolos pemeriksa yang sama.
- Pilot Virtual menerbangkan misi penuh di tiap layout (2 seed, fisika sintetis): 0 tabrakan, 0 lewat atas tembok, 16 dari 20 misi 48/48. Empat sisanya 44/48. Dua yang ditelusuri: satu kubus memantul keluar counter, tidak terkait layout.
- `npm test`: 158 tes lulus (15 baru).
## File diubah
- Baru: `data/arenas.json`, `src/world/{layouts,arenaRules}.js`, `web/{arena.html,arena-preview.js}`, `tests/arenas.test.js`
- Diubah: `tests/web-page.test.js`, `data/README.md`, `src/README.md`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Garis merah tetap di y = 5 dengan pantry dan Launchpad di bawahnya, seperti gambar booklet; pilot virtual dan hitungan trip bergantung pada ini.
- Belum disambungkan ke simulator sebelum pemilik menyetujui.
## Belum selesai / masalah
- Tinggi tembok dan jaring masih TBD; penampil memakai 2 m.
- Booklet v2.1 mengubah aturan yang belum diikuti simulator: carrier maks 200 g (dulu 250 g); payload harus dilepas satu per satu (3.3.5.3), sedangkan simulator melepas 6 beanbag sekaligus; ganti baterai di wilayah pantry (3.3.6.5).
- Booklet v2.1 bagian 3.3.4.4c mengizinkan alat bantu yang selalu menempel di lantai asalkan di dalam pickup zone. Ini menjawab sebagian pertanyaan izin mesin penarik; tetap perlu dipastikan ke panitia.
## Langkah berikutnya
- Pemilik menilai layout di `web/arena.html`. Setelah ACC: pilihan arena di Pengaturan simulator, termasuk untuk main bareng.
