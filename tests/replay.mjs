// Runs the real script from index.html in Node, with no browser: three.js and the page are empty stand-ins
// and time is simulated, so a two minute recording replays in a moment and always gives the same result.
import fs from 'node:fs';
import vm from 'node:vm';

const file = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');

// answers any property, call or `new` with another stand-in
function standIn() {
  const props = new Map([[Symbol.toPrimitive, () => 0], [Symbol.iterator, [][Symbol.iterator].bind([])], ['then', undefined]]);
  return new Proxy(function () {}, {
    get(_, k) { if (!props.has(k)) props.set(k, standIn()); return props.get(k); },
    set(_, k, v) { props.set(k, v); return true; },
    apply: standIn,
    construct: standIn,
  });
}

export async function startApp(html = file('index.html')) {
  let now = 1000, nextId = 1;
  const timers = new Map();
  const later = (fn, ms, every = 0) => { timers.set(nextId, { fn, at: now + ms, every }); return nextId++; };
  const clear = id => timers.delete(id);
  function advanceTo(t) {
    for (;;) {
      let id = 0, next = null;
      for (const [i, x] of timers) if (x.at <= t && (!next || x.at < next.at)) { id = i; next = x; }
      if (!next) break;
      now = Math.max(now, next.at);
      if (next.every) next.at += next.every; else timers.delete(id);
      next.fn(now);
    }
    now = t;
  }

  const page = {
    console, URLSearchParams, THREE: standIn(), RoomEnvironment: standIn(), toCreasedNormals: standIn(), Option: standIn(),
    WeightOfThings: class { on = false; },
    document: standIn(), navigator: {}, location: { search: '' }, innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener() {}, fetch: async path => ({ json: async () => JSON.parse(file(path)) }),
    performance: { now: () => now },
    setTimeout: (fn, ms = 0) => later(fn, ms), setInterval: (fn, ms) => later(fn, ms, ms),
    clearTimeout: clear, clearInterval: clear, requestAnimationFrame: fn => later(fn, 1000 / 60),
  };
  page.window = page;
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, '');
  await vm.runInNewContext(`(async () => {${script}\n})()`, page, { filename: 'index.html' });
  return { app: page.app, advanceTo, now: () => now };
}

// log format: see "Files" in README.md
export const readLog = name => file(`logs/${name}.txt`).trim().split(/\s+/).map(w => w.split('.').map(x => parseInt(x, 36)));
