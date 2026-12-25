// SPDX-License-Identifier: GPL-3.0-only
// Setelan pertandingan: mengikuti pembuat room supaya kedua pemain terbang dengan drone dan aturan yang sama.
// Data dari laptop lain tidak dipercaya begitu saja: hanya kunci yang dikenal dan jenis nilai yang sama yang dipakai.

/** Setelan milik tiap pilot (rasa stick, kamera, Pilot Virtual). Selain ini ikut pembuat room, termasuk setelan baru nanti. */
export const PERSONAL_KEYS = new Set([
  'manualMode', 'altMode', 'altholdThrottleType', 'rateRollPitch', 'rateYaw', 'rcExpo', 'rcYawExpo',
  'laserOn', 'fovDeg', 'camTiltDeg', 'showPath',
  'pilotStrategy', 'pilotSeed', 'tSwapS', 'cruiseSpeedMps', 'cornerSpeedMps', 'cruiseAltM', 'dropAltM',
  'maxTiltCmdDeg', 'reactionDelayMs', 'perceptionPosNoiseM', 'tremorUs', 'stickLpfHz',
]);

/** Ambil bagian pertandingan dari setelan lengkap. */
export function pickMatchSettings(settings) {
  return Object.fromEntries(Object.entries(settings).filter(([k]) => !PERSONAL_KEYS.has(k)));
}

const sameKind = (v, ref) => typeof v === typeof ref
  && (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' ? /^[\w-]{1,32}$/.test(v) : typeof v === 'boolean');

/** Gabungkan setelan dari pembuat room ke setelan sendiri. Nilai yang tidak dikenal atau salah jenis diabaikan. */
export function applyMatchSettings(own, incoming) {
  const out = { ...own };
  for (const k of Object.keys(pickMatchSettings(own))) if (sameKind(incoming?.[k], own[k])) out[k] = incoming[k];
  return out;
}

/** Nama panggilan: tanpa karakter kontrol dan tanda HTML, paling panjang 16 huruf. */
export function cleanName(name) {
  const s = String(name ?? '').replace(/[\p{C}<>&"'`]/gu, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, 16).join('').trim() || 'Pemain';
}
