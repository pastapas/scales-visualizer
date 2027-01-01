# Scales Visualizer

Web visualizer and FM bell synth for **Playtronica Scales** (the weight → MIDI controller).
Every note the weight plays becomes a 3D resin object on a black screen; size follows the weight (CC90).

## Open it

**Online:** https://pastapas.github.io/scales-visualizer/ — open in **Chrome** (Web MIDI), connect Scales by USB, click
the screen and allow MIDI **with SysEx** (the page asks the device for its play mode, CC number and sensitivity).

**Locally:**

```bash
python3 -m http.server 8768 --directory .
```

then open http://localhost:8768.

**New firmware** (note map: teach the scales your own objects, press to bend): see [`firmware/README.md`](firmware/README.md)
— download the `.uf2`, press **K → Update mode**, copy the file onto the RPI-RP2 drive.

Without a device: drag up/down on the screen to simulate weight.

| Key | Action |
|---|---|
| drag ↕ | simulated weight |
| Space / + | FUNCTION (+) |
| T | TARE |
| M | Hold / Arpeggio (simulator) |
| B | normal / screen blending |
| G | grams readout on/off |
| V | start / stop walking round (as MUTE / unmute) |
| K | note map panel |
| W | Objects with sound on/off (see [Object modes](#object-modes)) |
| C | clear |
| F | fullscreen |
| H | hide help |

## Object modes

Besides the resin shapes, the page can show a thing that weighs the same as what is on the scales, as a white line drawing.
Press one of the two buttons at the top left; press it again to go back to the shapes.

| Button | What it does |
|---|---|
| **Objects with sound** | 2490 drawings, each with its own synthesized sound. Put the same weight on again and another thing of about that weight can come up. |
| **Silent objects** | 1996 drawings, no sound. Every gram from 5 g to 2 kg has one thing of its own, so the same weight always shows the same thing. |

Put something between 5 g and 2 kg on the scales, or drag up/down on the screen. The drawing changes while the weight moves.
Once the weight is steady, guess what it weighs the same as: the name and weight appear about two seconds later.
The bells of the shapes are off in both modes.

**W** turns *Objects with sound* on and off. From *Silent objects* it switches to *Objects with sound*; there is no key for *Silent objects*.

To open the page in a mode, add `?mode=things` (with sound) or `?mode=things2` (silent) to the address.

With the released firmware the weight is known only in steps of 1.8 to 14 g, so *Silent objects* skips some grams;
the firmware from `firmware/` gives every gram (see [Weight in grams](#weight-in-grams)).

## How it reads the device

- **Live shape**: one shape in the center. Its size follows the weight (up and down) and it changes form with the note, until "+" saves it; a saved shape keeps its size.
- **Hold**: a saved note is detected when the old weight note does not get its note-off (it was stuck with "+").
  MUTE dims the saved shapes in place; they light up again on unmute. After TARE they fade out.
- **MUTE turns the view**: while MUTE is on (Hold: the stuck notes went off; Arpeggio: the steps stopped) the camera
  slowly walks round the shapes (12°/s) and steps back (×1.57 per 10 s, up to ×4); the shapes and the lights stay where
  they are (saved shapes have depth, so from the side they stand behind each other). Unmute stops the camera where it is.
  With no saved shapes left the camera comes back close.
- **Arpeggio**: arp steps are told apart from weight notes by timing. The firmware sends the weight note in the
  same millisecond as its CC and turns the old weight note off first; arp steps come on a fixed grid (Arp Rate × BPM),
  which the page learns. Saved arp notes stay in place, breathe and flash on each step.
- **Play mode** is polled every 1.5 s (`F0 14 0D 61 <req> 16 F7`): the device does not report a mode change made with its button.
- **Colors** are random from the resin palette (red, orange, yellow, green, blue, purple, dark), new for every shape and
  every new note, never the same twice in a row. **Form** goes by note
  (10 objects from `models/Scales Objects.stl`).

## Note map (needs the firmware from `firmware/`)

Press **K** or the "note map" button, then:

1. Put an object on the scales.
2. Choose its note on the piano keys. You hear it, and a blue dot marks notes that are taken.
3. Press **Save**. The next free note up the major scale is preselected for the next object.

Up to 16 objects are saved on the device. With *Play the notes of my objects* on, the weight plays
the note of the nearest saved object in Hold, Arpeggio and BPM modes, also without the computer. Zones are split halfway
between saved weights. In the list you can hear a note, change it without weighing the object again, or delete the object
(with undo); the object that plays now is highlighted.

**Press to bend**: once a note sounds, pressing on the object with a finger bends the note with pitch bend while the
weight moves (harder = higher); the live shape squashes as you press. When the weight is steady again (an object added,
or a press held still) the note is chosen again for the new weight. Under *Fine-tuning* the panel has two sliders,
sent to the device (not saved there, reset on reboot): *Wait before playing* (settle time, default 150 ms) and
*Press to bend* (weight for the full bend, default 300 g; off = 0).

With this firmware the page also turns on the weight stream, so grams are precise (0.1 g) on every Sensitivity, and the
shape size follows the real weight against the Sensitivity range. With the note map on, the size goes by the note instead
(low notes small, high notes big: C1 ~7 %, C4 ~30 %, C7 ~62 % of the screen height), so several objects fit on screen.

## Weight in grams

Calibrated 2026-11-17 on one unit with 10 / 50 / 100 / 200 g weights: **776.8 sensor counts per gram**, linear within 0.02 g.
The load cell is a Sensorcon SC133-3KG (1.0 ± 0.15 mV/V), so other units can differ by up to ~15 %: calibrate each device.

**Calibrate your Scales**: press the "calibrate" button. Start with empty scales showing 0, put on something whose weight
you know (20 g or more, 100 g or more is best), type its weight and press **Calibrate**. Every gram reading, the note map
and the objects then use the value of that device. **Reset** goes back to 776.8. With the released firmware the result is
only as good as one CC step (the page tells how good), so use a heavy weight and a narrow Sensitivity range.

The calibration is kept in this browser (`localStorage`), by the Web MIDI id of the device. It does not move to another
browser or computer. The page cannot see a serial number, so a browser may give two units the same id: if a second unit
shows up as calibrated already, calibrate it again when you swap them. Learned notes are kept in sensor counts on the device,
so calibrating changes the grams shown for them, not the notes they play. The same goes for *Press to bend*.

The firmware assumes 700 counts/g, so the real Sensitivity ranges are ~225 / 450 / 900 / 1350 / 1800 g (settings 0–4).

With the released firmware the weight is computed from CC90, so the precision is one CC step: 1.8 g (sens 0) … 14 g (sens 4),
shown with `≈`; below one step the screen shows a bound. With the firmware from `firmware/` the device sends the weight itself
at full precision on every range.

How the calibration was measured: SysEx `F0 0B 14 0D 02 F7` (logging on) and `F0 0B 14 0D 00 F7` (test mode) make the device
print `SCALE VALUE: <raw>` on its USB serial port while weight is on. `F0 0B 14 0D 01 F7` / `03` switch it back.

## Files

| Path | What |
|---|---|
| `index.html` | the whole app (three.js from jsDelivr, Web MIDI, Web Audio) |
| `objects.json` | meshes made from the STL by `tools/stl2json.py` |
| `models/Scales Objects.stl` | source objects (Shapr3D) |
| `logs/session*.txt` | real MIDI from the device, for replaying the note detection |

Log format: one event per word, `time.status.data1.data2` in base 36 (time in ms). `255` as status = play mode answer.
Replay in the browser console:

```js
const ev = (await (await fetch('logs/session3.txt')).text()).trim().split(/\s+/).map(w => w.split('.').map(x => parseInt(x, 36)));
const t0 = performance.now();
for (const [t, a, b, c] of ev) a === 255 ? app.setMode(['hold','arp','pitch','sens','bpm'][b], 'device') : app.onMidi({ data: [a, b, c], timeStamp: t0 + t });
```

## Credits

The line drawings in `things/` and `things2/` are made from 3D models by many authors (CC BY 4.0 and CC0, geometry turned into lines);
each model, its author and link are listed in [`things/CREDITS.tsv`](things/CREDITS.tsv) and [`things2/CREDITS.tsv`](things2/CREDITS.tsv).

## License

© Playtronica. All rights reserved. You are welcome to use the visualizer and the firmware with your Scales.
