# Sesi 012 - M3 tahap 1: verifikasi source INAV 9.0.1 dan control.json
Tanggal: 2026-12-05
## Dikerjakan
- Keputusan pemilik: mulai coding M3 disetujui; arm = SA, kill = SB. Pertanyaan acuan INAV dilewati pemilik, dipakai 9.0.1 (d44f2cf6, firmware drone) sesuai saran. Mohon konfirmasi bila ingin master.
- Clone INAV tag 9.0.1 (HEAD d44f2cf6) dan verifikasi:
  - ez_tune: ez_enabled=ON menimpa mc_* PID, rate, expo, filter, notch, Kalman, Smith predictor saat runtime (ez_tune.c). Nilai diff cocok dengan rumus ez_tune (mis. P roll 40*0,92=36; I pitch 75*1,10*1,10=90; rate 134 -> 70; Smith 1000/(2*pi*110)=1,447 ms). Jadi sumber kebenaran adalah ez_*; nilai tetap aman dipakai.
  - Dyn LPF dimatikan oleh ez_tune (mode STATIC); gyro_dyn_lpf_* di diff tidak aktif. Dterm LPF 105 Hz PT2.
  - pidSumLimit: hard-coded di pid.c getPidSumLimit(): roll/pitch 500, yaw 400 (multirotor).
  - Throttle: thr_mid 50, thr_expo 0 (default, tidak ada di diff); throttle_idle 8 %; airmode THROTTLE_THRESHOLD 1150.
  - Mixer: mmix drone (thr, roll, pitch, yaw) M1 = 1 -1 1 -1, M2 = 1 -1 -1 1, M3 = 1 1 1 1, M4 = 1 1 -1 -1. Rumus mixer.c: rpyMix = pitch*p + roll*r - yawMult*yaw*y. Belakang +pitch, depan -pitch.
- data/control.json diganti nilai drone (label source inav, ref ke diff).
## File diubah
- data/control.json, progress/012, HANDOFF.md, ROADMAP.md
## Belum selesai / masalah
- Tanda pitch: belum diverifikasi ke arah fisik (stick maju -> rcCommand PITCH, tanda rate PID, FRD). Harus dihitung tangan di E-02 sebelum menulis mixer.
- ez_snappiness default dan d_boost belum dibaca (TBD di control.json); tpa_breakpoint belum dibaca.
- Belum ada src/control, tes T-03/T-04/T-05/T-07a/T-07b, dan E-01..E-04. Belum ada klaim kesetaraan INAV.
- Kelayakan SITL/harness untuk E-01..E-04: TBD (belum dicoba).
## Langkah berikutnya
- Baca pid.c (rate PID, FF/CD, iterm relax, Angle/Horizon), rc controls (rate curve, throttle), lalu tulis src/control satu modul per sesi dimulai dari stick -> rate target + uji E-01.
