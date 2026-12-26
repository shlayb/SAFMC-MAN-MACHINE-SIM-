// SPDX-License-Identifier: GPL-3.0-only
// Layar main bareng: buat atau gabung room, lobby, hitung mundur, skor berdua, dan hasil.
// Alur dan aturannya ada di src/net/room.js; berkas ini hanya menampilkan dan meneruskan tombol.
import * as THREE from 'three';
import { hostRoom, joinRoom, ROOM_ERRORS, RoomError } from '../src/net/peer.js';
import { parseRoomCode, roomLink } from '../src/net/code.js';
import { applyMatchSettings, PERSONAL_KEYS, pickMatchSettings } from '../src/net/matchSettings.js';
import { outcomeText } from '../src/net/result.js';
import { FriendArena } from './friend3d.js';

const $ = (id) => document.getElementById(id);
const NAME_KEY = 'safmc.room.name';
/** Batas jeda jaringan (ms) untuk warna dan batang sinyal: lancar, agak lambat, selebihnya lambat. Hanya tampilan. */
const PING_GOOD = 100, PING_FAIR = 200;
const clock = (ms) => `${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const clockTenth = (ms) => `${clock(ms)},${Math.floor(ms / 100) % 10}`;

export class RoomUI {
  /**
   * game: { scene, arena, winchCfg, pops, toasts, settings(), makeMission(s),
   *   arenaName(s) nama arena pada setelan s,
   *   applySettings(s) ulang dengan setelan s tanpa mulai, prepare(s) bersiap di Launchpad, begin(), stop(), leave(s) }
   */
  constructor(game) {
    this.game = game;
    this.room = null;
    this.code = '';
    this.open = false;
    this.busy = '';
    this.error = '';
    this.note = '';
    this.attempt = 0;
    this.friend = null;
    this.prepared = 0;
    this.lastScore = 0;
    try { $('room-name').value = localStorage.getItem(NAME_KEY) ?? ''; } catch { /* nama hanya berlaku sampai halaman ditutup */ }

    $('btn-room').addEventListener('click', () => this.show());
    $('btn-room-close').addEventListener('click', () => this.hide());
    $('btn-room-host').addEventListener('click', () => this.connect((o) => hostRoom(o), 'Membuat room…'));
    $('room-menu').addEventListener('submit', (e) => { e.preventDefault(); this.connect((o) => joinRoom({ ...o, code: $('room-code').value }), 'Mencari room…'); });
    $('btn-room-cancel').addEventListener('click', () => { this.attempt++; this.busy = ''; this.render(); });
    $('btn-room-copy').addEventListener('click', () => this.copyLink());
    for (const id of ['btn-room-ready', 'btn-room-again']) $(id).addEventListener('click', () => { this.note = ''; this.room.setReady(!this.room.players[this.room.me].ready); });
    $('btn-room-settings').addEventListener('click', () => { this.game.applySettings(this.room.settings); this.game.pops.show('settings-drawer'); });
    for (const id of ['btn-room-leave', 'btn-room-quit']) $(id).addEventListener('click', () => this.leave());
    $('room-overlay').addEventListener('keydown', (e) => { if (e.code === 'Escape') { e.stopPropagation(); this.hide(); } });
    this.game.pops.onChange = () => this.render();
    addEventListener('beforeunload', (e) => { if (this.inMatch) e.preventDefault(); });

    this.tag = document.createElement('span');
    this.tag.id = 'friend-tag';
    $('view').append(this.tag);
    this.v = new THREE.Vector3();

    const invited = parseRoomCode(new URL(location.href).searchParams.get('room'));
    if (invited) { $('room-code').value = invited; this.invited = true; this.show(); }
    this.render();
  }

  /** Ada room yang terbuka, dari lobby sampai hasil. */
  get active() { return this.room !== null; }
  /** Hitung mundur atau sedang main: kecepatan, jeda, ulang, dan pengaturan terkunci. */
  get inMatch() { return this.room?.phase === 'countdown' || this.room?.phase === 'playing'; }
  get overlayOpen() { return !$('room-overlay').classList.contains('hidden'); }
  get names() { return this.room.players.map((p) => p.name || 'Teman'); }
  get friendName() { return this.names[this.room.friend]; }

  show() {
    this.open = true;
    this.game.pops.show(null);
    this.render();
    if (!this.room) ($('room-name').value ? $(this.invited ? 'btn-room-join' : 'btn-room-host') : $('room-name')).focus();
  }

  hide() {
    if (this.room || this.busy) return; // di dalam room, keluar lewat tombol Keluar room
    this.open = false;
    this.error = '';
    this.render();
  }

  // ---- Masuk dan keluar ----
  async connect(run, busy) {
    const mine = ++this.attempt, name = $('room-name').value;
    try { localStorage.setItem(NAME_KEY, name.trim()); } catch { /* sama seperti di atas */ }
    this.own = { ...this.game.settings() };
    Object.assign(this, { busy, error: '', note: '' });
    this.render();
    try {
      const { room, code } = await run({ name, settings: this.own });
      if (mine !== this.attempt) { room.leave(); return; } // sudah dibatalkan
      this.enter(room, code);
    } catch (e) {
      if (mine !== this.attempt) return;
      if (!(e instanceof RoomError)) console.error(e);
      this.error = e instanceof RoomError ? e.message : ROOM_ERRORS.broker;
      this.busy = '';
      this.render();
    }
  }

  enter(room, code) {
    Object.assign(this, { room, code, busy: '', prepared: room.round, open: true });
    room.on('change', () => this.changed())
      .on('start', () => { this.goUntil = room.clock() + 900; this.game.begin(); })
      .on('stop', () => this.game.stop())
      .on('abort', () => { this.note = `${this.friendName} memuat ulang halamannya, jadi ronde dibatalkan.`; this.game.stop(); })
      .on('closed', () => this.closed());
    this.friend ??= new FriendArena(this.game.scene, this.game.arena, this.game.winchCfg);
    this.friend.show(room.me === 0 ? 1 : -1);
    this.friend.setup(pickMatchSettings(room.settings), this.game.makeMission);
    this.game.applySettings(room.settings);
    this.render();
  }

  changed() {
    const r = this.room;
    if (!r) return;
    if (r.phase === 'countdown' && this.prepared !== r.round) {
      this.prepared = r.round;
      this.note = '';
      this.lastScore = 0;
      this.friend.setup(pickMatchSettings(r.settings), this.game.makeMission);
      this.game.prepare(r.settings);
    }
    this.render();
  }

  leave() { this.room?.leave(); }

  closed() {
    const { closedReason } = this.room;
    this.room = null;
    this.friend.hide();
    this.tag.hidden = true;
    this.error = closedReason === 'left' ? '' : ROOM_ERRORS[closedReason] ?? '';
    this.open = this.error !== '';
    this.invited = false;
    const u = new URL(location.href);
    if (u.searchParams.has('room')) { u.searchParams.delete('room'); history.replaceState(null, '', u); }
    this.game.pops.show(null);
    this.game.leave(this.own);
    this.render();
  }

  async copyLink() {
    const link = roomLink(this.code, location.href);
    try {
      await navigator.clipboard.writeText(link);
      $('btn-room-copy').textContent = 'Link tersalin';
    } catch { prompt('Salin link ini:', link); }
    setTimeout(() => { $('btn-room-copy').textContent = 'Salin link'; }, 2000);
  }

  // ---- Pengaturan di lobby ----
  /** Tombol Terapkan pada panel Pengaturan. Tamu hanya mengubah setelan pilotnya sendiri. */
  applyDraft(draft) {
    const r = this.room;
    if (r.role === 'host') r.setSettings({ ...draft });
    else r.settings = applyMatchSettings({ ...draft }, pickMatchSettings(r.settings));
    this.own = { ...this.own, ...(r.role === 'host' ? draft : Object.fromEntries([...PERSONAL_KEYS].map((k) => [k, draft[k]]))) };
    this.game.applySettings(r.settings);
    this.game.pops.show(null);
  }

  /** Tamu: kunci isian yang mengikuti pembuat room. */
  lockInputs(panel) {
    if (this.room?.role !== 'guest') return;
    for (const el of panel.querySelectorAll('[data-key]')) if (!PERSONAL_KEYS.has(el.dataset.key)) { el.disabled = true; el.title = 'Mengikuti pembuat room'; }
  }

  // ---- Tampilan ----
  render() {
    const r = this.room, stage = this.inMatch ? 'play' : r?.phase === 'ended' ? 'done' : r ? 'lobby' : this.busy ? 'busy' : 'menu';
    const editing = r && this.game.pops.open === 'settings-drawer';
    document.body.dataset.room = r ? stage : '';
    $('room-overlay').classList.toggle('hidden', !(r ? stage !== 'play' && !editing : this.open));
    $('room-modal').dataset.stage = stage;
    $('btn-apply').textContent = r ? 'Terapkan' : 'Terapkan dan ulang';
    $('versus').hidden = $('hud-ping').hidden = !r || stage === 'lobby';
    $('count').hidden = stage !== 'play';
    $('room-error').textContent = r ? '' : this.error;
    $('room-busy-text').textContent = this.busy;
    $('btn-room-host').classList.toggle('main', !this.invited);
    $('btn-room-join').classList.toggle('main', Boolean(this.invited));
    if (!r) { $('room-title').textContent = 'Main bareng'; return; }

    const me = r.players[r.me], f = r.players[r.friend], alone = !f.connected;
    $('room-code-show').textContent = this.code;
    $('pop-room-code').textContent = this.code;
    $('room-invite').hidden = !(r.role === 'host' && alone);
    r.players.forEach((p, i) => {
      const card = $(`room-card-${i}`), here = i === r.me || p.connected;
      card.classList.toggle('empty', !here);
      card.querySelector('b').textContent = here ? `${p.name}${i === r.me ? ' (kamu)' : ''}` : 'Menunggu teman';
      card.querySelector('em').textContent = !here ? '' : p.ready ? 'Siap' : 'Belum siap';
      card.classList.toggle('ready', p.ready);
      $(`vs-${i}`).classList.toggle('me', i === r.me);
      $(`vs-${i}`).querySelector('b').textContent = p.name || 'Teman';
    });
    const ready = me.ready ? 'Batal siap' : 'Siap';
    $('room-note').textContent = this.note || (alone ? 'Kirim kode atau link ini ke temanmu, lalu tunggu dia masuk.'
      : me.ready ? `Menunggu ${this.friendName} siap.`
        : r.role === 'host' ? `Arena ${this.game.arenaName(r.settings)}. Setelan drone dan misi memakai Pengaturan milikmu.` : `Arena ${this.game.arenaName(r.settings)}. Setelan drone dan misi mengikuti ${this.friendName}.`);
    $('btn-room-ready').textContent = ready;
    $('btn-room-ready').disabled = $('btn-room-again').disabled = !r.canReady;
    if (stage === 'lobby') $('room-title').textContent = 'Room';
    if (stage === 'done') this.renderDone(alone, me, f);
  }

  renderDone(alone, me, f) {
    const r = this.room, o = r.outcome, names = this.names;
    $('room-title').textContent = !o ? 'Ronde selesai' : o.winner === null ? 'Seri' : o.winner === r.me ? 'Kamu menang' : 'Kamu kalah';
    $('room-why').textContent = o ? outcomeText(o, names, r.me) : alone ? `Hasil menunggu ${this.friendName} tersambung lagi.` : `Menunggu hasil dari ${this.friendName}…`;
    const s = r.statuses, score = o?.score ?? s.map((q) => q.score), last = o?.last ?? s.map((q) => q.last);
    const rows = [['Skor', score], ['Poin terakhir', last.map((t, i) => (score[i] ? clockTenth(t) : '-'))], ['Pesanan', s.map((q) => `${q.orders} dari ${q.total || 6}`)], ['Trip', s.map((q) => q.trips)]];
    const cell = (tag, text, win) => Object.assign(document.createElement(tag), { textContent: text, className: win ? 'win' : '' });
    $('room-table').replaceChildren(...[['', names], ...rows].map(([k, v], i) => {
      const tr = document.createElement('tr');
      tr.append(cell('th', k), ...v.map((t, j) => cell(i ? 'td' : 'th', t, o?.winner === j)));
      return tr;
    }));
    $('btn-room-again').textContent = me.ready ? 'Batal siap' : 'Main lagi';
    $('room-wait').textContent = alone ? (r.closedReason ? ROOM_ERRORS[r.closedReason] : `${this.friendName} tidak tersambung.`) : me.ready ? `Menunggu ${this.friendName} siap.` : f.ready ? `${this.friendName} mau main lagi.` : '';
  }

  /** Pesan status di tengah atas selama main; null bila tidak ada. */
  status() {
    if (this.room?.phase !== 'playing') return null;
    const s = this.room.log.status;
    if (s.dq !== null) return [`Kamu didiskualifikasi. ${this.friendName} masih terbang.`, true];
    if (s.lost !== null) return [`Semua dronemu habis. ${this.friendName} masih terbang.`, true];
    return null;
  }

  /** Tiap frame, sebelum digambar. view: { mission, x, armed, at }. */
  frame(view, dt) {
    if (!this.room) return;
    this.room.tick(this.room.phase === 'playing' ? view : null);
    const r = this.room;
    if (!r) return;
    const now = r.clock(), seen = r.remote.sample(view.at);
    if (seen) this.friend.sync(seen, dt);
    if (r.phase === 'countdown') $('count').textContent = Math.max(1, Math.ceil(r.countdownMs / 1000 - 0.5));
    else if (r.phase === 'playing') $('count').textContent = now < this.goUntil ? 'Mulai' : '';
    if ($('versus').hidden) return;
    r.statuses.forEach((s, i) => {
      const el = $(`vs-${i}`), p = r.players[i], off = !p.connected;
      el.querySelector('strong').textContent = r.outcome ? r.outcome.score[i] : s.score;
      const sub = el.querySelector('span');
      sub.textContent = off ? 'terputus' : s.dq !== null ? 'diskualifikasi' : s.lost !== null ? 'drone habis' : `${s.orders}/${s.total || 6} pesanan`;
      sub.className = off || s.dq !== null || s.lost !== null ? 'bad' : '';
    });
    const fs = r.statuses[r.friend];
    if (r.phase === 'playing' && fs.score > this.lastScore) this.game.toasts.add(`${this.friendName} mendapat ${fs.score - this.lastScore} poin`);
    this.lastScore = fs.score;
    const ping = r.friendConnected ? r.pingMs : null, text = !r.friendConnected ? 'terputus' : ping === null ? '…' : `${ping} ms`;
    $('pop-room-ping').textContent = $('hud-ping').lastElementChild.textContent = text;
    $('hud-ping').dataset.level = !r.friendConnected ? 'off' : ping === null || ping <= PING_GOOD ? 'good' : ping <= PING_FAIR ? 'fair' : 'poor';
    $('pop-room-time').textContent = clock(fs.t);
  }

  /** Nama di atas drone teman. Panggil sesudah render. */
  placeTag(cam, w, h) {
    const on = this.room && document.body.dataset.room !== 'lobby';
    this.tag.hidden = !on;
    if (!on) return;
    const [x, y, z] = this.friend.at;
    this.v.set(x, y + 0.22, z).project(cam);
    const seen = this.v.z < 1 && Math.abs(this.v.x) < 1 && Math.abs(this.v.y) < 1;
    this.tag.style.visibility = seen ? '' : 'hidden';
    this.tag.textContent = this.friendName;
    if (seen) this.tag.style.transform = `translate(${((this.v.x + 1) / 2) * w}px, ${((1 - this.v.y) / 2) * h}px) translate(-50%, -100%)`;
  }
}
