# PRD - SAFMC 2027 Man-Machine FPV Simulator
Versi 1.0 (draf lengkap, menunggu persetujuan) - 2026-12-05
Label: **[INAV]** dari source master c032abc, **[Aturan]** dari booklet v1.0, **[Keputusan]** disetujui pemilik, **[Usulan]** belum disetujui, **TBD** belum ada data.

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

## 6. Spesifikasi fisika [Usulan]
### 6.1 Konvensi
Satuan SI. Body frame FRD (x depan, y kanan, z bawah), world NED. Konversi ke koordinat Three.js (Y atas) hanya di lapisan render.
State: p, v, q (body ke world), w_body, Omega_i (4 motor), SoC.

### 6.2 Persamaan gerak
    p' = v
    m v' = R(q) [0,0,-sum T_i] + F_drag + m [0,0,g]
    q' = 1/2 q * [0, w]
    J w' = tau - w x (J w)

### 6.3 Motor dan propeller
    T_i = kT W_i^2 * f(J_adv)        Q_i = kQ W_i^2
    W_i' = (W_cmd - W_i) / tau_m
    W_cmd = throttle_i * W_max(V)    W_max ~ KV * V * eta_beban
- KV 1950. kT, kQ, tau_m, eta_beban: TBD per prop (thrust test).
- f(J_adv): penurunan thrust terhadap kecepatan aksial, dari data prop; sementara f = 1.
- tau mencakup momen lengan, torsi reaksi, dan J_rotor W'.

### 6.4 Mixer quad X
Urutan: M1 belakang-kanan, M2 depan-kanan, M3 belakang-kiri, M4 depan-kiri (verifikasi dengan konfigurasi drone).
Roll positif = kanan turun, pitch positif = hidung naik, yaw positif = searah jarum jam dari atas.

| Motor | Throttle | Roll | Pitch | Yaw | Putaran (asumsi props-in) |
|---|---|---|---|---|---|
| M1 | 1 | -1 | -1 | -1 | CW |
| M2 | 1 | -1 | +1 | +1 | CCW |
| M3 | 1 | +1 | -1 | +1 | CCW |
| M4 | 1 | +1 | +1 | -1 | CW |

Saturasi: geser throttle agar koreksi tetap muat, skala koreksi bila rentangnya melebihi 100% (perilaku detail dicocokkan dengan mixer.c).

### 6.5 Aerodinamika
    F_drag = -1/2 rho CdA_body |v_a| v_a - k_rotor (sum W_i) v_a_perp
v_a = v - v_angin. CdA per sumbu dan k_rotor: TBD. Tahap lanjut: ground effect, propwash, blade flapping.

### 6.6 Baterai
    V = Ns * OCV(SoC) - I R_int
    I = sum(Q_i W_i) / (eta * V) + I_avionik
    SoC' = -I / (3600 C_Ah)
Batas arus ESC 55 A diterapkan sesuai rating papan (per motor, verifikasi datasheet). Peringatan sag dan tegangan minimum bisa diatur.

### 6.7 Kontak dan tabrakan
Drone didekati beberapa titik/bola; kontak lantai pegas-redaman. Benturan di atas ambang kecepatan = crash.

### 6.8 Integrasi
RK4 langkah tetap. Fisika 2000 Hz, kontrol 2000 Hz (looptime 500 us [INAV]), render mengikuti layar dengan interpolasi.

## 7. Spesifikasi kendali (mengacu INAV)
### 7.1 Alur
TX16S -> kalibrasi -> kanal 1000..2000 -> deadband/expo -> mode -> level -> rate PID -> mixer -> motor.

### 7.2 Stick [INAV]
    x = stick/100               (stick -500..500)
    out = (2500 + expo*(x^2 - 25)) * x / 25
    rateTarget = out/500 * rate*10  [deg/s]
Default: expo 70, yaw expo 20, rate 20 (200 deg/s). Throttle: kurva rcMid/expo, idle 8%.

### 7.3 Rate PID [INAV]
    kP = P/31   kI = I/4   kD = D/1905   kCD = (CD/7270)/looptime_s
    err = rateTarget - gyro
    Pterm = kP * err
    Dterm = kD * LPF(gyro_prev - gyro)/dt * dBoost
    CDterm = kCD * PT3(rateTarget - rateTarget_prev)
    u = clamp(P + D + I + CD, +-pidSumLimit)
    relax = max(0, 1 - |sp - LPF(sp)|/40)
    I += err*relax*kI*dt + (u_lim - u)*kT*dt
    kT = 2 / (kP/kI + kD/kP)    (0 bila I = 0)
- I dibatasi saat motor jenuh. Filter: gyro LPF 60 Hz, dterm LPF 110 Hz, CD LPF 30 Hz, iterm relax 15 Hz (roll/pitch).
- pidSumLimit: TBD (baca dari source/diff). dBoost: v1 = 1. Antigravity default 1 (nonaktif). TPA default 0.

| Default | Roll | Pitch | Yaw |
|---|---|---|---|
| P / I / D / CD | 40/30/23/60 | 40/30/23/60 | 85/45/0/60 |

### 7.4 Angle dan Horizon [INAV]
    angleTarget = stick/500 * 45 deg
    rateTarget = clamp((angleTarget - angle) * P_level/6.56, +-rate_max)     P_level = 20
    LPF rateTarget, cutoff = mc_i_level = 15 Hz
    Horizon: rate = (1-h)*rate_level + h*rate_acro

### 7.5 Althold [Usulan, mengacu INAV]
Cascade posisi Z -> kecepatan Z -> throttle, hover_thr awal 1300, climb rate manual 200 cm/s, mode throttle STICK. Default pos_z P 50, vel_z P/I/D 100/50/10. Skala gain dan logika dipelajari dari navigation_multicopter.c sebelum diimplementasikan. Ketinggian dibaca dari sensor tersimulasi dengan noise TBD.

### 7.6 Arm, kill, failsafe
- Arm ditolak bila throttle tidak rendah.
- Kill switch: motor berhenti seketika. [Aturan]
- Link loss: perilaku DROP. [Aturan] Default INAV adalah LAND, drone asli harus disetel DROP.

### 7.7 Sensor
v1 gyro/attitude ideal ditambah delay dan noise yang bisa diatur (default 0). Estimator INAV tidak ditiru di v1.

### 7.8 Impor konfigurasi
P1: tempel `diff all` INAV, parameter yang dikenali dipakai, sisanya dilaporkan.

## 8. Skema data [Usulan]
    data/drone.json       massa, inersia, posisi motor, CdA
    data/motors/*.json    kv, kT, kQ, tau_m, tabel thrust, sumber
    data/props/*.json     diameter, pitch, bilah, koefisien, sumber
    data/batteries/*.json sel, mAh, massa, R_int, kurva OCV, sumber
    data/control.json     parameter INAV
    data/arena.json       dinding, zona, counter, posisi payload
    data/mission.json     t_pickup, t_drop, capacity, durasi, pesanan
Setiap nilai punya `source`: datasheet / uji / estimasi.

Rumus bantu: hover bila sum T = m g, sehingga W_hover = sqrt(m g / (4 kT)).

## 9. Arsitektur dan non-fungsional [Usulan]
    src/physics  src/control  src/world  src/mission  src/render  src/ui  tests/
- Chrome/Edge desktop, target 60 fps; hosting statis.
- physics dan control berupa modul murni tanpa Three.js, bisa diuji di Node.
- Hasil deterministik untuk input sama.

## 10. Pengujian
| ID | Uji | Lolos bila [Usulan] |
|---|---|---|
| T-01 | Jatuh bebas tanpa drag | a = g, galat < 0,1% |
| T-02 | Hover teoritis | drift vertikal mendekati 0 |
| T-03 | Arah mixer | tiap input memutar sumbu dan arah yang benar |
| T-04 | Step rate 200 deg/s | stabil, tidak berosilasi |
| T-05 | Angle 45 deg | sudut tercapai tanpa melampaui batas jauh |
| T-06 | Baterai | mAh terpakai = integral arus |
| T-07 | Kill dan link loss | motor 0 pada langkah berikutnya |
| T-08 | Aturan misi | skor, unlock, trip sesuai booklet |

## 11. Milestone
| M | Isi | Selesai bila |
|---|---|---|
| M1 | Data JSON dan arena asumsi | tiap nilai berlabel sumber |
| M2 | Fisika | T-01, T-02, T-06 |
| M3 | Kendali INAV Acro/Angle | T-03, T-04, T-05, T-07 |
| M4 | Arena 3D, FPV, TX16S | bisa diterbangkan |
| M5 | Misi dan skor | T-08, satu misi penuh |
| M6 | Horizon, Althold, impor diff, perbandingan | fitur P1/P2 |

MVP = semua P0.

## 12. Lisensi dan referensi
- INAV GPL-3.0. Rencana meniru algoritmanya; keputusan lisensi repo TBD (disarankan GPL-3.0).
- INAV: https://github.com/iNavFlight/inav
- RotorPy: https://arxiv.org/abs/2306.04485
- NeuroBEM: https://arxiv.org/abs/2106.08015
- Booklet: docs/booklet-safmc-2027.pdf

## 13. Kriteria sukses [Usulan]
- Throttle hover dan waktu terbang selisih <= 15% dari log drone asli (setelah tersedia).
- Pilot menyelesaikan misi 15 menit tanpa bug yang menghentikan sesi.
- Semua aturan skor punya uji.

## 14. Risiko
| Risiko | Mitigasi |
|---|---|
| Data thrust/baterai tidak ada | cari sumber publik, label estimasi, kalibrasi dengan uji nyata |
| Layout arena berubah | arena dari JSON |
| Gamepad API berbeda antar browser | layar kalibrasi |
| Konteks hilang antar sesi/akun | HANDOFF.md dan progress/ |
| Booklet diperbarui | catat versi, periksa rilis baru |

## 15. Pertanyaan terbuka
1. Arti "6 payload".
2. Nilai t_pickup dan t_drop.
3. Tipe prop yang dibandingkan.
4. Berat komponen dan data baterai.
5. Susunan sel EVE 50PL (diasumsikan 6S1P, belum dikonfirmasi).
6. Versi INAV yang dipakai, `diff all`, dan keputusan lisensi (INAV GPL-3.0). Firmware: INAV [Keputusan].
