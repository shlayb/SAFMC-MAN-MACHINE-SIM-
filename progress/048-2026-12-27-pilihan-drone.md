# Sesi 048 - Pilihan drone: pelindung prop
Tanggal: 2026-12-27
## Dikerjakan
- Desain pelindung prop dibuat bersama pemilik di 3D Builds (https://claude.ai/artifact/9NFbxKLtehG95M1Kmepawo), dari STEP TBS Source One V6. Versi terakhir: cetak PETG 4 mm, ring dibelah dua untuk Bambu A2L.
- Simulator: layar mulai punya pilihan Drone: tanpa pelindung / dengan pelindung prop. Di main bareng mengikuti pembuat room.
- Ring prop bulat hijau pada gambar drone dihapus (permintaan pemilik).
## Hasil
- `npm test`: 159 tes lulus.
- Pilot Virtual, arena booklet, mesin penarik, seed 1-4 (fisika sintetis, BELUM TERKALIBRASI): kedua pilihan 48/48. Sisa baterai akhir sekitar 30% tanpa pelindung, 15-16% dengan pelindung.
- Gambar kedua pilihan dicek di browser tanpa layar. Belum dicoba di main bareng.
## File diubah
- `web/{guard3d.js,models/prop-guard.json,main.js,ui.js,index.html,style.css,winch3d.js,friend3d.js}`, `data/drone.json`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Pemilik: ada 2 pilihan drone di game; ring prop hijau dihapus.
## Belum selesai / masalah
- Massa 0,173 kg, inersia, dan radius 0,207 m pelindung adalah estimasi dari CAD. Drag pelindung tidak dimodelkan.
- Desain pelindung belum dicetak atau diuji: sekrup motor harus M3x10 (M3x8 asli tidak sampai), tiang depan masuk pandangan kamera, mur prop tidak mencapai nilon (dari model), PETG lentur dan celah ke prop sekitar 7 mm. Jangan diterbangkan sebelum diperiksa orang yang paham.
## Langkah berikutnya
- Pemilik mencoba kedua pilihan di game; timbang pelindung bila sudah dicetak.
