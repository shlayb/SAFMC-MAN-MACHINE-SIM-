# Sesi 018 - M5 (dunia, tabrakan, payload M-08, mesin misi T-08) dan M5.5 (Pilot Virtual G-9)
Tanggal: 2026-12-05
## Dikerjakan
- Dunia & tabrakan (`src/world/arena.js`): deteksi tabrakan dinding (swept segment, mencegah tembus) & batas arena 20x20 m, crash di atas ambang kecepatan, kontak lantai, deteksi overfly dinding (`z >= wallHeight`), deteksi melintasi `red_line` keluar pantry, query region/zona. Parameter yang belum ada di data (`wallHeight`, radius, ambang crash) diberi label `estimasi`.
- Lintasan payload terlepas (`src/world/payload.js`, M-08): kecepatan awal dari gerak + rotasi drone (`v + R (w x (r_p - c))`), gravitasi + drag kuadratik (RK4), tumbukan lantai/dinding dengan restitusi & gesekan, kondisi berhenti. Nilai restitusi/gesekan/cdA/kriteria berhenti berlabel `estimasi` (menunggu uji jatuh M1.5).
- Mesin misi & skoring (`src/mission/engine.js`, M-01..M-09, S-01..S-08): timer 15 menit, trip counter maks 6, timer pickup (`t_pickup` 5 s estimasi) & drop (`t_drop` 2 s estimasi), kapasitas bisa diatur (default 6 estimasi), pelepasan hanya sah saat terbang, unlock `green_beanbag -> foam_ball` dan `red_beanbag -> cube_beanbag`, pesanan serving counter (default seimbang & acak ber-seed), skoring +1/+2/+2 bonus pesanan (salah antar diabaikan), pelanggaran (3x wall overfly = DQ, kontak lantai terlarang, seret payload), crash di pantry vs luar pantry, 3 drone cadangan, ganti baterai di Launchpad, massa & CG dinamis (`computeDynamicMass`), validasi MTOW 2,5 kg (`validateMTOW`).
- Pilot Virtual (`src/pilot/planner.js`, `src/pilot/virtualPilot.js`, G-9 / M5.5):
  - Perencana jalur A* berbasis clearance dinding + penalti jarak dinding + string-pulling + Chaikin corner rounding (jalur melengkung mulus di tengah koridor).
  - Pilot virtual mengeluarkan sinyal stick PWM (1000..2000 us) ke `FlightController` (mode Angle), membalikkan kurva expo INAV, dan menerapkan sifat manusia berlabel `estimasi`: tunda reaksi (~120 ms ring buffer), noise persepsi & tremor halus (proses Ornstein-Uhlenbeck deterministik ber-seed), penghalusan & batas laju gerak stick, yaw menghadap arah terbang (FPV look-ahead), perlambatan di tikungan & dekat dinding, adaptasi throttle hover terhadap beban payload & sag baterai, variasi kecil antar run/seed.
  - Otak misi otomatis: mengisi kapasitas beanbag saat di pantry sebelum keluar red line, antar hijau/merah, ambil bola/kubus terbuka, antar ke serving counter, pulang ke Launchpad saat selesai atau baterai < 18%.
- Integrasi web (`web/index.html`, `web/arena3d.js`, `web/main.js`): visual semua payload (di lapangan, dibawa di bawah drone, jatuh/berhenti), garis lintasan cyan pilot virtual, OSD lengkap (timer, skor, trip, pesanan, bawaan, pickup/drop %, baterai V/A/mAh/SoC, massa dinamis, pelanggaran/overfly), 3 kamera (`FPV`, `chase`, `atas`), tombol `P` Pilot Virtual ON/OFF, `F`/`G` pickup/drop manual, `B` ganti baterai, `N` drone cadangan, `1/2/4` kecepatan 1x/2x/4x.
- Uji otomatis (`tests/mission.test.js`, `tests/pilot.test.js`): A-04, M-08, T-08a..c, F-04/K-02, G-9a..c (jalur bebas dinding, terbang lingkaran tertutup lintas red line sampai cetak skor tanpa crash/overfly, deterministik per seed & bervariasi antar seed). `npm test`: 33 tes lulus, 0 gagal.
- Verifikasi browser (subagen, screenshot `CAM atas` di `http://localhost:8080/web/index.html`): menemukan dan memperbaiki bug `sticks` undefined pada frame pertama; setelah perbaikan 0 error console, Pilot Virtual arm otomatis, lepas landas, terbang ke Pantry, mengambil 2 `green_beanbag` (`MASSA 0.800kg -> 0.970kg`, baterai turun `25.19V -> 24.78V`, `61mAh`). CSS HUD dirapikan agar tidak saling tumpang tindih pada viewport sempit.
## File diubah
- Baru: `src/world/arena.js`, `src/world/payload.js`, `src/mission/engine.js`, `src/pilot/planner.js`, `src/pilot/virtualPilot.js`, `tests/mission.test.js`, `tests/pilot.test.js`, `progress/018-2026-12-05-m5-dan-pilot-virtual.md`
- Diubah: `web/index.html`, `web/arena3d.js`, `web/main.js`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Tidak mengarang spesifikasi komponen drone: demo tetap memakai fisika SINTETIS (`src/data/synthetic.js`) dan semua parameter perilaku manusia/tabrakan/payload yang masih TBD di `data/*.json` diberi label `estimasi`.
## Belum selesai / masalah
- Kalibrasi drone (M1.5): massa, wheelbase, inersia, tabel thrust prop/motor, data baterai CNHL & EVE 50PL, serta uji jatuh payload masih TBD.
- Pemetaan gamepad TX16S (urutan axis & switch SA/SB) belum diverifikasi dengan radio fisik.
- Pilot virtual baru mendukung mode Angle; mode Acro dan kalibrasi parameter manusia dari log terbang pilot asli masih menyusul.
- Fitur M6: layar perbandingan baterai/prop/strategi (G-1..G-5, G-8), ekspor CSV log terbang (K-03), impor `diff all` INAV, Althold (P2).
## Langkah berikutnya
- Pemilik mencoba demo (`node serve.js` -> `http://localhost:8080/web/index.html`, tekan `P` untuk Pilot Virtual atau terbangkan manual dengan TX16S) dan memberi masukan gerak pilot + mapping TX16S.
- Lanjut M6: runner eksperimen batch (menjalankan Pilot Virtual multi-seed lintas baterai/kapasitas/strategi untuk menjawab G-1..G-5) & ekspor CSV/perbandingan, serta masukan data kalibrasi M1.5 saat tersedia.
