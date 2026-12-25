// SPDX-License-Identifier: GPL-3.0-only
// Remote USB di browser (Gamepad API) dan jendela kalibrasinya. Hitungan ada di src/control/rcCalibration.js.
import { STICKS, SWITCHES, CAMERA, CalibrationWizard, applyCalibration, parseCalibration } from '../src/control/rcCalibration.js';
import { GAMEPAD_DEADBAND, STANDARD_CAL, choosePad, isUsable, padKey } from '../src/control/remoteSelect.js';

const $ = (id) => document.getElementById(id);
const KEY = 'safmc-remote:', CHOICE = 'safmc-remote-pilihan';
const num = (v) => Math.round(v);

function store(id, cal) {
  try { cal ? localStorage.setItem(KEY + id, JSON.stringify(cal)) : localStorage.removeItem(KEY + id); return true; } catch { return false; }
}
function recall(id, axisCount) {
  try { return parseCalibration(localStorage.getItem(KEY + id), axisCount); } catch { return null; }
}
function recallChoice() { try { return localStorage.getItem(CHOICE); } catch { return null; } }
/** Nama yang enak dibaca dari id Gamepad API, mis. "OpenTX RM TX16S Joystick (Vendor: 1209 ...)". */
const shortName = (id) => id.replace(/\s*\((?=.*(?:vendor|standard)).*$/i, '').replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim() || 'Remote';

export class Remote {
  /** onOpen: dipanggil saat jendela dibuka (untuk menjeda simulasi). cameraAngles: sudut bawaan tiga posisi (derajat). */
  constructor({ onOpen, cameraAngles }) {
    this.onOpen = onOpen;
    this.defaultAngles = cameraAngles;
    this.cals = new Map(); // id -> kalibrasi | null
    this.wizard = null;
    this.pads = [];
    this.pad = null;
    this.chosenKey = null;
    this.chosenId = recallChoice();
    this.isOpen = false;
    $('rc-pick').addEventListener('change', (e) => this.choose(e.target.value));
    $('btn-rc').addEventListener('click', () => this.open());
    $('btn-rc-close').addEventListener('click', () => this.close());
    $('btn-rc-next').addEventListener('click', () => this.wizard?.next());
    $('btn-rc-restart').addEventListener('click', () => this.start());
    $('btn-rc-save').addEventListener('click', () => this.save());
    $('btn-rc-clear').addEventListener('click', () => { if (this.pad) { store(this.pad.id, null); this.cals.set(this.pad.id, null); this.start(); } });
    $('rc-sticks').innerHTML = ['Kiri', 'Kanan'].map((n, i) => `<figure><div class="gimbal"><s></s><i></i></div><figcaption>${n}: ${i ? 'pitch, roll' : 'throttle, yaw'}</figcaption></figure>`).join('');
    this.dots = [...$('rc-sticks').querySelectorAll('i')];
    this.marks = [...$('rc-sticks').querySelectorAll('s')];
  }

  /** Remote yang dipakai: pilihan pengguna, atau dipilih otomatis (lihat choosePad). */
  findPad() {
    this.pads = [...(navigator.getGamepads?.() ?? [])].filter((g) => g && g.connected !== false);
    return choosePad(this.pads, {
      chosenKey: this.chosenKey, chosenId: this.chosenId, currentKey: padKey(this.pad),
      hold: Boolean(this.wizard?.movedAxes().length), isCalibrated: (g) => Boolean(this.calOf(g)),
    });
  }

  choose(key) {
    const pad = this.pads.find((g) => padKey(g) === key);
    if (!pad) return;
    this.pad = pad;
    this.chosenKey = key;
    this.chosenId = pad.id;
    try { localStorage.setItem(CHOICE, pad.id); } catch { /* pilihan hanya berlaku sampai halaman ditutup */ }
    this.padChanged();
  }

  /** Remote di jendela berganti: tampilkan hasilnya bila sudah dikalibrasi, atau mulai kalibrasi. */
  padChanged() {
    this.shown = '';
    this.kept = undefined;
    if (this.calOf(this.pad)) { this.wizard = null; this.shownPad = padKey(this.pad); } else this.start();
  }

  get name() { return this.pad ? shortName(this.pad.id) : null; }

  calOf(pad) {
    if (!this.cals.has(pad.id)) this.cals.set(pad.id, recall(pad.id, pad.axes.length));
    return this.cals.get(pad.id);
  }

  static input(pad) { return { axes: [...pad.axes], buttons: pad.buttons.map((b) => b.pressed || b.value > 0.5) }; }

  /** Baca remote. null = tidak ada, atau urutan sumbunya belum diketahui (belum dikalibrasi dan bukan gamepad standar). */
  read() {
    const pad = (this.pad = this.findPad());
    if (!pad) return null;
    const saved = this.calOf(pad), cal = saved ?? (pad.mapping === 'standard' ? STANDARD_CAL : null);
    return cal && { ...applyCalibration(Remote.input(pad), cal), src: this.name, key: padKey(pad), calibrated: Boolean(saved) };
  }

  open() {
    this.isOpen = true;
    this.onOpen?.();
    $('rc-overlay').classList.remove('hidden');
    this.pad = this.findPad();
    if (this.pad) this.padChanged(); else this.start();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
    $('btn-rc-close').focus();
  }

  close() {
    this.isOpen = false;
    this.wizard = null;
    $('rc-overlay').classList.add('hidden');
  }

  start() {
    this.wizard = new CalibrationWizard(this.pad?.mapping === 'standard' ? { deadband: GAMEPAD_DEADBAND } : {});
    this.shownPad = padKey(this.pad);
    this.shown = '';
  }

  save() {
    const cal = parseCalibration(this.wizard?.result, this.pad?.axes.length);
    if (!cal || !this.pad) return;
    this.kept = store(this.pad.id, cal);
    this.cals.set(this.pad.id, cal);
    this.wizard = null;
    this.shown = '';
  }

  editing() { return this.wizard?.step === 'done' ? this.wizard.result : this.pad && this.calOf(this.pad); }

  /** Sudut kamera tiap posisi: dari kalibrasi, atau nilai bawaan data/drone.json. */
  get cameraAngles() { return (this.pad && this.calOf(this.pad)?.cameraAngles) ?? this.defaultAngles; }

  setAngle(i, value) {
    const cal = this.editing(), v = Math.round(Number(value));
    if (!cal || !Number.isFinite(v)) return;
    cal.cameraAngles = [...(cal.cameraAngles ?? this.defaultAngles)];
    cal.cameraAngles[i] = Math.min(90, Math.max(-90, v));
    if (!this.wizard) store(this.pad.id, cal);
  }

  invert(id) {
    const cal = this.editing();
    if (!cal) return;
    cal.sticks[id].invert = !cal.sticks[id].invert;
    if (!this.wizard) store(this.pad.id, cal);
  }

  frame(now) {
    if (!this.isOpen) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const pad = (this.pad = this.findPad());
    if (pad) {
      const input = Remote.input(pad);
      if (this.shownPad !== padKey(pad)) this.padChanged();
      this.wizard?.feed(input, dt);
      this.draw(input);
    } else this.draw(null);
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Daftar perangkat, hanya tampil bila ada lebih dari satu. */
  drawPick() {
    const sig = this.pads.map((g) => padKey(g) + g.axes.length + Boolean(this.calOf(g))).join('\n');
    if (sig !== this.pickSig) {
      this.pickSig = sig;
      $('rc-pick-row').hidden = this.pads.length < 2;
      $('rc-pick').replaceChildren(...this.pads.map((g) => {
        const twin = this.pads.filter((p) => p.id === g.id), o = new Option(shortName(g.id) + (twin.length > 1 ? ` #${twin.indexOf(g) + 1}` : ''), padKey(g));
        o.disabled = !isUsable(g);
        o.text += o.disabled ? ` (hanya ${g.axes.length} sumbu)` : this.calOf(g) ? ' (sudah dikalibrasi)' : '';
        return o;
      }));
    }
    const key = padKey(this.pad) ?? '';
    if ($('rc-pick').value !== key) $('rc-pick').value = key;
  }

  /** Semua yang dikirim browser: jumlah sumbu dan tombol, plus lampu tiap tombol selama kalibrasi. Kanal saklar sering terbaca sebagai tombol. */
  drawChannels(input, step) {
    const n = input?.buttons.length ?? 0, lamps = input && !['test', 'done'].includes(step) ? n : 0;
    $('rc-ch').hidden = !input;
    if (!input) return;
    const text = `Browser membaca ${input.axes.length} sumbu dan ${n} tombol.${lamps ? ' Kanal yang tidak ada di daftar sumbu bisa jadi terbaca sebagai tombol; pindahkan saklarnya dan lihat nomor yang berubah.' : ''}`;
    if ($('rc-count').textContent !== text) $('rc-count').textContent = text;
    const box = $('rc-btns');
    if (box.children.length !== lamps) box.replaceChildren(...Array.from({ length: lamps }, (_, i) => Object.assign(document.createElement('span'), { textContent: i + 1 })));
    for (let i = 0; i < lamps; i++) box.children[i].classList.toggle('on', input.buttons[i]);
  }

  draw(input) {
    this.drawPick();
    const w = this.wizard, step = !input ? 'none' : w ? w.step : 'test', cur = w?.current;
    const cal = step === 'done' ? w.result : step === 'test' ? this.calOf(this.pad) : null;
    const [ask, help] = {
      none: this.pads.length
        ? ['Perangkat ini tidak cukup sumbunya', `${shortName(this.pads[0].id)} hanya mengirim ${this.pads[0].axes.length} sumbu, padahal perlu 4. Periksa mode USB di remote, atau hubungkan remote lain.`]
        : ['Hubungkan remote lewat USB', 'Remote RC, dongle simulator, atau gamepad apa saja bisa dipakai asalkan terbaca komputer sebagai joystick. Di remote EdgeTX seperti TX16S pilih USB Joystick (HID). Lalu gerakkan stick atau tekan satu tombol supaya browser mengenalinya.'],
      rest: ['Throttle paling bawah, lepaskan stick lain', 'Kalau throttle kembali sendiri ke tengah seperti pada gamepad, lepaskan saja semua stick. Titik tengah direkam otomatis. Letakkan semua saklar di posisi mati.'],
      range: ['Putar kedua stick sampai menyentuh semua ujung', `Lakukan dua atau tiga putaran penuh, lalu tekan Lanjut. Terekam ${Math.min(4, w?.movedAxes().length ?? 0)} dari 4 arah.`],
      sticks: [`${cur?.ask}`, 'Tahan sebentar sampai pindah ke langkah berikutnya, lalu kembalikan. Urutan stick bebas, jadi Mode 1 sampai 4 bisa dipakai.'],
      switches: [`${cur?.ask}`, 'Saklar atau tombol mana saja. Tekan Lewati kalau mau tetap memakai keyboard.'],
      camera: [CAMERA.ask, `Tahan sebentar di tiap posisi. Terekam ${w?.positions ?? 0} dari 3. Kalau tidak pernah sampai 3, pindahkan saklar ini ke kanal yang terbaca sebagai sumbu. Tekan Lewati kalau tidak memakai servo kamera.`],
      done: ['Coba gerakkan stick dan saklar', 'Kalau ada arah yang terbalik, tekan Balik. Isi sudut kamera tiap posisi, plus untuk mendongak dan minus untuk menunduk. Lalu tekan Simpan.'],
      test: ['Remote siap dipakai', this.kept === false ? 'Browser menolak menyimpan, jadi kalibrasi hilang saat halaman ditutup.' : 'Kalibrasi tersimpan di browser ini. Pilih Manual lewat tombol Kendali untuk terbang.'],
    }[step];
    this.drawChannels(input, step);
    $('rc-ask').textContent = ask;
    $('rc-help').textContent = help;
    $('rc-warn').textContent = w?.warning ?? '';
    const total = 3 + STICKS.length + SWITCHES.length;
    const done = { none: 0, rest: 0, range: 1, sticks: 2 + (w?.index ?? 0), switches: 2 + STICKS.length + (w?.index ?? 0), camera: total - 1, done: total, test: total }[step];
    $('rc-bar').style.width = `${((done + (['done', 'test', 'none'].includes(step) ? 0 : w.progress * 0.95)) / total) * 100}%`;
    $('rc-name').textContent = this.name ?? 'Belum ada remote';
    $('btn-rc-next').hidden = !['range', 'switches', 'camera'].includes(step);
    $('btn-rc-next').textContent = step === 'range' ? 'Lanjut' : 'Lewati';
    $('btn-rc-next').disabled = !w?.canNext;
    $('btn-rc-restart').hidden = step === 'none';
    $('btn-rc-restart').textContent = step === 'test' ? 'Kalibrasi ulang' : 'Mulai lagi';
    $('btn-rc-save').hidden = step !== 'done';
    $('btn-rc-clear').hidden = step !== 'test';

    // gambar stick: titik = posisi sekarang (bila sudah dikenali), lingkaran = arah yang diminta
    const out = cal ? applyCalibration(input, cal) : null, at = (us) => `${50 + ((us - 1500) / 500) * 42}%`;
    const pos = out ? [[out.yaw, out.throttle], [out.roll, out.pitch]] : [[1500, 1000], [1500, 1500]];
    pos.forEach(([h, v], i) => { this.dots[i].style.left = at(h); this.dots[i].style.top = at(3000 - v); this.dots[i].style.opacity = out ? 1 : 0.35; });
    const goal = step === 'sticks' && !w.waitRelease ? { throttle: [0, 1500, 2000], yaw: [0, 2000, 1000], pitch: [1, 1500, 2000], roll: [1, 2000, 1500] }[cur.id] : null;
    this.marks.forEach((m, i) => {
      m.hidden = !goal || goal[0] !== i;
      if (goal) { m.style.left = at(goal[1]); m.style.top = at(3000 - goal[2]); }
    });

    // tabel hasil, atau batang mentah tiap sumbu selama kalibrasi
    const sig = cal ? `cal${step}` : input ? `raw${input.axes.length}` : 'none';
    if (sig !== this.shown) {
      this.shown = sig;
      $('rc-live').innerHTML = cal
        ? STICKS.map((s) => `<div><span>${s.name}</span><i><u></u></i><b></b><button data-inv="${s.id}">Balik</button></div>`).join('') + SWITCHES.map((s) => `<div><span>${s.name}</span><em></em></div>`).join('')
          + (cal.camera ? `<div class="cam"><span>${CAMERA.name}</span>${(cal.cameraAngles ?? this.defaultAngles).map((a, i) => `<label><input type="number" min="-90" max="90" step="5" value="${a}" data-ang="${i}" aria-label="Sudut kamera posisi ${i + 1}, derajat">°</label>`).join('')}</div>` : `<div><span>${CAMERA.name}</span><em>keyboard</em></div>`)
        : (input?.axes ?? []).map((_, i) => `<div><span>Sumbu ${i + 1}</span><i><u></u></i><b></b></div>`).join('');
      for (const b of $('rc-live').querySelectorAll('[data-inv]')) b.addEventListener('click', () => this.invert(b.dataset.inv));
      for (const a of $('rc-live').querySelectorAll('[data-ang]')) a.addEventListener('change', () => this.setAngle(Number(a.dataset.ang), a.value));
    }
    const rows = $('rc-live').children;
    if (cal) {
      STICKS.forEach((s, i) => { rows[i].querySelector('u').style.width = `${(out[s.id] - 1000) / 10}%`; rows[i].querySelector('b').textContent = num(out[s.id]); });
      SWITCHES.forEach((s, i) => { rows[STICKS.length + i].querySelector('em').textContent = out.switches[s.id] === null ? 'keyboard' : out.switches[s.id] ? 'menyala' : 'mati'; });
      $('rc-live').querySelectorAll('.cam label').forEach((l, i) => l.classList.toggle('on', i === out.camera));
    } else input?.axes.forEach((v, i) => { rows[i].querySelector('u').style.width = `${(v + 1) * 50}%`; rows[i].querySelector('b').textContent = v.toFixed(2).replace('.', ','); });
  }
}
