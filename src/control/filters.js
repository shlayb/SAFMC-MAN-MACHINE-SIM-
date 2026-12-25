// SPDX-License-Identifier: GPL-3.0-only
// Filter PT1/PT2/PT3 mengikuti INAV 9.0.1 common/filter.c (gain dT/(RC+dT)).
// Ref: pt1FilterGain, pt2FilterGain (orde 2), pt3FilterGain (orde 3).

function orderGain(order, fCut, dT) {
  const corr = 1 / Math.sqrt(Math.pow(2, 1 / order) - 1);
  const RC = 1 / (2 * corr * Math.PI * fCut);
  return dT / (RC + dT);
}

export const pt1Gain = (fCut, dT) => dT / (1 / (2 * Math.PI * fCut) + dT);
export const pt2Gain = (fCut, dT) => orderGain(2, fCut, dT);
export const pt3Gain = (fCut, dT) => orderGain(3, fCut, dT);

/** Filter PT-n (n tingkat PT1 berantai dengan gain k yang sama). */
export class PtFilter {
  constructor(order, k) {
    this.k = k;
    this.s = new Array(order).fill(0);
  }
  apply(x) {
    let v = x;
    for (let i = 0; i < this.s.length; i++) {
      this.s[i] += this.k * (v - this.s[i]);
      v = this.s[i];
    }
    return v;
  }
  reset(v = 0) {
    this.s.fill(v);
  }
}

/** Pembatas laju perubahan (rateLimitFilterApply4): limit dalam satuan per detik, <= 0 = tanpa batas. */
export class RateLimit {
  constructor() {
    this.s = 0;
  }
  apply(x, limit, dT) {
    const d = limit * dT;
    this.s = limit > 0 ? Math.min(this.s + d, Math.max(this.s - d, x)) : x;
    return this.s;
  }
  reset(v = 0) {
    this.s = v;
  }
}

/** PT1 dengan cutoff dan dT diberikan tiap panggilan (pt1FilterApply4). */
export class Pt1 {
  constructor() {
    this.s = 0;
  }
  apply(x, fCut, dT) {
    this.s += pt1Gain(fCut, dT) * (x - this.s);
    return this.s;
  }
  reset(v = 0) {
    this.s = v;
  }
}
