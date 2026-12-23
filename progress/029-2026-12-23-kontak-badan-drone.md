# Sesi 029 - Drone tidak lagi berdiri di ujung TOP BASE
Tanggal: 2026-12-23
## Masalah
- Pemilik melaporkan (terbang manual dengan TX16S MK3 asli): corong meleset sekitar 7 cm, bertumpu di satu sisi ujung TOP BASE, tetapi drone berdiri tegak.
- Penyebab: sesi 022 menyederhanakan sentuhan itu. Posisi dan kemiringan drone dipaksa rata di ujung TOP BASE, dan juga di lantai.
## Dikerjakan
- Baru: `src/physics/unitContact.js`. Bibir corong (30 titik), dinding dalam corong (30 titik), guard dan baterai (16 titik) masing-masing menerima gaya pegas-redam dan gesekan dari lantai, BASE, dan TOP BASE. Reaksinya masuk ke `drone.js` bersama gaya payload.
- Parkir dan panduan corong sekarang hasil gaya itu. Yaw ikut diluruskan oleh dinding segi enam. Tidak ada posisi yang dipaksa lagi bila mesin penarik aktif.
- Terguling (miring lebih dari 45 derajat selama 0,3 detik sambil menyentuh) = jatuh. Di pantry atau Launchpad drone yang sama bisa dikembalikan ke Launchpad (`recoverDrone`, tombol N) [S-04, booklet 3.3.6.6].
- Layar: tenaga tiap motor, dan peringatan saat corong tersangkut.
## Hasil
- Motor mati: simpangan sampai 55 mm masuk ke corong; 65 mm ke atas terguling (di beberapa arah masih bisa merosot masuk). Sama pada langkah 0,5 dan 0,25 ms.
- Turun terkendali mode Angle: terpandu sampai 60-75 mm, tergantung arah.
- Motor menyala, throttle terbawah, meleset 70-85 mm: drone TETAP tertahan rata. Dua motor di sisi yang menggantung mendorong sekitar 2,3 N masing-masing (total 5 A). Ini sesuai setelan drone `airmode_type = THROTTLE_THRESHOLD`: menurut source INAV 9.0.1 (`fc_core.c`, `settings.yaml`), ANTI_WINDUP tidak pernah aktif pada setelan itu. Begitu disarm, drone terguling.
- Pilot Virtual, 7 misi mode Surface: 5 mencapai 48/48, dua lainnya 43 dan 40 karena payload meleset saat dilepas. Semua pengambilan 6 dari 6, semua 2 trip, 0 pelanggaran.
- `npm test`: 77 tes lulus.
## Belum selesai / masalah
- ESTIMASI: kekakuan, redaman, dan gesekan kontak (`unit_contact` di `data/winch.json`).
- Belum dimodelkan: hook dan servo mengenai TOP BASE, guard mengenai rail atau payload, prop rusak saat terguling.
- Tanpa mesin penarik (cara lama) lantai masih memakai penyederhanaan lama.
