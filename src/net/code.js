// SPDX-License-Identifier: GPL-3.0-only
// Kode room: 6 huruf/angka acak yang mudah dibacakan (tanpa I, L, O, 0, 1).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LEN = 6;
const VALID = new RegExp(`^[${ALPHABET}]{${CODE_LEN}}$`);

/** bytes(n) -> n bilangan 0..255; bisa diganti saat uji. */
export function makeRoomCode(bytes = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const limit = 256 - (256 % ALPHABET.length); // buang sisa supaya tiap huruf sama peluangnya
  let s = '';
  while (s.length < CODE_LEN) for (const b of bytes(CODE_LEN)) if (b < limit && s.length < CODE_LEN) s += ALPHABET[b % ALPHABET.length];
  return s;
}

/** Terima kode yang diketik (huruf kecil, spasi, tanda hubung) atau link lengkap. null bila bukan kode. */
export function parseRoomCode(text) {
  const t = String(text ?? '').trim(), m = /[?&#]room=([^&#\s]+)/i.exec(t);
  const code = (m ? m[1] : t).toUpperCase().replace(/[\s-]/g, '');
  return VALID.test(code) ? code : null;
}

/** Link undangan ke halaman yang sama. href: location.href. */
export function roomLink(code, href) {
  const u = new URL(href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', code);
  return u.href;
}
