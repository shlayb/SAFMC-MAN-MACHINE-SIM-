// SPDX-License-Identifier: GPL-3.0-only
// Hasil satu ronde dan penentuan pemenang [booklet 3.3.2, 3.3.6.7, 3.4]:
//   - ronde selesai saat salah satu pemain memenuhi semua serving counter, atau waktu misi habis;
//   - pemain yang semua drone-nya hilang berhenti, lawannya tetap lanjut; skor sampai saat itu tetap dihitung;
//   - skor tertinggi menang; bila seri, waktu poin terakhir yang paling singkat menang.
// ASUMSI: pemain yang didiskualifikasi kalah dari yang tidak (booklet tidak merinci akibatnya pada babak knockout).
// Waktu memakai jam misi dalam milidetik bulat, supaya kedua laptop menghitung hasil yang persis sama.
const ms = (s) => Math.round(s * 1000);
const int = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const intOrNull = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

/** Catatan skor satu pemain sepanjang ronde. */
export class ScoreLog {
  constructor() {
    this.rows = []; // [waktu poin, skor sesudahnya]
    this.status = { t: 0, score: 0, last: 0, trips: 0, orders: 0, total: 0, completed: null, dq: null, lost: null, timeout: false };
  }

  /** Baca MissionEngine; dipanggil tiap frame. */
  update(mission) {
    const m = mission.summary(), prev = this.status;
    if (m.score !== prev.score) this.rows.push([ms(m.lastScoreTimeS), m.score]);
    const lost = m.dronesLeft === 0, t = ms(m.timeS);
    this.status = {
      t, score: m.score, last: ms(m.lastScoreTimeS), trips: m.trips, orders: m.ordersCompleted, total: m.ordersTotal,
      completed: m.ordersTotal > 0 && m.ordersCompleted === m.ordersTotal ? prev.completed ?? ms(m.lastScoreTimeS) : null,
      dq: m.disqualified ? prev.dq ?? t : null,
      lost: lost ? prev.lost ?? t : null,
      timeout: m.finished && !m.disqualified && !lost,
    };
    return this.status;
  }

  final() { return { ...this.status, rows: this.rows }; }
}

/** Bersihkan status dari laptop lain. */
export function cleanStatus(s) {
  return {
    t: int(s?.t), score: int(s?.score), last: int(s?.last), trips: int(s?.trips), orders: int(s?.orders), total: int(s?.total),
    completed: intOrNull(s?.completed), dq: intOrNull(s?.dq), lost: intOrNull(s?.lost), timeout: s?.timeout === true,
  };
}
export function cleanFinal(f) {
  const rows = Array.isArray(f?.rows) ? f.rows.slice(0, 200).filter((r) => Array.isArray(r) && r.length === 2 && r.every((v) => Number.isInteger(v) && v >= 0)) : [];
  return { ...cleanStatus(f), rows };
}

/** Pemain ini tidak bisa menambah skor lagi. */
export const isOut = (s) => s.dq !== null || s.lost !== null;

const at = (f, endMs) => f.rows.reduce((a, [t, score]) => (t <= endMs ? { score, last: t } : a), { score: 0, last: 0 });

/**
 * finals: [pembuat room, tamu]. Kedua laptop memanggil ini dengan data yang sama.
 * Skor dibaca pada jam misi saat ronde selesai, jadi jeda jaringan tidak memberi poin tambahan.
 * winner: 0, 1, atau null (seri).
 */
export function decide(finals, durationMs) {
  const endMs = Math.min(durationMs, ...finals.map((f) => f.completed ?? Infinity));
  const [a, b] = finals.map((f) => at(f, endMs)), dq = finals.map((f) => f.dq !== null && f.dq <= endMs);
  const res = (winner, reason) => ({ winner, reason, endMs, score: [a.score, b.score], last: [a.last, b.last], dq });
  if (dq[0] !== dq[1]) return res(dq[0] ? 1 : 0, 'dq');
  if (a.score !== b.score) return res(a.score > b.score ? 0 : 1, 'score');
  if (a.last !== b.last) return res(a.last < b.last ? 0 : 1, 'time');
  return res(null, 'draw');
}

/** Kalimat sebab menang atau kalah. names: [kiri, kanan]. */
export function outcomeText(o, names, me) {
  const w = o.winner, lose = 1 - w;
  switch (o.reason) {
    case 'left': return `${names[1 - me]} keluar dari room.`;
    case 'dq': return `${names[lose]} didiskualifikasi karena tiga kali lewat di atas dinding.`;
    case 'score': return `Selisih ${Math.abs(o.score[0] - o.score[1])} poin.`;
    case 'time': return `Skor sama. ${names[w]} mencetak poin terakhirnya ${((o.last[lose] - o.last[w]) / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} detik lebih cepat.`;
    default: return 'Skor dan waktu poin terakhirnya sama.';
  }
}
