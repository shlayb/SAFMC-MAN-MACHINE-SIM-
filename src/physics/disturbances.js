// SPDX-License-Identifier: GPL-3.0-only
// Gangguan acak: noise dan getaran gyro, noise LiDAR, dan goyangan thrust saat turun ke hembusan sendiri.
// Deterministik untuk seed yang sama. Besarnya di data/control.json bagian sensor.
// Yang masih ideal: sikap (estimator INAV), kecepatan, barometer, dan posisi.
import { IDX } from './drone.js';
import { makeNormal, makeRng } from './random.js';
import { readMatek3901Lidar } from '../control/althold.js';

const RAD = Math.PI / 180;
const WAKE_TAU_S = 0.03; // lama satu goyangan thrust, sekitar 5 Hz (ESTIMASI)

export class SensorModel {
  /** sensor: control.json .sensor; scale: 0 = sensor sempurna, 1 = sesuai data. */
  constructor(sensor, { seed = 1, scale = 1 } = {}) {
    const v = (k) => sensor[k].value;
    this.scale = scale;
    this.gyroDensity = v('gyro_noise_mdps_rthz') * 1e-3 * RAD;
    this.vibration = v('gyro_vibration_dps') * RAD;
    this.vibrationRef = v('gyro_vibration_ref_rads');
    this.lidarNoise = v('lidar_noise_ratio');
    this.lidarDt = 1 / v('lidar_rate_hz');
    this.lidarMaxM = v('lidar_3901_max_range_m');
    this.lidarTilt = v('lidar_3901_max_tilt_deg');
    this.normal = makeNormal(seed * 7919 + 1);
    this.wakeNormal = makeNormal(seed * 7919 + 2);
    const rnd = makeRng(seed * 7919 + 3);
    this.angle = [0, 0, 0, 0].map(() => 2 * Math.PI * rnd()); // sudut rotor: fase getaran tiap motor berbeda
    this.wake = [0, 0, 0, 0];
    this.lidarT = Infinity;
    this.range = { aglM: null, fresh: false, dt: this.lidarDt };
  }

  /** Bacaan sensor untuk FlightController.step dari state fisika x. */
  read(x, dt) {
    const q = x.slice(IDX.q, IDX.q + 4), w = x.slice(IDX.w, IDX.w + 3), k = this.scale;
    if (k > 0) {
      // rotor yang tidak seimbang menggoyang rangka sekali per putaran, sebanding kuadrat putaran
      const n = k * this.gyroDensity * Math.sqrt(0.5 / dt);
      let c = 0, s = 0;
      for (let i = 0; i < 4; i++) {
        const W = x[IDX.W + i];
        this.angle[i] = (this.angle[i] + W * dt) % (2 * Math.PI);
        const a = (W / this.vibrationRef) ** 2;
        c += a * Math.cos(this.angle[i]);
        s += a * Math.sin(this.angle[i]);
      }
      const vib = k * this.vibration;
      w[0] += vib * s + n * this.normal();
      w[1] += vib * c + n * this.normal();
      w[2] += 0.3 * vib * s + n * this.normal();
    }
    return { q, w, p: x.slice(IDX.p, IDX.p + 3), v: x.slice(IDX.v, IDX.v + 3), range: this.readLidar(-x[IDX.p + 2], q, dt) };
  }

  /** LiDAR memberi bacaan baru beberapa puluh kali per detik; di antaranya bacaan lama dipakai (fresh = false). */
  readLidar(altM, q, dt) {
    this.lidarT += dt;
    this.range.fresh = this.lidarT >= this.lidarDt;
    if (this.range.fresh) {
      this.lidarT = 0;
      const { trusted } = readMatek3901Lidar(altM, q, this.lidarMaxM, this.lidarTilt);
      this.range.aglM = trusted ? Math.max(0, altM * (1 + this.scale * this.lidarNoise * this.normal())) : null;
    }
    return this.range;
  }

  /** Sinyal acak halus per rotor bervariansi sekitar 1, untuk u.wake pada physics/drone.js. */
  wakeSignal(dt) {
    const keep = Math.exp(-dt / WAKE_TAU_S), kick = this.scale * Math.sqrt(1 - keep * keep);
    for (let i = 0; i < 4; i++) this.wake[i] = this.wake[i] * keep + kick * this.wakeNormal();
    return this.wake;
  }
}
