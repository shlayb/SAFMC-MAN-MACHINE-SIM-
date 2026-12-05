# Sesi 021 - M6 Optimizer urutan misi (4 strategi, CLI & Web) + perbaikan deploy Vercel
Tanggal: 2026-12-05
## Dikerjakan
- Tambah 4 strategi urutan misi di `src/pilot/virtualPilot.js`: `green_first` (Ice Cream -> Oven), `red_first` (Oven -> Ice Cream), `mixed_ice_first` (campur 50/50 Ice -> Oven), `mixed_oven_first` (campur 50/50 Oven -> Ice); pemilihan serving counter terdekat; serta fase `swapping` otomatis saat SoC < 20% (pulang Launchpad, disarm, tunggu `tSwapS` 15 s estimasi, ganti baterai S-05, re-arm & lanjut).
- Baru: `src/analysis/benchmark.js` (`runMissionEpisode`, `runMissionEpisodeAsync`, `runBatchSweep`, `aggregateAndRank`, `formatSweepCsv`, `BATTERY_PRESETS`) dan CLI `scripts/benchmark.js` (`npm run benchmark`).
- Uji baru `tests/benchmark.test.js`: 4 strategi lolos penuh (8/8 poin, 0 crash, 0 overfly), ranking terurut dari tercepat, deterministik per seed. `npm test`: 40 tes lulus.
- Web UI (`web/index.html`, `web/style.css`, `web/ui.js`, `web/main.js`):
  - Modal **📊 Optimizer** di topbar untuk menjalankan perulangan multi-strategi x kapasitas x baterai x seed langsung di browser dengan progress bar live, tabel ranking pemenang, tombol **★ Terapkan Pemenang ke Sim**, dan **⬇ Ekspor Hasil CSV**.
  - Pilihan strategi urutan misi & waktu ganti baterai di Settings tab `Pilot`.
  - Verifikasi browser (subagen, screenshot): 0 JS console error, 2 run cepat selesai dan tabel pemenang hijau tampil rapi.
- Perbaikan deploy Vercel (pemilik melaporkan 404 di `/`): tambah `vercel.json` (redirect `/` -> `/web/index.html` agar path relatif `./style.css`, `./main.js`, `../src/`, `../data/` tetap valid) dan `index.html` root sebagai fallback redirect.
## File diubah
- Baru: `src/analysis/benchmark.js`, `scripts/benchmark.js`, `tests/benchmark.test.js`, `vercel.json`, `index.html`, `progress/021-2026-12-05-m6-optimizer-dan-vercel.md`
- Diubah: `package.json`, `src/pilot/virtualPilot.js`, `web/index.html`, `web/style.css`, `web/ui.js`, `web/main.js`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Redirect `/` -> `/web/index.html` (bukan rewrite) supaya seluruh import relatif ES module dan fetch JSON di `web/main.js` bekerja identik di Vercel maupun lokal.
## Belum selesai / masalah
- Benchmark penuh 48 poin pada kapasitas 6 berhenti di ~20 poin (kapasitas 4 mencapai 32/48 poin) — perlu investigasi kenapa trip ke-2/ke-3 pada kapasitas 6 terhenti (kemungkinan beban berat 6 beanbag = 510 g + 5000 mAh atau interaksi `chooseNextTask`/waktu).
- Fisika tetap SINTETIS (hasil ranking belum terkalibrasi M1.5).
## Langkah berikutnya
- Investigasi hasil benchmark penuh 48 poin agar semua strategi/kapasitas bisa menuntaskan 48/48 poin dan tampilkan rekomendasi urutan tercepat yang bersih.
- Konfirmasi deploy Vercel pemilik sudah terbuka tanpa 404.
