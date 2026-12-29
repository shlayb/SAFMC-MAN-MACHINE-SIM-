# CAD mesin penarik pantry (versi coupling) dan corong tinggi
Ringkasan untuk melanjutkan desain di Fusion 360 atau CAD lain. Semua ukuran mm.
Belum pernah dibuat atau diuji. Angka berlabel ESTIMASI atau TBD harus diukur dulu.

Model 3D (hanya bisa dibuka pemilik):
- Mesin penarik: https://claude.ai/artifact/2EHC8UTVb9c4ha4JB2B8Bn
- Corong tinggi, TOP BASE, dan mesin saat parkir: https://claude.ai/artifact/6HXPddJPVnRH4isAMTXgQW

## Acuan koordinat
- Poros mesin = sumbu z. **Lantai arena z = 0, lantai BASE z = 5.** Tabel di bawah memakai z dari alas rangka (tambah 5 untuk tinggi dari lantai).
- Tiang rangka di 0, 60, 120, ... derajat, jari-jari 31. Pengait CW di tiang 60 derajat, CCW di tiang 300 derajat.

## Bagian dan ukuran
| Bagian | Ukuran | z bawah-atas | Dibuat |
|---|---|---|---|
| Rangka 6 tiang | 99,1 x 92,4 x 37 | 0 - 37 | cetak PETG |
| Pelat atas | 68,8 x 66,1 x 5,5, lubang tengah 24, cekungan 28 x 2,2 | 37 - 42,5 | cetak PETG |
| Dudukan motor | diameter 40/24, tinggi 23,4 + leher 2, alas motor 3,2, 4 celah kunci L | 40,5 - 65,9 | cetak PETG, dicetak terbalik |
| Motor JGA25-370 | diameter 24,8, poros D 4 menyatu | 53,8 (ujung poros) - 123,2 (terminal) | beli |
| Coupling kaku 4 x 8 | diameter 14, panjang 25, baut M4 | 37,4 - 62,4 | beli |
| Shaft linear 8 h6 hardened | panjang 48,5, pejal, tanpa lubang | 1 - 49,5 | beli, potong |
| Bearing MR128ZZ | 8 x 12 x 3,5, 3 buah (1 di rangka, 1 per spool) | - | beli |
| Kopling HF0812 | 8 x 12 x 12, 2 buah, arah berlawanan | CCW 8,5 - 20,5; CW 21 - 33 | beli |
| Selongsong kopling | luar 15,8, lubang 12,3 + 6 rusuk sampai 12, panjang 15,5, 2 buah | CCW 5 - 20,5; CW 21 - 36,5 | cetak PETG |
| Ring alur | luar 41, inti 30, tebal 1,8, 6 per spool | - | cetak PETG |
| Pelat gigi CW / CCW | luar 45, 36 gigi, tebal 4,7, saling bercermin | CCW 15,8 - 20,7; CW 31,8 - 36,7 | cetak PETG |
| Pengait searah | tebal 3,6, satu bentuk untuk CW (dibalik) dan CCW | CCW 17,1 - 20,7; CW 33,1 - 36,7 | cetak PETG |
| Pegas puntir | kawat 0,3, diameter 3, 2,5 lilitan, bebas 60 derajat | di poros pengait | beli |
| Corong tinggi | 160 x 138,6 x 110 | bibir 34, puncak 144 dari lantai | cetak PLA |

Baut: M2 x 12 (2, poros pengait), M2 x 14 kepala tirus + mur (3 per spool), M3 x 12 (6, pelat ke tiang), M3 x 12 kepala tirus (4, dudukan motor), M3 x 5 kepala tirus (2, motor), M3 x 12 tanam (1 per spool), M4 x 4 tanam (4, coupling).

## Keputusan pemilik (sesi 049)
- Model hanya mesin penariknya, tanpa rel, slider, BASE, dan TOP BASE.
- Pengait dipasang di dinding tiang, dengan pegas; porosnya baut M2.
- Motor diikat baut. Poros motor satu bagian dengan motor.
- Selongsong pengarah tali dihapus, diganti lubang 1,5 mm langsung di tiang.
- Selongsong kopling dicetak 3D.
- Poros 8 mm pejal, disambung ke motor dengan coupling kaku 4 x 8.
- Corong boleh diedit supaya drone tetap bisa parkir.

## Alasan desain yang perlu dijaga
- **Bentuk pengait** diganti: bentuk lurus lama tersangkut di puncak gigi dan tidak pernah masuk celah. Poros pengait di jari-jari 26 (dulu 26,8, menembus dinding tiang).
- **Tidak ada bearing atas.** Coupling kaku sudah menengahkan poros lewat motor; bearing ketiga akan saling memaksa.
- **Shaft harus keras.** Kopling HF meminta landasan 670 HV ke atas. Pipa SS304 atau poros plastik terlalu lunak.
- **Tinggi.** Coupling menaikkan motor 23,4 mm: tinggi mesin 123,2 (dulu 99,8, batas di halaman mesin 100). Ujung terminal 128,2 dari lantai, 7,2 di atas puncak TOP BASE (121).
- **Corong** ditinggikan 20 mm dengan leher segi enam (rongga apotema 21,6). Di bawah z = 121 sama dengan ARENA V3, jadi tinggi hook tidak berubah. TOP BASE tidak diubah.
- Celah saat parkir: 12,8 di atas terminal, 8,3 antara motor dan TOP BASE.

## Belum beres
- Pengait PETG: uji perkiraan 1,35 kali untuk sentakan tangan 40 N pada satu tali, target 2 kali.
- HF0812 dirancang untuk rumah logam; di selongsong plastik bisa selip kalau motor macet. Batasi arus motor.
- Di ARENA V3 kaki TOP BASE 0,7 mm lebih lebar dari rongga corong, jadi corong berhenti sekitar 1,7 mm lebih tinggi dari z = 34.
- Letak baut coupling 6 mm dari ujung: ESTIMASI. Kedalaman ulir M3 motor: TBD. Torsi macet motor: TBD.
- Lubang 3 baut rangka belum ada di BASE. Lubang laser di tutup corong belum ada.
- Corong digambar ulang dari `web/models/arena-v3.json` (selisih maksimum 0,33). Kalau ada STEP asli, pakai itu.
