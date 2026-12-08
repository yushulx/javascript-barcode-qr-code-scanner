# vCard QR Code Generator &amp; Scanner

One page, two tabs: build a contact card and encode it as a vCard QR code, then decode the same code back with the camera, an uploaded image, or the bundled sample card. Everything runs in the browser — nothing you type or scan leaves the device.

## What is here

| File | Role |
| --- | --- |
| `index.html` | markup for both tabs |
| `styles.css` | design system, layout, viewfinder |
| `app.js` | generator (`vcard-creator` + `qrcode-generator`) and scanner (Dynamsoft Barcode Reader) |
| `vcf.js` | vCard parser, global `parse()` (Heymdall/vcard) |
| `samples/` | `sample-card.png` (business card with the QR printed on it) and `sample-vcard-qr.png` (bare symbol) |

## Generator

Seven fields; the QR code redraws as you type, so there is no "Generate" step. A byte counter compares the payload against the version-40 capacity of the selected error-correction level (2,953 bytes at L, 2,331 at M, 1,663 at Q, 1,273 at H) and explains an overflow instead of letting `qr.make()` throw. Outputs: 1024 px PNG, `.vcf`, copy the vCard text. An existing `.vcf` can be imported back into the form.

## Scanner

`CaptureVisionRouter` + `CameraEnhancer`, with `MultiFrameResultCrossVerification` and deduplication enabled so a single-frame misread never becomes a contact. Decoding stops after the first verified hit while the video keeps running. Images can be picked or dropped onto the viewfinder, and **Scan sample card** decodes the bundled card for anyone without a test image.

Two result shapes are normalised in one helper: the camera receiver hands over a `DecodedBarcodesResult` (`barcodeResultItems`), while `capture()` returns a `CapturedResult` (`decodedBarcodesResult.barcodeResultItems`).

## Running it

The page needs a real origin — `fetch('samples/sample-card.png')` and the camera do not work from `file://`:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/` (standalone copy) or `http://localhost:8000/demos/vcard-qr-code/` (Codepool copy, which also loads `../shared/analytics.js`).

## License key

`app.js` initialises Dynamsoft Barcode Reader with a public trial key, and the Codepool page relies on a domain-bound license for dynamsoft.com. On any other host the bundle falls back to a 24-hour trial; replace the key in `initLicense()` with your own from the [customer portal](https://www.dynamsoft.com/customer/license/trialLicense/?product=dcv&package=cross-platform) for production.

## Tutorial

<https://www.dynamsoft.com/codepool/vcard-qrcode-generation-and-scanning-javascript.html>
