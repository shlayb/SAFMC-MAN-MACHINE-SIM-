// SPDX-License-Identifier: GPL-3.0-only
// Sambungan langsung antar browser untuk Room, lewat PeerJS (WebRTC). Hanya untuk browser.
// Server PeerJS hanya mempertemukan kedua laptop; data permainan berjalan langsung di antara keduanya,
// atau lewat server relay (TURN) bila jaringannya tidak mengizinkan sambungan langsung.
import { Room } from './room.js';
import { makeRoomCode, parseRoomCode } from './code.js';

const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js'; // lisensi MIT
const PEERJS_HASH = 'sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu';
const PREFIX = 'safmc-mm-sim-'; // server PeerJS dipakai bersama aplikasi lain
const OPEN_MS = 15_000, JOIN_MS = 20_000, DIAL_MS = 10_000, REDIAL_MS = 2000, DEAD_MS = 10_000, BEAT_MS = 500;
const CONGESTED_BYTES = 1000; // potret yang antre lebih baik dilewati daripada datang terlambat
const FAST_ID = 100; // nomor kanal potret, sama di kedua sisi

export const ROOM_ERRORS = {
  bad_code: 'Kode room harus 6 huruf atau angka.',
  not_found: 'Room tidak ditemukan. Periksa kodenya, dan pastikan pembuat room masih membuka halamannya.',
  full: 'Room sudah berisi 2 pemain.',
  version: 'Versi game kalian berbeda. Muat ulang halaman di kedua laptop.',
  replaced: 'Room ini dibuka di tab lain.',
  host_left: 'Pembuat room sudah keluar.',
  left: 'Kamu sudah keluar dari room.',
  broker: 'Server penghubung tidak bisa dihubungi. Periksa internet, lalu coba lagi.',
  blocked: 'Tidak bisa tersambung ke temanmu. Jaringan salah satu dari kalian mungkin memblokirnya; coba hotspot HP.',
  unsupported: 'Browser ini tidak mendukung main bareng. Coba Chrome, Edge, atau Firefox terbaru.',
};

export class RoomError extends Error {
  constructor(kind) { super(ROOM_ERRORS[kind] ?? kind); this.kind = kind; }
}

let loading = null;
/** Muat PeerJS saat pertama dibutuhkan saja, jadi main sendiri tidak bergantung padanya. */
export function loadPeerJs() {
  if (globalThis.Peer) return Promise.resolve(globalThis.Peer);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    Object.assign(s, { src: PEERJS_URL, integrity: PEERJS_HASH, crossOrigin: 'anonymous' });
    s.onload = () => resolve(globalThis.Peer);
    s.onerror = () => { loading = null; s.remove(); reject(new RoomError('broker')); };
    document.head.append(s);
  });
  return loading;
}

const KIND = { 'browser-incompatible': 'unsupported', 'peer-unavailable': 'not_found', 'unavailable-id': 'taken' };
const errorOf = (e) => (e instanceof RoomError ? e : new RoomError(KIND[e?.type] ?? 'broker'));

/** Tunggu server PeerJS memberi pengenal. */
function registered(peer) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { peer.destroy(); reject(new RoomError('broker')); }, OPEN_MS);
    peer.on('open', () => { clearTimeout(timer); resolve(peer); });
    peer.on('error', (e) => { clearTimeout(timer); reject(errorOf(e)); });
  });
}

/**
 * Bungkus DataConnection PeerJS menjadi link untuk Room. Kanal PeerJS berurutan dan tidak hilang; potret arena memakai
 * kanal kedua pada sambungan yang sama, tanpa kirim ulang, supaya satu paket hilang tidak menahan yang berikutnya.
 */
function linkOf(conn) {
  const fast = conn.peerConnection.createDataChannel('potret', { negotiated: true, id: FAST_ID, ordered: false, maxRetransmits: 0 });
  const link = {
    onmessage: null,
    onclose: null,
    send: (m) => { if (conn.open) conn.send(m); },
    sendFast: (m) => { if (fast.readyState === 'open') fast.send(JSON.stringify(m)); },
    close: () => { if (conn.open) conn.close({ flush: true }); },
    kill: () => conn.close(),
    get congested() { return fast.bufferedAmount > CONGESTED_BYTES; },
  };
  conn.on('data', (m) => link.onmessage?.(m));
  fast.onmessage = (e) => {
    let m = null;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m?.type === 'snap') link.onmessage?.(m);
  };
  conn.on('close', () => link.onclose?.());
  conn.on('error', () => {}); // diikuti 'close'; tanpa pendengar, PeerJS melempar galat
  return link;
}

/** Pengenal pemain di tab ini; bertahan saat halaman dimuat ulang. */
function playerToken() {
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const t = sessionStorage.getItem('safmc.room.token') ?? fresh();
    sessionStorage.setItem('safmc.room.token', t);
    return t;
  } catch { return fresh(); }
}

/** Denyut: menjaga room tetap hidup saat tab tersembunyi, dan memutus sambungan yang sudah mati. */
function keepAlive(room, peer, idle) {
  const beat = setInterval(() => {
    room.tick();
    if (room.silentMs > DEAD_MS) room.link.kill();
    if (peer.disconnected && !peer.destroyed) peer.reconnect();
    idle?.();
  }, BEAT_MS);
  room.on('closed', () => { clearInterval(beat); setTimeout(() => peer.destroy(), 1000); }); // beri waktu pesan terakhir terkirim
}

/**
 * Buat room. opts: { name, settings, durationMs, options } (options: pengaturan PeerJS, untuk server sendiri).
 * Mengembalikan { room, code }. Galat: RoomError dengan kalimat yang bisa langsung ditampilkan.
 */
export async function hostRoom({ options, ...opts }) {
  const Peer = await loadPeerJs();
  for (let i = 0; ; i++) {
    const code = makeRoomCode();
    try {
      const peer = await registered(new Peer(PREFIX + code, options)), room = new Room({ ...opts, role: 'host', token: playerToken() });
      peer.on('connection', (conn) => conn.on('open', () => room.attach(linkOf(conn))));
      keepAlive(room, peer);
      return { room, code };
    } catch (e) {
      if (e.kind !== 'taken' || i >= 4) throw e.kind === 'taken' ? new RoomError('broker') : e;
    }
  }
}

/** Masuk room dengan kode atau link. Selesai saat sudah diterima; sambungan yang putus dicoba lagi sendiri. */
export async function joinRoom({ code: text, options, ...opts }) {
  const code = parseRoomCode(text);
  if (!code) throw new RoomError('bad_code');
  const Peer = await loadPeerJs(), peer = await registered(new Peer(options)), room = new Room({ ...opts, role: 'guest', token: playerToken() });
  let dialAt = 0; // jangan memanggil lagi sebelum jam ini
  const failed = () => { dialAt = Math.min(dialAt, room.clock() + REDIAL_MS); };
  const dial = () => {
    dialAt = room.clock() + DIAL_MS;
    const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    conn?.on('open', () => { dialAt = 0; room.attach(linkOf(conn)); });
    conn?.on('error', failed);
  };
  return new Promise((resolve, reject) => {
    let joined = false, over = false;
    const fail = (e) => {
      if (joined || over) return;
      over = true;
      clearTimeout(timer);
      reject(e);
      if (room.phase !== 'closed') room.close(e.kind);
    };
    const timer = setTimeout(() => fail(new RoomError('blocked')), JOIN_MS);
    peer.on('error', (e) => { failed(); if (['peer-unavailable', 'browser-incompatible'].includes(e.type)) fail(errorOf(e)); });
    room.on('change', () => { if (!joined && room.phase === 'lobby') { joined = true; clearTimeout(timer); resolve({ room, code }); } });
    room.on('closed', () => fail(new RoomError(room.closedReason)));
    keepAlive(room, peer, () => { if (!room.link && !peer.disconnected && room.closedReason === null && room.clock() > dialAt) dial(); });
    dial();
  });
}
