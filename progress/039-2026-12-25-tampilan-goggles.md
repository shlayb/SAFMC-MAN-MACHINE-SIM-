# Sesi 039 - Tampilan simulator seperti layar goggles
Tanggal: 2026-12-25
## Permintaan pemilik
- Kendali sudah memuaskan. Tata letak UI belum: buat seperti game, panel berupa tombol melayang yang baru muncul saat ditekan, timer di tengah atas, meniru tampilan DJI Goggles N3.
## Dikerjakan
- Panel kanan dihapus. Tampilan 3D sepenuh layar, data terbang ditulis putih langsung di atasnya.
- Tengah atas: timer besar dengan batas 15:00 (kuning di 3 menit terakhir, merah di 1 menit terakhir), pesan status, dan tombol darurat hanya saat perlu (Kembali ke Launchpad, Sambungkan sinyal).
- Kiri atas: skor, trip, pesanan. Kanan atas: kecepatan simulasi, layar penuh, jeda.
- Bawah: mode, tinggi (H), jarak ke Launchpad (D), laju, laju naik; 6 slot hook berisi payload yang terkait dan bilah spool; sumber kendali dan baterai.
- Tombol melayang kiri: Misi, Drone, Kendali. Kanan: Kamera, Pengaturan, Strategi, Bantuan. Hanya satu panel terbuka; ditutup dengan tombol yang sama, tombol silang, atau Esc.
- Baru di panel Misi: pesanan tiap counter, terisi saat payload sampai, dan catatan 30 kejadian terakhir.
- Kamera FPV: garis horizon dan lingkaran arah terbang di posisi sebenarnya pada gambar.
- Layar mulai: pilih pilot, lalu Mulai misi. Setelah mulai, kamera pindah ke Ikuti drone kecuali kamera sudah dipilih. Kamera Atas dimundurkan supaya arena tidak tertutup OSD.
- Parkir manual di mesin memberi petunjuk tombol (H, J, atau F).
- Huruf Barlow (lisensi OFL) disimpan di `web/fonts`, jadi tidak lagi bergantung pada Google Fonts.
- Tombol keyboard dan remote tidak diubah.
## Pemeriksaan
- Browser Chromium, 1440x810, 1024x768, 844x390, dan 390x844: buka tutup panel, Esc, jeda, arm dengan Spasi, sinyal putus, spool, strategi, hasil, dan ulang. Tidak ada OSD yang saling menimpa, tidak ada galat konsol.
- `npm test`: 117 tes lulus (3 baru untuk isi halaman).
## File diubah
- Baru: `web/hud.js`, `web/fonts/`, `tests/web-page.test.js`
- Ditulis ulang: `web/index.html`, `web/style.css`
- Diubah: `web/main.js`, `web/remote.js`, `serve.js`, `HANDOFF.md`, `ROADMAP.md`
## Keputusan
- Simulator hanya bertema gelap, supaya OSD putih selalu terbaca. Menggantikan tema terang/gelap dari sesi 024.
## Belum selesai / masalah
- Manual Goggles N3 tidak bisa dibuka dari lingkungan kerja, jadi letak OSD meniru gaya OSD DJI secara umum, belum dicocokkan dengan gambar di manual.
- `web/mesin.html` masih memakai gaya lama.
- Kelancaran (fps) di komputer pemilik belum diukur; di sini tanpa GPU.
## Langkah berikutnya
- Pemilik menilai tata letak. Bila cocok, samakan gaya `web/mesin.html`.
