// SPDX-License-Identifier: GPL-3.0-only
// Mixer motor quad-X + saturasi, port dari INAV 9.0.1 flight/mixer.c mixTable() (non-reversible, multirotor).
// Keluaran dalam us (1000..2000). Aritmetika int16 INAV ditiru dengan Math.trunc pada penugasan ke int.
// Float32 firmware tidak ditiru; selisih <= 1 us mungkin pada nilai tepi.
const trunc = Math.trunc;
const constrain = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const THROTTLE_CLIPPING_FACTOR = 0.33;

/** mmix: [throttle, roll, pitch, yaw] per motor (urutan INAV M1..M4). */
export class Mixer {
  constructor(cfg) {
    this.mmix = cfg.mixer.motors;
    this.minCommand = cfg.rc.min_command.value;
    this.maxThrottle = cfg.rc.max_throttle.value;
    this.idle = trunc(this.minCommand + ((this.maxThrottle - this.minCommand) / 100.0) * cfg.rc.throttle_idle_percent.value);
    this.motorYawMultiplier = 1;
    this.motorMixRange = 0;
    this.motor = [this.minCommand, this.minCommand, this.minCommand, this.minCommand];
  }

  /** axisPID [roll,pitch,yaw]; throttleCmd = rcCommand[THROTTLE] us; failsafe memperlebar batas bawah ke mincommand. */
  mix(axisPID, throttleCmd, failsafe = false) {
    const n = this.mmix.length;
    const [roll, pitch, yaw] = axisPID;
    const rpy = new Array(n);
    let max = 0, min = 0;
    for (let i = 0; i < n; i++) {
      const m = this.mmix[i];
      rpy[i] = trunc(pitch * m[2] + roll * m[1] + -this.motorYawMultiplier * yaw * m[3]);
      if (rpy[i] > max) max = rpy[i];
      if (rpy[i] < min) min = rpy[i];
    }
    const rpyRange = max - min;
    const rangeMin = this.idle;
    const rangeMax = this.maxThrottle;
    const throttleRange = rangeMax - rangeMin;
    let tMin = rangeMin, tMax = rangeMax;
    const mixThrottle = throttleCmd; // throttle_scale = 1.0, tanpa kompensasi vbat
    this.motorMixRange = rpyRange / throttleRange;
    if (this.motorMixRange > 1.0) {
      for (let i = 0; i < n; i++) rpy[i] = trunc(rpy[i] / this.motorMixRange);
      tMin = trunc(tMin + trunc(throttleRange / 2) - (throttleRange * THROTTLE_CLIPPING_FACTOR) / 2);
      tMax = trunc(tMin + trunc(throttleRange / 2) + (throttleRange * THROTTLE_CLIPPING_FACTOR) / 2);
    } else {
      const lo = trunc(Math.min(tMin + rpyRange / 2, tMin + trunc(throttleRange / 2) - (throttleRange * THROTTLE_CLIPPING_FACTOR) / 2));
      tMin = lo;
      tMax = trunc(Math.max(tMax - rpyRange / 2, tMin + trunc(throttleRange / 2) + (throttleRange * THROTTLE_CLIPPING_FACTOR) / 2));
    }
    for (let i = 0; i < n; i++) {
      let v = rpy[i] + constrain(trunc(mixThrottle * this.mmix[i][0]), tMin, tMax);
      v = failsafe ? constrain(v, this.minCommand, this.maxThrottle) : constrain(v, rangeMin, rangeMax);
      this.motor[i] = v;
    }
    return this.motor;
  }

  /** Motor mati (disarm / kill / failsafe DROP / motor stop): semua mincommand. */
  stopped() {
    this.motorMixRange = 0;
    for (let i = 0; i < this.motor.length; i++) this.motor[i] = this.minCommand;
    return this.motor;
  }

  /** us -> perintah throttle 0..1 untuk src/physics (DSHOT linier, estimasi). */
  static toThrottle01(motorUs) {
    return motorUs.map((u) => constrain((u - 1000) / 1000, 0, 1));
  }
}
