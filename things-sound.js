// Plays the sounds of "The Weight of Things". They are computed in a worker (things-synth.js) when an object is on the scales.
const KEEP = 40;   // finished sounds kept in memory

export class ThingSound {
  constructor() { this.ac = null; this.cache = new Map(); this.wait = new Map(); this.now = null; this.errors = []; }

  init(ac) {
    if (this.ac) return;
    this.ac = ac;
    this.bus = ac.createGain();
    const wet = ac.createGain(), room = ac.createConvolver(), comp = ac.createDynamicsCompressor();
    comp.threshold.value = -8; comp.ratio.value = 4; comp.attack.value = .003; comp.release.value = .2;
    const n = Math.floor(ac.sampleRate * 1.1), b = ac.createBuffer(2, n, ac.sampleRate);   // a small room
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / n * 7); }
    room.buffer = b; wet.gain.value = .16;
    this.bus.connect(comp); this.bus.connect(room).connect(wet).connect(comp); comp.connect(ac.destination);
    this.worker = new Worker(new URL('./things-synth.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => this.arrived(data);
    this.worker.onerror = e => { this.errors.push(e.message || 'worker'); console.warn('The Weight of Things: no sound', e.message); };
  }

  arrived({ id, data, loop, error }) {
    const done = this.wait.get(id); this.wait.delete(id);
    if (error) { this.errors.push(`${id} ${error}`); console.warn('The Weight of Things: no sound for', id, error); done?.(null); return; }
    const buf = this.ac.createBuffer(1, data.length, this.ac.sampleRate); buf.copyToChannel(data, 0);
    const s = { buf, loop }; this.cache.set(id, s);
    if (this.cache.size > KEEP) this.cache.delete(this.cache.keys().next().value);
    done?.(s);
  }

  // o is on the scales: it plays its piece once. Calling it again for the same object changes nothing.
  play(o, ref) {
    if (!this.ac || this.now?.o === o) return;
    this.stop();
    const me = this.now = { o }, start = s => {
      if (!s || this.now !== me) return;   // taken off in the meantime
      const src = this.ac.createBufferSource(), v = this.ac.createGain(); src.buffer = s.buf;
      if (s.loop) { src.loop = true; [src.loopStart, src.loopEnd] = s.loop; }
      src.connect(v).connect(this.bus); src.start(); me.src = src; me.v = v;
      src.onended = () => v.disconnect();
    };
    const s = this.cache.get(o.id);
    if (s) start(s);
    else if (this.wait.has(o.id)) this.wait.set(o.id, start);
    else { this.wait.set(o.id, start); this.worker.postMessage({ o: { id: o.id, name: o.name, g: o.g, fam: o.fam }, sr: this.ac.sampleRate, ref }); }
  }

  stop(tau = .12) {
    const n = this.now; this.now = null;
    if (!n?.src) return;
    const t = this.ac.currentTime; n.v.gain.setTargetAtTime(0, t, tau); try { n.src.stop(t + tau * 8); } catch {}
  }
}
