# Sesi 022 - Mesin penarik beanbag digabung ke simulator
Tanggal: 2026-12-23
## Dikerjakan
- Cakupan: beanbag di pantry saja. Bola foam dan kubus tetap memakai timer lama.
- `sim.js` milik pemilik (Z ke atas, UMD) diport ke `src/physics/beanbagRig.js` (ESM, konfigurasi dari data). Dibandingkan dengan aslinya pada lintasan drone yang sama selama 8 s: selisih posisi maksimum 0,03 mm.
- `src/world/zup.js`: konversi kerangka mesin/CAD ke NED/FRD untuk posisi, kecepatan, sikap, gaya, momen.
- `src/world/winch.js`: motor dua spool (585 mm, 5,9 s), interlock (harus parkir, satu warna dulu), corong menangkap TOP BASE (simpangan sampai 45 mm, meluruskan yaw), servo lepas 125 derajat.
- `src/physics/drone.js` menerima `force` (NED) dan `moment` (FRD). Berat payload tidak lagi masuk massa kaku, jadi tidak dihitung dua kali.
- `MissionEngine`: 6 beanbag terkait sekaligus, `payload_lost`, `pickup_missed`, `payload_drag` untuk payload yang menyentuh lantai. Trip, skor, unlock, dan zona tetap lewat jalur lama.
- Pilot Virtual: hover, turun ke dok, disarm, tarik, arm, naik pelan, antar, tunggu ayunan mereda, buka hook.
- Web: model ARENA V3 + unit terbang, kamera `Pantry`, tombol `H` (hijau) dan `J` (merah), Settings `Mesin penarik beanbag`.
- Hasil: 12 beanbag terkirim dalam 2 trip, 0 pelanggaran, 0 crash (seed 1 dan 2, mode Surface). Dilihat di browser: hijau dari parkir sampai skor 6; tarikan merah lewat tombol `J`.
## File diubah
- Baru: `data/winch.json`, `src/physics/beanbagRig.js`, `src/world/winch.js`, `src/world/zup.js`, `web/winch3d.js`, `web/models/arena-v3.json`, `web/models/rakit-v3.json`, `tests/winch.test.js`, `tests/winch-flight.test.js`
- Diubah: `src/physics/drone.js`, `src/world/arena.js` (`floorZM`), `src/mission/engine.js`, `src/pilot/virtualPilot.js`, `src/analysis/benchmark.js`, `src/render/coords.js`, `scripts/benchmark.js`, `web/arena3d.js`, `web/main.js`, `web/ui.js`, `web/index.html`, dokumen
## Keputusan
- Mesin diputar 30 derajat supaya rail hijau/merah cocok dengan warna di `data/arena.json`.
- Strategi campur tidak berlaku untuk beanbag (satu angkut = satu warna); `mixed_*` hanya menentukan warna pertama.
- Diperbaiki sambil jalan: pengikut jalur pilot macet di belokan tajam lalu berbalik (memboroskan trip, juga di cara lama), dan panel Settings yang hanya bisa diterapkan sekali.
## Belum selesai / masalah
- ESTIMASI, belum diukur: massa unit 1 kg, inersia, gesekan hook 0,2, redaman, kecepatan servo, arah hidung CAD.
- Temuan desain: pengaitan andal hanya sampai salah yaw 2 derajat bila parkir juga meleset 3,5 mm (4 derajat bila terpusat), padahal celah corong mengizinkan 6 derajat. Penyebab: pusat pengait oval ~3 derajat di samping hook. Saran: geser oval ke garis hook atau rapatkan celah corong.
- Belum dimodelkan: angin baling-baling, angin arena pada payload, tabrakan antar-payload, payload dengan dinding.
- Misi penuh berhenti di 16/48: pilot menjatuhkan keenam bola (atau kubus) di satu serving counter karena jumlah lepas tidak dibatasi per pesanan. Ini bagian cara lama (cara lama sendiri 20/48) dan belum diubah.
- Ada di branch `fitur/mesin-penarik-beanbag`; belum digabung ke `main`.
## Langkah berikutnya
- Perbaiki pembagian bola/kubus antar serving counter.
- Ganti massa dan gesekan di `data/winch.json` dengan hasil ukur.
