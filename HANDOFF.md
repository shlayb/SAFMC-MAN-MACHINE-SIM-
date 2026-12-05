# Handoff
## Status (2026-12-05)
- Dokumentasi selesai: PRD v1.1 (misi G-1..G-8), ringkasan arena, spek, referensi fisika dan INAV, log di progress/.
- M1 selesai: data/*.json (arena asumsi, mission, drone, control, motor, prop, baterai), tiap nilai berlabel sumber. Nilai komponen masih banyak TBD.
- M2 selesai: src/physics (6-DOF, motor, baterai, massa dinamis, RK4); `npm test` 6 tes lulus (T-01, T-02, T-06, dll). Memakai nilai SINTETIS di tests/fixture.js, bukan data drone.
- Lisensi repo: GPL-3.0 (LICENSE).
- `diff all` drone diterima: INAV 9.0.1 (docs/inav-diff-all-9.0.1.txt), ringkasan dan risiko di docs/control-inav.md.
- Belum ada: pemuat data/*.json ke fisika, kendali (M3), render/arena 3D (M4), misi (M5).

## Keputusan
- Teknologi Three.js; kendali mengacu INAV (tanpa tujuan tuning PID drone asli).
- Frame dan prop 5 inch (kisaran 51xx), motor F60 Pro 1950KV, DJI O4 Lite, radio TX16S.
- Mekanisme payload ditunda, diganti variabel waktu.
- Aturan mengacu booklet v1.0.
- Frame arena.json: x ke kanan, y ke atas, z ke atas; NED: N = y, E = x, D = -z. Koordinat dinding/zona = estimasi dari gambar booklet (tidak berskala).
- Kode: JS ESM tanpa dependensi, Node 22+, uji dengan node:test. State fisika berupa array datar (IDX di drone.js).
- Lisensi GPL-3.0 (`GPL-3.0-only`).

## Langkah berikutnya
1. Putuskan acuan INAV untuk uji kesetaraan: 9.0.1 (firmware drone, disarankan) atau master c032abc. Lalu persetujuan mulai M3 (kendali Acro/Angle).
2. Sebelum M3: baca ez_tune (ez_enabled = ON di drone), cek tanda pitch mixer INAV vs PRD 6.4, perbarui data/control.json dengan nilai drone, konfirmasi switch kill/arm TX16S.
3. Review data/arena.json terhadap layout yang dipakai tim.
4. Konfirmasi arti "6 payload" dan nilai t_pickup/t_drop (sekarang estimasi 5 s / 2 s).
5. Kumpulkan data kalibrasi (M1.5): berat, wheelbase, thrust test, baterai; tipe prop; susunan sel EVE 50PL. CAD (STEP/GLB) boleh untuk massa/CG/inersia.
6. Fisika yang tertunda: pemuat data JSON (lapor field TBD), batas arus ESC, kontak lantai, f(J_adv).
7. Konfirmasi ada/tidaknya booklet v2.0 (tidak ditemukan). Format pesanan serving counter, tinggi dinding, letak net: TBD.
