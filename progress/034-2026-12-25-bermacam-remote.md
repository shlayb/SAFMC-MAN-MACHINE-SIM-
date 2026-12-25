# Sesi 034 - Bermacam jenis remote
Tanggal: 2026-12-25
## Dikerjakan
- Pemeriksaan: simulator tidak mengunci merek remote, tetapi praktis hanya cocok untuk satu:
  - remote yang sudah dikalibrasi selalu dipakai, jadi remote kedua tidak bisa dipilih atau dikalibrasi;
  - remote yang belum dikalibrasi memakai satu tebakan urutan sumbu, yang salah untuk gamepad standar.
- Pilihan `Remote yang dipakai` di jendela Kalibrasi remote, tampil bila ada lebih dari satu perangkat. Pilihan dan kalibrasi tiap remote diingat browser.
- Gamepad standar (Xbox, PlayStation, sejenisnya) langsung bisa dipakai tanpa kalibrasi, Mode 2.
- Kalibrasi mengenali throttle yang kembali sendiri ke tengah. Remote 4 sumbu tanpa saklar tetap bisa; saklarnya memakai keyboard.
- Perangkat dengan kurang dari 4 sumbu diberi keterangan, tidak lagi dianggap tidak ada.
- Remote dicabut saat terbang manual = putus sinyal, juga bila ada remote lain yang masih terhubung.
## File diubah
- Baru: `src/control/remoteSelect.js`, `tests/remote-select.test.js`
- Diubah: `src/control/rcCalibration.js`, `web/remote.js`, `web/main.js`, `web/index.html`, `src/README.md`, `docs/PRD.md` (C-01), `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Remote yang belum dikalibrasi dan bukan gamepad standar tidak lagi menggerakkan drone; keyboard tetap dipakai sampai kalibrasi selesai.
- Deadband gamepad 0,08 berlabel ESTIMASI.
## Belum selesai / masalah
- `npm test`: 92 tes lulus. Alur di browser (Chromium) diuji dengan remote TIRUAN: remote 4 sumbu dan gamepad standar. Belum diuji dengan perangkat asli selain TX16S pemilik.
- Dua remote dengan nama yang sama persis berbagi satu kalibrasi.
- Remote harus terbaca komputer sebagai joystick. Trigger gamepad tidak bisa dipakai sebagai throttle.
## Langkah berikutnya
- Pemilik mencoba remote lain yang dimiliki dan mencatat nama serta hasilnya.
