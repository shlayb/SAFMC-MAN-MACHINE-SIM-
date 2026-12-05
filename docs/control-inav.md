# Referensi kendali: INAV
Sumber: https://github.com/iNavFlight/inav , branch master commit c032abc (versi 10.0.0 di CMakeLists), dibaca 2026-12-05.
Versi firmware drone pemilik: TBD. Cocokkan default dengan versi itu atau pakai `diff all`.
Target SPEEDYBEEF405V4 tersedia di src/main/target.

**Lisensi INAV: GPL-3.0.** Jika kode diterjemahkan/disalin ke simulator, simulator harus berlisensi GPL-3.0. Keputusan: TBD.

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
