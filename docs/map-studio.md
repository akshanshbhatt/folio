# Directing an animated map

Use this studio when the geography explains the film. A city pin, a journey and a distance measurement can occupy the same picture while answering different questions. Keep an editable record of each claim, its coordinates and its timing. The starting example asks how far apart two capital cities are. The camera opens near Tallinn, pulls back to show the Gulf of Finland, then draws the direct line to Helsinki while the narrator describes it.

## Set up and see a result

From a Folio checkout with Node 22+, FFmpeg and FFprobe, run `npm ci`. Use `node src/cli.mjs` in place of `folio` if the CLI is unavailable on PATH. All sample data, fonts, timing and audio needed by the default project are included for offline rendering. To use the map skill in a coding assistant, follow the [optional agent setup](motion-studio.md#set-up-locally).

```sh
folio motion init my-gulf --template map
folio motion build my-gulf --width 960 --out renders/gulf-proof
folio motion build my-gulf --out renders/gulf-master
folio motion init my-engraving --template map --style engraved
folio motion map my-engraving/map.json --out my-engraving/native.json
folio motion still my-engraving/native.json --at 6.2 --out coast.png
```

Both presets use the same real geography, timing and camera. The atlas preset uses color to distinguish the shores. The engraved preset draws sea ripples, bands along the coast and a mask that limits hatching to the land. You can replace the palette, pins, type, texture or recorded voice independently. The native scene export belongs beside the geographic source so relative asset paths still work. The next map build reads the geographic project again. To retain changes made to the native export, make it the source of a native motion project or use the native rendering commands. [Scene API](motion-scene.md) · [Install, edit and export](motion-studio.md)

## Map colors

Use hues and lightness to encode geographic distinctions. In the atlas starter the water is pale chart blue, the land is near white and a deep blue line carries the distance measurement. The named engraved-paper study has its own materials. Set a fresh project's colors from a channel `--brand path/to/brand.json`, from `--palette map-colors.json`, or from both. The map imports theme paper into land, ink into labels, muted into country labels, line into coast and accent into the measured route. The explicit role file has priority.

```sh
printf '%s\n' '{"water":"#c6deec","accent":"#762659"}' > map-colors.json
folio motion init crossing --template map --palette map-colors.json
```

Edit `map.json.palette` at any point. The city dots, route and distance number normally share `accent`; a manually specified pin or route color stays independent. Other atlas roles include `land`, `water`, `coast`, `ink`, `areaLabel`, `seaLabel`, `note` and `grid`. The engraved preset also exposes its `halo`, `pin`, `waterInk` and `landInk`. A compiled native scene retains the named roles for further editing. Check a rendered frame at phone size for contrast at the coast and on both sides of each label.

## Source and verify the geography

1. Write down the spatial claim, area, date and unit. In the example, the distance is measured between the city points on a sphere using a mean Earth radius of 6,371.0088 km. It rounds to 82 km. A ferry's distance requires different evidence, such as its actual track. A city-center measurement also differs from a harbor-to-harbor distance.
2. Supply local GeoJSON using geographic coordinates in degrees, longitude first. Keep dated or disputed boundaries in distinct layers and label what their geometry represents. Store the upstream URL, revision, license, transformations and checksums in a file listed under `project.json.references`. The starter’s data preparation script identifies its two full source files and checks their SHA-256 digests before clipping. The checked-in excerpt is sufficient for the default camera. [Preparation script](../examples/motion-studio/gulf/prepare.py) · [Source pins, extent and checksums](../examples/motion-studio/gulf/geography.json) · [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/)
3. Choose the projection and camera together. The native map uses a regional equirectangular projection with its standard latitude at the projection center. Longitude wraps around the chosen central meridian. A date-line crossing can use a center at 180°. A camera move across the opposite seam is rejected. For polar scenes, equal-area comparisons or a globe, author the projection in a specialist renderer and hand its result back as a plate. Using a zoom cannot correct an inappropriate projection. [D3 spherical geometry and projections](https://d3js.org/d3-geo) · [Folio plate adapters](renderers.md)
4. Leave enough geographic coverage for the widest and closest shots, text offsets and the entire camera transit. Examine islands and narrow channels at maximum zoom. The importer normalizes exterior and hole winding for regional features smaller than a hemisphere. Data already in D3 spherical winding, including intentional larger-than-hemisphere polygons, can set `"winding":"d3"` on that source. A clipped polygon has artificial closing edges. Keep these outside the visible frame or draw authentic coastlines from a separate line dataset.
5. Record uncertainty in the art direction. Use sourced waypoints or paths for observed movements and explain any interpolation across gaps. A straight-line measurement between real sites does not establish who traveled there, how, or when.

## Configure a scene

The project contains `map.json` for direction, `land.geojson` for artwork, `geography.json` for provenance, `voice.flac` for the performance and `timing.json` for its alignment. The project configuration selects sources, sound and optional delivery checks. These files can be edited by a human or passed as bounded inputs to an assistant.

| Map field | What it controls |
| --- | --- |
| `width`, `height`, `duration`, `fps` | Composition and seconds on the editorial clock. Default studio project is 1920 × 1080 at 60 fps. For a vertical film, also reframe the camera and reposition labels for the narrower view. |
| `projection.center`, `projection.longitudeSpan` | Longitude/latitude at projection center and horizontal coverage in degrees at unit zoom. |
| `views` | Ordered camera keys with `at`, a geographic `center` and positive `zoom`. First key is at 0. Add an identical next view to give the eye time to read. The renderer interpolates zoom logarithmically. |
| `palette`, `sources` | Named water, land, coast, ink and accent paints. Sources name a local file and stable ID. Set `fill:null` for a line-only layer and `engrave:false` to omit paper treatment on a thematic layer. Source order is paint order. |
| `grid`, `paper` | Optional graticule with a regional `extent` and longitude/latitude `step` in degrees. The engraved template demonstrates sea and hatch spacing in design pixels, ordered coastal band widths and line colors. |
| `routes` | Each route has a stable ID and at least two positions. D3 connects consecutive points along the sphere and projects the result. Animate `trim` from 0 to 1 to draw the projected arc. Use additional observed coordinates for real paths. |
| `pins` | Set the location, label, weight, size and pixel offset. Anchors travel with the land. Their glyphs and offsets hold screen size. `dot:false` draws only type, a `halo` outlines glyphs, and `in`, `out` or `opacity` control when they read. |
| `fonts`, `symbols`, `overlays` | Reusable native art, typography, masks and additional screen or world layers. Supply the correct font and rights. A world overlay uses projected design coordinates. For a geographic label that must survive camera revisions use a pin. |

## Tie the picture to the spoken line

Record or supply the desired performance before locking shots. The shipped voice file is an original synthetic reading. The starter aligns short phrase spans to that take. A route begins when the second measured phrase starts. When the third begins, the route arrives and the number fades in. Replace both recording and alignment when changing the take. A match to a whole aligned phrase locates its boundary. A hit on one syllable needs a word-level timestamp or explicit measured mark. [Voice and cue alignment](cue-direction.md) · [Bundled timing](../examples/motion-studio/gulf/timing.json)

For example, set a named cue to `{"quote":"a phrase in the take","occurrence":2}`. A camera key can then use `{"at":{"cue":"cross","offset":-0.15},"center":[24.83,59.795],"zoom":0.81}` and a trim key can use `{"at":{"cue":"cross"},"value":0}`. Supply a preceding camera key at the intended departure time. In a keyframe track, the target key specifies when the camera **arrives**. Play the audio and watch the moment the visual becomes meaningful. For scratch recordings with rough timestamps, mark estimates as such and replace them before tightening the edit.

Keep one spatial anchor visible while moving between scales. A reveal can happen while the narrator is still talking. Let both shores share the frame before comparing them, give the route a direction, then bring in the statistic where it was measured. Attach overlays to the underlying evidence or geographic features. Captions for speech can use their own safe area, font and timing. [Caption delivery](word-captions.md)

## Use the earlier map article as a separate technique

The seven-source handbook describes the map article's footage, camera, sound and render procedure. A separate machine-readable reference lists its actual scale, colors, timing, engraving, dry/dense ink, masks, halftones, route dashes, lettering, SFX and QA values in their original units. Use it to study or re-stage a treatment. The neutral native preset implements the geographic rig and selected engraving treatments. Other looks can be authored with vector overlays, external plates or a custom Python scene. [Reference map workflow](motion-references.md#7-the-separate-editorial-map-recipe) · [Source parameters](../skills/chatgpt-map-studio/references/paper-preset.json) · [Map art and timing handbook](../skills/chatgpt-map-studio/references/map-handbook.md) · [Original article](https://x.com/treyscalez/status/2124805520263422440)

The article's 30 fps shot holds the camera and artwork on twos. Two frames there last 1/15 second. To keep an illustrative prop on that rhythm in a 60 or 120 fps film, set its native `poseFps` to 15 and leave the camera continuous. For a one-second route reveal, keep the duration one second at every export rate. When layering paper noise or irregular ink, lock random variation to a seed and an intentional cadence. Check enlarged lines, text and fine engraving in the decoded video for shimmer.

## Revise with a model and check the delivery

```sh
folio motion direct my-gulf --focus /views --out camera-brief.json
# Give camera-brief.json to your model and save its JSON reply.
folio motion direct my-gulf --focus /views --reply camera-reply.json --out camera-v2.json
folio motion build my-gulf --source camera-v2.json --out renders/gulf-v2
```

A scoped handoff leaves other properties alone. For a new topic or new geography, change the input data first, select its evidence, then author camera, narration, overlays and mix. A model can pick framing or simplify a shot. Verify every changed place against the supplied coordinates. You can pass the same handoff through a trusted command or a local model. [Model workflow and limits](motion-studio.md#make-a-model-or-person-the-director) · [Standalone ChatGPT map skill](chatgpt-video-skills.md)

Review the actual delivered file at 1× with audio, at phone size and during its fastest pan. Check labels for overlaps, quiet holds for unintended drift, geographic registration during zoom and coastlines for clipping. The studio checks stream cadence and content hashes. Opt-in cold seeks compare the native render against decoded film frames. Automatic image comparisons cannot verify a border's historical date or how legible a cluster of labels feels. Start with a half-width proof on a constrained machine, preserve cadence when judging motion, then make the master. [Decoded review and limits](motion-review.md)
