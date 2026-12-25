// SPDX-License-Identifier: GPL-3.0-only
// Kontroler penerbangan gabungan (INAV 9.0.1 control-law approximation): stick -> rate/angle -> PID -> mixer.
// Arm = SA, Kill = SB (keputusan pemilik 2026-12-05). Link loss = failsafe DROP (booklet 5.3.2e): motor langsung 0.
// Konvensi: gyro/quaternion fisika body FRD. Peta ke tanda INAV: roll = wx, pitch = -wy, yaw = -wz (lihat tests/control.test.js T-03).
import { getAxisRcCommand, rcCommandToRate } from './rc.js';
import { RatePid } from './pid.js';
import { LevelController, attitudeInav } from './level.js';
import { Mixer } from './mixer.js';
import { AltitudeController } from './althold.js';
import { RateLimit } from './filters.js';
import { GyroFilter } from './gyroFilter.js';

const R2D = 180 / Math.PI;
const AXIS_ACCEL_MIN_LIMIT = 50; // pid.h: batas percepatan sekecil ini atau kurang tidak dipakai
const constrain = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class FlightController {
  constructor(cfg, dT = cfg.looptime_us.value * 1e-6) {
    this.cfg = cfg;
    this.dT = dT;
    this.pid = new RatePid(cfg, dT);
    this.level = new LevelController(cfg, dT);
    this.mixer = new Mixer(cfg);
    this.althold = new AltitudeController(cfg, this.mixer.idle, this.mixer.maxThrottle);
    this.gyroFilter = new GyroFilter(cfg, dT);
    this.acro = [0, 0, 0]; // target rate dari stick pada loop terakhir, dipakai filter Kalman
    this.rc = cfg.rc;
    const rp = cfg.rc.rate_accel_limit_roll_pitch_dps2.value;
    this.accelLimit = [rp, rp, cfg.rc.rate_accel_limit_yaw_dps2.value].map((v) => (v > AXIS_ACCEL_MIN_LIMIT ? v : 0));
    this.accelFilter = [new RateLimit(), new RateLimit(), new RateLimit()];
    this.armed = false;
    this.needSwitchCycle = false; // setelah kill/failsafe: SA harus dimatikan dulu
    this.airmodeActive = false;
    this.failsafe = false;
    this.reason = 'disarmed';
    this.throttleCmd = this.mixer.idle;
    this.motorUs = this.mixer.stopped().slice();
  }

  // rcCommand throttle: fc_core.c throttleStickMixedValue + rc_curves.c rcLookupThrottle (thr_mid 50, expo 0).
  throttleCommand(raw) {
    const mincheck = this.rc.min_check.value;
    const min = this.mixer.minCommand;
    const max = this.mixer.maxThrottle;
    const idle = this.mixer.idle;
    const v = constrain(raw, mincheck, 2000);
    const value = Math.trunc(((v - mincheck) * 1000) / (2000 - mincheck)); // 0..1000
    if (value > 999) return max;
    const mid = this.rc.throttle_mid.value, expo = this.rc.throttle_expo.value;
    const tbl = [];
    for (let i = 0; i < 11; i++) {
      const tmp = 10 * i - mid;
      let y = 1;
      if (tmp > 0) y = 100 - mid;
      if (tmp < 0) y = mid;
      let t = 10 * mid + Math.trunc((tmp * (100 - expo + Math.trunc((expo * (tmp * tmp)) / (y * y)))) / 10);
      tbl.push(idle + Math.trunc(((max - idle) * t) / 1000));
    }
    const step = Math.trunc(value / 100);
    return tbl[step] + Math.trunc(((value - step * 100) * (tbl[step + 1] - tbl[step])) / 100);
  }

  disarm(reason) {
    this.armed = false;
    this.airmodeActive = false;
    this.reason = reason;
    this.pid.reset();
    this.level.reset();
    this.accelFilter.forEach((f) => f.reset());
    this.acro = [0, 0, 0];
    this.althold.reset();
  }

  /**
   * input: { roll, pitch, yaw, throttle (us 1000..2000), arm (SA bool), kill (SB bool), linkOk (bool),
   *          mode: 'acro'|'angle'|'horizon', altMode?: 'off'|'althold'|'surface' }
   * state: { q: [w,x,y,z], w: [wx,wy,wz] rad/s body FRD (gyro mentah), p?: [N,E,D], v?: [vN,vE,vD],
   *          range?: { aglM, fresh, dt } bacaan LiDAR (physics/disturbances.js); tanpa ini LiDAR dianggap sempurna }
   */
  step(input, state) {
    const rc = this.rc;
    const dbRP = rc.deadband.value, dbY = rc.yaw_deadband.value;
    const throttleLow = input.throttle < rc.min_check.value;

    // --- gyro (FRD rad/s) -> dps tanda INAV, lalu filter; tetap berjalan saat disarm seperti di FC ---
    const gyro = this.gyroFilter.step([state.w[0] * R2D, -state.w[1] * R2D, -state.w[2] * R2D], this.acro);

    // --- arming, kill, link loss ---
    if (input.kill) { if (this.armed) this.disarm('kill'); this.needSwitchCycle = true; }
    if (!input.linkOk) {
      this.failsafe = true;
      if (this.armed) this.disarm('linkloss');
      this.needSwitchCycle = true;
    } else this.failsafe = false;
    if (!input.arm) this.needSwitchCycle = false;
    if (!this.armed && input.arm && !this.needSwitchCycle && !input.kill && input.linkOk && throttleLow) {
      this.armed = true;
      this.reason = 'armed';
    }
    if (this.armed && !input.arm) this.disarm('disarm');

    if (!this.armed) {
      this.motorUs = this.mixer.stopped().slice();
      return this.output();
    }

    // --- stick -> rcCommand (tanda INAV) ---
    const rcRoll = getAxisRcCommand(input.roll, rc.rc_expo.value, dbRP);
    const rcPitch = getAxisRcCommand(input.pitch, rc.rc_expo.value, dbRP);
    const rcYaw = -getAxisRcCommand(input.yaw, rc.rc_yaw_expo.value, dbY);
    const rawThrCmd = this.throttleCommand(input.throttle);
    const altMode = input.altMode ?? 'off';
    const altM = state.p ? -state.p[2] : 0;
    const velMps = state.v ? -state.v[2] : 0;

    if (altMode === 'althold' || altMode === 'surface') {
      const thrMid = this.throttleCommand(1500);
      this.throttleCmd = this.althold.step(altMode, rawThrCmd, thrMid, throttleLow, altM, velMps, state.q, this.dT, state.range);
    } else {
      if (this.althold.activeMode !== 'off') this.althold.reset(altM * 100, velMps * 100);
      this.throttleCmd = rawThrCmd;
    }
    if (!this.airmodeActive && this.throttleCmd > rc.airmode_threshold_us.value) this.airmodeActive = true;

    const acro = [
      rcCommandToRate(rcRoll, rc.rate_roll_x10dps.value),
      rcCommandToRate(rcPitch, rc.rate_pitch_x10dps.value),
      rcCommandToRate(rcYaw, rc.rate_yaw_x10dps.value),
    ];
    this.acro = acro;
    let target = acro;
    if (input.mode === 'angle' || input.mode === 'horizon') {
      const lv = this.level.step({ roll: rcRoll, pitch: rcPitch }, acro, attitudeInav(state.q), input.mode === 'horizon');
      target = [lv[0], lv[1], acro[2]];
    }

    // pidApplySetpointRateLimiting: setelah level, sebelum PID
    target = target.map((v, a) => this.accelFilter[a].apply(v, this.accelLimit[a], this.dT));

    // THROTTLE_THRESHOLD: throttle rendah & airmode belum aktif -> motor stop, I direset
    // Saat SURFACE / ALTHOLD aktif dengan throttle di atas idle, biarkan kontroler Z bekerja
    if (throttleLow && !this.airmodeActive && altMode === 'off') {
      this.pid.reset();
      this.motorUs = this.mixer.stopped().slice();
      return this.output();
    }
    const axisPID = this.pid.step(target, gyro, this.throttleCmd, this.mixer.motorMixRange);
    this.motorUs = this.mixer.mix(axisPID, this.throttleCmd, false).slice();
    return this.output(target, axisPID);
  }

  output(target = [0, 0, 0], axisPID = [0, 0, 0]) {
    return {
      motorUs: this.motorUs,
      throttle: Mixer.toThrottle01(this.motorUs),
      armed: this.armed,
      reason: this.reason,
      rateTarget: target,
      axisPID,
      motorMixRange: this.mixer.motorMixRange,
      althold: this.althold.status(),
    };
  }
}
