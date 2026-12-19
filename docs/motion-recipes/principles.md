# Directing believable motion

Give an animator, model or illustrator a single observable action. In the included drawing, a ball climbs a cam tooth, compresses a spring and falls into the next notch. Each part moves because another part touched it. One short stretch of this shot demonstrates staging, anticipation, overlap and settling.

## Set up a working shot

From the Folio checkout, use Node 22 or later, FFmpeg with libx264 and ffprobe. Install the locked project dependencies with `npm ci` on first setup. Choose a fresh work directory.

```sh
node src/cli.mjs motion init dial-study --template motion
node src/cli.mjs motion check dial-study/scene.json
node src/cli.mjs motion inspect dial-study/scene.json --id instrument/follower --from 2.6 --to 3.55 --every 2
node src/cli.mjs motion build dial-study --width 640 --out dial-proof
```

## Direct the action

| Beat | Existing settings to examine | What to judge |
| --- | --- | --- |
| Prepare | The cap begins lifting at 0.6 s. The cam holds at 0° through 2.45 s and backs up 2.5° by 2.7 s. | Does the audience locate the contact point before the cam commits? |
| Contact | The ball centre travels from local x 232 to 250 by 2.98 s. The coil shortens at the same instant. | Step through the contact. Look for daylight between touching parts or a spring moving before contact. |
| Release | The ball returns to x 232 by 3.31 s. Its incoming spring uses 5 Hz and damping ratio 0.71. The first click lands on this seat. | Judge the rebound at normal speed. Compare damping 0.71 with 1.0 on a second proof for a firmer stop. |
| Read | The cam finishes the first 20° turn and holds. A second tooth repeats the action. | Cover the caption and follow the ball. Can the contact and its consequence be understood at phone size? |

The channel delivering the motion can be a cubic Bézier track, a measured path, a cached simulation, or a hand-keyed pose. Specify the pivot and which parts inherit it. For character work, verify planted feet and retain the expression on the held pose. For a cutout insert you can set `"poseFps":15` on the character group while retaining a 60 fps camera. For a measuring instrument, use linear travel wherever the physical rate is the information.

## Repeatable check

Inspect frames around 2.70, 2.98 and 3.31 s. Export a single troublesome instant with `node src/cli.mjs motion still dial-study/scene.json --at 2.98 --width 960 --out contact.png`. Annotate the precise contact or overshoot that should change. Rebuild into a fresh output directory and compare the same instants. The 6.8-second sample is 408 frames at 60 fps.

The detailed guide includes all twelve principles, applications to UI, characters and film direction, and the upstream reading. [Principles and exercises](../motion-references.md#1-directing-movement-with-the-twelve-principles) · [Source article](https://x.com/cryptowluha/status/2125490835286278324) · [Scene properties](../motion-scene.md)
