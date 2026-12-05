# Handoff
## Terakhir (2026-12-05)
- Struktur repo, ringkasan arena/aturan, daftar spek dibuat dari booklet v1.0.

## Langkah berikutnya
- Verifikasi klaim booklet v2.0 (belum ditemukan).
- Minta versi INAV + `diff all`; putuskan lisensi (docs/control-inav.md).
- Review docs/physics-references.md; fisika belum dikoding.
0. Review docs/PRD.md (v1.1).
1. Susun koordinat arena (asumsi) di docs/arena.md.
2. Kumpulkan data TBD di docs/specs.md (berat, thrust test, pitch, baterai).
3. Konfirmasi arti "6 payload" dan nilai t_pickup/t_drop.
4. Minta persetujuan mulai coding.

## Keputusan
- Firmware: INAV; kendali simulator mengacu INAV.
- Belum mulai coding.
- Teknologi: Three.js. Radio: TX16S. Prop: kisaran 51xx.
- Frame 5 inch, prop 5 inch (pitch bisa dipilih), O4 Lite, radio TX16.
- Mekanisme payload ditunda, diganti variabel waktu.
