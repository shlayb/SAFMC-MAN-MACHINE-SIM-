# Referensi fisika (2026-12-05)
## Sumber
| Sumber | Yang diambil | Catatan |
|---|---|---|
| RotorPy - https://arxiv.org/abs/2306.04485 , https://github.com/spencerfolk/rotorpy | Newton-Euler, thrust ~ w^2, motor lag orde 1, drag bodi dan rotor, blade flapping; integrator RK45 | acuan utama; cek lisensi |
| NeuroBEM - https://arxiv.org/abs/2106.08015 | blade element + jaringan saraf; klaim error prediksi turun ~50% | butuh data terbang; tidak dipakai di v1 |
| SimITL - https://gitee.com/BlueBuger/SimITL | membungkus Betaflight SITL | GPL-3.0; opsi masa depan |
| drone.js - https://github.com/zz85/drone.js | contoh Three.js + Gamepad API | README tidak menjelaskan fisika; lisensi tidak disebut |
| POLOT - https://github.com/koziserek/POLOT | pembanding model motor, ground effect, propwash, noise sensor (sesi 037) | GPL-3.0; kode tidak disalin, parameternya estimasi quad generik |
| Uji pabrikan F60PROV-LV - https://www.ligpower.com/product/f60prov-lv-fpv-motor.html | rpm, arus, thrust pada gas 20-100% | dibaca lewat kutipan mesin pencari |
| Cheeseman dan Bennett, ARC R&M 3021 (1955) | rumus ground effect | radius efektif dan batas 20% = ESTIMASI |
| Flightmare - https://arxiv.org/abs/2009.00563 | fisika terpisah dari render | belum dibaca detail |

## Prinsip yang diusulkan
1. Rigid body 6-DOF Newton-Euler, orientasi quaternion.
2. T = kT*w^2, Q = kQ*w^2 per motor; mixer quad X.
3. Motor lag orde 1.
4. Drag bodi ~ v^2 dan drag rotor ~ w*v (kecepatan relatif udara).
5. Koreksi thrust terhadap kecepatan aksial (dari data prop per pitch).
6. Baterai: V = OCV(SoC) - I*R_int; membatasi w maksimum. (usulan sendiri, bukan dari sumber di atas)
7. Time step tetap >= 500 Hz, RK4 (RotorPy memakai RK45 adaptif).
8. Blade flapping, ground effect, propwash: tahap lanjut.
9. Kontrol: Kendali mengacu INAV (lihat control-inav.md), bukan firmware asli.
