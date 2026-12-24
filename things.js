// The Weight of Things: every weight on the scales is shown as another object of the world that weighs the same,
// as a white axonometric line drawing. Range 5 g .. 2 kg.
//
// The lines are not stored: each object is a 3D model, rendered to a normal + depth buffer, and a second pass
// draws a line wherever the surface breaks. So models from different sources all get the same pen.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { THINGS } from './things-data.js';

export const RANGE = { min: 4.5, max: 2100 };   // g: outside of it nothing is shown
const SINGLE_OK = 0.07;       // one object is good enough within 7 %, else try two objects together
const SETTLE_MS = 300;        // weight steady this long = final object
const LABEL_MS = 1800;        // time to guess before the name appears

// ---------------------------------------------------------------- own models (Y up)
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mesh = g => new THREE.Mesh(g);
function group(...parts) { const g = new THREE.Group(); g.add(...parts); return g; }
function at(o, x, y, z, rx = 0, ry = 0, rz = 0) { o.position.set(x, y, z); o.rotation.set(rx, ry, rz); return o; }
const extrude = (shape, depth) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 48 });
function poly(pts) { const s = new THREE.Shape(); pts.forEach(([x, y], i) => i ? s.lineTo(x, y) : s.moveTo(x, y)); s.closePath(); return s; }
function ringShape(r1, r0) {
  const s = new THREE.Shape(); s.absarc(0, 0, r1, 0, Math.PI * 2);
  const h = new THREE.Path(); h.absarc(0, 0, r0, 0, Math.PI * 2, true); s.holes.push(h); return s;
}
// sphere of radius 1 with relief: rad(dir) = radius; normals from the relief itself, so there is no seam
function reliefSphere(rad, seg = 260) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7)), p = g.attributes.position, n = g.attributes.normal;
  const d = V(), a = V(), b = V(), pa = V(), pb = V(), pc = V(), e = 0.006;
  for (let i = 0; i < p.count; i++) {
    d.fromBufferAttribute(p, i).normalize();
    a.set(0, 1, 0); if (Math.abs(d.y) > 0.9) a.set(1, 0, 0);
    a.cross(d).normalize(); b.crossVectors(d, a);
    pc.copy(d).multiplyScalar(rad(d));
    pa.copy(d).addScaledVector(a, e).normalize(); pa.multiplyScalar(rad(pa)).sub(pc);
    pb.copy(d).addScaledVector(b, e).normalize(); pb.multiplyScalar(rad(pb)).sub(pc);
    p.setXYZ(i, pc.x, pc.y, pc.z);
    pa.cross(pb).normalize(); n.setXYZ(i, pa.x, pa.y, pa.z);
  }
  return mesh(g);
}
const groove = (dist, w, depth) => { const t = Math.abs(dist) / w; return t < 1 ? depth * (1 - t * t) : 0; };

// the seam of a tennis ball / baseball: one closed curve in two halves
function seam(A, n) {
  const c = [];
  for (const s of [0, Math.PI]) for (let i = 0; i < n; i++) {
    const t = i / n * Math.PI * 2, a = Math.PI / 2 - (Math.PI / 2 - A) * Math.cos(t), b = t / 2 + A * Math.sin(2 * t) + s;
    c.push(V(Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)));
  }
  return c;
}
const seamTube = (c, r) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(c, true), 800, r, 10, true));

const OWN = {
  die() {
    const g = group(mesh(new THREE.BoxGeometry(2, 2, 2)));
    const P = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]] };
    const pip = () => mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 40));
    for (const [x, y] of P[1]) g.add(at(pip(), x * .55, 1.01, y * .55));
    for (const [x, y] of P[2]) g.add(at(pip(), x * .5, y * .5, 1.01, Math.PI / 2));
    for (const [x, y] of P[3]) g.add(at(pip(), 1.01, y * .5, x * .5, 0, 0, Math.PI / 2));
    return g;
  },
  euro() {
    const g = group(
      mesh(extrude(ringShape(1, 0.94), 0.2)), at(mesh(extrude(ringShape(0.94, 0.66), 0.14)), 0, 0, 0.02),
      at(mesh(extrude(ringShape(0.66, 0.001), 0.18)), 0, 0, 0));
    g.add(at(mesh(extrude(poly([[-.02, -.46], [.18, -.46], [.18, .46], [.02, .46], [-.24, .24], [-.24, .06], [-.02, .22]]), 0.06)), 0, 0, 0.18));
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, s = [];
      for (let k = 0; k < 10; k++) { const r = k % 2 ? 0.035 : 0.085, b = Math.PI / 2 + k * Math.PI / 5; s.push([r * Math.cos(b), r * Math.sin(b)]); }
      g.add(at(mesh(extrude(poly(s), 0.05)), 0.8 * Math.cos(a), 0.8 * Math.sin(a), 0.16));
    }
    return g;
  },
  key() {
    const bow = new THREE.Shape(); bow.absarc(0, 0, 1, 0, Math.PI * 2);
    const hole = new THREE.Path(); hole.absarc(-0.45, 0, 0.27, 0, Math.PI * 2, true); bow.holes.push(hole);
    const blade = poly([[.9, .36], [4, .36], [4.35, .08], [4.05, -.2], [3.8, -.06], [3.5, -.34], [3.2, -.08], [2.95, -.3], [2.65, -.02], [2.35, -.34], [2.05, -.1], [1.75, -.36], [.9, -.36]]);
    return group(at(mesh(extrude(bow, 0.26)), 0, 0, -0.03), mesh(extrude(blade, 0.2)),
      at(mesh(extrude(poly([[1.1, .1], [4, .1], [4, .2], [1.1, .2]]), 0.05)), 0, 0, 0.18));
  },
  cd() {
    return group(mesh(extrude(ringShape(1, 0.125), 0.02)), at(mesh(extrude(ringShape(0.965, 0.385), 0.012)), 0, 0, 0.02),
      at(mesh(extrude(ringShape(0.29, 0.27), 0.03)), 0, 0, 0.02));
  },
  battery() {
    const L = [[0, 0], [.62, 0], [.7, .06], [.7, 4.75], [.62, 4.85], [.3, 4.85], [.3, 5.05], [.26, 5.1], [0, 5.1]];
    const c = new THREE.LatheGeometry(L.map(([x, y]) => new THREE.Vector2(x, y)), 96);
    const band = mesh(new THREE.CylinderGeometry(0.73, 0.73, 1.3, 96)); band.position.y = 4;
    const g = group(mesh(c), band);
    g.add(at(mesh(new THREE.BoxGeometry(.42, .1, .06)), 0, 3.95, .74), at(mesh(new THREE.BoxGeometry(.1, .42, .06)), 0, 3.95, .74));
    return g;
  },
  golf() {
    const N = 300, c = [];
    for (let i = 0; i < N; i++) { const y = 1 - 2 * (i + .5) / N, r = Math.sqrt(1 - y * y), a = i * 2.399963; c.push([r * Math.cos(a), y, r * Math.sin(a)]); }
    return reliefSphere(d => {
      let m = -1; for (const q of c) { const k = q[0] * d.x + q[1] * d.y + q[2] * d.z; if (k > m) m = k; }
      return 1 - groove(Math.acos(Math.min(1, m)), 0.088, 0.03);
    }, 420);
  },
  banana() {
    // a five-sided tube along an arc, thin at both ends
    const S = 90, R = 5, pos = [], idx = [], rad = u => u < .1 ? .13 + .02 * u : u > .97 ? .12 : .15 + .42 * Math.pow(Math.sin(Math.PI * Math.min(1, (u - .1) / .88)), .55);
    for (let i = 0; i <= S; i++) {
      const u = i / S, a = -.95 + 1.9 * u, q = 2.6, c = V(q * Math.sin(a), q * (1 - Math.cos(a)), 0), n = V(-Math.sin(a), Math.cos(a), 0);
      for (let k = 0; k < R; k++) {
        const b = k / R * Math.PI * 2 + .3, m = rad(u);
        pos.push(c.x + n.x * m * Math.cos(b), c.y + n.y * m * Math.cos(b), m * Math.sin(b));
        if (i < S) { const x = i * R + k, y = i * R + (k + 1) % R; idx.push(x, x + R, y, y, x + R, y + R); }
      }
    }
    for (const e of [0, S * R]) for (let k = 1; k < R - 1; k++) idx.push(e, e + k, e + k + 1);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return mesh(toCreasedNormals(g, .5));
  },
  clock() {
    const g = group(mesh(extrude(ringShape(1, .9), .22)), mesh(extrude(ringShape(.9, .001), .1)));
    const bar = (a, r0, r1, w) => at(mesh(extrude(poly([[-w, r0], [w, r0], [w, r1], [-w, r1]]), .05)), 0, 0, .1, 0, 0, -a);
    for (let i = 0; i < 12; i++) g.add(bar(i * Math.PI / 6, i % 3 ? .74 : .66, .83, i % 3 ? .012 : .026));
    g.add(bar((10 + 9 / 60) * Math.PI / 6, -.1, .46, .03), bar(9 * Math.PI / 30, -.1, .66, .02), at(mesh(extrude(ringShape(.055, .001), .08)), 0, 0, .1));
    return g;
  },
  baseball() {
    const c = seam(.44, 432), g = group(mesh(new THREE.SphereGeometry(1, 128, 96)), seamTube(c, .009));
    for (let i = 0; i < c.length; i += 9) {   // V stitches across the seam
      const p = c[i], t = c[(i + 1) % c.length].clone().sub(p).normalize(), side = V().crossVectors(p, t);
      for (const s of [-1, 1]) {
        const b = p.clone().addScaledVector(side, s * .12).addScaledVector(t, .06).normalize();
        const m = mesh(new THREE.CylinderGeometry(.009, .009, p.distanceTo(b), 6));
        m.position.copy(p).add(b).normalize().multiplyScalar(1.003);
        m.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(p).normalize()); g.add(m);
      }
    }
    return g;
  },
  tennis() { return group(mesh(new THREE.SphereGeometry(1, 128, 96)), seamTube(seam(.44, 200), .032)); },
  pocketwatch() {
    const g = OWN.clock();
    g.add(at(mesh(new THREE.CylinderGeometry(.09, .09, .16, 32)), 0, 1.06, .11), at(mesh(new THREE.CylinderGeometry(.14, .14, .16, 24)), 0, 1.2, .11),
      at(mesh(new THREE.TorusGeometry(.24, .03, 16, 64)), 0, 1.36, .11));
    return g;
  },
  pencil() {
    const flat = g => mesh(toCreasedNormals(g, .5));   // six sides
    return group(flat(new THREE.CylinderGeometry(.34, .34, 7, 6)), at(mesh(new THREE.CylinderGeometry(.1, .34, 1, 48)), 0, 4, 0),
      at(mesh(new THREE.CylinderGeometry(.005, .085, .28, 24)), 0, 4.64, 0), at(mesh(new THREE.CylinderGeometry(.36, .36, .7, 48)), 0, -3.8, 0),
      at(mesh(new THREE.CylinderGeometry(.31, .31, .6, 48)), 0, -4.4, 0));
  },
  pawn() {
    const L = [[0, 0], [.95, 0], [.95, .22], [.8, .34], [.8, .46], [.62, .56], [.4, .95], [.29, 1.6], [.27, 1.85], [.52, 1.92], [.52, 2.02], [.27, 2.1]];
    return group(mesh(new THREE.LatheGeometry(L.map(([x, y]) => new THREE.Vector2(x, y)), 96)), at(mesh(new THREE.SphereGeometry(.47, 64, 48)), 0, 2.45, 0));
  },
  eight() {
    const f = V(0, 0, 1);
    const circ = (d, x, y, r) => Math.hypot(d.x - x, d.y - y) - r;
    return reliefSphere(d => {
      if (d.z < 0) return 1;
      return 1 - Math.max(groove(Math.acos(Math.min(1, d.dot(f))) - 0.56, 0.035, 0.02),
        groove(circ(d, 0, .14, .115), .03, .018), groove(circ(d, 0, -.13, .145), .03, .018));
    }, 420);
  },
  can() {
    const L = [[0, .12], [.72, .12], [.8, 0], [.86, .02], [1, .32], [1, 3.35], [.8, 3.78], [.84, 3.82], [.84, 3.9], [.79, 3.9], [.77, 3.74], [0, 3.74]];
    const g = group(mesh(new THREE.LatheGeometry(L.map(([x, y]) => new THREE.Vector2(x, y)), 120)));
    const tab = new THREE.Shape(); tab.absellipse(0, 0, .19, .32, 0, Math.PI * 2);
    const h = new THREE.Path(); h.absellipse(0, -.13, .1, .1, 0, Math.PI * 2, true); tab.holes.push(h);
    g.add(at(mesh(extrude(tab, .05)), 0, 3.8, -.12, -Math.PI / 2));
    const mouth = new THREE.Shape(); mouth.absellipse(0, 0, .25, .2, 0, Math.PI * 2);
    g.add(at(mesh(extrude(mouth, .03)), 0, 3.735, .38, -Math.PI / 2));
    return g;
  },
};

// ---------------------------------------------------------------- library models: Poly Haven (CC0), geometry only
const PH = 'https://dl.polyhaven.org/file/ph-assets/Models/gltf';
async function loadPolyHaven(id) {
  const r = await fetch(`${PH}/1k/${id}/${id}_1k.gltf`);
  if (!r.ok) throw new Error(id + ' ' + r.status);
  const j = await r.json();
  for (const b of j.buffers) b.uri = `${PH}/4k/${id}/${b.uri}`;   // the geometry is the same file for every texture size
  delete j.images; delete j.textures; delete j.samplers; delete j.materials;
  for (const m of j.meshes) for (const p of m.primitives) delete p.material;
  return (await new GLTFLoader().parseAsync(JSON.stringify(j), '')).scene;
}

// ---------------------------------------------------------------- which object weighs this much
// err = relative difference. One object if it is close enough, else two objects that add up better.
export function pick(g, list, allowPairs = true) {
  if (!list.length || g < RANGE.min || g > RANGE.max) return null;
  let best = null;
  for (const a of list) { const err = Math.abs(g - a.g) / g; if (!best || err < best.err) best = { items: [a], err }; }
  if (!allowPairs || best.err <= SINGLE_OK) return best;
  let pair = null;
  for (let i = 0; i < list.length; i++) for (let k = i; k < list.length; k++) {
    const a = list[i], b = list[k];
    if (Math.min(a.g, b.g) < 0.08 * Math.max(a.g, b.g)) continue;   // no gnome with a coin
    const err = Math.abs(g - a.g - b.g) / g;
    if (!pair || err < pair.err) pair = { items: a.g >= b.g ? [a, b] : [b, a], err };
  }
  return pair && pair.err < best.err - 0.02 ? pair : best;
}
const keyOf = p => p ? p.items.map(i => i.name).join('+') : '';

// ---------------------------------------------------------------- the mode
export class WeightOfThings {
  constructor(renderer, labelEl) {
    this.renderer = renderer; this.label = labelEl; this.on = false;
    this.loaded = []; this.failed = []; this.total = THINGS.length;
    this.cur = null; this.ref = 0; this.movedAt = 0; this.swapAt = -1e9; this.settledAt = 0; this.reveal = 1; this.last = 0;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
    this.cam.position.set(1, 1, 1).multiplyScalar(10 / Math.sqrt(3)); this.cam.lookAt(0, 0, 0); this.cam.updateMatrixWorld();   // true isometric
    this.right = V(1, 0, -1).normalize();
    this.surface = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vN; varying float vZ; void main(){ vN = normalMatrix * normal; vec4 p = modelViewMatrix * vec4(position,1.); vZ = -p.z; gl_Position = projectionMatrix * p; }',
      uniforms: { fine: { value: 1 } },
      fragmentShader: 'uniform float fine; varying vec3 vN; varying float vZ; void main(){ vec3 n = normalize(vN) * fine; gl_FragColor = vec4(gl_FrontFacing ? n : -n, vZ); }',
    });
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.lines = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { t: { value: this.rt.texture }, px: { value: new THREE.Vector2() }, pen: { value: 1 }, reveal: { value: 1 } },
      vertexShader: 'varying vec2 uv_; void main(){ uv_ = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `
        uniform sampler2D t; uniform vec2 px; uniform float pen, reveal; varying vec2 uv_;
        float edge(vec2 u) {
          vec2 a = px * pen * .5, b = vec2(a.x, -a.y);
          vec4 c = texture2D(t, u), p = texture2D(t, u + a), q = texture2D(t, u - a), r = texture2D(t, u + b), s = texture2D(t, u - b);
          float n = step(.001, p.a) + step(.001, q.a) + step(.001, r.a) + step(.001, s.a);
          if (n < .5) return 0.;
          if (n < 3.5) return 1.;                                                       // outline
          float dn = length(vec2(length(p.xyz - q.xyz), length(r.xyz - s.xyz)));        // the surface breaks
          float dz = max(abs(p.a + q.a - 2. * c.a), abs(r.a + s.a - 2. * c.a));         // one part in front of another
          return max(smoothstep(.38, .75, dn), smoothstep(.018, .04, dz));
        }
        void main() {
          float e = 0.;
          for (int i = 0; i < 4; i++) e += edge(uv_ + px * (vec2(mod(float(i), 2.), floor(float(i) / 2.)) - .5) * .7);
          float w = (uv_.x + 1. - uv_.y) * .5;   // drawn from the top left
          gl_FragColor = vec4(vec3(e * .25 * smoothstep(w - .06, w, reveal * 1.1)), 1.);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.lines); this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene(); this.quadScene.add(this.quad);
  }

  toggle(on = !this.on) {
    this.on = on; this.setLabel('');
    this.cur = null; this.show(null);
    if (on && !this.loading) this.loading = this.loadAll();
  }

  async loadAll() {
    const queue = THINGS.slice().sort((a, b) => !!a.ph - !!b.ph);   // own models first: they need no network
    const work = async () => {
      for (let t; (t = queue.shift());) {
        try { this.add(t, t.ph ? await loadPolyHaven(t.ph) : OWN[t.own]()); }
        catch (e) { this.failed.push(t.name); console.warn('The Weight of Things: no model for', t.name, e); }
        await new Promise(r => setTimeout(r));
      }
    };
    await Promise.all([work(), work(), work(), work()]);
  }

  // turn to its best side, then center and scale the drawing to a circle of radius 1 on the screen
  add(t, obj) {
    const hide = [], surface = this.surface.clone();
    surface.uniforms.fine.value = t.fine || 1;   // > 1: shallow relief (seams) gets lines too
    obj.traverse(o => { if (t.hide && t.hide.test(o.name)) hide.push(o); });
    hide.forEach(o => o.removeFromParent());
    const [rx, ry, rz] = (t.rot || [0, 0, 0]).map(THREE.MathUtils.degToRad);
    const turn = new THREE.Group(); turn.rotation.set(rx, ry, rz, 'YXZ'); turn.add(obj);
    turn.updateMatrixWorld(true);
    const min = V(1e9, 1e9, 1e9), max = V(-1e9, -1e9, -1e9), p = V(), view = this.cam.matrixWorldInverse;
    obj.traverse(o => {
      if (!o.isMesh) return;
      o.material = surface; o.frustumCulled = false;
      const a = o.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) { p.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld).applyMatrix4(view); min.min(p); max.max(p); }
    });
    const s = 2 / Math.hypot(max.x - min.x, max.y - min.y) * 1.15;
    const c = min.clone().add(max).multiplyScalar(.5).applyMatrix4(this.cam.matrixWorld);
    const fit = new THREE.Group(); fit.scale.setScalar(s); fit.position.copy(c).multiplyScalar(-s); fit.add(turn);
    this.loaded.push({ ...t, fit });
  }

  show(p) {
    this.scene.clear();
    if (!p) return;
    p.items.forEach((it, i) => {
      const h = new THREE.Group(); h.add(i && it === p.items[0] ? it.fit.clone() : it.fit);
      if (p.items.length === 2) h.position.copy(this.right).multiplyScalar(i ? 1.1 : -1.1);
      this.scene.add(h);
    });
  }

  setLabel(html) { if (html !== this.labelText) { this.labelText = html; if (html) this.label.innerHTML = html; this.label.style.opacity = html ? 1 : 0; } }

  // g = weight on the scales now, in grams
  update(now, g) {
    const dt = Math.min(.05, (now - this.last) / 1000); this.last = now;
    if (Math.abs(g - this.ref) > Math.max(.4, this.ref * .012)) { this.ref = g; this.movedAt = now; this.setLabel(''); }
    const steady = now - this.movedAt > SETTLE_MS;
    if (steady || now - this.swapAt > 110) {
      let p = pick(g, this.loaded, steady);
      // at the border of two objects keep the one on the screen
      if (p && this.cur && steady && this.cur.steady) {
        const sum = this.cur.items.reduce((a, i) => a + i.g, 0);
        if (Math.abs(g - sum) / g <= p.err + .015) p = this.cur;
      }
      if (keyOf(p) !== keyOf(this.cur)) {
        this.show(p); this.swapAt = now; this.setLabel('');
        this.reveal = steady || !this.cur ? 0 : 1;   // flips through while the weight moves, is drawn when it is steady
      }
      if (p) { if (steady && !p.steady) { p.steady = true; } }
      this.cur = p;
    }
    this.reveal = Math.min(1, this.reveal + dt / .7);
    if (g > RANGE.max) this.setLabel('<small>more than 2 kg</small>');
    else if (this.cur && steady && now - Math.max(this.movedAt, this.swapAt) > LABEL_MS)
      this.setLabel(this.cur.items.map(i => `${i.name} <small>${i.std ? '' : '≈ '}${i.g} g</small>`).join(' + '));
    this.draw();
  }

  draw() {
    const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
    const dpr = r.getPixelRatio(), ss = dpr >= 2 ? 1 : 2, w = size.x * ss, h = size.y * ss;
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    const aspect = w / h, needW = this.cur && this.cur.items.length === 2 ? 4.7 : 2.9, H = Math.max(3.1, needW / aspect);
    this.cam.top = H / 2; this.cam.bottom = -H / 2; this.cam.left = -H * aspect / 2; this.cam.right = H * aspect / 2;
    this.cam.updateProjectionMatrix();
    this.lines.uniforms.px.value.set(1 / w, 1 / h);
    this.lines.uniforms.pen.value = Math.max(1, 1.5 * dpr * ss);
    this.lines.uniforms.reveal.value = this.reveal;
    r.setRenderTarget(this.rt); r.setClearColor(0, 0); r.clear(); r.render(this.scene, this.cam);
    r.setRenderTarget(null); r.setClearColor(0, 1); r.render(this.quadScene, this.cam);
  }
}
