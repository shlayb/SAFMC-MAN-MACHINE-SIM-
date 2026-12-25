// SPDX-License-Identifier: GPL-3.0-only
// Memilih remote bila beberapa perangkat terhubung [PRD C-01]. Modul murni: tidak menyentuh navigator atau DOM.
import { CAL_VERSION, STICKS } from './rcCalibration.js';

/** Sisa simpangan stick gamepad saat dilepas dianggap nol sampai batas ini (estimasi). */
export const GAMEPAD_DEADBAND = 0.08;

const stick = (axis, invert) => ({ axis, min: -1, center: 0, max: 1, invert, deadband: GAMEPAD_DEADBAND, spring: true });
/**
 * Gamepad yang dilaporkan browser dengan mapping "standard" (Xbox, PlayStation, dan sejenisnya) urutannya pasti
 * menurut W3C Gamepad: 0 kiri X, 1 kiri Y, 2 kanan X, 3 kanan Y, dan Y negatif = ke atas. Dipasang sebagai Mode 2.
 */
export const STANDARD_CAL = Object.freeze({
  version: CAL_VERSION,
  sticks: { throttle: stick(1, true), yaw: stick(0, false), pitch: stick(3, true), roll: stick(2, false) },
  switches: { arm: null, kill: null, pull: null, drop: null },
  camera: null, cameraAngles: null,
});

/** Pengenal satu perangkat selama terhubung. Dua remote yang sama persis tetap berbeda karena index-nya. */
export const padKey = (pad) => (pad ? `${pad.index}|${pad.id}` : null);
export const isUsable = (pad) => pad.axes.length >= STICKS.length;

/**
 * Pilih satu dari perangkat yang terhubung, atau null.
 *   chosenKey/chosenId : pilihan pengguna (id tetap berlaku setelah halaman dimuat ulang)
 *   currentKey         : yang sedang dipakai; tidak diganti selama siap terbang
 *   hold               : pertahankan currentKey apa pun keadaannya (sedang dikalibrasi)
 *   isCalibrated(pad)  : ada kalibrasi tersimpan
 */
export function choosePad(pads, { chosenKey = null, chosenId = null, currentKey = null, hold = false, isCalibrated = () => false } = {}) {
  const ok = pads.filter(isUsable), current = ok.find((p) => padKey(p) === currentKey);
  const standard = (p) => p.mapping === 'standard';
  if (hold && current) return current;
  return ok.find((p) => padKey(p) === chosenKey)
    ?? ok.find((p) => p.id === chosenId)
    ?? (current && (isCalibrated(current) || standard(current)) ? current : null)
    ?? ok.find(isCalibrated)
    ?? ok.find(standard)
    ?? ok[0] ?? null;
}
