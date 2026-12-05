# Handoff
## Status (2026-12-05)
- Dokumentasi selesai: PRD v1.1 (misi G-1..G-8), ringkasan arena, spek, referensi fisika dan INAV, log di progress/.
- M1 selesai: data/*.json (arena asumsi, mission, drone, control, motor, prop, baterai), tiap nilai berlabel sumber. Nilai komponen masih banyak TBD.
- Belum ada kode simulator (src/ kosong).

## Keputusan
- Teknologi Three.js; kendali mengacu INAV (tanpa tujuan tuning PID drone asli).
- Frame dan prop 5 inch (kisaran 51xx), motor F60 Pro 1950KV, DJI O4 Lite, radio TX16S.
- Mekanisme payload ditunda, diganti variabel waktu.
- Aturan mengacu booklet v1.0.
- Frame arena.json: x ke kanan, y ke atas, z ke atas; NED: N = y, E = x, D = -z. Koordinat dinding/zona = estimasi dari gambar booklet (tidak berskala).

## Langkah berikutnya
1. Review data/arena.json terhadap layout yang dipakai tim; persetujuan mulai coding (M2 fisika).
2. Konfirmasi arti "6 payload" dan nilai t_pickup/t_drop (sekarang estimasi 5 s / 2 s).
3. Minta versi INAV + `diff all`; putuskan lisensi (INAV GPL-3.0).
4. Kumpulkan data kalibrasi (M1.5): berat, thrust test, baterai; tipe prop; susunan sel EVE 50PL.
5. Konfirmasi ada/tidaknya booklet v2.0 (tidak ditemukan).
6. Format pesanan serving counter, tinggi dinding, letak net: TBD.
