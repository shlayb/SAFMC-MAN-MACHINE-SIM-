# Data simulator (M1)
Semua parameter simulator dibaca dari sini, tanpa ubah kode [PRD K-01, A-02]. Skema mengikuti PRD bagian 8.

| File | Isi |
|---|---|
| `drone.json` | batas lomba, daftar komponen, carrier, massa/CG/inersia, tata letak motor, aero, kamera FPV |
| `motors/*.json` | KV, kT/kQ, tau_m, tabel thrust |
| `props/*.json` | diameter, pitch, bilah, koefisien |
| `batteries/*.json` | sel, kapasitas, massa, R_int, kurva OCV |
| `control.json` | parameter INAV, failsafe, sensor |
| `arena.json` | dinding, region, zona, red line, posisi awal payload |
| `arenas.json` | 10 layout latihan dalam bentuk ringkas; `status` `acc` = disetujui pemilik dan bisa dipilih di simulator, `usulan` = menunggu penilaian; diubah menjadi arena lengkap oleh `src/world/layouts.js` |
| `winch.json` | tiga mesin penarik (pantry, ice cream maker, oven), unit terbang (massa, inersia), hook, carrier, gesekan kontak; penjelasan di `docs/mesin-penarik.md` |
| `mission.json` | waktu, trip, skor, aturan unlock, pelepasan, jenis payload |

## Label sumber
Tiap nilai berbentuk `{ "value": ..., "source": ..., "ref": ... }`. Label pada objek induk berlaku untuk isinya.

| `source` | Arti |
|---|---|
| `aturan` | dari booklet v1.0; `ref` memuat nomor bagian |
| `inav` | default INAV commit c032abc (lihat `docs/control-inav.md`) |
| `keputusan` | dipilih pemilik repo |
| `estimasi` | asumsi atau usulan, belum diukur/disetujui |
| `datasheet` | dari datasheet pabrikan (belum ada yang memakai) |
| `uji` | hasil pengukuran sendiri, M1.5 (belum ada yang memakai) |
| `TBD` | belum ada data; `value` harus `null` |

Aturan: `source: TBD` selalu berpasangan dengan `value: null`. Jangan mengisi angka tanpa sumber; kalau hanya perkiraan, pakai `estimasi`.

## Koordinat arena
Denah datar, origin sudut kiri-bawah gambar booklet hal. 10, x ke kanan, y ke atas, satuan meter. Pemetaan ke world NED: N = y, E = x, D = -z.
Posisi dinding dan zona adalah **estimasi** dari gambar booklet yang tidak berskala (dibulatkan 0,1 m). Ukuran zona dari legenda gambar: Launchpad 5x5 m, pickup 2x2 m, drop zone 1,4x1,4 m (ice cream maker, oven) dan 0,7x0,7 m (serving counter). Susunan payload (lingkaran 1,5 m, kisi 3x2) dari booklet 3.3.4.6.
Bila organizer merilis layout baru, ubah `arena.json` saja.

## Mengisi data baru
- Ganti `value: null` dengan angka, `source` dengan `datasheet` atau `uji`, dan tulis kondisi uji di `ref`.
- Baterai/prop baru: salin file yang ada, ganti `id`, lalu daftarkan di `drone.json` (`battery_options`).
