# Asset notices

Folio includes two typefaces under the SIL Open Font License, Version 1.1. Their original notices and full license texts accompany the font files.

| Asset | Attribution | License |
| --- | --- | --- |
| [DM Sans](assets/fonts/DMSans.ttf) | Copyright 2014 The DM Sans Project Authors | [DM Sans notice and OFL](assets/fonts/DMSans-LICENSE.txt) |
| [DM Serif Text](assets/fonts/DMSerifText-Regular.ttf) | Copyright 2014–2018 Adobe and Copyright 2019 Google LLC. The upstream notice reserves the font name “Source”. | [DM Serif Text notice and OFL](assets/fonts/DMSerifText-LICENSE.txt) |

The project’s software license is available in [LICENSE](LICENSE).

## Folio identity

The [Viewfinder artwork](assets/brand/) is original to Folio and distributed under the repository’s [MIT license](LICENSE). The lettering is drawn as SVG paths and needs no external fonts.

Studio and Review Desk use the amber and ivory artwork. The documentation uses the [ink logo](assets/brand/folio-ink.svg) on light backgrounds and the [ivory logo](assets/brand/folio-ivory.svg) on dark backgrounds, including in the example screenshots.

## Example media

The [Studio camera illustration](src/studio-ui/camera.webp) is rendered from the [Blender source](tools/studio-camera.py) included in this repository. The raised nameplate uses the [Studio header artwork](assets/brand/folio-header.svg). The browser uses the finished image directly.

The [Studio](docs/diagrams/studio-storyboard.png) and [Review Desk](docs/diagrams/review-frame.png) screenshots show the sketch and rendered shot from the bundled [rolling-wheel demo](src/studio-demo.mjs). The [Remote access dialog](docs/diagrams/remote-access.png) shows the local default before pairing. The [pairing duration](docs/diagrams/remember-browser.png) shows the optional setting for a trusted browser. The [capture script](tools/docs-screenshots.mjs) supplies the example comments and monochrome header artwork.

The [interview illustration](docs/diagrams/interview-edit.svg) uses the waveform of the [sample recording](examples/studio-session/material/interview.wav). The cut points and both knocks come from the [timed transcript](examples/studio-session/material/transcript.json) and the [sample edit](examples/studio-session/editorial/story.json).

The [renderer comparison](docs/diagrams/compare-renderers.png) shows four local widescreen demo cuts at frame 55. The [native component](channels/starter/components/wheel.mjs), [React wheel](channels/starter/components/FixedAxle.jsx), [HTML rotor](channels/starter/components/fixed-axle.html) and [Blender model](channels/starter/components/fixed-axle.py) are original illustrations for Folio.

The [production routing](docs/diagrams/production-routing.svg) and [stage handoff](docs/diagrams/stage-handoffs.svg) illustrations are original SVG artwork for Folio. The [scene comparison](docs/diagrams/scene-context.svg) redraws Kit, Rue and the kitchen from the [Window Seat pilot](examples/kitchen-series/README.md). Its camera choices, poses and durations follow the [flashback storyboard](examples/kitchen-series/editorial/flashback-board.svg).

The interview example contains a fictional dialogue generated for this repository with eSpeak NG, two synthesized knocks and a measured transcript. The renderer example reuses the first second of this recording. Its HTML, Blender and [React](examples/renderers/pulse.jsx) scenes are original examples. The optional Remotion runtime is installed separately under [its own terms](https://www.remotion.dev/docs/license/faq). The rolling-wheel reference take is a new synthetic reading of the public starter script with Kokoro v1.0. No model weights ship with these recordings. [Interview source](examples/studio-session/material/make-recording.py) · [Voice fixture](docs/cue-direction.md)

The history film's reference FLAC is an original Kokoro reading of its script. Its accompanying timing file records measured sample boundaries. The history example includes brief attributed passages with links and source locators in its selection file. Its proposed artwork is an original instructional diagram. [History sources and rights notes](examples/history-desk/material/selection.json)

The two-episode kitchen pilot includes original vector-style character and prop drawings, an authored animatic, a synthetic voice take and generated room tone. The example guide identifies the supplied materials and how to replace the voice with a recording. [Kitchen pilot](examples/kitchen-series/README.md)

The motion studio's Tallinn–Helsinki map includes public-domain Natural Earth land and city points, an original Kokoro narration and its measured timing. The standalone ChatGPT map skill includes a separate Natural Earth extract for the Strait of Gibraltar. Each ChatGPT package redistributes DM Sans with its original license. The mechanism examples use original procedural artwork and synthesized sounds. [Gulf data and source checksums](examples/motion-studio/gulf/geography.json) · [Strait data and sampling method](skills/chatgpt-map-studio/references/data.md) · [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/)

The optional Anatomy Reveal initializer obtains Ann Nguyen's upstream scaffold at an explicit commit and retains the upstream notices in the initialized project. [Attribution and setup](docs/anatomy-reveal.md)
