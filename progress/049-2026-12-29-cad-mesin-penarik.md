# Sesi 049 - CAD mesin penarik, coupling, dan corong tinggi
Tanggal: 2026-12-29
## Dikerjakan
- Mesin penarik pantry digambar ulang sebagai CAD di 3D Builds, lalu diubah bersama pemilik lewat komentar. Rincian ukuran, alasan, dan link ada di `docs/mesin-penarik-cad.md`.
- Dibuat: dudukan dan pegas pengait, baut motor, lubang tali tanpa selongsong, selongsong kopling versi cetak, shaft 8 mm pejal dengan coupling 4 x 8, dudukan motor tinggi.
- Corong digambar ulang dari `web/models/arena-v3.json` dan ditinggikan 20 mm, supaya drone tetap bisa parkir di atas mesin versi coupling.
- File STEP, STL, dan 3MF dikirim ke pemilik lewat chat, tidak disimpan di repo (repo publik).
## File diubah
- Baru: `docs/mesin-penarik-cad.md`, `.mcp.json` (koneksi ke Fusion MCP di laptop pemilik)
- `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Pemilik: lihat bagian "Keputusan pemilik" di `docs/mesin-penarik-cad.md`.
- Pemilik ingin melanjutkan lewat Fusion 360 MCP dari laptop, dengan pengetahuan proyek dari repo ini.
## Belum selesai / masalah
- Belum ada yang dicetak atau diuji. Pengait PETG belum mencapai target kekuatan.
- Isi Fusion pemilik belum pernah diperiksa; sesi cloud tidak bisa menjangkau Fusion.
- Simulator dan `web/mesin.html` masih memakai mesin dan corong lama. Bila corong baru dipakai: `parked_height_mm` 140 menjadi 160 dan `gear_height_mm` 106 menjadi 126 di `data/winch.json`, ditambah gambar corong dan massa unit. BELUM disetujui pemilik.
## Langkah berikutnya
- Di laptop: periksa koneksi Fusion, lalu bandingkan desain di Fusion dengan tabel di `docs/mesin-penarik-cad.md`. Hanya membaca, jangan mengubah desain sebelum pemilik setuju.
- Cetak contoh: 1 selongsong, 1 ring, 1 pelat gigi, untuk memeriksa kecocokan.
- Tanya pemilik apakah simulator disesuaikan dengan corong baru.
