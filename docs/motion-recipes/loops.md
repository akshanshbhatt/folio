# Seamless loops, held poses and motion budgets

The example is an original six-vane rotor. A single brass index mark makes a full revolution distinguishable from a sixth of a revolution. The housing stays fixed to give the eye a reference. A human or model can replace the vane geometry without rewriting the clock. [Editable rotor](../../examples/motion-studio/loop.json)

## Set up and sample

From a checkout with Node 22+, FFmpeg, ffprobe and `npm ci` completed, use a new output directory.

```sh
mkdir -p rotor-proof
node src/cli.mjs motion check examples/motion-studio/loop.json
node src/cli.mjs motion render examples/motion-studio/loop.json --out rotor-proof/rotor.mp4
node src/cli.mjs motion inspect examples/motion-studio/loop.json --id wheel/index > rotor-proof/index.json
ffprobe -v error -select_streams v:0 -show_entries stream=avg_frame_rate,nb_frames,duration -of json rotor-proof/rotor.mp4
```

With a 2-second period and 60 fps export, the 120 frames sample times 0 through 1.98333… s. The destination key at 2 s is 360° with linear easing, so crossing the seam advances 3°, the same increment as any adjacent frame. The endpoint supplies interpolation and is excluded from the movie. At 120 fps the step halves to 1.5° and the file contains 240 frames.

## Check the actual seam

This check reads the measured screen position of the index. It compares the renderer's sampled positions on each side of the loop. An extra endpoint or eased pause causes the step distances to disagree. Also play the exported file on repeat to inspect the artwork and compression at the join.

```sh
node --input-type=module - rotor-proof/index.json <<'JS'
import {readFileSync} from 'node:fs';
const {samples:p} = JSON.parse(readFileSync(process.argv[2]));
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const normal = dist(p[0],p[1]), seam = dist(p.at(-1),p[0]);
console.log({frames:p.length, normalPixels:normal, seamPixels:seam});
if (p.length !== 120 || Math.abs(seam-normal) > 0.002) process.exit(1);
JS
```

For a pulsing or reversing loop, compare velocity direction as well as position. Match the velocity appropriate to the seam, including a genuine pause when a mechanism calls for one. Schedule sound from the same period and trim or crossfade a ringing tail deliberately. Give a jump cut its own designated seam instead of imposing a continuous derivative.

## Configure cadence and cost

When matching a beat, derive its timestamp from the recorded note or tempo map. A constant 120 BPM beat lasts 0.5 s, or 30 frames at 60 fps. Put the real contact on that beat and offset preparation by an explicit number of seconds. For hand-drawn shapes held on twos at a 30 fps reference, set `"poseFps":15` on the appropriate local group. Leave the camera or independently moving overlays on the delivery clock.

For a short proof, use `--width 320` at the final fps and check a final-size still before a longer build. Record a measured settling tolerance when using springs. For expensive physics, cache the simulation once and seek by absolute time. Test the seam again after changing the camera, cropping or sound. The full guide covers the playbook's nine lessons, including model effort, quantified briefs, multi-agent review, 3D pivots and rendering cost. [Complete playbook notes](../motion-references.md#4-directing-seekable-films-under-a-budget) · [Source article](https://x.com/flxrnc/status/2120207374250049675)
