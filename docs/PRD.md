# PRD - SAFMC 2027 Man-Machine FPV Simulator
Versi 0.1 (draf) - 2026-12-05
Label: **[Aturan]** dari booklet v1.0, **[Keputusan]** disetujui pemilik, **[Usulan]** belum disetujui, **TBD** belum ada data.

## 1. Latar belakang
Tim perlu berlatih dan membandingkan konfigurasi drone untuk SAFMC 2027 kategori Man-Machine sebelum dan selama membangun perangkat keras.

## 2. Tujuan
1. Latihan pilot FPV pada arena SAFMC dengan radio asli.
2. Membandingkan baterai dan propeller (waktu terbang, thrust, arus, kelincahan).
3. Menguji strategi misi: urutan tugas, muatan per trip, perkiraan skor.

### Bukan tujuan (versi 1)
- Simulasi mekanisme payload secara fisik.
- SITL firmware asli (INAV).
- Otonomi, multiplayer, aerodinamika CFD.
- Bukti flightworthiness untuk video lomba. **[Aturan]** simulasi tidak boleh dipakai untuk itu.

## 3. Pengguna dan skenario
- Pilot: terbang penuh 15 menit, hanya dari kamera FPV.
- Perancang: mengganti baterai/prop, melihat perbandingan.
- Strategist: mencoba urutan misi dan membandingkan skor.

## 4. Konfigurasi drone
| Item | Nilai | Status |
|---|---|---|
| Frame | TBS Source One V6, 5 inch | [Keputusan] |
| FC/ESC | SpeedyBee F405 V4, 55A | [Keputusan] |
| Motor | F60 Pro 1950KV x4 | [Keputusan] |
| Prop | 5 inch, kisaran 51xx | tipe TBD |
| Video | DJI O4 Lite | [Keputusan] |
| Radio | RadioMaster TX16S | [Keputusan] |
| Baterai | CNHL 6S 1300 / 1500 / 2000 mAh; EVE 50PL 6S | data TBD |
| Berat, inersia, tabel thrust, resistansi | - | TBD |

## 5. Kebutuhan fungsional
Prioritas: P0 wajib untuk MVP, P1 penting, P2 opsional.

### 5.1 Fisika
| ID | Kebutuhan | Prioritas |
|---|---|---|
| F-01 | Rigid body 6-DOF, gravitasi, drag | P0 |
| F-02 | Thrust dan torsi per motor dari tabel/kurva, dengan delay respons | P0 |
| F-03 | Baterai: SoC, voltage sag, batas arus | P0 |
| F-04 | Massa total berubah saat payload diambil/dilepas | P0 |
| F-05 | Ground effect dan propwash sederhana | P2 |

### 5.2 Kontrol
| ID | Kebutuhan | Prioritas |
|---|---|---|
| C-01 | TX16S via USB joystick (Gamepad API), kalibrasi dan mapping | P0 |
| C-02 | Mode Acro, Angle, Horizon meniru INAV; rates, expo, PID bisa diatur | P0 |
| C-03 | Arm/disarm dan kill switch yang langsung mematikan motor | P0 |
| C-04 | Keyboard sebagai cadangan | P1 |
| C-05 | Altitude hold gaya INAV (NAV ALTHOLD) [Usulan] | P2 |
| C-06 | Simulasi link loss: motor berhenti | P1 |

### 5.3 Tampilan
| ID | Kebutuhan | Prioritas |
|---|---|---|
| V-01 | Kamera FPV, FOV dan tilt bisa diatur | P0 |
| V-02 | OSD: voltase, arus, mAh, throttle, ketinggian, timer, trip | P0 |
| V-03 | Kamera third-person/atas untuk debug | P1 |
| V-04 | Simulasi latensi video | P2 |

### 5.4 Arena
- A-01 (P0): 20 x 20 m, dinding, net, Launchpad, pantry, ice cream maker, oven, 6 serving counter, red line.
- A-02 (P0): posisi dan ukuran dibaca dari file JSON. **[Aturan]** layout bisa berubah; koordinat awal berupa asumsi.
- A-03 (P0): celah wall-wall dan wall-net minimal 3 m.
- A-04 (P0): deteksi tabrakan.
- A-05 (P1): mode pilot tanpa pandangan luar.

### 5.5 Payload dan misi
| Payload | Berat | Ambil -> antar | Poin |
|---|---|---|---|
| Beanbag hijau 12 cm | 85 g | pantry -> ice cream maker | 1 |
| Beanbag merah 12 cm | 85 g | pantry -> oven | 1 |
| Bola foam 9 cm | 42 g | ice cream maker -> serving | 2 |
| Kubus 6 cm | 30 g | oven -> serving | 2 |

- M-01 (P0): pickup/drop sebagai timer `t_pickup`, `t_drop`. [Usulan] 5 s dan 2 s per payload. Drone harus tetap dalam zona selama timer.
- M-02 (P0): kapasitas angkut `capacity` bisa diatur. "6 payload" dari pemilik belum dikonfirmasi artinya.
- M-03 (P0): payload hanya dilepas saat terbang; sah bila posisi akhir di dalam zona.
- M-04 (P0): satu hijau terkirim membuka satu bola; satu merah membuka satu kubus; kelebihan harus dibuang sebelum keluar zona.
- M-05 (P0): maksimal 6 trip; trip dihitung tiap melewati red line keluar pantry.
- M-06 (P0): timer misi 15 menit.
- M-07 (P0): kombinasi pesanan serving counter bisa diatur/diacak.
- M-08 (P1): model jatuh payload (balistik dan pantulan sederhana).

### 5.6 Skoring dan pelanggaran
- S-01: poin sesuai tabel; pesanan counter lengkap bonus 2; salah antar diabaikan.
- S-02: lantai hanya boleh disentuh di Launchpad dan zona pickup.
- S-03: terbang di atas dinding dicatat; diskualifikasi setelah 3 pelanggaran.
- S-04: crash di luar pantry mengakhiri drone itu; di pantry bisa reset, timer jalan.
- S-05: ganti baterai hanya saat mendarat di Launchpad.
- S-06: payload tidak boleh diseret di luar pantry dan zona pickup.
- S-07: maksimal 3 drone identik, hanya 1 terbang.

### 5.7 Konfigurasi dan analisis
- K-01 (P0): data komponen dalam JSON; ganti baterai/prop tanpa ubah kode.
- K-02 (P0): validasi MTOW maks 2,5 kg termasuk payload penuh, ukuran < 1 m, carrier maks 250 g dan 20 cm.
- K-03 (P1): log terbang ekspor CSV.
- K-04 (P1): layar perbandingan konfigurasi.
- K-05 (P2): replay.

## 6. Non-fungsional [Usulan]
- Berjalan di Chrome/Edge desktop; target 60 fps pada laptop kelas menengah.
- Fisika time step tetap (>= 500 Hz), terpisah dari render.
- Hosting statis (GitHub Pages).
- Modul fisika bisa diuji tanpa grafis.

## 7. Arsitektur [Usulan]
    src/physics   dinamika, motor, baterai
    src/control   input, PID, mode
    src/world     arena, tabrakan
    src/mission   payload, aturan, skor
    src/render    Three.js, kamera, OSD
    data/         JSON komponen dan arena

## 8. Milestone
| M | Isi | Selesai bila |
|---|---|---|
| M1 | Spek dan arena.json | data berlabel sumber/estimasi |
| M2 | Fisika | hover stabil, uji otomatis lolos |
| M3 | Arena 3D | arena termuat dari JSON, tabrakan jalan |
| M4 | Kontrol dan FPV | bisa diterbangkan dengan TX16S |
| M5 | Misi dan skor | satu misi penuh bisa dimainkan |
| M6 | Analisis | perbandingan baterai/prop |

MVP = semua P0.

## 9. Kriteria sukses [Usulan]
- Throttle hover dan waktu terbang selisih <= 15% dari log drone asli (setelah tersedia).
- Pilot menyelesaikan misi 15 menit tanpa bug yang menghentikan sesi.
- Semua aturan skor punya uji.

## 10. Risiko
| Risiko | Mitigasi |
|---|---|
| Data thrust/baterai tidak ada | cari sumber publik, label estimasi, kalibrasi dengan uji nyata |
| Layout arena berubah | arena dari JSON |
| Gamepad API berbeda antar browser | layar kalibrasi |
| Konteks hilang antar sesi/akun | HANDOFF.md dan progress/ |
| Booklet diperbarui | catat versi, periksa rilis baru |

## 11. Pertanyaan terbuka
1. Arti "6 payload".
2. Nilai t_pickup dan t_drop.
3. Tipe prop yang dibandingkan.
4. Berat komponen dan data baterai.
5. Susunan sel EVE 50PL (diasumsikan 6S1P, belum dikonfirmasi).
6. Versi INAV yang dipakai, `diff all`, dan keputusan lisensi (INAV GPL-3.0). Firmware: INAV [Keputusan].
