// SPDX-License-Identifier: GPL-3.0-only
// Rate PID multirotor, port dari INAV 9.0.1 flight/pid.c (pidApplyMulticopterRateController,
// updatePIDCoefficients, applyItermRelax, applyItermLimiting, getPidSumLimit).
// "INAV control-law approximation": D-boost = 1 (dBoostMin default 1 karena ez_snappiness 0, dBoostMax 1,25 tidak dimodelkan),
// filter gyro (LPF 110 Hz, notch, Kalman setpoint) belum dimodelkan. Output dalam satuan mixer INAV (+-500/400).
import { PtFilter, Pt1, pt2Gain, pt3Gain } from './filters.js';

const FP_P = 31.0, FP_I = 4.0, FP_D = 1905.0, FP_CD = 7270.0;
const ITERM_RELAX_SETPOINT_THRESHOLD = 40.0;
const AXES = ['roll', 'pitch', 'yaw'];

const constrain = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export function pidSumLimit(axis) {
  return axis === 2 ? 400 : 500; // pid.c getPidSumLimit(), multirotor
}

export class RatePid {
  /** cfg: isi data/control.json; dT dalam detik. */
  constructor(cfg, dT) {
    this.dT = dT;
    this.gain = AXES.map((a) => ({ ...cfg.pid[a] }));
    this.tpaRate = cfg.pid.tpa.tpa_rate;
    this.tpaBreakpoint = cfg.pid.tpa.tpa_breakpoint;
    this.tpaOnYaw = false; // tpa_on_yaw default OFF
    this.maxThrottle = cfg.rc.max_throttle.value;
    this.itermLimitPercent = cfg.pid.pid_iterm_limit_percent.value;
    this.windupPoint = 1 / (1 - cfg.pid.iterm_windup_percent.value / 100);
    this.itermRelaxCutoff = cfg.filters_hz.iterm_relax_rp.value;
    this.dtermK = pt2Gain(cfg.filters_hz.dterm_lpf.value, dT);
    this.cdK = pt3Gain(cfg.filters_hz.cd_lpf.value, dT);
    this.s = AXES.map(() => ({
      errorGyroIf: 0,
      errorGyroIfLimit: 0,
      prevGyro: 0,
      prevTarget: 0,
      dtermLpf: new PtFilter(2, this.dtermK),
      cdFilter: new PtFilter(3, this.cdK),
      windupLpf: new Pt1(),
    }));
    this.out = [0, 0, 0];
    this.terms = AXES.map(() => ({ P: 0, I: 0, D: 0, CD: 0 }));
  }

  reset() {
    for (const s of this.s) {
      s.errorGyroIf = 0;
      s.errorGyroIfLimit = 0;
      s.prevGyro = 0;
      s.prevTarget = 0;
      s.dtermLpf.reset();
      s.cdFilter.reset();
      s.windupLpf.reset();
    }
    this.out = [0, 0, 0];
  }

  tpaFactor(throttleUs) {
    if (this.tpaRate === 0 || throttleUs < this.tpaBreakpoint) return 1;
    if (throttleUs < this.maxThrottle) {
      return (100 - (this.tpaRate * (throttleUs - this.tpaBreakpoint)) / (this.maxThrottle - this.tpaBreakpoint)) / 100;
    }
    return (100 - constrain(this.tpaRate, 0, 100)) / 100;
  }

  /**
   * rateTarget, gyro: dps (tanda INAV) [roll,pitch,yaw]. throttleUs: rcCommand[THROTTLE].
   * motorMixRange: dari mixer langkah sebelumnya. Mengembalikan axisPID[3].
   */
  step(rateTarget, gyro, throttleUs, motorMixRange) {
    const dT = this.dT;
    const dTinv = 1 / dT;
    const tpa = this.tpaFactor(throttleUs);
    const saturated = motorMixRange >= 1.0;
    const antiWindupScaler = constrain((1.0 - motorMixRange) * this.windupPoint, 0, 1);
    for (let a = 0; a < 3; a++) {
      const g = this.gain[a];
      const s = this.s[a];
      const axisTPA = a === 2 && !this.tpaOnYaw ? 1 : tpa;
      const kP = (g.P / FP_P) * axisTPA;
      const kI = g.I / FP_I;
      const kD = (g.D / FP_D) * axisTPA;
      const kCD = ((g.CD / FP_CD) * axisTPA) / dT;
      const kT = g.P !== 0 && g.I !== 0 ? 2.0 / (kP / kI + kD / kP) : 0;

      const rt = rateTarget[a];
      const rateError = rt - gyro[a];
      const P = rateError * kP;
      let D = 0;
      if (kD !== 0) {
        const delta = s.dtermLpf.apply(s.prevGyro - gyro[a]);
        D = delta * (kD * dTinv) * 1.0; // D-boost = 1
      }
      const CD = s.cdFilter.apply(rt - s.prevTarget) * kCD;
      const limit = pidSumLimit(a);
      const newOutput = P + D + s.errorGyroIf + CD;
      const limited = constrain(newOutput, -limit, limit);

      let itermErrorRate = rateError;
      if (a < 2) {
        const lpf = s.windupLpf.apply(rt, this.itermRelaxCutoff, dT);
        itermErrorRate *= Math.max(0, 1 - Math.abs(rt - lpf) / ITERM_RELAX_SETPOINT_THRESHOLD);
      }
      s.errorGyroIf += itermErrorRate * kI * antiWindupScaler * dT + (limited - newOutput) * kT * antiWindupScaler * dT;
      const itermLimit = (limit * this.itermLimitPercent) * 0.01;
      s.errorGyroIf = constrain(s.errorGyroIf, -itermLimit, itermLimit);
      // applyItermLimiting: saat mixer jenuh, I tidak boleh tumbuh melewati batas terakhir
      if (saturated) s.errorGyroIf = constrain(s.errorGyroIf, -s.errorGyroIfLimit, s.errorGyroIfLimit);
      else s.errorGyroIfLimit = Math.abs(s.errorGyroIf);

      this.out[a] = limited;
      this.terms[a] = { P, I: s.errorGyroIf, D, CD };
      s.prevTarget = rt;
      s.prevGyro = gyro[a];
    }
    return this.out;
  }
}
