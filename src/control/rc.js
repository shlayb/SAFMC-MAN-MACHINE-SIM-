// SPDX-License-Identifier: GPL-3.0-only
// Stick -> rcCommand -> rate/angle target, mengikuti INAV 9.0.1 (d44f2cf6).
// Ref: fc/fc_core.c getAxisRcCommand, fc/rc_curves.c rcLookup, common/maths.c applyDeadbandRescaled,
//      flight/pid.c pidRcCommandToRate / pidRcCommandToAngle.
// Ini "INAV control-law approximation": belum diuji setara (E-01..E-04 lihat tests/control.test.js).
// Tanda INAV: rcCommand pitch positif = hidung turun (stick maju), roll positif = miring kanan,
// yaw rcCommand = -stick (fc_core.c:396). Konversi ke FRD dilakukan di lapisan pemanggil.

const trunc = Math.trunc;

// INAV scaleRange (integer, pembagian C = truncate ke nol)
function scaleRangeInt(x, srcFrom, srcTo, dstFrom, dstTo) {
  return trunc(((x - srcFrom) * (dstTo - dstFrom)) / (srcTo - srcFrom)) + dstFrom;
}

// C lrintf (round half to even), cukup untuk nilai tidak tepat .5; dibuat eksplisit.
function lrintf(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function applyDeadbandRescaled(value, deadband, min = -500, max = 500) {
  if (Math.abs(value) < deadband) return 0;
  if (value > 0) return scaleRangeInt(value - deadband, 0, max - deadband, 0, max);
  if (value < 0) return scaleRangeInt(value + deadband, min + deadband, 0, min, 0);
  return 0;
}

// rcLookup: stickDeflection -500..500 (setelah deadband), expo 0..100 -> rcCommand -500..500
export function rcLookup(stickDeflection, expo) {
  const t = stickDeflection / 100;
  return lrintf(((2500 + expo * (t * t - 25)) * t) / 25);
}

// rawUs: PWM 1000..2000 (tengah 1500). deadband dalam us.
export function getAxisRcCommand(rawUs, expo, deadband) {
  const defl = Math.max(-500, Math.min(500, rawUs - 1500));
  return rcLookup(applyDeadbandRescaled(defl, deadband), expo);
}

// rate: setelan 'roll_rate' dst (satuan x10 dps). Hasil dps.
export function rcCommandToRate(rcCommand, rateX10) {
  const maxDps = rateX10 * 10;
  return (Math.max(-500, Math.min(500, rcCommand)) / 500) * maxDps;
}

// Hasil dalam decidegrees (Angle mode), maxInclinationDeci mis. 450.
export function rcCommandToAngle(rcCommand, maxInclinationDeci) {
  const s = Math.max(-500, Math.min(500, rcCommand));
  return (s / 500) * maxInclinationDeci;
}

// Pembuat target rate dari kanal mentah (us) dan cfg = data/control.json.
// Mengembalikan dps INAV-sign: {roll, pitch, yaw} (yaw sudah dinegasi seperti fc_core.c).
export function stickToRateTargets(rawUs, cfg, deadband = { rp: 2, yaw: 2 }) {
  const rc = cfg.rc;
  const rcRoll = getAxisRcCommand(rawUs.roll, rc.rc_expo.value, deadband.rp);
  const rcPitch = getAxisRcCommand(rawUs.pitch, rc.rc_expo.value, deadband.rp);
  const rcYaw = -getAxisRcCommand(rawUs.yaw, rc.rc_yaw_expo.value, deadband.yaw);
  return {
    rcCommand: { roll: rcRoll, pitch: rcPitch, yaw: rcYaw },
    roll: rcCommandToRate(rcRoll, rc.rate_roll_x10dps.value),
    pitch: rcCommandToRate(rcPitch, rc.rate_pitch_x10dps.value),
    yaw: rcCommandToRate(rcYaw, rc.rate_yaw_x10dps.value),
  };
}
