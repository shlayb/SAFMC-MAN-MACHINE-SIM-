# Handoff
## Status (2026-12-05)
- Dokumentasi selesai: PRD v1.1 (misi G-1..G-8), ringkasan arena, spek, referensi fisika dan INAV, log di progress/.
- Belum ada kode.

## Keputusan
- Teknologi Three.js; kendali mengacu INAV (tanpa tujuan tuning PID drone asli).
- Frame dan prop 5 inch (kisaran 51xx), motor F60 Pro 1950KV, DJI O4 Lite, radio TX16S.
- Mekanisme payload ditunda, diganti variabel waktu.
- Aturan mengacu booklet v1.0.

## Langkah berikutnya
1. Persetujuan PRD dan mulai M1 (data JSON, koordinat arena asumsi).
2. Konfirmasi arti "6 payload", nilai t_pickup/t_drop.
3. Minta versi INAV + `diff all`; putuskan lisensi (INAV GPL-3.0).
4. Kumpulkan data kalibrasi (M1.5): berat, thrust test, baterai.
5. Konfirmasi ada/tidaknya booklet v2.0 (tidak ditemukan).
