// SPDX-License-Identifier: GPL-3.0-only
// Kontroler ketinggian NAV ALTHOLD & SURFACE (Terrain Follow), port dari INAV 9.0.1:
//   navigation/navigation_multicopter.c (adjustMulticopterAltitudeFromRCInput,
//     updateAltitudeVelocityController_MC, updateAltitudeThrottleController_MC, setup/reset)
//   navigation/navigation.c (updateClimbRateToAltitudeController, init PID Z)
//   navigation/sqrt_controller.c (sqrtControllerApply), common/fp_pid.c (navPidApply2)
// Sensor: Matek 3901-L0X (VL53L0X LiDAR rangefinder <= ~2 m) + SPL06 barometer.
// Satuan internal mengikuti INAV: cm dan cm/s (positif ke atas).
// Klaim: "INAV control-law approximation" (estimator posisi INAV disederhanakan).
import { Pt1 } from './filters.js';
import { applyDeadbandRescaled } from './rc.js';

const GRAVITY_CMSS = 980.665;
const NAV_THROTTLE_CUTOFF_HZ = 4.0; // navigation_private.h
const ALT_UPDATE_DT = 0.02; // 50 Hz (MAX_ALTITUDE_UPDATE_RATE_HZ)

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const scaleRangef = (x, sMin, sMax, dMin, dMax) => ((dMax - dMin) * (x - sMin)) / (sMax - sMin) + dMin;

/** Sqrt controller INAV (sqrt_controller.c:62). */
export function sqrtControllerApply(target, measurement, kp, velMin, velMax, accelMax) {
  const err = target - measurement;
  let rate;
  if (accelMax <= 0) {
    rate = err * kp;
  } else if (kp <= 0) {
    rate = err > 0 ? Math.sqrt(2 * accelMax * err) : err < 0 ? -Math.sqrt(2 * accelMax * -err) : 0;
  } else {
    const linearDist = accelMax / (kp * kp);
    if (err > linearDist) rate = Math.sqrt(2 * accelMax * (err - linearDist / 2));
    else if (err < -linearDist) rate = -Math.sqrt(2 * accelMax * (-err - linearDist / 2));
    else rate = err * kp;
  }
  return clamp(rate, velMin, velMax);
}

/** Hitung status sensor Matek 3901-L0X (VL53L0X ToF LiDAR) dari tinggi sebenarnya (m) & quaternion body->world. */
export function readMatek3901Lidar(altM, q, maxRangeM = 2.0, maxTiltDeg = 35) {
  const [, qx, qy] = q;
  const cosTilt = clamp(1 - 2 * (qx * qx + qy * qy), 0.01, 1);
  const tiltDeg = (Math.acos(cosTilt) * 180) / Math.PI;
  const slantRangeM = altM / cosTilt;
  const trusted = altM >= 0 && slantRangeM <= maxRangeM && tiltDeg <= maxTiltDeg;
  return {
    trusted,
    aglCm: trusted ? altM * 100 : null,
    slantRangeM,
    tiltDeg,
  };
}

export class AltitudeController {
  /** cfg: isi data/control.json, idleUs & maxThrottleUs dari Mixer. */
  constructor(cfg, idleUs = 1080, maxThrottleUs = 2000) {
    const ah = cfg.althold;
    this.idleUs = idleUs;
    this.maxThrottleUs = maxThrottleUs;
    this.hoverThr = ah.nav_mc_hover_thr.value;
    this.posZKp = ah.pos_z_p.value / 100.0; // navigation.c:4931
    const [vp, vi, vd] = ah.vel_z_pid.value;
    this.velKp = vp / 66.7;  // navigation.c:4939
    this.velKi = vi / 20.0;  // navigation.c:4940
    this.velKd = vd / 100.0; // navigation.c:4941
    const Ti = this.velKp / Math.max(1e-6, this.velKi);
    const Td = this.velKd / Math.max(1e-6, this.velKp);
    this.velKt = this.velKi > 1e-6 && this.velKp > 1e-6 ? 2.0 / (Ti + Td) : 0;

    this.maxClimbRateCms = ah.climb_rate_cms.value; // 200 cm/s
    this.throttleType = ah.althold_throttle_type?.value ?? 'STICK';
    this.deadband = ah.alt_hold_deadband?.value ?? 50;
    this.maxTerrainFollowAltCm = ah.max_terrain_follow_alt_cm?.value ?? 100;
    this.lidarMaxRangeM = cfg.sensor?.lidar_3901_max_range_m?.value ?? 2.0;
    this.lidarMaxTiltDeg = cfg.sensor?.lidar_3901_max_tilt_deg?.value ?? 35;
    this.lidarFusion = cfg.sensor?.lidar_fusion_per_s?.value ?? 3.5;

    this.thrFilter = new Pt1();
    this.dFilter = new Pt1();
    this.reset();
  }

  reset(currentAltCm = 0, currentVelCms = 0) {
    this.activeMode = 'off';
    this.altHoldThrottleRCZero = 1500;
    this.desiredPosCm = currentAltCm;
    this.desiredVelCms = currentVelCms;
    this.rocMode = 'TARGET'; // 'TARGET' | 'CURRENT' | 'CONSTANT'
    this.climbRateDemand = 0;
    this.isAdjusting = false;

    this.integrator = 0;
    this.lastVelCms = currentVelCms;
    this.pidReset = true;
    this.thrFilter.reset(0);
    this.dFilter.reset(0);
    this.rcAdjustment = this.hoverThr;
    this.accDt = 0;
    this.aglEstCm = null;
    this.lidar = { trusted: true, aglCm: currentAltCm, slantRangeM: currentAltCm / 100, tiltDeg: 0 };
  }

  /**
   * Masuk ke mode 'althold' atau 'surface' (setupMulticopterAltitudeController + resetMulticopterAltitudeController).
   */
  enter(mode, rcThrottle, throttleMidUs, throttleLow, altCm, velCms) {
    this.reset(altCm, velCms);
    this.activeMode = mode;
    if (this.throttleType === 'STICK' && !throttleLow) {
      this.altHoldThrottleRCZero = rcThrottle;
    } else if (this.throttleType === 'HOVER') {
      this.altHoldThrottleRCZero = this.hoverThr;
    } else {
      this.altHoldThrottleRCZero = throttleMidUs;
    }
    this.altHoldThrottleRCZero = clamp(
      this.altHoldThrottleRCZero,
      this.idleUs + this.deadband + 10,
      this.maxThrottleUs - this.deadband - 10
    );
    this.desiredPosCm = altCm;
  }

  /**
   * Jalankan satu langkah kontroler ketinggian.
   * mode: 'althold' | 'surface'
   * rcThrottle: rcCommand[THROTTLE] (us), altM: ketinggian sebenarnya (m, +atas), velMps: vz (+atas), q: kuaternion.
   * range: bacaan LiDAR { aglM | null, fresh, dt }; tanpa ini LiDAR dianggap sempurna.
   * Mengembalikan throttle us terkompensasi [idleUs..maxThrottleUs].
   */
  step(mode, rcThrottle, throttleMidUs, throttleLow, altM, velMps, q, dt, range = null) {
    const altCm = altM * 100;
    const velCms = velMps * 100;

    if (this.activeMode !== mode) {
      this.enter(mode, rcThrottle, throttleMidUs, throttleLow, altCm, velCms);
    }

    this.lidar = readMatek3901Lidar(altM, q, this.lidarMaxRangeM, this.lidarMaxTiltDeg);
    if (range) {
      // estimator permukaan disederhanakan: ikuti kecepatan vertikal, lalu tarik pelan ke tiap bacaan baru
      if (range.aglM === null) this.aglEstCm = null;
      else if (this.aglEstCm === null) this.aglEstCm = range.aglM * 100;
      else {
        this.aglEstCm += velCms * dt;
        if (range.fresh) this.aglEstCm += (range.aglM * 100 - this.aglEstCm) * Math.min(1, this.lidarFusion * range.dt);
      }
      this.lidar.trusted = this.aglEstCm !== null;
      this.lidar.aglCm = this.aglEstCm;
    }

    // 1. Proses input RC (adjustMulticopterAltitudeFromRCInput, navigation_multicopter.c:122)
    if (mode === 'surface') {
      const altTarget = scaleRangef(rcThrottle, this.idleUs, this.maxThrottleUs, 0, this.maxTerrainFollowAltCm);
      if (this.lidar.trusted && altTarget > 10.0) {
        this.desiredPosCm = altTarget;
        this.climbRateDemand = 0;
        this.rocMode = 'TARGET';
      } else {
        // LiDAR hilang / terlalu tinggi / stick di bawah 10 cm -> turun halus -50 cm/s (INAV asli)
        this.climbRateDemand = -50.0;
        this.rocMode = 'CONSTANT';
      }
      this.isAdjusting = true;
    } else {
      // NAV ALTHOLD (baro SPL06 + fusi LiDAR di bawah 2 m)
      const adj = applyDeadbandRescaled(Math.round(rcThrottle - this.altHoldThrottleRCZero), this.deadband, -500, 500);
      if (adj !== 0) {
        const limRaw = adj > 0 ? this.maxThrottleUs : this.idleUs;
        const lim = applyDeadbandRescaled(Math.round(limRaw - this.altHoldThrottleRCZero), this.deadband, -500, 500);
        const rcClimb = lim !== 0 ? (Math.abs(adj) * this.maxClimbRateCms) / lim : 0;
        this.climbRateDemand = rcClimb; // tanda sudah mengikuti lim (negatif saat adj < 0)
        this.rocMode = 'CONSTANT';
        this.isAdjusting = true;
      } else {
        if (this.isAdjusting) {
          this.desiredPosCm = altCm;
          this.climbRateDemand = 0;
          this.rocMode = 'CURRENT';
        }
        this.isAdjusting = false;
      }
    }

    // 2. Jalankan kaskade Z pada ~50 Hz seperti INAV
    this.accDt += dt;
    if (this.accDt >= ALT_UPDATE_DT) {
      const uDt = this.accDt;
      this.accDt = 0;
      const measAltCm = mode === 'surface' && this.lidar.trusted ? this.lidar.aglCm : altCm;

      // Target kecepatan Z (getDesiredClimbRate + updateAltitudeVelocityController_MC)
      let targetVel;
      if (this.rocMode === 'CONSTANT') {
        targetVel = clamp(this.climbRateDemand, -this.maxClimbRateCms, this.maxClimbRateCms);
        this.desiredPosCm = measAltCm;
      } else {
        targetVel = sqrtControllerApply(
          this.desiredPosCm,
          measAltCm,
          this.posZKp,
          -this.maxClimbRateCms,
          this.maxClimbRateCms,
          this.maxClimbRateCms
        );
      }

      // Batas percepatan vertikal (+0.5G naik, -0.8G turun)
      const smallDiff = uDt * (GRAVITY_CMSS * 0.1);
      const vDiff = targetVel - this.desiredVelCms;
      if (vDiff <= -smallDiff) {
        const maxD = uDt * (GRAVITY_CMSS * 0.8);
        this.desiredVelCms = clamp(targetVel, this.desiredVelCms - maxD, this.desiredVelCms + maxD);
      } else if (vDiff >= smallDiff) {
        const maxD = uDt * (GRAVITY_CMSS * 0.5);
        this.desiredVelCms = clamp(targetVel, this.desiredVelCms - maxD, this.desiredVelCms + maxD);
      } else {
        this.desiredVelCms = targetVel;
      }

      // Inner velocity PID -> koreksi throttle (updateAltitudeThrottleController_MC)
      const thrMin = this.idleUs - this.hoverThr;
      const thrMax = this.maxThrottleUs - this.hoverThr;
      const velErr = this.desiredVelCms - velCms;
      const pTerm = velErr * this.velKp;
      let dTerm = 0;
      if (!this.pidReset && uDt > 0) {
        const rawD = -(velCms - this.lastVelCms) / uDt;
        dTerm = this.dFilter.apply(rawD, 5.0, uDt) * this.velKd;
      }
      this.pidReset = false;
      this.lastVelCms = velCms;

      const rawOut = pTerm + this.integrator + dTerm;
      const limOut = clamp(rawOut, thrMin, thrMax);
      this.integrator += (velErr * this.velKi + (limOut - rawOut) * this.velKt) * uDt;
      this.integrator = clamp(this.integrator, thrMin, thrMax);

      const filtCorr = clamp(this.thrFilter.apply(limOut, NAV_THROTTLE_CUTOFF_HZ, uDt), thrMin, thrMax);
      this.rcAdjustment = clamp(Math.round(this.hoverThr + filtCorr), this.idleUs, this.maxThrottleUs);
    }

    return this.rcAdjustment;
  }

  status() {
    return {
      mode: this.activeMode,
      targetAltM: this.desiredPosCm / 100,
      targetVelMps: this.desiredVelCms / 100,
      rcZeroUs: this.altHoldThrottleRCZero,
      lidarTrusted: this.lidar.trusted,
      aglM: this.lidar.aglCm !== null ? this.lidar.aglCm / 100 : null,
      throttleUs: this.rcAdjustment,
    };
  }
}
