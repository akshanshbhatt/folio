---
name: folio-map-studio
description: Author and render evidence-backed animated geography in the local Folio map workflow, with projected GeoJSON, registered labels, narration cues, routes, scale changes and editable brand treatment. Use for map-led films and cartographic inserts.
---

# Direct a geographic sequence in Folio

Use `folio motion guide map` for the standalone setup, native map contract and editable example (`docs/map-studio.md` in a checkout). Use `folio motion guide sources` for the original engraved-paper recipe, camera and ink workflow, component settings and attribution. For alternate graphics or a custom renderer use `folio motion guide scene` and the wider Folio renderer guide. The CLI runs as `node src/cli.mjs` from a local checkout when a `folio` executable is unavailable.

**Make the map carry the argument.** Identify the spatial question, the geographic feature that changes the viewer’s interpretation, the first location a newcomer can recognize, and the visual proof at the end. Record where each mark comes from, its date, geographic precision, units and permitted use. Distinguish measurements, estimates, hypotheses and illustrative paths in the direction and onscreen wording. A travelling dot can imply an observed route; use it when the evidence or an explicitly labelled illustration supports that reading.

**Prepare a new film or change one layer.** The example uses geographic data and narration accompanying the starter. Replace its inputs for a new topic. Preserve personally controlled research, footage, brand settings and performances. From the terminal:

```sh
folio motion init geographic-film --template map
folio motion build geographic-film --out map-proof --width 960 --fps 60
folio motion build geographic-film --out map-master
```

Edit `brief.md`, `map.json` and the local data/audio sources as needed. Draw a camera/beat sheet with a world coordinate, framing, cue, duration, proof and exit for each beat. Resolve gestures against the actual voice or editorial clock. An event can carry a time offset and a disambiguated occurrence of a repeated word; check the resulting gesture at its audible onset. Keep subtitle segmentation independent of camera and performance. Register routes, dots, region fill and type through the same geographic transform. Screen-fixed line weights and label offsets make an object legible across zooms. Interpolate scale logarithmically and keep the evidence visible at both ends of the move. Validate a date-line crossing, high latitude, holes or multiple polygons against the selected projection and renderer. Where the native projection cannot express the shot, use a prepared specialist map plate with the same cue clock.

**Choose the map’s colors.** Start from the channel, historic document, official legend or spatial data. Give endpoints, routes, water and labels explicit roles. Reserve the strongest contrast for the evidence being discussed. Keep a branded or already approved scene on its own palette. At initialization use `--brand brand.json` for existing channel colors or `--palette map-colors.json` for explicit roles. `map.json.palette` and a focused `/palette` revision are editable later.

**Pin down the look deliberately.** A paper treatment can have its own graticule, hatch layer, region wipe, stamped marks, short overshooting entries, multiply ink, silhouettes, paper-grain clock, label styles and matching Foley. Preserve the source’s hierarchy and timing lessons while using the requested brand palette, materials and licensed art. A clean map can use coastline, contour, routes, labels and scale alone. Quantize a texture independently from the camera. On a 60 fps timeline a 15 fps artwork clock changes every four frames. Give each annotation an end time, extend source geometry beyond the whole camera path and inspect joins for accidental coastlines or clipped labels.

**Use a person or any model as director.** `folio motion direct geographic-film --out request.json` exports the brief, map contract and current source for a browser-based chat; a file-capable local agent can work directly. Use `--focus /views` on a targeted revision for the template’s view keyframes. Send the current brief and required source facts along with any focused request. A model returns replacements for existing JSON paths. A human can author the same reply. Run `folio motion direct geographic-film --focus /views --reply reply.json --out candidate.json`, then `folio motion build geographic-film --source candidate.json --out map-variant`. Use a documented stdin/stdout adapter with `--writer` for a local or hosted model. A text-only browser session can produce the directions or JSON; identify which environment rendered the MP4.

**Release the best feasible master.** Preserve the authoritative spatial data, duration and cue timing through budget changes. Test reduced-pixel proofs and preview words/camera at final cadence. Preproject static detail, use topology-preserving simplification appropriate to the maximum zoom, or cache map tiles before reducing the quality of a meaningful move. Choose native 60 fps by default, or 120 for a justified fast move if the benchmark and delivery surface allow. Inspect phone-scale motion, both endpoints of each pan, layer order, source-to-screen distance and label placement. Package the actual film, contact sheet and review, coordinate sources, timed direction, editable project and requested caption outputs when applicable.
