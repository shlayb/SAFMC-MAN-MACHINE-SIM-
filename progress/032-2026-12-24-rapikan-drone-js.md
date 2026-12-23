# Sesi 032 - Fisika drone dirapikan supaya lebih cepat
Tanggal: 2026-12-24
## Alasan
- Pemilik bertanya apakah JS sudah optimal. Rumus drone yang sama (disederhanakan) per langkah: JS rapi 220 ns, C# 270 ns, Python 22.800 ns. Jadi tetap JS; yang lambat adalah array kecil yang dibuat di tiap operasi vektor.
## Dikerjakan
- `src/physics/drone.js`: `derivative` dan `step` ditulis per komponen dengan penampung tetap. Rumus, nama fungsi, dan urutan state tidak berubah.
## Hasil
- 20.000 keadaan acak (angin, drag, massa tidak simetris, inersia rotor): beda relatif terhadap versi lama paling besar 1,3e-14.
- Satu langkah sekitar 5.000 ns menjadi 500 ns. Satu misi 31 sampai 36% lebih cepat (median, dua kali pengukuran).
- `npm test`: 82 tes lulus.
## Catatan penting: skor pilot peka pembulatan
- Seed 7 dan 15 berpindah antara 44 dan 48 bila massa diubah 1e-12, di kode lama maupun baru.
- Karena itu "5 dari 7" lawan "6 dari 7" di sesi 029 dan 031 BUKAN bukti bahwa menggeser oval menaikkan skor. Bukti geser oval adalah rentang arah hidung. Untuk membandingkan skor, pakai puluhan misi.
## Belum selesai / masalah
- Bagian terberat berikutnya: `src/physics/hookRig.js` (sekitar 20% waktu misi).
