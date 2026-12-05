# Sesi 019 - Game UI, tombol Play/Pause, panel Settings lengkap, dan ekspor CSV
Tanggal: 2026-12-05
## Dikerjakan
- Merombak tampilan `web/` menjadi antarmuka bergaya game tanpa dependensi baru (`web/style.css`, `web/index.html`, `web/ui.js`, `web/main.js`, plus `text/css` di `serve.js`):
  - **Start / Pause / Result Overlay:** layar mulai dengan tombol `▶ PLAY SIMULASI`, pilihan mode (`Pilot Virtual G-9` vs `Manual TX16S/Keyboard`), kamera awal (`FPV`/`Chase`/`Atas`), dan ringkasan hasil akhir misi (`Skor`, `Waktu Poin Terakhir`, `Trip`, `Pesanan`, `Sisa Baterai`, `Pelanggaran`, `Main Lagi`, `Ekspor CSV`).
  - **Top Action Bar:** tombol `Play/Pause`, `Reset`, `Pilot Virtual ON/OFF`, pemilih kamera (`FPV`/`Chase`/`Atas`), kecepatan simulasi (`1x`/`2x`/`4x`), dan `⚙ Settings`.
  - **HUD / OSD Game:** kartu skor/timer/trip/pesanan/unlock/overfly + badge payload bawaan + progress bar pickup/drop; OSD baterai (`V`, `A`, `mAh`, `SoC` bar), `ALT`, `SPEED`, `MASSA`, `MODE`, `THR`, `STATUS`; **Dual Stick Visualizer** (Mode 2 live gimbal); tombol aksi cepat (`Arm`, `Kill`, `Link Loss`, `Swap Baterai`, `Drone Cadangan`, `Ekspor CSV` 10 Hz [K-03]).
  - **Settings Drawer (4 tab)** dengan label sumber (`inav`, `aturan`, `estimasi`, `sintetis`, `TBD`):
    - *Misi:* kapasitas angkut (`1..6`), `t_pickup`, `t_drop`, `one_per_action`, kriteria masuk bersih, preset & seed pesanan serving counter, tinggi dinding arena (sinkron 3D & tabrakan/overfly).
    - *Pilot:* seed run, kecepatan jelajah/tikungan, ketinggian jelajah & drop (G-5), sudut miring maks, tunda reaksi manusia, noise persepsi, tremor jempol, bandwidth LPF stick, toggle garis jalur cyan.
    - *Drone:* preset baterai (sintetis 1500 / estimasi 1300 / 2000 / 5000 mAh), massa drone+baterai + indikator live **MTOW <= 2,5 kg** [K-02], `capacityAh`, `rInt`, `tauM`, offset carrier/CG `X/Y/Z` (FRD, untuk G-4), dan angin arena `E/N`.
    - *INAV/Cam:* mode manual (`Acro`/`Angle`/`Horizon`), rate roll/pitch/yaw, RC expo, sudut maks Angle, `mc_p_level`, serta FOV & Camera Tilt FPV (berlaku live).
- Verifikasi browser (subagen, screenshot): HTTP 200 untuk HTML & CSS, 0 JS console error; tombol `▶ PLAY SIMULASI` memulai Pilot Virtual, kecepatan `4x` berjalan mulus (dalam sesi uji mencapai `SKOR 6`, `TRIP 1/6`, `Overfly 0/3`, `Pelanggaran 0`, membawa 5 bola foam menuju `serving_1`), semua tab Settings & kotak MTOW tampil rapi.
- `npm test`: 33 tes lulus, 0 gagal.
## File diubah
- Baru: `web/style.css`, `web/ui.js`, `progress/019-2026-12-05-game-ui-settings.md`
- Diubah: `web/index.html`, `web/main.js`, `web/arena3d.js`, `serve.js`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Semua parameter sintetis/estimasi/TBD diberi badge sumber langsung di Settings dan footer peringatan tetap tampil.
## Belum selesai / masalah
- Preset baterai di Settings masih angka sintetis/estimasi sampai data kalibrasi M1.5 tersedia.
- Runner batch multi-seed (G-1..G-5) & layar perbandingan konfigurasi (M6), impor `diff all`, Pilot Virtual mode Acro, serta verifikasi mapping TX16S fisik belum.
## Langkah berikutnya
- Pemilik mencoba UI & Settings di `http://localhost:8080/web/index.html` (`node serve.js`), cek mapping TX16S fisik.
- Lanjut M6: runner batch multi-seed & grafik/tabel perbandingan baterai/kapasitas/strategi (G-1..G-5, G-8).
