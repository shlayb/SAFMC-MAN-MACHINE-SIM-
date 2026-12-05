# Arena dan aturan (ringkasan booklet v1.0, 21 Sep 2026)
Sumber utama tetap booklet resmi.

## Arena
- 20 x 20 m; jarak wall-wall dan wall-net minimal 3 m.
- Layout tidak berskala dan bisa berubah: koordinat harus bisa dikonfigurasi. Koordinat awal berupa estimasi dari gambar hal. 10 di `data/arena.json`.
- Ukuran dari legenda gambar: Launchpad 5x5 m, pickup zone 2x2 m, drop zone 1,4x1,4 m (ice cream maker, oven), drop zone serving counter 0,7x0,7 m.
- Susunan payload (booklet 3.3.4.6): pantry 12 titik di lingkaran 1,5 m selang-seling hijau/merah; ice cream maker 6 titik di lingkaran 1,5 m; oven kisi 3x2 (jarak 0,75 m x 1,5 m).
- Area: Launchpad, pantry, ice cream maker, oven, serving counter (6), pilot booth.
- Pilot tanpa line of sight; terbang lewat kamera.

## Payload (6 per jenis)
| Payload | Berat | Ukuran | Ambil | Antar | Poin |
|---|---|---|---|---|---|
| Beanbag hijau | 85 g | sisi 12 cm | pantry | ice cream maker | 1 |
| Beanbag merah | 85 g | sisi 12 cm | pantry | oven | 1 |
| Bola foam | 42 g | diameter 9 cm | ice cream maker | serving counter | 2 |
| Beanbag kubus | 30 g | sisi 6 cm | oven | serving counter | 2 |

- Pantry: 12 beanbag selang-seling pada lingkaran diameter 1,5 m.
- Ice cream maker: 6 bola pada lingkaran diameter 1,5 m.
- Oven: 6 kubus susunan 3x2.

## Aturan penting
- 1 beanbag hijau terkirim membuka 1 bola; 1 merah membuka 1 kubus.
- Maksimal 6 trip keluar pantry. Misi 15 menit, setup 15 menit.
- Pesanan serving counter lengkap: bonus 2 poin. Kombinasi diumumkan tiap ronde.
- Payload dilepas saat terbang dan harus berhenti di dalam zona.
- Lantai hanya boleh disentuh di Launchpad dan zona pickup. Dilarang terbang di atas dinding.
- Payload tidak boleh diseret di luar pantry dan zona pickup.

## Batas drone
- Maks 2,5 kg termasuk payload penuh; kurang dari 1 m ke segala arah.
- Carrier: maks 20 cm dan 250 g (tanpa payload).
- Tidak boleh full autonomous. VTX digital, maks 100 mW.
- Wajib kill switch; link loss harus mematikan motor.
- Maks 3 drone identik, hanya 1 terbang.
