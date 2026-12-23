# Sesi 025 - Model motor dan prop dari CAD pemilik
Tanggal: 2026-12-23
## Dikerjakan
- Pemilik memberi `Assem1.SLDASM` (motor, dua bagian) dan `5x4x3.STEP` (prop). Bentuk pengganti di `web/index.html` dan `web/mesin.html` diganti dengan model ini.
- `web/models/motor-prop.json` (473 KB): mesh motor diambil dari tesselasi di dalam SLDASM, prop dikonversi lewat KiCad, lalu disederhanakan. `base` dan `winding` diam; `shaft`, `bell`, `can`, `prop` berputar.
- Kecocokan dengan CAD drone: 4 baut lengan (radius 8 mm, miring 5 derajat) jatuh di kaki motor; prop duduk di atas bell, 12,2 mm di atas origin motor.
- Prop pada CAD searah jarum jam dilihat dari atas; motor M2 dan M3 memakai cerminannya.
- `data/props/prop-51xx-tbd.json` diisi diameter 5,13 inci (terukur 130,2 mm), pitch 4, 3 bilah. `data/drone.json` diisi posisi poros motor.
## Keputusan
- Fisika tidak diubah: kT, kQ, dan posisi motor sintetis tetap dipakai sampai ada data thrust stand.
## Belum selesai / masalah
- Celah ujung prop ke guard hanya sekitar 3 mm. Guard yang melentur bisa kena prop; cek di drone asli.
- Belum dipastikan motor di CAD ini adalah F60 Pro 1950KV seperti di `data/motors/`.
- Massa motor dan prop belum diketahui.
