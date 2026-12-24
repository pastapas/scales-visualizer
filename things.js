// The Weight of Things: every weight on the scales is shown as another object of the world that weighs the same,
// as a white axonometric line drawing, and heard. Range 5 g .. 2 kg. The sounds are synthesized, see things-synth.js.
//
// things/things.json   the list: id, name, g (grams), std (weight fixed by a rule), fam + snd (the sound it makes)
// things/<id>.webp     its drawing, white lines on black
// things2/             the same for part 2: things that make no sound, exactly one for every gram from 5 to 2000
import * as THREE from 'three';
import { ThingSound } from './things-sound.js';

export const RANGE = { min: 4.5, max: 2100 };   // g: outside of it nothing is shown
const SAME = 0.01;            // objects within 1 % of the weight are equally good: they take turns
const SETTLE_MS = 300;        // weight steady this long = final object
const LABEL_MS = 1800;        // time to guess before the name appears
const FLIP_MS = 110;          // while the weight moves a new object at most this often
const TEXTURES = 48;          // decoded drawings kept at hand

// Which object weighs this much. list is sorted by weight; ready(o) = its drawing has arrived;
// turn = how many times a weight was put on: the same weight then brings the next of the equally good objects.
export function pick(g, list, ready = () => true, turn = 0) {
  if (!list.length || g < RANGE.min || g > RANGE.max) return null;
  let a = 0, b = list.length;
  while (a < b) { const m = (a + b) >> 1; if (list[m].g < g) a = m + 1; else b = m; }
  const near = [];
  for (let l = a - 1, r = a; l >= 0 || r < list.length;) {
    const left = r >= list.length || (l >= 0 && g - list[l].g <= list[r].g - g), o = list[left ? l-- : r++];
    if (near.length && Math.abs(o.g - g) > SAME * g) break;
    if (ready(o)) near.push(o);
    if (near.length >= 12) break;
  }
  return near.length ? near[turn % near.length] : null;
}

// Part 2: every gram has an object of its own, so the same gram is always the same object and another gram always another one.
// While the drawings are still loading, the nearest one that has arrived.
export function pickGram(g, list, ready = () => true) {
  if (!list.length || g < RANGE.min || g >= list[list.length - 1].g + .5) return null;
  const i = Math.max(0, Math.min(list.length - 1, Math.round(g) - list[0].g));
  for (let d = 0; d < list.length; d++) for (const j of [i - d, i + d]) if (list[j] && ready(list[j])) return list[j];
  return null;
}

const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export class WeightOfThings {
  constructor(renderer, labelEl, { dir = 'things', silent = false, everyGram = false } = {}) {
    this.dir = dir; this.everyGram = everyGram;
    this.renderer = renderer; this.label = labelEl; this.on = false; this.sound = silent ? null : new ThingSound(); this.ref_g = {};
    this.list = []; this.blobs = new Map(); this.textures = new Map(); this.failed = [];
    this.cur = null; this.shown = null; this.turn = 0; this.empty = true;
    this.ref = 0; this.movedAt = 0; this.swapAt = -1e9; this.reveal = 1; this.drawnFrom = 0;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    this.mat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, uniforms: { t: { value: null }, reveal: { value: 1 } },
      vertexShader: 'varying vec2 uv_; void main(){ uv_ = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform sampler2D t; uniform float reveal; varying vec2 uv_;
        void main() {
          float w = (uv_.x + 1. - uv_.y) * .5;   // drawn from the top left
          gl_FragColor = vec4(vec3(texture2D(t, uv_).r * smoothstep(w - .06, w, reveal * 1.1)), 1.);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat); this.quad.position.z = -1; this.quad.visible = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
  }
  get total() { return this.list.length; }
  get loaded() { return this.blobs; }

  toggle(on = !this.on) {
    this.on = on; this.sound?.stop(); this.settled = null; this.setLabel(''); this.cur = this.shown = null; this.quad.visible = false; this.empty = true;
    if (on && !this.loading) this.loading = this.loadAll();
  }

  // All drawings come in the background, a coarse choice over the whole range first, so the mode works at once.
  async loadAll() {
    try {
      const r = await fetch(`${this.dir}/things.json`); if (!r.ok) throw new Error(r.status);
      this.list = (await r.json()).sort((a, b) => a.g - b.g);
      const by = {}; for (const o of this.list) (by[o.fam + o.name] ??= []).push(Math.log(o.g));
      for (const k in by) this.ref_g[k] = Math.exp(by[k].reduce((a, b) => a + b) / by[k].length);   // typical weight of a kind: its normal pitch
    } catch (e) { console.warn('The Weight of Things: no list', e); this.loading = null; return; }
    const queue = [], seen = new Set();
    for (let step = 64; step >= 1; step /= 2) for (let i = 0; i < this.list.length; i += step) if (!seen.has(i)) { seen.add(i); queue.push(this.list[i]); }
    const get = async o => { const r = await fetch(`${this.dir}/${o.id}.webp`); if (!r.ok) throw new Error(r.status); this.blobs.set(o.id, await r.blob()); };
    const work = async () => { for (let o; (o = queue.shift());) { try { await get(o); } catch { try { await get(o); } catch { this.failed.push(o.id); } } } };
    await Promise.all(Array.from({ length: 6 }, work));
    if (this.failed.length) console.warn('The Weight of Things: no drawing for', this.failed);
  }

  texture(o) {
    let t = this.textures.get(o.id);
    if (t) { this.textures.delete(o.id); this.textures.set(o.id, t); return t; }   // most recent last
    t = createImageBitmap(this.blobs.get(o.id), { imageOrientation: 'flipY' }).then(b => {
      const x = new THREE.Texture(b); x.flipY = false; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter;
      x.anisotropy = 4; x.needsUpdate = true; return x;
    });
    this.textures.set(o.id, t);
    if (this.textures.size > TEXTURES) { const [k, old] = this.textures.entries().next().value; this.textures.delete(k); old.then(x => { if (this.mat.uniforms.t.value !== x) { x.image.close(); x.dispose(); } }); }
    return t;
  }

  show(o, reveal) {
    this.cur = o; this.setLabel('');
    if (!o) { this.quad.visible = false; this.shown = null; return; }
    this.texture(o).then(t => {
      if (this.cur !== o) return;   // the weight has moved on
      this.mat.uniforms.t.value = t; this.quad.visible = true; this.shown = o; this.drawnFrom = performance.now() - (reveal ? 700 : 0);
    }).catch(() => { this.blobs.delete(o.id); this.textures.delete(o.id); if (this.cur === o) this.cur = null; });
  }

  setLabel(html) { if (html !== this.labelText) { this.labelText = html; if (html) this.label.innerHTML = html; this.label.style.opacity = html ? 1 : 0; } }

  // g = weight on the scales now, in grams
  update(now, g) {
    if (Math.abs(g - this.ref) > (this.everyGram ? .6 : Math.max(.4, this.ref * .012))) { this.ref = g; this.movedAt = now; this.setLabel(''); }
    if (g < RANGE.min) { if (!this.empty) { this.empty = true; this.turn++; } } else this.empty = false;
    const steady = now - this.movedAt > SETTLE_MS;
    if (steady || now - this.swapAt > FLIP_MS) {
      const ready = x => this.blobs.has(x.id);
      let o = this.everyGram ? pickGram(g, this.list, ready) : pick(g, this.list, ready, this.turn);
      // steady: keep the object on the screen while it is still as good as the best one
      if (o && this.cur && steady && this.settled === this.cur && (this.everyGram ? Math.abs(this.cur.g - g) < .8 : Math.abs(this.cur.g - g) / g <= Math.abs(o.g - g) / g + SAME * 1.5)) o = this.cur;
      if (o !== this.cur) { this.swapAt = now; this.show(o, steady || !this.cur ? 0 : 1); }   // flips while the weight moves, is drawn when it is steady
      if (steady) this.settled = o;
    }
    // it sounds when the weight is steady; while the weight moves on to other objects it is quiet
    if (this.sound) {
      if (steady && this.shown && this.shown === this.cur) this.sound.play(this.cur, this.ref_g[this.cur.fam + this.cur.name]);
      else if (this.sound.now && this.sound.now.o !== this.cur) this.sound.stop();
    }
    this.reveal = Math.max(0, Math.min(1, (now - this.drawnFrom) / 700));
    if (g > (this.everyGram ? 2000.5 : RANGE.max)) this.setLabel('<small>more than 2 kg</small>');
    else if (this.shown && this.shown === this.cur && steady && now - Math.max(this.movedAt, this.swapAt) > LABEL_MS)
      this.setLabel(`${esc(this.shown.name)} <small>${this.shown.std ? '' : '≈ '}${this.shown.g} g${this.everyGram ? `<br>object ${this.list.indexOf(this.shown) + 1} of ${this.total}` : ''}</small>`);
    this.draw();
  }

  draw() {
    const r = this.renderer, size = r.getSize(new THREE.Vector2()), aspect = size.x / size.y, H = Math.max(1.42, 1.1 / aspect);
    this.cam.top = H; this.cam.bottom = -H; this.cam.left = -H * aspect; this.cam.right = H * aspect; this.cam.updateProjectionMatrix();
    this.mat.uniforms.reveal.value = this.reveal;
    r.setRenderTarget(null); r.setClearColor(0, 1); r.render(this.scene, this.cam);
  }
}
