// Music of the objects in "The Weight of Things". Nothing is recorded: every object is an instrument with a synthesized
// voice, and plays a small piece of its own, 7 to 8 seconds. Ringing, blown, bowed or singing things play a tune, knocking,
// clicking and rustling things a beat. The piece is composed from the id of the object: always the same for one object,
// different for any two. Heavier = lower (pitch ~ mass^(-1/3), like bodies of the same shape) and a little slower.
// render(object, sampleRate) is plain JavaScript: it runs in a worker for the page, or in Node for checks.
const TAU = Math.PI * 2, { sin, cos, exp, min, max, floor, tanh } = Math;
const mtof = m => 440 * 2 ** ((m - 69) / 12);

function rng(str) {
  let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- harmonic spectra
const N = 40, hs = f => Array.from({ length: N }, (_, i) => f(i + 1));
const H = {
  sin: [1], saw: hs(n => 1 / n), sq: hs(n => n % 2 ? 1 / n : 0), tri: hs(n => n % 2 ? (n % 4 === 1 ? 1 : -1) / n / n : 0),
  pulse: hs(n => sin(n * .5) / n * 1.6), buzz: hs(n => 1 / Math.sqrt(n) * .5), flute: [1, .22, .1, .03, .015], recorder: [1, .06, .16, .02, .05],
  pan: [1, .04, .12, .01, .03], clarinet: hs(n => (n % 2 ? 1 : .06 + n * .01) / n ** 1.1), sax: hs(n => [.7, 1, .8, .7, .5, .45, .3, .25][n - 1] ?? 1.6 / n),
  freereed: hs(n => 1 / n ** .75 * (n % 2 ? 1 : .75)), brass: hs(n => [.8, 1, .95, .85, .7, .55, .45, .35][n - 1] ?? 2.4 / n / Math.sqrt(n)), dull: hs(n => 1 / n ** 2.4),
  bow: hs(n => 1 / n * (1 + .5 * sin(n * 2.1))), horn: hs(n => 1 / n ** 1.5),
};
// ---------------------------------------------------------------- ringing bodies: [ratio, level, ring time]
const M = {
  bar: [[1, 1, 1], [2.756, .5, .45], [5.404, .3, .22], [8.933, .15, .12]],
  xylo: [[1, 1, 1], [3, .35, .35], [6.1, .15, .15], [9.9, .06, .1]],
  cup: [[1, 1, 1], [2.32, .7, .6], [4.25, .45, .4], [6.63, .3, .25], [9.38, .18, .15]],
  bell: [[.5, .45, 1.4], [1, .8, 1], [1.2, .6, .8], [1.5, .3, .6], [2, .7, .55], [2.51, .3, .35], [2.67, .25, .3], [3.01, .3, .25], [4.1, .2, .18], [5.4, .12, .1]],
  plate: [[1, .8, 1], [1.73, .7, .85], [2.33, .6, .7], [3.06, .55, .6], [3.91, .5, .5], [4.77, .4, .4], [6.3, .35, .3], [8.1, .25, .2]],
  steel: [[1, .7, 1], [1.51, .5, .8], [2.24, .7, .75], [2.92, .5, .55], [4.07, .55, .45], [5.33, .4, .35], [7.1, .3, .25], [9.6, .2, .15]],
  skin: [[1, 1, 1], [1.59, .6, .6], [2.14, .4, .45], [2.3, .3, .4], [2.65, .22, .3], [2.92, .18, .25], [3.5, .1, .2]],
  wood: [[1, 1, 1], [1.83, .6, .7], [2.7, .5, .5], [4.1, .35, .35], [5.9, .2, .25]],
  tine: [[1, 1, 1], [5.8, .18, .12], [6.27, .1, .1], [15, .03, .03]],
};

// one period of a spectrum cut at n harmonics, kept for the next notes
const waves = new Map();
function wave(sp, n) {
  let m = waves.get(sp); if (!m) waves.set(sp, m = new Map());
  let w = m.get(n); if (w) return w;
  const T = 2048; w = new Float32Array(T + 1); let p = 0;
  for (let k = 1; k <= n; k++) if (sp[k - 1]) for (let i = 0; i <= T; i++) w[i] += sp[k - 1] * sin(TAU * k * i / T);
  for (const v of w) p = max(p, Math.abs(v)); for (let i = 0; i <= T; i++) w[i] /= p;
  m.set(n, w); return w;
}

class Track {
  constructor(n, sr, r) { this.b = new Float32Array(n); this.sr = sr; this.r = r; }
  sub(fn, gain = 1) { const l = new Track(this.b.length, this.sr, this.r); l.s = this.s; l.name = this.name; fn(l); for (let i = 0; i < this.b.length; i++) this.b[i] += l.b[i] * gain; return this; }
  rnd(a, b) { return a + (b - a) * this.r(); }
  n(m) { return mtof(m + Math.round(12 * Math.log2(this.s))); }          // a note, moved by the weight in half tones
  span(t, d) { return [max(0, floor(t * this.sr)), min(this.b.length, floor((t + d) * this.sr))]; }
  // envelope: [attack, release] in s, 'p' = struck (falls over d), or a function of (seconds, duration)
  env(e, d) {
    if (typeof e === 'function') return x => e(x, d);
    if (e === 'p') return x => min(1, x / .0008) * exp(-x / d * 5.5) * min(1, (d - x) / .004);
    const [a, z] = e; return x => max(0, min(1, x / a, (d - x) / z)) ** 1.3;
  }
  // body struck at t
  hit(t, m, f, tau, a = 1, soft = 0) {
    for (const [q, l, k] of M[m] || m) {
      const fq = f * q; if (fq > this.sr * .42 || fq < 20) continue;
      const lv = a * l * .3 * exp(-soft * (q - 1)), tk = tau * k, w = TAU * fq / this.sr, [i0, i1] = this.span(t, tk * 7), c = 2 * cos(w), dec = exp(-1 / (tk * this.sr)), at = max(8, this.sr * (.0004 + soft * .003));
      let y1 = 0, y2 = -sin(w), g = lv;
      for (let i = i0, j = 0; i < i1; i++, j++) { this.b[i] += y1 * g * (j < at ? j / at : 1); const y = c * y1 - y2; y2 = y1; y1 = y; g *= dec; }
    }
    return this;
  }
  // filtered noise. f = Hz or function(seconds, duration)
  nz(t, d, { f = 1000, q = .8, type = 'bp', a = 1, e = 'p', am } = {}) {
    const [i0, i1] = this.span(t, d), ev = this.env(e, d), fn = typeof f === 'function' ? f : null; let lo = 0, bp = 0, g = 0, k = 1 / q, a1 = 0, a2 = 0, a3 = 0;
    for (let i = i0, j = 0; i < i1; i++, j++) {
      const x = j / this.sr;
      if (j % 32 === 0) { g = Math.tan(Math.PI * min(.45, max(20, fn ? fn(x, d) : f) / this.sr)); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2; }
      const v0 = this.r() * 2 - 1, v3 = v0 - lo, v1 = a1 * bp + a2 * v3, v2 = lo + a2 * bp + a3 * v3; bp = 2 * v1 - bp; lo = 2 * v2 - lo;
      const y = type === 'lp' ? v2 : type === 'hp' ? v0 - k * v1 - v2 : v1 * k;
      this.b[i] += y * a * ev(x) * (am ? am(x) : 1);
    }
    return this;
  }
  // tone. f = Hz or function; h -> h2 crossfaded by br(seconds); vib = depth in half tones at vr Hz after vd s
  osc(t, d, { f = 440, h = H.sin, h2, br, a = .5, e = [.01, .05], vib = 0, vr = 5.5, vd = .2, am } = {}) {
    const [i0, i1] = this.span(t, d), ev = this.env(e, d), fn = typeof f === 'function' ? f : () => f; let top = 0; for (let i = 0; i <= 16; i++) top = max(top, fn(d * i / 16, d));
    const T = 2048, tab = sp => wave(sp, max(1, min(sp.length, floor(this.sr * .45 / top))));
    const A = tab(h), B = h2 && tab(h2); let ph = 0;
    for (let i = i0, j = 0; i < i1; i++, j++) {
      const x = j / this.sr; let fq = fn(x, d); if (vib) fq *= 2 ** (vib * min(1, max(0, x - vd) * 4) * sin(TAU * vr * x) / 12);
      ph += fq / this.sr; ph -= floor(ph); const u = ph * T, m = u | 0, z = u - m; let y = A[m] + (A[m + 1] - A[m]) * z;
      if (B) { const q = min(1, max(0, br(x, d))); y += (B[m] + (B[m + 1] - B[m]) * z - y) * q; }
      this.b[i] += y * a * ev(x) * (am ? am(x) : 1);
    }
    return this;
  }
  // plucked string: Karplus-Strong, pos = where it is plucked, damp 0..1 = dull, ring = seconds
  pluck(t, f, { a = .7, bright = .6, ring = 2, pos = .2, d = 4 } = {}) {
    const S = .5 * (1 - bright) + .02, L = this.sr / f - S, n = floor(L), fr = L - n, line = new Float32Array(n + 1), [i0, i1] = this.span(t, d), g = .001 ** (1 / (f * ring)); let lp = 0, last = 0, k = 0, mean = 0;
    const ex = new Float32Array(n + 1); for (let i = 0; i <= n; i++) { lp += (this.r() * 2 - 1 - lp) * (.15 + .85 * bright); ex[i] = lp; }
    const pp = max(1, floor(n * pos)); for (let i = 0; i <= n; i++) { line[i] = ex[i] - ex[(i + n + 1 - pp) % (n + 1)]; mean += line[i]; } mean /= n + 1; let pk = 0; for (let i = 0; i <= n; i++) { line[i] -= mean; pk = max(pk, Math.abs(line[i])); }
   
    for (let i = i0, j = 0; i < i1; i++, j++) {
      const x = line[k], nx = line[(k + 1) % (n + 1)], v = x + (nx - x) * (1 - fr); this.b[i] += v * a / pk * min(1, (i1 - i) / (this.sr * .03));
      line[k] = g * ((1 - S) * v + S * last); last = v; k = (k + 1) % (n + 1);
    }
    return this;
  }
  // events at random moments, fn(time, strength)
  rain(t, d, rate, fn) { for (let x = t - Math.log(1 - this.r()) / rate; x < t + d; x -= Math.log(1 - this.r()) / rate) fn(x, .3 + .7 * this.r() ** 2); return this; }
  every(t, d, step, fn, sway = 0) { for (let x = t, i = 0; x < t + d - 1e-6; x += step, i++) fn(max(0, x + sway * step * (this.r() - .5)), i); return this; }
  // filters over everything so far
  filt(type, f, q = .7, mix = 1, gain = 1) {
    const w = TAU * min(f, this.sr * .45) / this.sr, al = sin(w) / 2 / q, c = cos(w), a0 = 1 + al; let b0, b1, b2; if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; } else if (type === 'hp') { b1 = -1 - c; b0 = b2 = -b1 / 2; } else { b0 = al; b1 = 0; b2 = -al; }
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < this.b.length; i++) { const x = this.b[i], y = (b0 * x + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - al) * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; this.b[i] = x * (1 - mix) + y * gain * mix; } return this;
  }
  body(list, dry = .4) { const src = this.b.slice(), out = new Float32Array(src.length); for (const [f, q, g] of list) { this.b = src.slice(); this.filt('bp', f, q, 1, g); for (let i = 0; i < out.length; i++) out[i] += this.b[i]; } for (let i = 0; i < out.length; i++) out[i] += src[i] * dry; this.b = out; return this; }
  drive(k) { for (let i = 0; i < this.b.length; i++) this.b[i] = tanh(this.b[i] * k) / tanh(k); return this; }
  vol(fn) { for (let i = 0; i < this.b.length; i++) this.b[i] *= typeof fn === 'number' ? fn : fn(i / this.sr); return this; }
  // ---- small building blocks
  clk(t, f = 3000, a = 1, len = .006) { return this.nz(t, len * 4, { f, q: 1.2, a: a * 1.4 }).hit(t, 'wood', f * .55, len, a * .5); }        // small plastic or metal click
  thud(t, f = 90, a = 1, len = .09) { return this.osc(t, len * 4, { f: x => f * (1 + .9 * exp(-x / .015)), a: a * .8, e: 'p' }).nz(t, .03, { f: f * 8, a: a * .3 }); }
  knock(t, f = 420, a = 1, len = .035) { return this.hit(t, 'wood', f, len, a * 1.4).nz(t, .012, { f: f * 5, a: a * .4 }); }
  slow(rate, depth) { const p = Array.from({ length: 64 }, () => this.r()); return x => { const u = x * rate, i = floor(u), z = u - i, k = z * z * (3 - 2 * z); return 1 - depth * (p[i % 64] * (1 - k) + p[(i + 1) % 64] * k); }; }
  // a little tune of its own: seeded, pentatonic
  tune(t, bars, step, root, fn) { const sc = [0, 2, 4, 7, 9, 12, 14, 16]; let p = 3; for (let i = 0; i < bars; i++) { p = max(0, min(7, p + floor(this.r() * 5) - 2)); if (i % 4 === 0 || this.r() < .8) fn(t + i * step, root + sc[p], i); } return this; }
}

// ---------------------------------------------------------------- voices
// A tune voice plays one note: (k, t, f, a, d) = time, Hz, strength 0..1, length. A beat voice plays one stroke:
// (k, t, z, a) with z = 0 low / main, 1 high / answer, 2 light.
const K = {}, up = [1, 1.42, 1.2];
const put = (list, make) => list.split(',').forEach(x => { const [name, ...p] = x.trim().split('/'); K[name] = make(...p.map(Number)); });
const tune = (voice, o = {}) => ({ tune: voice, base: 72, ...o }), beat = (voice, o = {}) => ({ beat: voice, ...o });

const ring = (set, tau, o = {}) => (k, t, f, a) => k.hit(t, set, f, tau * (o.flat ? 1 : min(1.5, (600 / f) ** .3)), a, o.soft || 0).nz(t, .01, { f: o.nf || 5000, a: a * (o.na ?? .22) });
const pluck = o => (k, t, f, a, d) => { const p = { a: a * .6, bright: (o.b ?? .6) * (.7 + .3 * a), ring: o.r ?? 2, pos: o.p ?? .2, d: min(2.6, (o.r ?? 2) * 1.1) }; k.pluck(t, f, p); if (o.two) k.pluck(t + .003, f * 1.004, p); if (o.tap) k.nz(t, .015, { f: 1900, a: o.tap * a }).hit(t, 'skin', 360, .025, o.tap * a * .6); };
const strumN = (k, t, fs, v, a, gap) => fs.forEach((f, i) => v(k, t + i * gap, f, a, 1));
const bowed = (vib = .22, rough = .06) => (k, t, f, a, d) => k.osc(t, d + .05, { f: x => f * (1 - .012 * exp(-x / .03)), h: H.dull, h2: H.bow, br: x => .35 + .65 * min(1, x / .12) * (.6 + .4 * a), a: .5 * a, e: [.05, .07], vib, vr: 5.6, vd: .16 }).nz(t, d, { f: 3400, a: rough * a, e: [.012, .06] });
const blown = (h, breath, vib = .15) => (k, t, f, a, d) => k.osc(t, d, { f: x => f * (1 - .02 * exp(-x / .02)), h, a: .5 * a, e: [.03, .05], vib, vr: 5, vd: .18 }).nz(t, d, { f: f * 1.01, q: 6, a: breath * a, e: [.012, .05] }).nz(t, .045, { f: 3200, a: .3 * breath, e: [.006, .03] });
const reed = (h, o = {}) => (k, t, f, a, d) => { for (const u of o.two ? [1, 1.006] : [1]) k.osc(t, d, { f: x => f * u * (1 - (o.scoop || 0) * exp(-x / .04)), h: H.dull, h2: h, br: x => min(1, .25 + x / .06), a: (o.two ? .3 : .5) * a, e: [.022, .045], vib: o.vib || 0, vr: 5.2, vd: .2 }); k.nz(t, d, { f: 2600, a: .02 + (o.breath || 0), e: [.01, .04] }); };
const horn = (bright, vib = .12) => (k, t, f, a, d) => k.osc(t, d, { f: x => f * (1 - .03 * exp(-x / .025)), h: H.dull, h2: H.brass, br: (x, d) => min(1, x / .05) * (.45 + .55 * min(1, (d - x) / .12)) * bright * (.6 + .4 * a), a: .6 * a, e: [.02, .05], vib, vr: 5.2, vd: .25 }).nz(t, .05, { f: 1500, a: .06 });
const chip = (h = H.sq, o = {}) => (k, t, f, a, d) => k.osc(t, min(d * .8, o.max || 9), { f: o.bend ? x => f * (1 + o.bend * exp(-x / .03)) : f, h, a: .4 * a, e: [.002, .012] });
const bell2 = (rate, set = 'bell', tau = .22) => (k, t, f, a, d) => k.every(t, max(rate, d * .85), rate, (x, i) => k.hit(x, set, f * (i % 2 ? 1 : 1.0), tau, a * .5).clk(x, 4500, .06, .002));   // an electric hammer: the note is a trill
const engine = (h, o = {}) => (k, t, f, a, d) => k.osc(t, d + .03, { f: x => f * (1 - .35 * exp(-x / (o.up || .035))), h, a: .45 * a, e: [.015, .04], am: o.am }).osc(t, d + .03, { f: x => f * 2.01 * (1 - .35 * exp(-x / (o.up || .035))), h, a: .14 * a, e: [.015, .04] }).nz(t, d, { f: o.wf || f * 5, q: .9, a: (o.wind ?? .2) * a, e: [.02, .05] });
const squeak = (h, bend = .35) => (k, t, f, a, d) => { const q = min(d * .85, .32); k.osc(t, q, { f: (x, d) => f * (1 - bend * (1 - min(1, x / .035)) - bend * .5 * max(0, x / d - .7)), h, a: .42 * a, e: [.012, .03] }).nz(t, q, { f: 3200, a: .05, e: [.01, .03] }); };
const dropv = (len = .07) => (k, t, f, a) => k.osc(t, len, { f: x => f * (1 + .55 * (x / len) ** 1.5), a: .8 * a, e: 'p' }).osc(t + .055, len * .6, { f: x => f * 1.5 * (1 + 8 * x), a: .15 * a, e: 'p' }).nz(t, .012, { f: 3500, a: .15 * a });
const bottle = (breath = .9) => (k, t, f, a, d) => k.osc(t, d, { f, h: [1, .06, .05], a: .65 * a, e: [.035, .07] }).nz(t, d, { f, q: 9, a: breath * a, e: [.02, .07] }).nz(t, d, { f: 1700, q: .6, a: .12 * a, e: [.01, .06] });
const rubbed = (k, t, f, a, d) => k.osc(t, d + .25, { f, h: [1, .12, .05], a: .45 * a, e: [.09, .25], am: x => .88 + .12 * sin(TAU * 5 * x) }).nz(t, d, { f, q: 14, a: .35 * a, e: [.05, .1] });
const sing = (form, growl = 0) => (k, t, f, a, d) => k.osc(t, d, { f: x => f * (1 - .08 * exp(-x / .04)), h: H.buzz, a: .7 * a, e: [.035, .06], vib: .25, am: growl ? x => .7 + .3 * sin(TAU * growl * x) : undefined }).nz(t, d, { f: form, q: 1, a: .05, e: [.02, .05] });

// ---- strings
const guitar = [[105, 5, .7], [205, 5, .6], [410, 4, .35]], small = [[280, 4, .7], [560, 4, .5], [1100, 3, .3]], hide = [[420, 2.5, 1], [900, 2.5, .8], [1700, 2, .4]], fiddle = [[280, 5, .7], [470, 5, .9], [1100, 3, .6], [2700, 2, .7]];
const fx = (list, dry = .7) => k => k.body(list, dry);
K['acoustic guitar'] = tune(pluck({ b: .75, r: 3.2, p: .18 }), { base: 64, chord: 1, fx: fx(guitar, .8) });
K.ukulele = tune(pluck({ b: .45, r: 1.1, p: .25 }), { base: 72, chord: 1, fx: fx(small) });
K.balalaika = tune(pluck({ b: .82, r: .9, p: .12, two: 1 }), { base: 69, chord: 1, roll: .085, fx: fx(small, .6) });
K.mandolin = tune(pluck({ b: .9, r: 1.1, p: .1, two: 1 }), { base: 76, bass: 1, roll: .075, fx: fx(small) });
K.bouzouki = tune(pluck({ b: .92, r: 2, p: .1, two: 1 }), { base: 62, bass: 1, busy: 1, scale: 'phryg', fx: fx(small, .8) });
K.banjo = tune(pluck({ b: .97, r: .8, p: .08, tap: .15 }), { base: 67, bass: 1, busy: 1, scale: 'major', fx: fx(hide, .5) });
K.lute = tune(pluck({ b: .5, r: 2.6, p: .22 }), { base: 62, bass: 1, scale: 'dorian', fx: fx(guitar, .8) });
K.lyre = tune(pluck({ b: .45, r: 3, p: .45 }), { base: 64, bass: 1 });
K.kora = tune(pluck({ b: .55, r: 2.4, p: .3 }), { base: 65, bass: 1, busy: 1, scale: 'major', fx: fx(hide, .6) });
K['small harp'] = tune(pluck({ b: .6, r: 3.4, p: .5 }), { base: 67, bass: 1, chord: 1, gap: .05, scale: 'major' });
K.shamisen = tune(pluck({ b: .98, r: .7, p: .06, tap: .7 }), { base: 62, scale: 'insen', fx: fx(hide, .5) });
K.bow = tune(pluck({ b: .5, r: .6, p: .5 }), { base: 45, scale: 'minor' });
K.slingshot = tune((k, t, f, a) => k.osc(t, .28, { f: x => f * (1 + .5 * exp(-x * 30)), h: H.saw, a: .7 * a, e: 'p' }).nz(t, .03, { f: 2200, a: .5 * a }), { base: 57 });
K['tennis racket'] = tune(pluck({ b: .75, r: .4, p: .5, tap: .5 }), { base: 65 });
K.violin = tune(bowed(.25), { base: 74, legato: 1, fx: fx(fiddle, .4) });
K['violin bow'] = tune(bowed(.08, .16), { base: 67, legato: 1, fx: fx(fiddle, .35) });
K.rebab = tune(bowed(.55, .1), { base: 62, legato: 1, scale: 'phryg', fx: fx(hide, .3) });
K['hurdy-gurdy'] = tune(bowed(.12, .04), { base: 67, legato: 1, scale: 'dorian', drone: H.freereed, fx: fx(fiddle, .5) });

// ---- wind
K['concert flute'] = K.flute = tune(blown(H.flute, .3, .3), { base: 79, legato: 1 });
K.recorder = tune(blown(H.recorder, .18, .05), { base: 79, legato: 1, scale: 'dorian' });
K.ocarina = tune(blown([1, .03, .04], .3, .12), { base: 76, legato: 1 });
K['pan flute'] = tune(blown(H.pan, 1, .2), { base: 74, legato: 1, scale: 'minor' });
K['tin whistle'] = tune(blown([1, .12, .05], .25, .15), { base: 86, legato: 1, busy: 1, scale: 'major' });
K.whistle = tune((k, t, f, a, d) => k.osc(t, d * .85, { f: x => f * (1 + .03 * sin(TAU * 34 * x)), h: [1, .15, .08], a: .5 * a, e: [.012, .03], am: x => .72 + .28 * sin(TAU * 34 * x) }).nz(t, d * .85, { f: 3300, q: 1, a: .2 * a, e: [.01, .03] }), { base: 91, legato: 1, scale: 'major', lv: .8 });
K.clarinet = tune(reed(H.clarinet, { vib: .06 }), { base: 67, legato: 1 });
K['small saxophone'] = tune(reed(H.sax, { vib: .3, breath: .05, scoop: .05 }), { base: 65, legato: 1, scale: 'blues', fx: fx([[620, 2, .5], [1500, 2, .6]], .8) });
K.harmonica = tune(reed(H.freereed, { two: 1, breath: .04, scoop: .03 }), { base: 74, legato: 1, scale: 'blues', chord: 1, gap: 0 });
K.melodica = tune(reed(H.freereed, { vib: .1 }), { base: 72, legato: 1, scale: 'minor', fx: fx([[1900, 2, .7]], .8) });
K.concertina = tune(reed(H.freereed, { two: 1 }), { base: 72, legato: 1, scale: 'major', chord: 1, gap: 0 });
K['small accordion'] = tune(reed(H.freereed, { two: 1 }), { base: 69, legato: 1, scale: 'minor', chord: 1, bass: 1, gap: 0, waltz: 1 });
K.kazoo = tune(reed(H.buzz, { vib: .3, scoop: .06 }), { base: 65, legato: 1, scale: 'major', fx: k => k.drive(2.5).body([[900, 3, 1], [2600, 3, 1.1]], .25) });
K.trumpet = tune(horn(1), { base: 72, legato: 1, scale: 'major', fx: fx([[1500, 1.2, .8]], .7) });
K.trombone = tune(horn(.85, .15), { base: 53, legato: 1, scale: 'blues', fx: fx([[900, 1.2, .8]], .7) });
K.bugle = tune(horn(.9, .05), { base: 67, legato: 1, scale: 'fanfare', fx: fx([[1200, 1.2, .8]], .7) });
K['hunting horn'] = tune(horn(.5, .08), { base: 62, legato: 1, scale: 'fanfare', slow: 1, fx: fx([[750, 1.2, .8]], .7) });
K['conch shell'] = tune(horn(.3, .1), { base: 57, legato: 1, scale: 'minor', slow: 1, fx: fx([[520, 1.2, .9]], .7) });
K['bicycle horn'] = tune(reed(H.buzz, { scoop: .12 }), { base: 60, scale: 'major', fx: fx([[950, 3, 1.4], [2300, 3, 1]], .2) });
K.vuvuzela = tune(horn(1, 0), { base: 58, legato: 1, scale: 'fanfare', fx: fx([[1100, 1.2, .8]], .7) });
K.didgeridoo = beat((k, t, z, a) => k.osc(t, .3, { f: x => 69 * k.s * (z === 1 ? 1.5 : 1), h: H.brass, a: .7 * a, e: [.02, .09] }).nz(t, .2, { f: [600, 1600, 1000][z], q: 4, a: .7 * a, e: [.02, .08] }), { drone: H.brass, dbase: 37, fx: fx([[420, 4, 1.3], [980, 6, 1], [1700, 6, .7]], .5) });
K['beer bottle'] = tune(bottle(), { base: 60, legato: 1 }); K['wine bottle'] = tune(bottle(), { base: 53, legato: 1, scale: 'minor' });
K.seashell = tune(bottle(1.6), { base: 69, legato: 1, slow: 1, scale: 'minor', lv: .8 });
K.kettle = tune((k, t, f, a, d) => k.osc(t, d, { f: x => f * (1 - .12 * exp(-x / .05)), h: [1, .25, .08], a: .45 * a, e: [.03, .06], vib: .15, vr: 7 }).nz(t, d, { f, q: 9, a: .5 * a, e: [.02, .06] }), { base: 86, legato: 1, lv: .75, bed: (k, T) => k.nz(0, T, { f: 480, a: .12, e: [.3, .3], am: k.slow(11, .6) }) });
const steamV = (k, t, f, a, d) => { for (const u of [1, 1.26, 1.5]) k.osc(t, d, { f: x => f * u * (1 - .04 * exp(-x / .05)), h: H.flute, a: .2 * a, e: [.025, .06] }); k.nz(t, d, { f: 3000, a: .2 * a, e: [.015, .06] }); };
const chuff = (f, h) => (k, t, z, a) => k.nz(t, .15, { f: f * up[z] * k.s, q: .6, a: a, e: x => min(1, x / .012) * exp(-x * 19) }).clk(t, h, .2 * a, .006);
K['toy train'] = tune(steamV, { base: 79, slow: 1, scale: 'major', under: chuff(1100, 2400) }); K['model steam engine'] = tune(steamV, { base: 74, slow: 1, under: chuff(750, 1500) });

// ---- bells and other tuned metal, glass, pottery: name / middle note / ring time
put('glockenspiel/84/.8', (b, r) => tune(ring('bar', r, { na: .1 }), { base: b, bass: 1, scale: 'major' }));
put('hand bell/79/.8, desk bell/88/.7, mantel clock/67/1.1, small gong/50/1.3', (b, r) => tune(ring('bell', r, { soft: b < 70 ? .15 : 0 }), { base: b, slow: r > .75 }));
put('music box/86/.5, kalimba/72/.75, snow globe/84/.6', (b, r) => tune(ring('tine', r, { na: .12, nf: 3800 }), { base: b, bass: 1, busy: b < 86, scale: b === 84 ? 'major' : undefined }));
put('doorbell/74/.7', (b, r) => tune(ring('xylo', r), { base: b, slow: 1, scale: 'major' }));
put('steel tongue drum/62/1.1', (b, r) => tune(ring([[1, 1, 1], [2, .4, .6], [3.01, .12, .3]], r, { soft: .1, na: .08, nf: 900 }), { base: b, bass: 1 }));
put('singing bowl/57/2', (b, r) => tune(ring([[1, 1, 1], [1.006, .7, 1], [2.83, .5, .5], [5.42, .2, .25]], r, { soft: .15, na: .05 }), { base: b, slow: 1, scale: 'insen' }));
put('tuning fork/81/1', (b, r) => tune(ring([[1, 1, 1], [6.27, .12, .05]], r, { na: .08 }), { base: b, lv: .85 }));
put('finger cymbals/93/.7, wind chime/84/.9', (b, r) => tune(ring([[1, .8, 1], [1.007, .6, 1], [2.71, .4, .4], [5.2, .15, .2]], r), { base: b, slow: b === 93, lv: .8 }));
put('telephone/88/.15, rotary telephone/84/.2, fire alarm/79/.2', (b, r) => tune(bell2(.045, 'bell', r), { base: b, scale: 'major', slow: 1 }));
K['alarm clock'] = tune(bell2(.036, 'bell', .2), { base: 91, slow: 1, scale: 'major', under: (k, t, z, a) => k.clk(t, [2700, 3400, 3000][z] * k.s, .9 * a, .004) });
K['cuckoo clock'] = tune(blown(H.recorder, .35, 0), { base: 76, scale: 'major', under: (k, t, z, a) => k.knock(t, [420, 560, 500][z] * k.s, .6 * a) });
put('chalice/79/.7, brass goblets/77/.7, trophy/72/.5, candle holder/74/.5, thimble/93/.08, thermos/67/.25, metal jug/62/.4', (b, r) => tune(ring('cup', r), { base: b }));
put('brass pot/62/.3, enamel pot/63/.22, saucepan/60/.3, wok/55/.4, frying pan/57/.25, ladle/72/.25', (b, r) => tune(ring('plate', r), { base: b, scale: 'penta' }));
put('spoon/86/.25, fork/84/.3, table knife/81/.35, fish knife/82/.35, whisk/79/.15, key/91/.2, screwdriver/84/.2, flat screwdriver/83/.2, horseshoe/74/.5, crowbar/64/.5, anvil/67/.7, wrench/76/.35, adjustable wrench/75/.35, spanner/74/.35, pipe wrench/65/.35, trowel/77/.25', (b, r) => tune(ring('bar', r), { base: b }));
put('nut/88/.2, bolt/86/.1, gear/72/.25', (b, r) => tune(ring('steel', r), { base: b }));
put('coin/96/.3, 1 euro coin/95/.3, bottle cap/93/.05', (b, r) => tune(ring([[1, 1, 1], [1.73, .3, .6], [2.76, .4, .5]], r), { base: b, busy: 1 }));
put('drinking glass/84/.4, beer mug/76/.3, glass vase/69/1, jar/78/.2, light bulb/91/.15, LED bulb/92/.12', (b, r) => tune(ring('cup', r, { nf: 6500, na: .1 }), { base: b, bass: r > .3 }));
K['wine glass'] = tune(rubbed, { base: 79, legato: 1, slow: 1, lv: .8 });
K['oil lamp'] = tune(ring('cup', .3, { nf: 6500 }), { base: 79, slow: 1, bed: (k, T) => k.nz(0, T, { f: 400, type: 'lp', a: .3, e: [.3, .3], am: k.slow(9, .9) }) });
put('bowl/72/.3, mug/76/.12, teacup/86/.16, teapot/79/.1, plate/74/.14, poker chip/93/.04, mortar and pestle/60/.12', (b, r) => tune(ring('cup', r, { na: .3 }), { base: b }));
put('xylophone/76/.16, claves/91/.05, domino/84/.03, chess piece/72/.05, chess pawn/74/.05, chess set/69/.05, drumstick/79/.03, clog/64/.05, wooden spoon/74/.04, rolling pin/60/.05, pool ball/86/.03, golf ball/88/.04, table tennis paddle/76/.03', (b, r) => tune(ring('xylo', r, { flat: 1, na: .15 }), { base: b, busy: r < .06, bass: b === 76 && r > .1 }));

// ---- electronics
put('mobile phone/84, credit card terminal/88, pager/91, digital watch/96, thermometer/93, stopwatch/95, multimeter/86, smoke detector/91', b => tune(chip(b % 2 ? H.sq : H.tri, { max: .16 }), { base: b, busy: b < 92, lv: .75 }));
K['handheld game console'] = tune(chip(H.pulse), { base: 76, busy: 1, bass: 1, under: (k, t, z, a) => k.nz(t, z ? .03 : .06, { f: [1200, 7000, 5000][z], q: .5, a: .7 * a }) });
K['virtual pet'] = tune(chip(H.sq, { bend: -.3, max: .12 }), { base: 91, busy: 1, scale: 'major', lv: .8 });
K['circuit board'] = tune(chip(H.sq, { bend: 1.5, max: .07 }), { base: 74, busy: 1, scale: 'chrom', under: (k, t, z, a) => k.nz(t, .025, { f: [600, 3000, 6000][z], q: 3, a: a }) });
K['telegraph key'] = beat((k, t, z, a) => k.clk(t, 1500, .4 * a).osc(t, [.17, .055, .055][z], { f: 640 * k.s, h: H.dull, a: .5, e: [.004, .006] }));
K['geiger counter'] = beat((k, t, z, a) => { for (let i = 0; i < [3, 1, 1][z]; i++) k.clk(t + i * .017, 2300 * k.s * up[z], a, .003); });
K.theremin = tune((k, t, f, a, d) => k.osc(t, d + .06, { f: x => f * (1 - .11 * exp(-x / .055)), h: [1, .18, .06], a: .5 * a, e: [.05, .07], vib: .35, vr: 6, vd: .1 }), { base: 72, legato: 1, slow: 1, scale: 'minor' });
K.synthesizer = tune((k, t, f, a, d) => k.osc(t, d, { f, h: H.horn, h2: H.saw, br: x => exp(-x * 9) * a, a: .4, e: [.003, .04] }).osc(t, d, { f: f * 1.006, h: H.horn, h2: H.saw, br: x => exp(-x * 9) * a, a: .3, e: [.003, .04] }), { base: 64, busy: 1, bass: 1, scale: 'minor' });
const kick = (k, t, a) => k.osc(t, .35, { f: x => 48 * (1 + 3 * exp(-x / .03)), a: 1.2 * a, e: 'p' }), snare = (k, t, a) => k.nz(t, .15, { f: 3500, q: .4, a: .8 * a }).osc(t, .1, { f: 190, h: H.tri, a: .5 * a, e: 'p' }), hat = (k, t, a) => k.nz(t, .035, { f: 9500, type: 'hp', a: .5 * a });
const kit = (k, t, z, a) => [kick, snare, hat][z](k, t, a);
K['drum machine'] = beat(kit); K['midi controller'] = tune((k, t, f, a, d) => k.osc(t, d + .1, { f, h: H.tri, a: .4 * a, e: [.003, .1] }).hit(t, 'tine', f, .3, .5 * a), { base: 69, bass: 1, busy: 1, under: kit });
K['guitar pedal'] = tune(pluck({ b: .8, r: 2.5, p: .15 }), { base: 52, scale: 'blues', chord: 5, fx: k => k.drive(9).filt('lp', 3400).filt('hp', 90) });
// things with a loudspeaker play a small band, heard through a cone of their size
const bandV = (k, t, f, a, d) => k.osc(t, d, { f, h: H.saw, a: .24 * a, e: [.005, .05] });
const cone = (hp, lp, dr = 1) => ({ base: 72, bass: 1, under: kit, busy: 1, fx: k => { k.filt('hp', hp * k.s ** .7).filt('lp', lp); if (dr > 1) k.drive(dr); } });
K.earbuds = tune(bandV, { ...cone(2200, 9000), lv: .6 }); K.headphones = tune(bandV, { ...cone(1000, 7500), lv: .7 }); K['portable speaker'] = tune(bandV, cone(110, 7500, 1.4)); K['small boombox'] = tune(bandV, cone(95, 5200, 2));
K['transistor radio'] = tune(bandV, { ...cone(330, 3400, 1.6), bed: (k, T) => k.nz(0, T, { f: 2300, a: .05, e: [.05, .2] }).nz(0, .45, { f: x => 900 + 5000 * x, q: 2, a: .5, e: [.05, .2] }) });
K['cassette recorder'] = K.walkman = K.dictaphone = tune((k, t, f, a, d) => k.osc(t, d, { f: x => f * (1 + .005 * sin((t + x) * 26)), h: H.saw, a: .35 * a, e: [.012, .05] }), { ...cone(380, 3000, 1.3), bed: (k, T) => k.clk(0, 1200, 1, .012).nz(.05, T, { f: 5200, a: .07, e: [.05, .1] }) });
K['music player'] = tune(bandV, { ...cone(1500, 8000), lv: .7 });
K['vinyl record'] = tune(pluck({ b: .3, r: 1.3 }), { base: 67, bass: 1, scale: 'dorian', bed: (k, T) => { k.nz(0, T, { f: 4200, q: .4, a: .04, e: [.02, .1] }).rain(0, T, 15, (t, v) => k.clk(t, k.rnd(2000, 5500), .4 * v * v, .002)); }, fx: k => k.filt('hp', 200).filt('lp', 3400) });
K.megaphone = tune(sing(900), { base: 60, legato: 1, scale: 'major', fx: k => k.body([[700, 4, 1.2], [1400, 4, 1.2]], .3).filt('hp', 600).filt('lp', 3400).drive(2.5) });
K.microphone = tune((k, t, f, a, d) => k.osc(t, d, { f, h: [1, .15, .1], a: .5, e: (x, d) => min(1, x / .06) * min(1, (d - x) / .05) }), { base: 88, legato: 1, slow: 1, under: (k, t, z, a) => k.thud(t, [90, 150, 130][z], 1.6 * a, .04) });
K['walkie-talkie'] = tune(sing(1300), { base: 55, scale: 'major', bed: (k, T) => { for (const t of [0, T - .35]) k.nz(t, .25, { f: 2200, q: .5, a: .9, e: [.004, .01] }); }, fx: k => k.body([[620, 5, 1.4], [1600, 5, 1.4]], .3).filt('hp', 450).filt('lp', 3200).drive(2) });

// ---- motors sing by changing their speed
put('blender/50/.5, coffee grinder/45/.5, hand mixer/52/.3, power drill/57/.3, small electric motor/62/.2, electric shaver/50/.15, electric toothbrush/60/.1, drone/57/.15, robot toy/64/.15', (b, w) => tune(engine(H.buzz, { wind: w }), { base: b, legato: 1, fx: k => k.filt('lp', 5500) }));
put('hair dryer/60/.7, computer fan/57/.5, desk fan/48/.7, fidget spinner/76/.5, camcorder/72/.15, security camera/67/.12, hard drive/60/.1', (b, w) => tune(engine(H.horn, { wind: w, up: .05 }), { base: b, legato: 1, slow: w > .4 }));
Object.assign(K['robot toy'], { under: (k, t, z, a) => k.knock(t, [480, 700, 600][z] * k.s, .8 * a, .02), busy: 1 });
Object.assign(K['hard drive'], { under: (k, t, z, a) => k.clk(t, [1200, 1800, 1500][z] * k.s, 1.2 * a, .006) });
Object.assign(K['coffee grinder'], { bed: (k, T) => k.rain(0, T, 30, (t, v) => k.nz(t, .018, { f: k.rnd(900, 2800), q: 1.5, a: .5 * v })) });

// ---- squeaks, springs, water, voices
put('rubber duck/79, squeaky toy/89, balloon/76, syringe/84', b => tune(squeak(b === 89 ? H.sq : H.pulse, b === 76 ? .15 : .35), { base: b, scale: 'major' }));
put('marker/98', b => tune(squeak([1, .3, .1], .12), { base: b, busy: 1, lv: .7 }));
put('hinge/69, toy rocking horse/57', b => tune((k, t, f, a, d) => k.osc(t, d * .9, { f: x => f * (1 - .1 * exp(-x / .06)), h: H.buzz, a: .4 * a, e: [.02, .05], am: x => .35 + .65 * sin(x * 260) ** 4 }).nz(t, .03, { f: 1500, a: .2 * a }), { base: b, legato: 1, scale: 'minor', slow: b === 57, fx: fx([[850, 4, 1.2], [1900, 4, .8]], .3) }));
K.spring = tune((k, t, f, a) => k.osc(t, .5, { f: x => f * (1 + .1 * exp(-x * 5) * sin(TAU * 15 * x)), h: H.saw, a: .55 * a, e: 'p' }).hit(t, 'steel', f * 5, .06, .2 * a), { base: 60, scale: 'major' });
K.toaster = tune((k, t, f, a) => k.hit(t, 'bell', f, .35, .8 * a).osc(t, .3, { f: x => f / 4 * (1 + .2 * exp(-x * 8) * sin(TAU * 17 * x)), h: H.horn, a: .4 * a, e: 'p' }), { base: 84, scale: 'major', under: (k, t, z, a) => k.clk(t, [1300, 3000, 2600][z], a, .008) });
K['kitchen scale'] = beat((k, t, z, a) => k.hit(t, 'plate', 540 * up[z] * k.s, .09, a).clk(t, 1300, .5 * a, .01));
put('water faucet/79/.09, coffee pot/67/.12, electric kettle/62/.08, hip flask/72/.07, watering can/84/.05', (b, l) => tune(dropv(l), { base: b, busy: b > 80 }));
Object.assign(K['watering can'], { bed: (k, T) => k.nz(0, T, { f: 4600, q: .5, a: .06, e: [.3, .3] }) }); Object.assign(K['electric kettle'], { bed: (k, T) => k.nz(0, T, { f: 500, a: .2, e: [2, .2], am: k.slow(13, .5) }) });
K['garden sprinkler'] = beat((k, t, z, a) => k.nz(t, [.13, .06, .045][z], { f: 4300 * up[z] * k.s, q: .8, a, e: 'p' }).clk(t, 1700, .5 * a));
K['growling teddy bear'] = tune(sing(700, 27), { base: 43, legato: 1, scale: 'minor', slow: 1, fx: k => k.body([[430 * k.s, 5, 1.8], [980 * k.s, 6, 1.3], [2300, 6, .4]], .1) });
K['gas mask'] = beat((k, t, z, a) => k.nz(t, [.28, .16, .08][z], { f: [600, 1250, 1700][z] * k.s, q: 1.8, a, e: [.03, .06] }).clk(t, 1000, .4 * a, .01));
K.stethoscope = beat((k, t, z, a) => k.osc(t, .2, { f: x => [58, 82, 74][z] * k.s ** .5 * (1 + .6 * exp(-x / .02)), h: H.dull, a, e: 'p' }).nz(t, .05, { f: 200, a: .9 * a }));

// ---- drums and balls
const dr = (k, t, f, a = 1, tau = .16, slap = .4) => k.hit(t, 'skin', f, tau, a * 1.2).osc(t, tau * 3, { f: x => f * (1 + .5 * exp(-x / .012)), a: a * .5, e: 'p' }).nz(t, .02, { f: f * 9, q: .6, a: slap * a });
const drum = (f, tau, slap) => beat((k, t, z, a) => dr(k, t, f[z] * k.s, a, tau[z], slap[z]));
K['bongo drum'] = drum([300, 410, 430], [.08, .06, .03], [.4, .4, 1.5]); K.djembe = drum([78, 330, 260], [.19, .06, .06], [.2, 1.8, .5]); K['hand drum'] = drum([120, 230, 190], [.24, .06, .1], [.25, 1.4, .4]);
K['piccolo snare drum'] = beat((k, t, z, a) => dr(k, t, 290 * k.s * [1, 1.02, 1][z], a, .05, .6).nz(t, [.2, .1, .06][z], { f: 5200, q: .4, a: 1.3 * a }));
K['American football'] = drum([95, 190, 150], [.07, .04, .03], [.8, 1.2, .8]); K.football = drum([105, 200, 160], [.06, .04, .03], [.9, 1.2, .8]); K.volleyball = drum([170, 300, 250], [.05, .03, .03], [1.2, 1.5, 1]); K['tennis ball'] = drum([230, 380, 320], [.03, .02, .02], [.9, 1.2, .8]);
K.basketball = beat((k, t, z, a) => dr(k, t, [82, 160, 130][z] * k.s, a, .07, .7).hit(t, 'cup', 330 * k.s, .045, .4 * a));

// ---- struck and clicking things: three strokes. knock = pitch, length, dull thud; clicks = pitch, length, steel ring
const wood = (f, l, th = 0, o = {}) => beat((k, t, z, a) => { k.knock(t, f * up[z] * k.s, 1.3 * a, l * (z ? .7 : 1)); if (th && z !== 2) k.thud(t, th * up[z] * k.s, .9 * a, l * 1.2); if (o.n) k.nz(t, o.nl || .015, { f: o.n, q: .6, a: a * (o.na || .6) }); if (o.ring) k.hit(t, 'bar', o.ring * up[z] * k.s, .07, .5 * a); }, o);
put('axe/230/.045/95, hatchet/280/.04/110, mallet/250/.045/100, wooden mallet/250/.045/100, baseball/620/.03/170, baseball bat/480/.05/120, dart/330/.03/140, hockey puck/210/.06/85, motorcycle helmet/520/.03/0, clapper/950/.03/0, high heel shoe/900/.018/0, die/1700/.012/0, nutcracker/1000/.018/0, door knocker/170/.06/85, dumbbell/420/.05/62, rubber stamp/260/.04/115, corkscrew/700/.03/150', (f, l, th) => wood(f, l, th, { n: 2600 }));
K.hammer = wood(230, .035, 110, { n: 4000, ring: 1500 }); K.chisel = wood(560, .03, 0, { n: 2100, ring: 2300 });
K['chopping board'] = wood(290, .03, 0, { n: 3500, busy: 1 }); K.book = wood(180, .05, 95, { n: 900, nl: .09, na: 1.6 });
K.guiro = beat((k, t, z, a) => { for (let x = 0; x < [.24, .07, .05][z]; x += .0125) k.hit(t + x, 'wood', 1500 * k.s * (1 + .5 * x) * up[z], .008, .9 * a); });
const click = (f, l, st = 0, o = {}) => beat((k, t, z, a) => { k.clk(t, f * up[z] * k.s, 1.1 * a, l); if (st) k.hit(t, 'steel', st * up[z] * k.s, l * 6, .6 * a); if (o.x) o.x(k, t, z, a); }, o);
put('6 V torch/2100/.006/1500, flashlight/2100/.006/1500, old flashlight/2000/.006/1500, small torch/2400/.006/1700, light switch/1300/.008/0, binoculars/1900/.006/0, old binoculars/1800/.006/0, camera lens/3300/.004/2600, carabiner/3600/.004/2500, capo/1700/.012/2100, cigarette case/2100/.01/1500, clipboard/1500/.014/1300, clothespin/1700/.012/0, computer mouse/2900/.004/0, door handle/1300/.012/800, fishing reel/3100/.004/1700, floppy disk/2100/.008/1100, gate latch/1600/.01/720, handcuffs/3400/.005/2300, lighter/2700/.006/2100, petrol lighter/2500/.007/2000, mousetrap/1500/.012/1500, old multimeter/1500/.012/0, padlock/1500/.012/1300, pen/2700/.005/0, ratchet/2600/.005/1800, signal lamp/1500/.01/1000, webcam/4000/.003/0, pliers/1900/.01/1600, water pump pliers/1700/.01/1400, bolt cutters/1300/.012/640, stapler/1500/.01/1100, old stapler/1300/.01/900', (f, l, st) => click(f, l, st));
const tock = (f, l, kn) => beat((k, t, z, a) => k.clk(t, f * [1, 1.25, 1.12][z] * k.s, a, l).knock(t, kn * [1, 1.25, 1.12][z] * k.s, .7 * a, l * 2.5), { busy: 1 });
put('metronome/2600/.008/950, wall clock/1700/.008/520, round wall clock/1700/.008/520, pocket watch/4600/.003/2300, old pocket watch/4400/.003/2100, wristwatch/6200/.002/3100, wind-up toy/2600/.005/1300, prayer wheel/1900/.01/700, film roll/2600/.006/900, abacus/2800/.005/1500', tock);
const keys = (f, o = {}) => beat((k, t, z, a) => k.nz(t, .03, { f: f * up[z] * k.s, q: 1.8, a: 1.1 * a }).clk(t + .003, 2200 * up[z] * k.s, .45 * a, .005), { busy: 1, ...o });
K.calculator = keys(1000); K['remote control'] = keys(800); K['computer keyboard'] = keys(900); K['old laptop'] = keys(1100); K.gamepad = keys(1200); K['puzzle cube'] = keys(1500); K['hole punch'] = click(1000, .016, 900, { x: (k, t, z, a) => z === 0 && k.thud(t, 130, .8 * a, .04) });
K.camera = K['click:film camera'] = click(2500, .006, 1500, { x: (k, t, z, a) => k.nz(t, [.09, .04, .03][z], { f: 3000, q: 1.2, a: .6 * a }) });
K['motor:film camera'] = tune(engine(H.horn, { wind: .1, am: x => .6 + .4 * sin(TAU * 24 * x) }), { base: 57, legato: 1, under: (k, t, z, a) => k.clk(t, 1900 * up[z] * k.s, a, .006) });
K.cassette = beat((k, t, z, a) => k.knock(t, 1500 * up[z] * k.s, a, .012).clk(t, 3000, .4 * a, .004)); K['tape measure'] = beat((k, t, z, a) => k.nz(t, [.14, .06, .04][z], { f: x => k.s * (2300 + 14000 * x), q: 1.3, a: .8 * a, e: [.01, .01] }).hit(t + [.14, .06, .04][z], 'plate', 900 * up[z] * k.s, .05, a));
K.scissors = beat((k, t, z, a) => k.nz(t, [.13, .07, .05][z], { f: (x, d) => k.s * (3300 + 2600 * x / d), q: 1.6, a: .9 * a, e: [.02, .015] }).hit(t + [.12, .06, .045][z], 'steel', 3400 * up[z] * k.s, .05, .6 * a));
K['hand drill'] = beat((k, t, z, a) => { for (let i = 0; i < [5, 3, 1][z]; i++) k.clk(t + i * .028, 1600 * up[z] * k.s, .9 * a, .005).nz(t + i * .028, .02, { f: 800, a: .4 * a }); });
K['pepper mill'] = beat((k, t, z, a) => { for (let i = 0; i < [8, 4, 2][z]; i++) k.knock(t + k.r() * [.13, .07, .03][z], k.rnd(1100, 2900) * k.s, .8 * a, .006); });
K.cymbal = beat((k, t, z, a) => { const m = Array.from({ length: 24 }, () => [k.rnd(1, 20), .2, k.rnd(.4, 1)]); k.hit(t, m, 340 * k.s, [.5, .12, .05][z], a).nz(t, [.9, .25, .07][z], { f: 7500, q: .5, a: 1.2 * a, e: 'p' }); });
K['pot lid'] = beat((k, t, z, a) => k.hit(t, 'plate', 620 * up[z] * k.s, [.35, .1, .04][z], 1.1 * a).nz(t, .04, { f: 4800, q: .5, a: .4 * a }));
K['jingle bell'] = beat((k, t, z, a) => { for (let i = 0; i < 5; i++) k.hit(t + k.r() * .02, 'plate', k.s * k.rnd(4300, 5600) * [1, 1.2, 1.1][z], .08, .35 * a); }, { busy: 1 });
K.bucket = beat((k, t, z, a) => k.hit(t, 'plate', 260 * k.s * up[z], .16, a).thud(t, 105 * k.s * up[z], z === 2 ? .2 * a : a, .06).nz(t, .02, { f: 2600, a: .6 * a }));
K['tin can'] = K['rusty can'] = beat((k, t, z, a) => k.hit(t, 'plate', 780 * k.s * up[z], .07, a).nz(t, .03, { f: 2400, a: .7 * a }));
K['oil can'] = beat((k, t, z, a) => k.hit(t, 'plate', 480 * up[z] * k.s, .05, a).osc(t, .1, { f: x => 260 * up[z] * k.s * (1 + 2 * x), a: .7 * a, e: 'p' }).clk(t, 1700, .4 * a));
K.chain = beat((k, t, z, a) => { for (let i = 0; i < [6, 3, 2][z]; i++) k.hit(t + k.r() * .05, 'steel', 2100 * k.s * k.rnd(.7, 1.4), .05, .5 * a); k.nz(t, .03, { f: 4500, a: .4 * a }); });

// ---- shaken, brushed, sawn, sprayed: noise with a rhythm. centre Hz, sharpness, lengths, glide, teeth per second
const swish = (f, q, l, gl = 0, teeth = 0, o = {}) => beat((k, t, z, a) => { const d = l * [1, .55, .35][z]; k.nz(t, d, { f: x => f * [1, 1.35, 1.15][z] * k.s * (1 + gl * x / d), q, a: a, e: o.soft ? [d * .35, d * .5] : (x, d) => min(1, x / .006) * exp(-x / d * 3) * min(1, (d - x) / .01), am: teeth ? x => .25 + .75 * max(0, sin(TAU * teeth * x)) : undefined }); if (o.x) o.x(k, t, z, a, d); }, o);
put('hand saw/1100/1/.22/.7/48, hacksaw/3300/2/.17/.3/95, file/2800/2/.2/.4/150, grater/1900/1/.13/.5/42, toothbrush/4600/.9/.1/0/0, zip pouch/1900/2/.2/1/110, pencil/3000/1.4/.12/.4/160, pencil sharpener/2100/1.3/.18/.4/130, hand plane/2700/.8/.24/.6/0, broom/3000/.7/.22/.6/120, dustpan/2300/1.3/.18/.5/110, tape dispenser/2300/1/.2/.6/70', (f, q, l, g, teeth) => swish(f, q, l, g, teeth, { soft: 1 }));
put('maraca/3600/1.6/.09, tube shaker/5600/1.2/.09, salt shaker/6500/1/.07, matchbox/2300/1.5/.07, hourglass/6200/.9/.14, rainstick/3200/1/.2', (f, q, l) => swish(f, q, l, 0, 0, { busy: 1, x: (k, t, z, a, d) => { for (let i = 0; i < 6; i++) k.nz(t + k.r() * d * .7, .005, { f: f * k.s * k.rnd(.8, 1.3), q: 2, a: 1.4 * a }); } }));
put('spray can/5600/.6/.18, lubricant spray/5200/.6/.18, perfume/6500/.8/.16, spray bottle/4400/.7/.14, clothes iron/5000/.5/.22, bunsen burner/3600/1.1/.2, blowtorch/900/.6/.22, brass blowtorch/800/.6/.22, propane torch/1000/.6/.22, bicycle pump/1000/2/.18, tyre pump/800/2/.2, umbrella/900/.7/.16, folding fan/2600/.7/.1, boomerang/620/1.6/.17, yo-yo/1500/3/.18, spinning top/1300/4/.18, deck of cards/3000/1/.09, paper bag/3000/.6/.09', (f, q, l) => swish(f, q, l, [900, 1000, 800, 2600].includes(f) ? 1 : 0, 0, { x: (k, t, z, a) => k.clk(t, 2400 * up[z], (f > 3500 || f === 3000 ? .5 : .25) * a, .005) }));
Object.assign(K['spray can'], { under: (k, t, z, a) => z !== 0 && k.hit(t, 'cup', 1750 * k.s, .035, 1.2 * a) });
put('bottle opener/5200/.8/.16, full can of soda/6000/.6/.2, full soda can/6000/.6/.2', (f, q, l) => swish(f, q, l, 0, 0, { x: (k, t, z, a) => k.hit(t, 'plate', 1500 * up[z] * k.s, .05, .9 * a).clk(t, 3300, .6 * a) }));
K.plunger = tune((k, t, f, a) => k.osc(t, .16, { f: x => f * (.6 + 2.6 * x), h: H.dull, a: .9 * a, e: [.02, .015] }).osc(t + .15, .06, { f: x => f * 1.7 - 2500 * x, a: .6 * a, e: 'p' }), { base: 55, scale: 'major' });
K.rattle = beat((k, t, z, a) => { for (let i = 0; i < [4, 2, 2][z]; i++) k.knock(t + i * .016 * k.rnd(.6, 1.4), 1400 * k.s * up[z] * k.rnd(.92, 1.1), .8 * a, .012); }, { busy: 1 });
K['piggy bank'] = beat((k, t, z, a) => { for (let i = 0; i < [5, 3, 1][z]; i++) k.hit(t + k.r() * .05, 'plate', k.rnd(3300, 5200), .05, .6 * a); k.hit(t, 'cup', 700 * up[z] * k.s, .04, .8 * a); });
K['sungka board'] = beat((k, t, z, a) => k.knock(t, 380 * up[z] * k.s, .8 * a, .03).hit(t, 'cup', 2500 * k.rnd(.9, 1.15), .02, .8 * a));
K.tambourine = beat((k, t, z, a) => { for (let i = 0; i < 6; i++) k.hit(t + .02 * k.r(), 'plate', k.s * k.rnd(5000, 7500), [.08, .06, .04][z], .3 * a); k.nz(t, .1, { f: 8000, q: .7, a: .5 * a }); if (z === 0) k.hit(t, 'skin', 330 * k.s, .07, a); }, { busy: 1 });
const roll = f => beat((k, t, z, a) => k.nz(t, [.2, .1, .07][z], { f: f * up[z] * k.s, q: 1, a, e: [.03, .04] }).knock(t, 340 * up[z] * k.s, .9 * a, .025));
K['roller skate'] = roll(900); K['small skateboard'] = roll(620); K['toy car'] = roll(1500);

// ---------------------------------------------------------------- composer: a small piece of 7 to 8 seconds, its own for every object
const SC = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], phryg: [0, 1, 4, 5, 7, 8, 10], blues: [0, 3, 5, 6, 7, 10], penta: [0, 2, 4, 7, 9], insen: [0, 1, 5, 7, 10], fanfare: [0, 4, 7], chrom: [0, 1, 3, 4, 6, 7, 9, 10] };
const CELL = { 4: { busy: [[0, 1, 2, 3, 4, 6], [0, 2, 3, 4, 6, 7], [0, 1, 3, 4, 5, 6], [0, 2, 4, 5, 6, 7], [0, 1, 2, 4, 5, 6]], mid: [[0, 2, 4, 6], [0, 3, 4, 6], [0, 2, 3, 4, 6], [0, 1, 2, 4, 6], [0, 3, 6, 7], [0, 2, 4, 5, 6]], slow: [[0, 4], [0, 3, 6], [0, 2, 4], [0, 4, 6], [0, 3, 4]] },
  3: { busy: [[0, 1, 2, 3, 4], [0, 2, 3, 4, 5], [0, 1, 2, 4, 5]], mid: [[0, 2, 4], [0, 3, 4], [0, 1, 2, 4], [0, 2, 3, 4]], slow: [[0, 4], [0, 2], [0, 2, 4]] } };
const GROOVE = { 4: [[[0, 6, 8], [4, 12]], [[0, 3, 6, 10], [4, 12]], [[0, 8, 11], [3, 6, 12]], [[0, 3, 8, 11], [6, 14]], [[0, 10], [4, 7, 12]], [[0, 6, 12], [3, 9, 14]]], 3: [[[0], [4, 8]], [[0, 6], [4, 10]], [[0, 7], [4, 8, 10]]] };
const PROG = [[0, 3, 4, 0], [0, 5, 3, 4], [0, 4, 5, 3], [0, 2, 3, 4], [0, 0, 3, 4], [0, 6, 5, 4]];

function compose(k, R) {
  const r = k.r, one = a => a[floor(r() * a.length)], heavy = min(1, max(0, Math.log(k.g / 5) / Math.log(400)));
  const meter = R.waltz || r() < .25 ? 3 : 4, bars = meter === 4 ? 4 : 6, T = 7 + .7 * heavy, bar = T / bars, e8 = bar / meter / 2, e16 = e8 / 2;
  const swing = r() < .3 ? .28 : 0, sw = i => (i % 2 ? swing * e8 : 0), hum = () => (r() - .5) * .008;
  R.bed?.(k, T + .3);
  if (R.drone) for (const [m, a] of [[0, .22], [7, .14]]) k.osc(0, T + .25, { f: k.n((R.dbase || R.base - 24) + m), h: R.drone, a, e: [.15, .3] });
  // beat: groove of low and high strokes, light ones between, a fill in the last bar, one last stroke
  const drums = (v, lv, fill) => {
    const [lo, hi] = one(GROOVE[meter]), n = meter * 4, light = Array.from({ length: n }, () => r() < (R.busy ? .7 : .42 - .2 * heavy)), gh = R.busy ? 1 : 2;
    for (let b = 0; b < bars; b++) for (let i = 0; i < n; i++) {
      const t = b * bar + i * e16 + (i % 2 ? swing * e16 * .6 : 0) + abs(hum()), last = b === bars - 1;
      if (last && i >= n - 4) continue;
      if (fill && last && i >= n / 2) { v(k, t, i % 3 ? 1 : 0, lv * (.6 + .4 * i / n)); continue; }
      if (lo.includes(i)) v(k, t, 0, lv * (i ? .85 : 1)); else if (hi.includes(i)) v(k, t, 1, lv * .85); else if (light[i] && i % gh === 0) v(k, t, 2, lv * (.32 + .2 * r()));
    }
    v(k, T - 4 * e16, 0, lv);
  };
  if (R.beat) { drums(R.beat, 1, true); if (R.under) drums(R.under, .5, false); return T; }
  if (R.under) drums(R.under, .42, false);

  // tune: one motif, moved along the chords, varied in the middle, home at the end
  const sc = SC[R.scale || one(['major', 'major', 'minor', 'dorian', 'penta'])], L = sc.length, seven = L === 7;
  const deg = d => R.base + sc[((d % L) + L) % L] + 12 * floor(d / L), key = floor(r() * 5) - 2, F = d => k.n(deg(d) + key);
  const pace = R.slow || (heavy > .85 && !R.busy) ? 'slow' : R.busy ? 'busy' : 'mid', cells = CELL[meter][pace], A = one(cells), B = one(cells);
  const prog = one(PROG), root = b => { const p = bars === 4 ? prog[b] : prog[[0, 0, 1, 2, 3, 0][b]]; const q = seven ? p : p % L; return q > 3 ? q - L : q; };
  const walk = c => { let p = one([0, 2, 2, 4]); return c.map((x, i) => { if (i) p += x % 2 ? one([1, -1, 1, -1]) : one([2, -2, 1, -1, 0, 2]); p = max(-2, min(6, p)); return p; }); };
  const mA = walk(A), mB = walk(B), v = R.tune;
  const note = (t, d, f, a) => { if (R.roll && d > R.roll * 2.5) k.every(t, d * .92, R.roll, (x, i) => v(k, x, f, a * (i % 2 ? .6 : .75), R.roll)); else v(k, t, f, a, R.legato ? d * .94 : d); };
  for (let b = 0; b < bars; b++) {
    const t0 = b * bar, last = b === bars - 1, isB = b % 2 === 1, c = last ? [0, 2] : isB ? B : A, m = last ? [one([2, 4]), one([1, -1])] : isB ? mB : mA, q = last ? 0 : root(b), n = meter * 2;
    c.forEach((x, i) => { const end = i + 1 < c.length ? c[i + 1] : last ? 4 : n; note(t0 + x * e8 + sw(x) + abs(hum()), (end - x) * e8, F(q + m[i]), (x === 0 ? 1 : x % 2 ? .68 : .82) * (.93 + .1 * r())); });
    if (last) note(t0 + 4 * e8, max(2 * e8, R.legato ? .75 : .5) * (meter === 4 ? 1.6 : 1.2), F(0), 1);
    const low = f => { while (f > 520 && R.base < 84) f /= 2; return f; };
    if (R.bass) { v(k, t0, low(F(q - L)), .62, bar * .45); if (meter === 4 && !last) v(k, t0 + bar / 2, low(F(q - L + (seven ? 4 : 2))), .5, bar * .4); }
    if (R.chord) { const fs = (R.chord === 5 ? [F(q), F(q) * 1.4983] : [q, q + (seven ? 2 : 1), q + (seven ? 4 : 2)].map(F)).map(f => f / 2); for (const x of last ? [4] : meter === 3 ? [2, 4] : R.legato ? [2, 6] : [0, 3, 6]) strumN(k, t0 + x * e8 + sw(x), fs, (k, t, f, a) => v(k, t, f, a, e8 * .9), .3, R.gap ?? .014); }
  }
  return T;
}
const abs = Math.abs;

export const kinds = K;
export const recipe = o => K[`${o.fam}:${o.name}`] || K[o.name] || null;

// o: { id, name, g, fam }, ref = typical weight of its kind
export function render(o, sr = 44100, ref = o.g) {
  const R = recipe(o); if (!R) throw new Error('no sound for ' + o.name);
  const n = Math.ceil(8 * sr), k = new Track(n, sr, rng(o.id + o.name));
  k.s = min(1.9, max(.52, Math.cbrt(ref / o.g))); k.name = o.name; k.g = o.g;
  compose(k, R); R.fx?.(k);
  k.filt('hp', 28);
  const b = k.b;
  for (let i = 0; i < 24; i++) b[i] *= i / 24;
  const z = floor(.45 * sr); for (let i = 0; i < z; i++) b[n - 1 - i] *= (i / z) ** 1.5;
  // same loudness for all: the loudest 60 ms counts, low rumble counts less, and peaks stay below 0.9
  let lp = 0, pk = 0, top = 0, sum = 0; const w = floor(.06 * sr), c = 1 - exp(-TAU * 180 / sr);
  for (let i = 0; i < n; i++) { lp += (b[i] - lp) * c; const y = b[i] - lp * .8; sum += y * y; pk = max(pk, abs(b[i])); if ((i + 1) % w === 0 || i === n - 1) { top = max(top, sum / w); sum = 0; } }
  const g = min(.2 * (R.lv ?? 1) / Math.sqrt(top || 1), 1.6 / (pk || 1)); for (let i = 0; i < n; i++) { const y = b[i] * g; b[i] = abs(y) < .6 ? y : Math.sign(y) * (.6 + .3 * tanh((abs(y) - .6) / .3)); }   // sharp clicks are rounded off, so they are not quieter than the rest
  return { data: b, loop: null };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = ({ data: { o, sr, ref } }) => {
  try { const s = render(o, sr, ref); self.postMessage({ id: o.id, ...s }, [s.data.buffer]); } catch (e) { self.postMessage({ id: o.id, error: String(e) }); }
};
