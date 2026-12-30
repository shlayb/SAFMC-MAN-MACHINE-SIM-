# Handoff
## Status (2026-12-05)
- Dokumentasi selesai: PRD v1.1 (misi G-1..G-9), ringkasan arena, spek, referensi fisika dan INAV, log di progress/.
- M1 selesai: data/*.json (arena asumsi, mission, drone, control, motor, prop, baterai), tiap nilai berlabel sumber. Nilai komponen masih banyak TBD.
- M2 selesai: src/physics (6-DOF, motor, baterai, massa dinamis, RK4); memakai nilai SINTETIS (`src/data/synthetic.js`), bukan data drone.
- Lisensi repo: GPL-3.0 (`LICENSE`, SPDX `GPL-3.0-only`).
- `diff all` drone diterima: INAV 9.0.1 (`docs/inav-diff-all-9.0.1.txt`), ringkasan dan risiko di `docs/control-inav.md`.
- M3 selesai (sesi 014, 020): `src/control` (rc, filters, pid, level, mixer, althold/surface 3901-L0X, controller); T-03/T-04/T-05/T-07a/T-07b + uji AltHold/Surface lulus pada fisika sintetis; E-01..E-04 lulus sebagai HITUNG TANGAN dari source 9.0.1 (tanpa SITL, keputusan sesi 015). Sebut "INAV control-law approximation", bukan "setara INAV".
- M4 + M5 + M5.5 selesai tahap demo (sesi 016, 018):
  - `src/world` (tabrakan dinding/lantai, overfly, red line, lintasan payload M-08), `src/mission/engine.js` (aturan, unlock, trip, skor, pelanggaran, drone cadangan, ganti baterai, massa dinamis), `src/pilot` (A* + kurva halus + Pilot Virtual G-9 mode Angle mirip manusia berlabel estimasi).
  - `web/`: Game UI lengkap + Modal **📊 Optimizer** (sesi 019, 021: Start/Pause/Result, Settings 4 tab, Dual Stick Visualizer, ekspor CSV, perulangan multi-strategi/kapasitas/baterai dengan ranking pemenang & apply ke sim). Deploy statis Vercel didukung lewat `vercel.json` & `index.html` (redirect `/` -> `/web/index.html`).
  - `src/analysis/benchmark.js` + `scripts/benchmark.js` (`npm run benchmark`): runner batch multi-seed (G-1..G-3) pada fisika sintetis.
  - `npm test`: 40 tes lulus, 0 gagal (T-01..T-08, E-01..E-04, A-04, M-08, G-9, AltHold/Surface 3901-L0X, Benchmark 4 strategi).
- Mesin penarik beanbag, bola foam, dan kubus (sesi 022-023, 2026-12-23; rancangan di `docs/mesin-penarik.md`), default menyala di web (Settings > Misi), nilai di `data/winch.json`:
  - `src/world/zup.js` konversi Z-atas <-> NED/FRD; `src/physics/hookRig.js` kontak hook; `src/world/winch.js` `WinchStation` per zona + servo bersama; `web/winch3d.js` tampilan.
  - `MissionEngine({ winch })` mengganti `t_pickup`/`t_drop` untuk payload yang punya mesin. Tanpa opsi itu (atau tanpa `stations`) perilaku lama tetap. CLI: `node scripts/benchmark.js --winch`.
  - Pilot Virtual: 48/48 dalam 2 trip pada 15 dari 16 run (fisika sintetis).
  - `npm test`: 63 tes lulus.
- Web (sesi 024): `web/index.html` simulator dan `web/mesin.html` halaman mesin penarik pantry; gaya simulator diganti di sesi 039. Motor dan prop memakai CAD pemilik (`web/models/motor-prop.json`, sesi 025).
- Remote (sesi 027): jendela Kalibrasi remote di panel web, termasuk saklar 3 posisi servo kamera FPV. Sudah dipakai pemilik dengan TX16S MK3.
- Tampilan simulator (sesi 039): 3D sepenuh layar dengan OSD gaya goggles, timer di tengah atas, dan panel dari tombol melayang (`web/index.html`, `web/style.css`, `web/hud.js`). Hanya tema gelap. `web/mesin.html` belum disamakan. `npm test`: 117 tes lulus.
- Tembok (sesi 038): beanbag, bola, dan kubus dari mesin penarik sekarang tertahan tembok dan batas lapangan, saat dilempar maupun tergantung (`wallContacts` di `src/physics/hookRig.js`). Pantulan dan gesekannya ESTIMASI. `npm test`: 114 tes lulus.
- Fisika P1 sampai P3 (sesi 037): motor listrik cocok dengan uji pabrikan F60 Pro, drag, ground effect, propwash, baterai yang bisa habis, noise gyro dan LiDAR dengan filter INAV, benturan dinding yang memutar drone, `tpa_breakpoint` 1200. Perbandingan dengan POLOT ada di log yang sama. `npm test`: 108 tes lulus.
- Yaw (sesi 036-037): ayunan setelah yaw 0,6 s. Yaw penuh menaikkan drone ~7 m karena PID yaw jenuh; tunggu log blackbox.
- Kanal remote (sesi 035): browser membagi kanal menjadi sumbu dan tombol; jendela kalibrasi menampilkan keduanya. Remote pemilik terbaca 7 sumbu, sebab pastinya TBD.
- Remote lain (sesi 034): bisa pilih satu dari beberapa remote yang terhubung, gamepad standar langsung jalan, remote lain wajib dikalibrasi dulu (`src/control/remoteSelect.js`). Baru diuji dengan remote tiruan. `npm test`: 92 tes lulus.
- Fisika drone cocok dengan 5 kasus uji NASA (`tests/nasa.test.js`, sesi 033). Motor dan prop dicocokkan ke uji pabrikan (sesi 037); drag masih ESTIMASI.
- `src/physics/drone.js` dirapikan, rumus sama (sesi 032). Skor satu seed peka pembulatan; bandingkan strategi dengan puluhan misi.
- Payload yang tertinggal atau lepas di zona pickup bisa dikait lagi; layar menampilkan arah hidung ke rail (sesi 030). Oval beanbag sudah digeser 6 mm supaya segaris hook (sesi 031); CAD carrier asli belum.
- Kontak badan drone memakai gaya (`src/physics/unitContact.js`, sesi 029): meleset saat parkir bisa membuat drone terguling.
- Laser merah di tengah X mount (sesi 028), hanya tampilan.
- Main bareng (sesi 040-043): tombol Main bareng di layar mulai; buat room atau gabung dengan kode/link, dua arena kiri-kanan, skor berdua dan jeda jaringan di atas, hasil sesuai aturan knockout. Selama di room: selalu manual, 1x, tanpa jeda. Koneksi di `src/net`, layar di `web/room.js`, arena teman di `web/friend3d.js`. Di jaringan tiruan antar rumah gambar teman tertinggal 76 ms tanpa macet (sesi 043). `npm test`: 139 tes lulus.
- Tembok (sesi 044): bawaannya padat, bisa dibuat tembus pandang di Pengaturan > Misi; kamera pengikut maju atau naik bila terhalang. `npm test`: 143 tes lulus.
- Pilihan arena (sesi 045-047): selain Booklet, simulator dan main bareng bisa memakai 10 layout latihan yang semuanya sudah ACC pemilik (sesi 047); denah 3D-nya di `web/arena.html`. Data dan statusnya di `data/arenas.json`, diperiksa terhadap booklet v2.1 oleh `src/world/arenaRules.js`. `npm test`: 159 tes lulus.
- Pilihan drone (sesi 048): tanpa / dengan pelindung prop (`web/guard3d.js`, `data/drone.json` `prop_guard`, nilai estimasi). Ring prop bulat hijau sudah dihapus. Pilot Virtual 48/48 pada keduanya; sisa baterai dengan pelindung sekitar setengahnya.
- Mesin CAD asli (sesi 049): ketiga mesin, slider, carrier, dan unit terbang memakai CAD Fusion pemilik lengkap dengan mur dan baut (`web/models/mesin-*.json`, `unit-v3.json`); fisika di `data/winch.json` mengikuti ukurannya. Skor Pilot Virtual turun ke 28-48 karena pengait bola dan kubus di CAD lebih sempit; lihat log 049. `npm test`: 159 tes lulus.
- Belum ada: cfg fisika dari data drone (M1.5 masih TBD), uji TX16S asli, `NAV POSHOLD` (optical flow XY), Pilot Virtual mode Acro, M6 (batch perbandingan baterai/strategi G-1..G-5, impor `diff all`), dynamic gyro notch, D-boost, noise barometer.

## Keputusan
- Teknologi Three.js; kendali mengacu INAV 9.0.1 (d44f2cf6), tanpa SITL terpisah (`src/control` satu-satunya flight controller).
- Frame dan prop 5 inch (kisaran 51xx), motor F60 Pro 1950KV, DJI O4 Lite, Matek 3901-L0X (PMW3901 + VL53L0X via MSP) + SPL06, mode Angle + NAV ALTHOLD / SURFACE, radio TX16S (Arm = SA, Kill = SB).
- Mekanisme payload: mesin penarik + hook untuk semua payload (sesi 022-023); variabel waktu (`t_pickup` / `t_drop`) masih ada sebagai cara lama.
- Aturan mengacu booklet v1.0; v2.1 (22 Des 2026) sudah terbit dan belum diikuti simulator, kecuali pilihan arena (log 045).
- Frame arena.json: x ke kanan, y ke atas, z ke atas; NED: N = y, E = x, D = -z. Koordinat dinding/zona = estimasi dari gambar booklet (tidak berskala).
- Kode: JS ESM tanpa dependensi, Node 22+, uji dengan `node:test`. State fisika berupa array datar (`IDX` di `drone.js`).
- Pilot virtual (G-9, M5.5): output stick PWM ke `FlightController`, mulai mode Angle, Acro menyusul.
- Lisensi GPL-3.0 (`GPL-3.0-only`).
- Main bareng: 2 pemain, dua arena kiri-kanan, kode room tanpa akun, sambungan langsung lewat PeerJS tanpa backend sendiri (2026-12-25).

## Langkah berikutnya
- Pengait bola dan kubus: lebarkan ke 27,6 mm atau geser 5 mm keluar di Fusion, tambah bibir penahan ke hook CAD, lalu ekspor ulang (log 049).
- Menambah arena: tulis layout berstatus `usulan` di `data/arenas.json`, pemilik menilai di `web/arena.html`, lalu ubah menjadi `acc`; jumlah dan daftar arena di `tests/arenas.test.js` ikut diperbarui.
- Sesuaikan simulator dengan booklet v2.1: carrier maks 200 g, payload dilepas satu per satu, aturan ganti baterai (log 045).
- Main bareng: pemilik mencoba dengan teman di dua laptop dan dua jaringan; laporkan jeda jaringan (kanan atas) dan kelancaran gambar.
0. Mesin penarik: tanya panitia soal izin alat di pickup zone; timbang unit terbang; ukur gesekan hook; konfirmasi arah hidung CAD (`cad_forward_deg`); geser pengait oval ~3 derajat (lihat log 022). Uji jatuh carrier bola/kubus untuk mengisi `landing_offset_mm`, lalu CAD sepatu rail dan carrier (log 023).
1. Pemilik uji demo (`node serve.js` -> `http://localhost:8080/web/index.html`): coba Pilot Virtual (`P`, kamera atas `C`, speed `4`) dan uji TX16S (konfirmasi urutan axis & tombol SA/SB).
2. M6: runner simulasi batch multi-seed (evaluasi G-1..G-5 otomatis dengan Pilot Virtual), layar perbandingan konfigurasi/baterai (K-04), ekspor CSV (K-03), impor `diff all` INAV, Pilot Virtual mode Acro.
3. Review `data/arena.json` terhadap layout tim.
4. Konfirmasi arti "6 payload" dan `t_pickup`/`t_drop` (estimasi 5 s / 2 s).
5. Data kalibrasi (M1.5): berat, wheelbase, thrust test, baterai (CNHL & EVE 50PL), tipe prop, uji jatuh payload.
6. Kalibrasi fisika: massa drone, prop, dan bell; varian motor dan merek prop; log blackbox hover, melaju, dan yaw penuh. Kendali tertunda: dynamic gyro notch, D-boost, rc smoothing.
7. Arah putar prop drone asli (tanda yaw). Format pesanan serving counter, tinggi dinding, letak net: TBD.
