# Sesi 023 - Mesin penarik bola foam dan kubus
Tanggal: 2026-12-23
## Dikerjakan
- Dua mesin baru di ice cream maker dan oven: BASE, corong, dan hook sama, rail dan carrier berbeda. Rancangan dan ukuran di `docs/mesin-penarik.md`.
- `src/physics/hookRig.js` (dulu `beanbagRig.js`) menerima carrier apa pun; kontak antar bola; kekakuan kontak diskalakan massa supaya langkah 1 ms stabil untuk payload ringan.
- `src/world/winch.js`: `WinchStation` per zona dan `WinchSystem` yang memegang servo bersama. Rail dihitung dari titik payload di `data/arena.json`.
- `MissionEngine`: unlock berlaku pada mesin, satu hook per perintah untuk bola/kubus, `dropItemId` dan `maxCount`.
- Pilot Virtual: ambil dari ketiga mesin, antar satu per satu, urutan lepas menjaga keseimbangan.
- Web: tiga mesin tampil, kamera `Es krim` dan `Oven`, Settings `Mesin penarik bola dan kubus`.
- Hasil Pilot Virtual (fisika sintetis): 12 seed mode Surface, 11 mencapai 48/48 dan 1 mencapai 44; 143 dari 144 bola/kubus masuk. AltHold dan throttle manual 4 dari 4 mencapai 48/48. Semua 2 trip, 0 pelanggaran, poin terakhir 232-283 s. Satu misi penuh dilihat di browser: 48 poin.
- `npm test`: 63 tes lulus.
## File diubah
- Baru: `docs/mesin-penarik.md`, `tests/winch-flight-red.test.js`
- Diganti nama: `src/physics/beanbagRig.js` -> `src/physics/hookRig.js`
- Diubah: `data/winch.json`, `src/world/winch.js`, `src/mission/engine.js`, `src/pilot/virtualPilot.js`, `web/winch3d.js`, `web/arena3d.js`, `web/main.js`, `web/ui.js`, `web/index.html`, `tests/winch.test.js`, `tests/winch-flight.test.js`, dokumen
## Keputusan
- Kubus memakai dua ukuran ring spool supaya keenamnya mentok bersamaan.
- Pilot parkir digeser 2 derajat untuk beanbag (`dock_yaw_bias_deg`) sampai oval beanbag digeser.
- Titik bidik = tengah dua kelompok jatuh bola, bukan rata-ratanya.
- Dicoba dan dibuang: pelat datar di ujung carrier bola, tidak mengurangi sebaran jatuh.
## Belum selesai / masalah
- Rail, sepatu, carrier bola, dan carrier kubus adalah usulan; belum ada CAD, belum dicetak, belum diuji.
- ESTIMASI: massa carrier, gesekan, redaman lantai, titik jatuh. Letak jatuh paling perlu uji nyata.
- Tiap mesin hanya bisa ditarik sekali per misi.
- Belum dimodelkan: angin baling-baling, tabrakan antar kubus/beanbag, payload dengan dinding.
- Cara lama (tanpa mesin) masih menjatuhkan semua bola di satu counter; tidak diubah.
## Langkah berikutnya
- Uji jatuh carrier bola dan kubus dari 0,38 m, isi `landing_offset_mm`.
- CAD sepatu rail, slider, dan carrier.
