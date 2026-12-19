# Draw captions with word timing

A custom Canvas 2D renderer can paint captions over the completed picture. The text stays in place as a small underline and colour change follow the current word. Leave the compositor out of the cover render. The same phrase timings can also produce ordinary SRT or WebVTT files.

```js
import { makeWordCaptionPainter } from './src/word-captions.mjs';

const captions = makeWordCaptionPainter([
  {
    start: 1.2, end: 2.18, text: 'Watch the sail.',
    words: [
      { start: 1.2, end: 1.49 },
      { start: 1.52, end: 1.68 },
      { start: 1.68, end: 2.14 }
    ]
  },
  { start: 2.21, end: 2.74, text: '[Canvas snaps]', kind: 'sound' }
], {
  fontFamily: '"DM Sans"',
  leftInset: 0.065, rightInset: 0.16, bottomInset: 0.175
});

// Call after drawing the scene. Dimensions match the current logical coordinate system.
captions(context, frameNumber / fps, 720, 1280);
```

Use absolute seconds from the finished cut. Include edits such as a pause inserted into a recorded take when converting alignment times to this clock. Each whitespace-separated display word can carry its own start and end. Keep punctuation attached to its word. Use the first and last constituent timings for a hyphenated expression drawn as one word. A gap between timings leaves the whole phrase readable without an active underline. Cues can also carry just their text for a static caption.

Insert a newline to choose the line break. The compositor can wrap an overlong single line across two rows, and reports cues that require further editing to fit. Insets reserve a fraction of picture width at each side and a fraction of picture height at the bottom. The font size defaults to 0.043 of picture width. Register the font in the renderer before measuring text, and include the font and licence among the production inputs.

Channel defaults can set `burnIn`, `followWords`, `soundDescriptions`, `fontFamily`, `fontSize`, `weight`, `foreground`, `accent`, `panel`, and the three insets. A production can override any of them before constructing its painter. Render each frame with the cut clock when word highlighting is enabled. A sparse-frame exporter must also schedule every word start and end if it holds stills across silent areas.

The unstyled painter uses light gray text on a translucent charcoal panel. A white word and underline carry the active cue. For a branded edit, pass `foreground`, `accent` and `panel` alongside `fontFamily`. Check the rendered text over the lightest and busiest images that the captions cross.
