# Mesin penarik payload
Tiga mesin memakai BASE, TOP BASE, corong, spool, dan 6 hook servo yang sama. Yang berbeda hanya rail, slider, dan carrier.
> **Sejak sesi 049** mesin bola dan kubus mengikuti CAD Fusion pemilik (Arena Ice Cream, Arena Brownies). Angka rail, carrier, dan ring bola/kubus di bawah adalah usulan lama (sesi 023); yang berlaku ada di `data/winch.json` dan `progress/049`.

Sumber angka: `data/winch.json`. Bagian bola dan kubus adalah **usulan desain**, belum dibuat atau diuji nyata.

| | Pantry | Ice cream maker | Oven |
|---|---|---|---|
| Payload | 6 beanbag hijau + 6 merah | 6 bola foam | 6 kubus |
| Rail | 12, sejajar soket BASE | 6 radial, tepat di garis hook | 2 radial + 4 miring 17,6 derajat |
| Mesin diputar terhadap arena | 30 derajat | 30 derajat | 0 derajat |
| Jarak tarik | 585 mm | 580 mm | 590 mm (tengah), 907 mm (sudut) |
| Panjang rail | - | 729 mm | 729 mm (tengah), 1031 mm (sudut) |
| Spool | 2 (CW hijau, CCW merah) | 1, enam ring inti 30 mm | 1, dua ring inti 30 mm + empat ring inti 47 mm |
| Waktu tarik, 60 rpm | 5,9 s | 5,9 s | 6,0 s |
| Torsi motor (gesekan rail 0,35) | 0,47 kg.cm | 0,26 kg.cm | 0,26 kg.cm |
| Berat carrier (estimasi) | 24 g | 18 g | 14 g |

## Rail bola
Bola ada di tiap 60 derajat, sama dengan jarak antar hook. Rail lurus radial, digeser 44 mm ke samping bola supaya klip slider tidak menyentuhnya.
Kaki rail jatuh 8 mm dari soket rail BASE yang sudah ada. **Sepatu rail** (cetak 3D) mengisi selisih itu dan membelokkan arah 15 derajat. Keenamnya sama.

## Rail kubus
Susunan 3x2 membuat jarak ke pusat tidak sama: kubus tengah 0,75 m, kubus sudut 1,06 m.
- Rail tengah radial, sepatu 15 derajat.
- Rail sudut lurus dari kubus ke posisi hook terdekat, sepatu 2,6 derajat dan geser 17 mm. Dua kiri, dua kanan (cermin).
- Dudukan carrier di slider sudut diputar 17,6 derajat, supaya oval tetap segaris hook saat mentok.
- Satu putaran poros harus menarik 590 mm dan 907 mm sekaligus. Karena itu ring sudut dibuat lebih besar (inti 47 mm). Lilitan penuh berjari-jari 24,9 mm, masih di dalam tiang rangka (28,5 mm).

## Carrier
- Pengait oval sama dengan beanbag, tetapi pusatnya tepat di garis hook. Sejak sesi 031 oval beanbag juga segaris hook (digeser 6 mm). Hasil simulasi: 6 terkait sampai salah arah parkir 6 derajat.
- Bola: alas persegi 72 mm dan dua gelang. Kubus: keranjang 63 mm. Keduanya di bawah 20 cm dan 250 g; titik terendah di bawah 1 cm [booklet 3.3.4.4].

## Pelepasan di serving counter
Tiap hook punya servo sendiri, jadi payload dilepas satu per satu. Carrier tergantung miring, sehingga setelah mendarat selalu terguling ke luar.
Di simulasi bola berhenti di dua kelompok, sekitar (210, -70) mm dan (50, 220) mm dari poros [radial, samping]. Titik bidik (`landing_offset_mm`) diletakkan di tengah keduanya, dan pelepasan dilakukan di 0,38 m.
**Angka ini harus diganti hasil uji jatuh nyata.**

## Aturan yang dijaga mesin
- Motor hanya jalan bila unit parkir, dan hanya bila payload sudah terbuka kuncinya.
- Bila yang terbuka kurang dari 6, hook sisanya diputar turun sebelum naik, jadi payload lebih tidak pernah terbawa [booklet 3.3.1]. Payload yang tertinggal di pusat bisa dikait lagi dengan parkir ulang.
- Izin memakai mesin di pickup zone belum tertulis jelas di booklet; tanyakan ke panitia.
