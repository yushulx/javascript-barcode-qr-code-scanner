# GS1 Generator

A plain JavaScript GS1 barcode generator: it composes a validated GS1 element
string from application identifiers, calculates the check digits, renders a test
label on an HTML5 canvas, and exports the PNG together with the table of values a
conformant scanner should return.

No SDK, no licence key, no build step — [SymbolGen](https://github.com/yushulx/symbolgen)
does the encoding (compiled to WebAssembly, bundled in `vendor/symbolgen/`) and everything else is local.

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `gs1-payload.js` | The payload model: AI catalogue, validation, check digits, HRI, expected parse, symbology choice, encoder arguments |
| `app.js` | UI, canvas label rendering and PNG export |
| `styles.css` | Styling, built on the shared generator sheet |
| `test-gs1-payload.cjs` | Unit tests for `gs1-payload.js` — 65 assertions, no server needed |
| `verify-roundtrip.js` | End-to-end harness: generate a label, upload it to the GS1 scanner, diff every AI |

## Why It Is Not Just a Barcode Generator

The **list of application identifiers is the source of truth**. The element
string, the FNC1 positions, the check digits and the symbology choice are all
derived from it. A text-first generator will happily encode
`(01)09506000135000` literally into a DataBar, and a reader will decode that
image perfectly while returning nothing useful.

Three places where the order matters:

- **Check digits are calculated, never typed.** A GTIN whose check digit is wrong
  is a fine test of the failure path and a useless test of everything else.
- **The encoder is given the AI syntax.** SymbolGen's GS1 symbologies accept the
  bracketed `(01)…(10)…` form and place the FNC1 bytes themselves, from the same
  length rules the parser uses. ITF-14 and EAN-13 do not: they take raw digits,
  and the GTIN goes in whole — trimming a GTIN-14 to 13 digits makes the encoder
  compute a *second* check digit over data that already contained one.
- **An over-wide symbol is re-encoded, never scaled down.** Scaling a linear
  symbol by a fraction blurs the module edges, and a symbol whose modules are no
  longer resolvable cannot be decoded however good the scanner is.

## Error Handling

Two rules the page follows, both of which came from user feedback:

**Every message that diagnoses a problem also resolves it.** GS1 length rules,
check digits and AI pairings are specialist knowledge; a message that only says
what is wrong is a dead end for most readers. Each issue carries a `fix`
descriptor from `gs1-payload.js`, and the UI renders it as a button — the
corrected check digit, a valid sample value, the symbology that can carry the
payload, or the missing partner AI. Nothing is applied silently.

The pairing rules are checked locally rather than left to the encoder, because
the encoder's own message ("One of more requisite AIs for AI (21) are missing: 01 OR 03
OR 8006") arrives too late to be actionable:

| AI | needs | why |
|---|---|---|
| `21` serial number | `01`, `03` or `8006` | a serial identifies a unit, so it needs the item it belongs to |
| `393x` price in a currency | `30`, or a `31nn`/`32nn`/`35nn`/`36nn` measure | a unit price needs the quantity it is a price *of* |

**Nothing downstream of generation shows stale output.** The preview and the
expected-result table are produced after validation passes, so a payload with
errors never reaches them — and the previous render must not stay on screen
looking current. When the payload is invalid the preview shows a dashed
placeholder, the expected-result card is dimmed and badged `out of date`, the
preview tabs are **disabled** (they used to look broken: the pressed state moved
while the redraw was skipped), and Download / Copy are disabled with `lastRun`
cleared. One click on a fix restores all four.

**Changed values are marked.** Random sample values are all digit soup, so
*Randomize data* marks the rows whose values changed for 1.4 s and then removes
the marker. It respects `prefers-reduced-motion` by dropping the animation while
keeping the colour change, because the colour is the information.

## Run It

```powershell
python -m http.server 8000
```

Then open `http://localhost:8000/index.html`.

## Test It

```powershell
node test-gs1-payload.cjs
```

For the end-to-end check, serve a copy of the GS1 scanner (the Codepool
`demos/gs1-barcode-scanner/`) and run:

```powershell
node verify-roundtrip.js <generatorUrl> <scannerUrl> [tmpDir]
```

It renders every scenario, reads each PNG out of the canvas, uploads it through
the scanner's own file input, and diffs the reported application identifiers
against the payload that was encoded. Expected result: 11/11.

## Scenarios

| Scenario | Symbology | Elements |
|---|---|---|
| Retail unit | GS1 DataBar Omnidirectional | GTIN |
| Fresh food | GS1 DataBar Expanded Stacked | GTIN, net weight, price |
| Healthcare unit | GS1 DataMatrix | GTIN, expiry, batch, serial |
| Logistics carton | GS1-128 | SSCC |
| ITF-14 carton | ITF-14 | GTIN |
| Order + delivery | GS1-128 | GTIN, batch, order, ship-to, origin |
| Ratio pack | GS1 DataBar Expanded | GTIN, count, best before |
| Returnable asset | GS1 DataMatrix | GRAI |
| Price-marked pack | GS1 DataBar Expanded | GTIN, weight, price in EUR |
| Consumer QR | GS1 QR Code | GTIN, batch, serial |
| Custom | GS1 DataMatrix | anything in the AI table |

## Limitations

- **GS1 Composite is not assembled by this page** — SymbolGen's encoder API supports composite symbols, but the builder here composes GS1 element-string symbols only.
- **DataBar Limited, ITF-14 and EAN-13 encode the GTIN and nothing else**, so
  extra elements are reported as an error rather than dropped.
- **A generated image is not a test of authenticity.** The payload is plaintext,
  so a parseable symbol proves only that it is well formed.
- Sample data only.

## Blog

[How to Generate GS1 Barcodes in JavaScript for Scanner Testing](https://www.dynamsoft.com/codepool/generate-gs1-barcode-javascript.html)

## Online Demo

https://www.dynamsoft.com/codepool/demos/gs1-barcode-generator/
