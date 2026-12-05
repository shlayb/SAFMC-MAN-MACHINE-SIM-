# Sesi 011 - Lisensi GPL-3.0 dan diff all INAV
Tanggal: 2026-12-05
## Dikerjakan
- Pemilik memutuskan mengubah lisensi repo; dipakai GPL-3.0 (sesuai saran, karena algoritma INAV akan ditiru). File `LICENSE` memakai teks resmi GPL-3.0 (35149 byte, dari /usr/share/common-licenses/GPL-3), SPDX `GPL-3.0-only` di package.json, baris lisensi di README.md.
- Pemilik mengirim `diff all` drone: INAV 9.0.1 (d44f2cf6), target SPEEDYBEEF405V4. Disimpan sebagai `docs/inav-diff-all-9.0.1.txt`.
- Ringkasan isi diff dan catatan risiko ditambahkan ke `docs/control-inav.md`; PRD bagian 12 dan 15.6 diperbarui.
## File diubah
- Baru: LICENSE, docs/inav-diff-all-9.0.1.txt
- Diubah: README.md, package.json, docs/PRD.md, docs/control-inav.md, HANDOFF.md
## Keputusan
- Lisensi repo: GPL-3.0 (`GPL-3.0-only`, kompatibel dengan kode INAV baik "only" maupun "or later").
- Tidak ada perubahan kode.
## Belum selesai / masalah
- Acuan uji kesetaraan masih INAV master c032abc (10.0.0), padahal firmware drone 9.0.1: perlu diputuskan apakah acuan diganti ke 9.0.1 (d44f2cf6). Saranku ganti, karena itu firmware yang dipakai.
- `ez_enabled = ON`: gain PID bisa dihitung EZ Tune sehingga nilai mc_* tidak berlaku apa adanya; source ez_tune belum dibaca.
- Tanda pitch mmix INAV berlawanan dengan tabel PRD 6.4; konvensi perlu dicek di mixer.c.
- Filter drone (gyro LPF 110 Hz, dynamic LPF/notch, Kalman) beda dari default di PRD 7.3.
- data/control.json masih berisi default master, belum diganti nilai drone.
- Kanal switch kill/arm belum dikonfirmasi (aux belum didekode).
- Pertanyaan terbuka lain dari sesi 009/010 belum dijawab.
## Langkah berikutnya
- Putuskan acuan INAV (9.0.1 disarankan), lalu persetujuan mulai M3.
- Perbarui data/control.json dengan nilai drone setelah acuan diputuskan.
