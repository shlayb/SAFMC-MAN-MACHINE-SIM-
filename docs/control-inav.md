# Referensi kendali: INAV
Sumber: https://github.com/iNavFlight/inav , branch master commit c032abc (versi 10.0.0 di CMakeLists), dibaca 2026-12-05.
Versi firmware drone pemilik: INAV 9.0.1 (d44f2cf6, 13 Feb 2026), target SPEEDYBEEF405V4; `diff all` di `docs/inav-diff-all-9.0.1.txt`. Acuan di bawah masih master (10.0.0), jadi bisa berbeda dari firmware drone.
Target SPEEDYBEEF405V4 tersedia di src/main/target.

**Lisensi INAV: GPL-3.0.** Jika kode diterjemahkan/disalin ke simulator, simulator harus berlisensi GPL-3.0. **Keputusan (2026-12-05): repo berlisensi GPL-3.0** (`LICENSE`).

## File acuan
| File | Isi |
|---|---|
| src/main/flight/pid.c, pid.h | PID rate, level, iterm relax, TPA |
| src/main/flight/mixer.c | mixer motor |
| src/main/fc/rc_curves.c | expo, kurva throttle |
| src/main/fc/settings.yaml | default parameter |
| src/main/navigation/navigation_multicopter.c | althold, poshold |
| src/main/flight/failsafe.c | failsafe |

## Struktur rate controller multirotor
- setpoint = stick(-500..500) -> +-rate*10 deg/s (setelah rcExpo).
- kP = P/31, kI = I/4, kD = D/1905; CD (feed forward) memakai turunan setpoint terfilter PT3.
- D dari turunan gyro (bukan error), dengan LPF dan D-boost.
- output = P + D + I + CD, dibatasi pidSumLimit.
- I: iterm relax, back-calculation anti-windup, pembatasan saat motor jenuh, antigravity.
- TPA mengurangi gain di atas breakpoint.
- Gyro disaring dulu: anti-aliasing PT1 250 Hz, main LPF PT1 110 Hz, Kalman setpoint (q 200), lalu Smith predictor 1,447 ms (`src/control/gyroFilter.js`). Dynamic notch belum ditiru.
- Setpoint rate dibatasi percepatannya sebelum PID (`rate_accel_limit_yaw` 10000 derajat/detik^2, roll/pitch 0 = tanpa batas; default 9.0.1).

## Angle / Horizon
- sudut target = stick -> +-max_angle_inclination.
- rate target = error sudut * (P_level/6.56), dibatasi rate maksimum, lalu LPF (cutoff = mc_i_level Hz).
- Horizon mencampur level dan acro.

## Default (master di atas)
| Parameter | Roll | Pitch | Yaw |
|---|---|---|---|
| P | 40 | 40 | 85 |
| I | 30 | 30 | 45 |
| D | 23 | 23 | 0 |
| CD | 60 | 60 | 60 |
| rate (x10 deg/s) | 20 | 20 | 20 |

mc_p_level 20, mc_i_level 15, max angle 450 (45 deg), rc_expo 70, rc_yaw_expo 20,
looptime 500 us, dterm_lpf_hz 110, gyro_main_lpf_hz 60, iterm relax RP cutoff 15,
nav_mc_hover_thr 1300, nav_mc_pos_z_p 50, nav_mc_vel_z P/I/D 100/50/10.

## Failsafe - penting
Default `failsafe_procedure = LAND`. Aturan SAFMC mengharuskan motor langsung berhenti saat link loss,
jadi drone asli perlu disetel DROP (verifikasi saat uji tanpa propeller). Simulator memakai perilaku DROP.

## Konfigurasi drone pemilik (dari `diff all`, INAV 9.0.1)
Kunci yang tidak muncul di diff berarti memakai default firmware 9.0.1 (belum diperiksa nilainya).
| Item | Nilai di diff |
|---|---|
| Rate | rc_expo 80, rc_yaw_expo 80, roll_rate 70, pitch_rate 70, yaw_rate 60 |
| PID roll | P 36, I 82, D 24, CD 80 |
| PID pitch | I 90, D 27, CD 88 (P default) |
| PID yaw | P 43, I 84, CD 90 (D default) |
| Filter | gyro_main_lpf_hz 110, dterm_lpf_hz 105, dynamic gyro LPF 85..300 Hz (expo 3), dynamic notch 3D (min 73 Hz, q 250), setpoint_kalman_q 200 |
| Lain-lain | smith_predictor_delay 1,447, antigravity gain 2 / accelerator 5, TPA rate 20 / breakpoint 1200, d_boost 1/1, airmode THROTTLE_THRESHOLD |
| Failsafe | failsafe_procedure = DROP (sesuai aturan link loss) |
| Hardware | ICM42605, baro SPL06, tanpa mag, rangefinder dan opflow lewat MSP, DSHOT300, CRSF |
| Mixer | mmix 0..3 = quad X, urutan motor sama dengan PRD 6.4 |

Catatan penting untuk M3 (belum diverifikasi):
- `ez_enabled = ON` (EZ Tune): INAV menghitung gain dari parameter ez_* sehingga nilai mc_* di atas bisa tertimpa saat runtime. Baca source ez_tune sebelum memilih parameter PID simulator.
- Tanda pitch di `mmix` INAV (mis. motor 0 belakang-kanan: pitch +1) berlawanan dengan tabel PRD 6.4 (-1). Konvensi tanda INAV harus dicek di mixer.c sebelum uji E-03.
- Filter di drone (gyro LPF 110 Hz, dynamic LPF/notch, Kalman setpoint) berbeda dari default di PRD 7.3 (gyro LPF 60 Hz).
- Arti `aux` (kanal switch untuk arm, mode, kill) belum didekode; perlu konfirmasi switch TX16S mana yang menjadi kill switch.
