// SPDX-License-Identifier: GPL-3.0-only
// Lapisan OSD di atas tampilan 3D: panel yang muncul saat tombolnya ditekan, pesan singkat, pesanan, dan garis horizon FPV.
import * as THREE from 'three';

const $ = (id) => document.getElementById(id);

/** Panel melayang. Hanya satu yang terbuka; menekan tombol yang sama menutupnya lagi. */
export class Pops {
  constructor() {
    this.open = null;
    this.tiles = [...document.querySelectorAll('[data-pop]')];
    this.panels = [...document.querySelectorAll('.pop')];
    for (const t of this.tiles) {
      t.setAttribute('aria-controls', t.dataset.pop);
      t.addEventListener('click', () => this.show(this.open === t.dataset.pop ? null : t.dataset.pop));
    }
    for (const b of document.querySelectorAll('.pop [data-close]')) b.addEventListener('click', () => this.show(null));
    this.show(null);
  }

  show(id) {
    const before = this.open && $(this.open), hadFocus = before?.contains(document.activeElement);
    const tile = this.tiles.find((t) => t.dataset.pop === this.open);
    this.open = id;
    this.onChange?.();
    for (const p of this.panels) p.classList.toggle('open', p.id === id);
    for (const t of this.tiles) t.setAttribute('aria-expanded', t.dataset.pop === id);
    if (!id && hadFocus) tile?.focus();
  }
}

/** Pesan kejadian di tengah atas: tampil sebentar lalu hilang. Daftar lengkapnya ada di panel Misi. */
export class Toasts {
  constructor(el, { max = 3, ms = 4500 } = {}) { Object.assign(this, { el, max, ms }); }
  clear() { this.el.replaceChildren(); }
  add(text) {
    const last = this.el.lastElementChild;
    if (last?.dataset.text === text && !last.classList.contains('out')) { // kejadian yang sama beruntun jadi satu baris
      last.dataset.n = Number(last.dataset.n) + 1;
      last.textContent = `${text} (${last.dataset.n}x)`;
      return;
    }
    const li = document.createElement('li');
    Object.assign(li.dataset, { text, n: 1 });
    li.textContent = text;
    this.el.append(li);
    while (this.el.children.length > this.max) this.el.firstChild.remove();
    setTimeout(() => li.classList.add('out'), this.ms - 250);
    setTimeout(() => li.remove(), this.ms);
  }
}

let orderSig = '';
/** Pesanan 6 counter: satu tanda per payload yang diminta, terisi bila sudah diantar. */
export function drawOrders(el, orders) {
  const sig = JSON.stringify(orders.map((o) => [o.needs, o.delivered]));
  if (sig === orderSig) return;
  orderSig = sig;
  el.innerHTML = orders.map((o, i) => {
    const marks = ['foam_ball', 'cube_beanbag'].flatMap((k) => Array.from({ length: o.needs[k] }, (_, n) => `<s class="${k}${n < o.delivered[k] ? ' in' : ''}"></s>`));
    const got = o.delivered.foam_ball + o.delivered.cube_beanbag, all = o.needs.foam_ball + o.needs.cube_beanbag;
    return `<li class="${o.completed ? 'done' : ''}" aria-label="Counter ${i + 1}: ${got} dari ${all} terkirim"><b>${i + 1}</b><span>${marks.join('')}</span></li>`;
  }).join('');
}

const a = new THREE.Vector3(), b = new THREE.Vector3(), side = new THREE.Vector3();
/**
 * Garis horizon dan lingkaran arah terbang, digambar tepat di posisi sebenarnya pada gambar kamera.
 * velThree: kecepatan drone pada sumbu Three (m/s). Panggil sesudah render supaya matriks kamera terbaru.
 */
export function drawReticle(cam, velThree, w, h, show) {
  $('reticle').classList.toggle('on', show);
  if (!show) return;
  const px = (v) => [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
  const place = (id, ok, x = 0, y = 0, ang = 0) => {
    $(id).style.display = ok ? '' : 'none';
    if (ok) $(id).setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(2)})`);
  };
  place('cross', true, w / 2, h / 2);

  cam.getWorldDirection(a).setY(0);
  const level = a.length() > 0.2; // kamera menghadap hampir lurus ke bawah: horizon tidak ada di gambar
  if (level) {
    a.normalize();
    side.set(-a.z, 0, a.x);
    b.copy(a).addScaledVector(side, 0.1).multiplyScalar(1000).add(cam.position).project(cam);
    a.multiplyScalar(1000).add(cam.position).project(cam);
    const [x0, y0] = px(a), [x1, y1] = px(b);
    place('horizon', y0 > -40 && y0 < h + 40, x0, y0, (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI);
  } else place('horizon', false);

  a.set(...velThree);
  if (a.length() < 0.4) return place('heading', false);
  cam.getWorldDirection(b);
  const ahead = a.normalize().dot(b) > 0.3;
  const [x, y] = px(a.multiplyScalar(100).add(cam.position).project(cam));
  place('heading', ahead && x > 0 && x < w && y > 0 && y < h, x, y);
}
