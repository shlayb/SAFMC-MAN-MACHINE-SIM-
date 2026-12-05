// SPDX-License-Identifier: GPL-3.0-only
// Angle/Horizon, port dari INAV 9.0.1 flight/pid.c (pidLevel, calcHorizonRateMagnitude, pidRcCommandToAngle).
// Sudut INAV (decidegree): roll positif = miring kanan, pitch positif = hidung TURUN.
import { Pt1 } from './filters.js';
import { rcCommandToAngle } from './rc.js';

const FP_PID_LEVEL_P_MULTIPLIER = 1.0 / 6.56;
const constrain = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Kuaternion [w,x,y,z] body(FRD)->world(NED) menjadi sudut INAV (derajat). */
export function attitudeInav(q) {
  const [w, x, y, z] = q;
  const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const pitchUp = Math.asin(constrain(2 * (w * y - z * x), -1, 1));
  return { rollDeg: (roll * 180) / Math.PI, pitchDeg: (-pitchUp * 180) / Math.PI };
}

export class LevelController {
  constructor(cfg, dT) {
    this.dT = dT;
    this.P = cfg.angle_horizon.mc_p_level.value;
    this.I = cfg.angle_horizon.mc_i_level_hz.value;
    this.D = cfg.angle_horizon.mc_d_level.value; // Horizon transition (%)
    this.maxInclination = cfg.angle_horizon.max_angle_deg.value * 10; // decidegree
    this.rateMaxDps = [cfg.rc.rate_roll_x10dps.value * 10, cfg.rc.rate_pitch_x10dps.value * 10];
    this.filters = [new Pt1(), new Pt1()];
  }
  reset() {
    this.filters.forEach((f) => f.reset());
  }
  /**
   * rcCommand: {roll,pitch} -500..500, acroTarget: dps dari mode Acro, horizon: bool.
   * Mengembalikan rate target dps [roll, pitch].
   */
  step(rcCommand, acroTarget, attitude, horizon) {
    const rc = [rcCommand.roll, rcCommand.pitch];
    const att = [attitude.rollDeg, attitude.pitchDeg];
    let mag = 1;
    if (horizon) {
      const stick = constrain(Math.max(Math.abs(rc[0]), Math.abs(rc[1])), 0, 500) / 500;
      const trans = constrain(this.D, 0, 100) / 100;
      mag = stick <= trans ? stick / trans : 1;
    }
    return [0, 1].map((a) => {
      const angleTargetDeci = rcCommandToAngle(rc[a], this.maxInclination);
      const errDeg = angleTargetDeci / 10 - att[a];
      let t = constrain(errDeg * (this.P * FP_PID_LEVEL_P_MULTIPLIER), -this.rateMaxDps[a], this.rateMaxDps[a]);
      if (this.I) t = this.filters[a].apply(t, this.I, this.dT);
      return horizon ? (1 - mag) * t + mag * acroTarget[a] : t;
    });
  }
}
