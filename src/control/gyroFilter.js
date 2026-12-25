// SPDX-License-Identifier: GPL-3.0-only
// Rantai filter gyro INAV 9.0.1: anti-aliasing PT1 -> main LPF PT1 -> Kalman setpoint (sensors/gyro.c gyroUpdate, gyroFilter;
// flight/kalman.c), lalu Smith predictor di PID (flight/pid.c, flight/smith_predictor.c). Satuan dps, tanda INAV.
// Belum ditiru: dynamic gyro notch (butuh analisis FFT), jadi getaran rotor yang tersisa di sini lebih besar daripada di FC asli.
// Filter anti-aliasing di FC berjalan pada laju sampel gyro; di sini pada looptime 2 kHz.
import { pt1Gain } from './filters.js';

const KALMAN_WINDOW = 64, KALMAN_VARIANCE_SCALE = 0.67; // kalman.h
const KALMAN_Q_SCALE = 0.03; // kalman.c gyroKalmanInitAxis

class SetpointKalman {
  constructor(q) {
    this.q = q * KALMAN_Q_SCALE;
    this.window = new Float64Array(KALMAN_WINDOW + 1);
    this.varWindow = new Float64Array(KALMAN_WINDOW + 1);
    this.i = 0;
    this.sum = this.sumVar = this.mean = 0;
    this.x = this.last = 0;
    this.p = 30;
    this.e = 1;
  }

  apply(input, setpoint) {
    // simpangan baku jendela terakhir = noise pengukuran r
    const dev = (input - this.mean) ** 2;
    this.window[this.i] = input; this.varWindow[this.i] = dev;
    this.sum += input; this.sumVar += dev;
    if (++this.i > KALMAN_WINDOW) this.i = 0;
    this.sum -= this.window[this.i]; this.sumVar -= this.varWindow[this.i];
    this.mean = this.sum / KALMAN_WINDOW;
    const r = Math.sqrt(Math.max(0, this.sumVar / KALMAN_WINDOW)) * KALMAN_VARIANCE_SCALE;

    this.x += this.x - this.last; // proyeksi ke depan
    this.last = this.x;
    if (this.last !== 0) this.e = Math.abs(1 - setpoint / this.last);
    this.p += this.q * this.e;
    const k = this.p + r > 0 ? this.p / (this.p + r) : 1; // 0/0 hanya terjadi pada gyro tanpa noise
    this.x += k * (input - this.x);
    this.p *= 1 - k;
    return this.x;
  }
}

class SmithPredictor {
  constructor({ delayMs, strength, lpfHz }, dT) {
    this.enabled = delayMs > 0.1;
    this.n = Math.trunc((delayMs * 1e-3) / dT);
    this.data = new Float64Array(this.n + 1);
    this.i = 0;
    this.k = pt1Gain(lpfHz, dT);
    this.lpf = 0;
    this.strength = strength;
  }

  apply(sample) {
    if (!this.enabled) return sample;
    this.data[this.i] = sample;
    if (++this.i > this.n) this.i = 0;
    this.lpf += this.k * (this.data[this.i] - this.lpf);
    return sample + this.strength * (sample - this.lpf);
  }
}

export class GyroFilter {
  constructor(cfg, dT) {
    const f = cfg.filters_hz, hz = (o) => (o.value > 0 ? pt1Gain(o.value, dT) : 1);
    this.kAa = hz(f.gyro_anti_aliasing_lpf);
    this.kMain = hz(f.gyro_lpf);
    const q = f.setpoint_kalman_q.value;
    const smith = { delayMs: f.smith_predictor_delay_ms.value, strength: f.smith_predictor_strength.value, lpfHz: f.smith_predictor_lpf.value };
    this.axes = [0, 1, 2].map(() => ({ aa: 0, main: 0, kalman: q > 0 ? new SetpointKalman(q) : null, smith: new SmithPredictor(smith, dT) }));
    this.out = [0, 0, 0];
  }

  /** gyro: dps mentah [roll, pitch, yaw]; setpoint: target rate dari stick pada loop sebelumnya (dps). */
  step(gyro, setpoint) {
    for (let a = 0; a < 3; a++) {
      const s = this.axes[a];
      s.aa += this.kAa * (gyro[a] - s.aa);
      s.main += this.kMain * (s.aa - s.main);
      this.out[a] = s.smith.apply(s.kalman ? s.kalman.apply(s.main, setpoint[a]) : s.main);
    }
    return this.out;
  }
}
