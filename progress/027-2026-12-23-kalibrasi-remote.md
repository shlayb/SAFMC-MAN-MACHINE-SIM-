# Sesi 027 - Kalibrasi remote dan servo kamera FPV
Tanggal: 2026-12-23
## Dikerjakan
- Jendela `Kalibrasi remote` [PRD C-01]: rekam titik tengah, rekam ujung stick, kenali throttle/yaw/pitch/roll dari gerakannya, lalu saklar Arm, Kill, Tarik payload, Buka hook. Tiap saklar bisa dilewati. Urutan sumbu dan Mode 1-4 bebas.
- Servo kamera FPV (permintaan pemilik): saklar 3 posisi dikenali sebagai satu sumbu atau beberapa tombol, tiap posisi punya sudut yang bisa diubah. Kamera bergerak dengan kecepatan servo. Tanpa remote: tombol `E`.
- Kalibrasi disimpan per remote di localStorage browser.
- Saklar Arm dan Kill bekerja saat berpindah posisi, jadi setelah Ulang saklar harus dimatikan dulu lalu dinyalakan lagi.
- Kabel remote lepas saat terbang manual = putus sinyal, motor mati (sebelumnya diam-diam pindah ke keyboard).
## File diubah
- Baru: `src/control/rcCalibration.js` (murni, tanpa DOM), `web/remote.js`, `tests/rc-calibration.test.js`
- Diubah: `web/main.js`, `web/index.html`, `web/style.css`, `web/ui.js`, `data/drone.json` (`camera_fpv.servo`), `HANDOFF.md`
## Keputusan
- Sudut bawaan 20, 0, -70 derajat (semula -45, diubah di sesi 028 supaya laser terlihat) dan kecepatan servo 300 derajat/detik berlabel ESTIMASI.
- Dari 0,6 m di depan TOP BASE pada tinggi 0,5 m: tidak terlihat di +20 derajat, terlihat penuh di -50 derajat.
## Belum selesai / masalah
- Diuji dengan remote tiruan (sumbu acak, terbalik, titik tengah bergeser). Belum diuji dengan TX16S sungguhan.
- Pilot Virtual tidak memakai kamera, jadi sudut servo tidak memengaruhinya.
- `npm test`: 72 tes lulus.
