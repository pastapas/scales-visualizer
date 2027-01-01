// Replays the recordings of a real Scales (logs/) through the app and checks what it makes of them.
// Run: node --test tests/note-detection.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, readLog } from './replay.mjs';

const MODES = ['hold', 'arp', 'pitch', 'sens', 'bpm'];

// saved: notes saved with "+", as note@seconds
// live:  every change of the note the weight plays; "-" = the weight came off, or "+" saved the shape
// mutes: seconds when all the saved Hold notes went off together (MUTE)
async function replay(log, mode, until = Infinity) {
  const { app, advanceTo, now } = await startApp();
  app.setMode(mode, 'device');
  const t0 = now(), seen = new Set(), saved = [], live = [], mutes = [];
  let muted = false;
  const look = t => {
    for (const s of app.shapes) {
      if (s.kind === 'live' || seen.has(s)) continue;
      seen.add(s); saved.push(`${s.note}@${(t / 1000).toFixed(1)}`);
    }
    const note = app.getLive()?.note ?? '-';
    if (note !== (live.at(-1) ?? '-')) live.push(note);
    const hold = app.shapes.filter(s => s.kind === 'hold' && s.talpha > 0);
    const allOff = hold.length > 0 && hold.every(s => s.offAt);
    if (allOff && !muted) mutes.push(+(t / 1000).toFixed(1));
    muted = allOff;
  };
  for (const [t, a, b, c] of readLog(log)) {
    if (t > until) break;
    advanceTo(t0 + t); look(t);
    if (a === 255) app.setMode(MODES[b], 'device');
    else app.onMidi({ data: [a, b, c], timeStamp: t0 + t });
    look(t);
  }
  return { saved: saved.join(' '), live: live.join(' '), mutes: mutes.join(' ') };
}

test('session 1: four notes saved in Arpeggio', async () => {
  assert.deepEqual(await replay('session1', 'arp'), {
    saved: '39@5.1 41@11.0 46@18.3 48@26.0',
    live: '36 39 - 39 41 - 41 43 46 - 51 48 46 43',
    mutes: '',
  });
});

test('session 2: three notes saved in Arpeggio', async () => {
  assert.deepEqual(await replay('session2', 'arp'), {
    saved: '41@11.1 48@21.8 53@29.1',
    live: '40 38 36 - 36 38 40 41 40 38 36 - 36 38 40 41 - 41 43 45 47 48 - 48 50 52 53 - 55 53 52 50 48 50 48 47 45 40 38 36 - 36 38 40 41',
    mutes: '',
  });
});

test('session 3, first part: three notes saved in Hold, muted twelve times', async () => {
  assert.deepEqual(await replay('session3', 'hold', 51000), {
    saved: '40@4.4 47@9.8 53@31.0',
    live: '36 38 40 41 40 41 43 45 47 50 52 53 55 53 55 52 48 45 43 41 43 41 38 36 - 36 38 41 45 43 41 38 36 -',
    mutes: '14.1 17.7 19.7 21.7 23.8 27.2 28.7 42.7 44.6 45.8 47.7 48.9',
  });
});

test('session 3, whole: switched from Hold to Arpeggio, four more notes saved', async () => {
  const { saved } = await replay('session3', 'hold');
  assert.equal(saved, '40@4.4 47@9.8 53@31.0 41@54.0 47@58.8 52@65.6 60@70.3');
});

test('session 3, Arpeggio after Hold with the same note saved: the old shapes fade, the camera walks only on MUTE', async () => {
  const { app, advanceTo, now } = await startApp();
  const t0 = now(), walks = [];
  let arpAt = 0, moving = false;
  for (const [t, a, b, c] of readLog('session3')) {
    advanceTo(t0 + t);
    if (arpAt && app.view.moving !== moving) { moving = app.view.moving; walks.push(`${moving ? 'walk' : 'stop'}@${Math.round(t / 1000)}`); }
    if (a === 255) { app.setMode(MODES[b], 'device'); if (MODES[b] === 'arp') arpAt = t; }
    else app.onMidi({ data: [a, b, c], timeStamp: t0 + t });
    if (arpAt && t > arpAt + 21000) assert.ok(!app.shapes.some(s => s.kind === 'hold' && s.talpha > 0), `a Hold shape is still there at ${t} ms`);
  }
  assert.equal(walks.join(' '), 'walk@75 stop@76');   // MUTE was pressed once, from 74.0 to 75.3 s
});
