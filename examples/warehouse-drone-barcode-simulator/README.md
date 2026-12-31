# Warehouse Drone Barcode Simulator

A physics-based 3D warehouse aisle in the browser that compares two barcode pipelines on the
same camera pose: a lightweight on-device template scanning live frames, and a
heavy server-style template decoding a 2560×1440 or 3840×2160 still capture.
Built with Three.js, SymbolGen and Dynamsoft Barcode Reader 11.6 WebAssembly.

**[Try the online demo](https://www.dynamsoft.com/codepool/demos/warehouse-drone-barcode-simulator/)**

![Warehouse Drone Barcode Simulator](thumbnail.png)

## What it does

- **Procedural 3D rack wall** — four bays × three tiers on two racks, wooden
  pallets, stacked cartons, a 1% oversized shrink-wrap shell per pallet load,
  roof trusses and back walls. No 3D assets are downloaded: the scene is
  `BoxGeometry` and `PlaneGeometry`.
- **72 real barcode labels** — generated with SymbolGen on offscreen canvases and
  wrapped as `CanvasTexture`s: Code 128 rack location labels (123 modules),
  GS1-128 SSCC pallet labels (244 modules), carton QR Code, Data Matrix and
  Code 128. Labels are orthogonally mounted on the carton and beam faces and
  sampled with the renderer's maximum anisotropy.
- **Mode A — on-device fast scan.** The WebGL buffer is the camera sensor
  (640×360, 1280×720 or 1920×1080). About six times per second the page copies
  it, applies motion blur, and decodes it with `drone_fast` (Code 128 / QR /
  Data Matrix, two localization modes, one fast deblur mode, no scale-up,
  500 ms timeout, one thread).
- **Mode B — server high-res capture.** One click freezes the pose, scores the
  same pose on the fast pipeline, renders a 2560×1440 or 3840×2160 still with a
  1/500 s exposure, and decodes it with `drone_hires` (four localization modes,
  scale-up, three grayscale enhancement modes, original + inverted polarity,
  five deblur modes including deep analysis and the neural network decoder).
- **Flight controls** — cruise speed (motion blur from a 1/125 s live exposure
  versus the 1/500 s still), stand-off distance (1.15–3.05 m), shrink-wrap
  glare (clearcoat shell, camera spot light and a sheen band on the film). Defaults are tuned for a readable first pass: 0.10 m/s cruise speed, 1.20 m stand-off, 20% glare, 1.30 m height, +4° pan and +2° tilt.
- **Camera controls** — live camera resolution, camera height (0.65–2.35 m),
  pan and tilt; drag inside the 3D view to look around; Reset view.
- **Fullscreen** — the expand button in the top-right corner of the 3D view
  puts the whole app (viewport, toolbar, controls, scorecards and read list)
  into browser fullscreen; the same button or Esc exits.
- **Export frame** — the download button beside fullscreen pauses the flight
  and saves the current live frame as PNG at the selected live resolution:
  the exact image the fast template decodes (motion blur and glare included,
  no HUD overlay), with the pose and timestamp in the file name.
- **Template export / import** — each scorecard has Export and Import buttons
  for its own DBR template (`drone_fast.template.json`,
  `drone_hires.template.json`). Edit timeout, threads, formats, localization,
  deblur, enhancement or scale-up parameters and import the file back; only
  that template is replaced, the other pipeline stays active, invalid files
  are rejected with a toast, and a successful import rescans the current pose.
- **Copy parameters** — exports the current setup as JSON: resolutions,
  exposures, height, pan, tilt, stand-off, cruise speed, position, glare and
  the two template names.
- **Scorecards and HUD** — decoded count, in-frame ground truth, measured decode
  latency per pipeline, bounding boxes in teal (fast scan) and amber
  (high-resolution capture), and a session list of every unique barcode read.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Standalone page: app shell, footer |
| `styles.css` | Layout and components |
| `drone-scene.js` | Three.js scene, SymbolGen label textures, flight, camera view, motion blur, ground truth |
| `sdk.js` | Dynamsoft Barcode Reader adapter: license resolution, template derivation, `capture()` |
| `app.js` | Frame pump, HUD, scorecards, controls, drag-to-look, parameter export, read list |
| `thumbnail.png` | Demo card image |

## Template derivation

Both templates are derived at runtime from the bundle's own
`ReadBarcodes_Default` document via `outputSettings(name, true)`. Hand-written
template JSON is accepted by `initSettings()` and can fail later in `capture()`
with `[-10038]` naming a field that is not the real fault; editing the SDK's
own document avoids that. `initSettings()` replaces the whole template set, so
both templates are applied in one document.

## Run locally

```bash
cd examples/warehouse-drone-barcode-simulator
python -m http.server 8000
```

Open `http://localhost:8000/` in a browser with WebGL 2 and WebAssembly. The
page loads Three.js 0.188 and `dynamsoft-barcode-reader-bundle@11.6.6000` from
jsDelivr, so it needs an internet connection. The SymbolGen browser build lives
in `vendor/symbolgen/` and is served from this folder.

## License key

`sdk.js` resolves the licence by host: on dynamsoft.com the Codepool key is
used, everywhere else it falls back to the SDK's public trial key and the engine
shows its 24-hour trial notice once per load. Replace
`CODEPOOL_LICENSE_KEY` / `TRIAL_LICENSE_KEY` in `sdk.js` with your own key from
the [customer portal](https://www.dynamsoft.com/customer/license/trialLicense/?product=dcv&package=cross-platform)
for production use.

## Blog

[Warehouse Drone Barcode Scanning: Live 720p vs High-Resolution Capture in a Physics-Based 3D Simulator](https://www.dynamsoft.com/codepool/warehouse-drone-barcode-scanning-simulator.html)
