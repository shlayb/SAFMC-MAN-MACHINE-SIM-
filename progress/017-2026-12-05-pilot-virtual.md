# Sesi 017 - Keputusan: pilot virtual (G-9)
Tanggal: 2026-12-05
## Dikerjakan
- Pemilik ingin simulasi berjalan sendiri dengan gerak mirip pilot manusia (bukan gerak linear). Disepakati pendekatan pilot virtual: keluaran stick (us) ke FlightController yang sudah ada; jalur halus, kecepatan turun di tikungan, tunda reaksi, penghalusan/batas laju stick, tremor, persepsi hanya FPV, variasi tiap run.
- PRD: tambah G-9 (P1) dan M5.5.
## Keputusan
- Mode awal: Angle; Acro menyusul. Urutan: M5 (tabrakan dinding, pickup/drop, skor, satu misi manual) dulu, lalu pilot virtual.
## File diubah
- docs/PRD.md, HANDOFF.md, ROADMAP.md, progress/017
## Belum selesai / masalah
- Parameter perilaku manusia hanya estimasi; kalibrasi butuh rekaman terbang manusia (stick + posisi) di simulator ini (TBD).
- Fisika masih sintetis; hasil perilaku belum mewakili drone asli.
- Tidak ada perubahan kode.
## Langkah berikutnya
- M5 tahap 1: tabrakan dinding/batas arena, lalu pickup/drop dan skor. Minta persetujuan mulai coding M5.
