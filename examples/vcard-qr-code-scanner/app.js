/* vCard QR code generator & scanner — application logic.

   Two modes share one page:
     Generate  contact form -> vCard 3.0 payload -> QR symbol (live preview)
     Scan      camera frames or an image file -> DBR -> vCard parser -> card

   The generator is plain DOM code: `vcard-creator` assembles the payload and
   SymbolGen draws the symbol. The scanner is Dynamsoft Barcode Reader
   behind a CaptureVisionRouter, with CameraEnhancer as the live input. */

import VCard from 'https://cdn.jsdelivr.net/npm/vcard-creator@1.1.0/+esm';

const TEMPLATE = 'ReadSingleBarcode';

/* The hosted demo loads ../shared/analytics.js; the standalone example does not,
   so every call is optional and wrapped — analytics must never break the tool. */
const analytics = window.DemoAnalytics;

function track(method, ...args) {
  try {
    const fn = analytics && analytics[method];
    if (typeof fn === 'function') fn.apply(analytics, args);
  } catch (error) {
    /* ignore */
  }
}

/* Byte capacity of a version-40 QR code in byte mode, per error-correction
   level. Anything above this cannot be encoded at all. */
const QR_CAPACITY = { L: 2953, M: 2331, Q: 1663, H: 1273 };

const SAMPLE_CONTACT = {
  firstName: 'Alex',
  lastName: 'Chen',
  phone: '+1 604 555 0142',
  email: 'alex.chen@dynamsoft.com',
  company: 'Dynamsoft',
  jobTitle: 'Product Engineer',
  website: 'https://www.dynamsoft.com'
};

const FIELDS = ['firstName', 'lastName', 'phone', 'email', 'company', 'jobTitle', 'website'];

const $ = (id) => document.getElementById(id);

const state = {
  cvRouter: null,
  cameraEnhancer: null,
  cameraView: null,
  sdkReady: false,
  cameraOpen: false,
  capturing: false,
  currentVcf: '',
  scannedVcf: '',
  scanningImage: false,
  busy: false
};

/* ─────────────────────────── tabs ─────────────────────────── */

const tabs = Array.from(document.querySelectorAll('.tab'));
const panels = { generate: $('panel-generate'), scan: $('panel-scan') };

function selectTab(name) {
  tabs.forEach((tab) => {
    const active = tab.dataset.panel === name;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  Object.entries(panels).forEach(([key, panel]) => {
    panel.hidden = key !== name;
  });
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTab(tab.dataset.panel));
  tab.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    selectTab(next.dataset.panel);
    next.focus();
  });
});

/* ─────────────────────────── toast ─────────────────────────── */

let toastTimer = 0;

function toast(message, kind = 'info') {
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('is-error', kind === 'error');
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2600);
}

/* ─────────────────────── generator: form ─────────────────────── */

function readForm() {
  const values = {};
  FIELDS.forEach((field) => {
    values[field] = $(field).value.trim();
  });
  return values;
}

function writeForm(values) {
  FIELDS.forEach((field) => {
    $(field).value = values[field] || '';
  });
}

function hasContent(values) {
  return Boolean(values.firstName || values.lastName || values.phone || values.email);
}

function normalizeUrl(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
}

function buildVCard(values) {
  const card = new VCard();
  const fullName = [values.firstName, values.lastName].filter(Boolean).join(' ');

  // vcard-creator 1.x takes option objects, and one invalid value throws for the
  // whole card — so each property is added on its own.
  const add = (fn) => {
    try {
      fn();
    } catch (error) {
      console.warn('Skipped a vCard property:', error.message);
    }
  };

  if (fullName) {
    add(() => card.addName({ givenName: values.firstName, familyName: values.lastName }));
  } else {
    // FN is mandatory in vCard 3.0: fall back to the company or the contact data.
    add(() => card.addFullName(values.company || values.email || values.phone));
  }

  if (values.company) add(() => card.addCompany({ name: values.company }));
  if (values.jobTitle) add(() => card.addJobTitle(values.jobTitle));
  if (values.email) add(() => card.addEmail({ address: values.email, type: ['internet'] }));
  if (values.phone) add(() => card.addPhoneNumber({ number: values.phone, type: ['work', 'voice'] }));
  if (values.website) add(() => card.addUrl({ url: normalizeUrl(values.website), type: ['work'] }));

  return card.toString();
}

function contactLabel(values) {
  const name = [values.firstName, values.lastName].filter(Boolean).join(' ');
  if (name) return name;
  if (values.company) return values.company;
  return values.email || values.phone || '';
}

function setFormHint(message, isError = false) {
  const hint = $('formHint');
  hint.textContent = message || '';
  hint.classList.toggle('is-error', isError);
}

function validateEmail(value) {
  return !value || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function validateWebsite(value) {
  return !value || /^(https?:\/\/)?[\w.-]+\.[a-z]{2,}([/?#].*)?$/i.test(value);
}

/* ────────────────────── generator: QR preview ────────────────────── */

let renderTimer = 0;

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 140);
}

function render() {
  const values = readForm();
  const ecLevel = $('ecLevel').value;
  const limit = QR_CAPACITY[ecLevel];

  $('previewName').textContent = contactLabel(values) || 'Nothing to encode yet';

  // Field-level feedback, but never block typing.
  const emailBad = !validateEmail(values.email);
  const siteBad = !validateWebsite(values.website);
  $('email').closest('.field').classList.toggle('is-invalid', emailBad);
  $('website').closest('.field').classList.toggle('is-invalid', siteBad);
  if (emailBad) {
    setFormHint('That email address is not valid — fix it before sharing the code.');
  } else if (siteBad) {
    setFormHint('The website should look like example.com or https://example.com.');
  } else if (!hasContent(values)) {
    setFormHint('A name, a phone number or an email address is enough to start.');
  } else {
    setFormHint('');
  }

  if (!hasContent(values)) {
    clearSymbol();
    return;
  }

  const vcf = buildVCard(values);
  const bytes = new TextEncoder().encode(vcf).length;
  state.currentVcf = vcf;
  $('rawVcf').textContent = vcf;

  // Capacity meter: green under 60%, orange up to the limit, red past it.
  const ratio = Math.min(bytes / limit, 1);
  const bar = $('capacityBar');
  bar.style.width = `${(ratio * 100).toFixed(1)}%`;
  bar.classList.toggle('is-warn', ratio > 0.6 && ratio <= 1);
  bar.classList.toggle('is-over', bytes > limit);
  $('capacityText').textContent = `${bytes.toLocaleString()} bytes`;
  $('capacityLimit').textContent = `limit ${limit.toLocaleString()} (EC ${ecLevel})`;

  const warning = $('capacityWarning');
  if (bytes > limit) {
    warning.hidden = false;
    warning.textContent =
      `This card needs ${bytes.toLocaleString()} bytes but a QR code at level ${ecLevel} ` +
      `holds ${limit.toLocaleString()}. Drop a field, shorten the website, or lower the error correction.`;
  } else if (bytes > 2000) {
    warning.hidden = false;
    warning.textContent =
      'Over 2 KB: many phone cameras get slow or refuse to read codes this dense. A short URL is the safer payload.';
  } else {
    warning.hidden = true;
  }

  try {
    drawSymbol(vcf, ecLevel);
    enableOutputs(true);
  } catch (error) {
    clearSymbol();
    enableOutputs(false);
    warning.hidden = false;
    warning.textContent = 'The payload is too large for a QR code. Remove a field and try again.';
    console.warn(error);
  }
}

function qrSvg(content, ecLevel, scale, quietZone) {
  const svg = SymbolGen.toSvg({
    symbology: 'qrcode',
    text: content,
    ecLevel: ecLevel,
    scale: scale,
    quietZone: quietZone
  });
  return svg.replace(/<svg([^>]*)>/, function (tag, attrs) {
    return '<svg' + attrs.replace(/ width="[^"]*"/, ' width="100%"').replace(/ height="[^"]*"/, ' height="100%"') + '>';
  });
}

function drawSymbol(content, ecLevel) {
  $('placeHolder').innerHTML = qrSvg(content, ecLevel, 6, 3);
  $('qrEmpty').hidden = true;
}

function clearSymbol() {
  $('placeHolder').innerHTML = '';
  $('qrEmpty').hidden = false;
  $('capacityBar').style.width = '0%';
  $('capacityText').textContent = '0 bytes';
  $('capacityLimit').textContent = '';
  $('capacityWarning').hidden = true;
  enableOutputs(false);
}

function enableOutputs(enabled) {
  ['downloadPngBtn', 'downloadVcfBtn', 'copyVcfBtn'].forEach((id) => {
    $(id).disabled = !enabled;
  });
}

/* The QR symbol is drawn as SVG for the preview. For a download the SVG is
   rasterised at 1024 px, which is what a print or an on-screen card needs. */
async function downloadPng() {
  if (!state.currentVcf) return;
  const svg = qrSvg(state.currentVcf, $('ecLevel').value, 10, 4);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));

  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });

    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size, size);
    context.drawImage(image, 0, 0, size, size);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    saveBlob(blob, `${fileBase()}-qr.png`);
    track('action', 'download_png');
    toast('QR code saved as PNG');
  } catch (error) {
    console.error(error);
    toast('Could not export the QR code', 'error');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function fileBase() {
  const values = readForm();
  const base = [values.firstName, values.lastName]
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return base || 'contact';
}

function downloadVcf() {
  if (!state.currentVcf) return;
  saveBlob(new Blob([state.currentVcf], { type: 'text/vcard' }), `${fileBase()}.vcf`);
  track('action', 'download_vcf');
  toast('.vcf file saved');
}

function saveBlob(blob, filename) {
  const link = document.createElement('a');
  link.style.display = 'none';
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}

async function copyText(text, doneMessage) {
  try {
    await navigator.clipboard.writeText(text);
    toast(doneMessage);
  } catch (error) {
    // Clipboard API needs a secure context; fall back to a hidden textarea.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      toast(doneMessage);
    } catch (fallbackError) {
      toast('Copy failed — select the text and copy it manually', 'error');
    }
    document.body.removeChild(area);
  }
}

/* ─────────────────── generator: sample + .vcf import ─────────────────── */

/* vcf.js returns one entry per property, and a value with a `;` or `,` comes
   back as an array — `N:Chen;Alex;;;` is five parts. Flatten it to the raw
   property value so callers can split it themselves. */
function firstValue(parsed, key) {
  const entry = parsed && parsed[key];
  if (!entry || !entry.length) return '';
  const value = entry[0].value;
  if (Array.isArray(value)) return value.join(';');
  return value == null ? '' : String(value);
}

function importVcf(text) {
  if (!text || !/BEGIN:VCARD/i.test(text)) {
    setFormHint('That file does not look like a vCard.', true);
    toast('No vCard found in that file', 'error');
    return false;
  }

  const parsed = parse(text);
  const values = { firstName: '', lastName: '', phone: '', email: '', company: '', jobTitle: '', website: '' };
  const first = (key) => firstValue(parsed, key);

  const structured = first('n');
  if (structured) {
    const parts = structured.split(';');
    values.lastName = (parts[0] || '').trim();
    values.firstName = (parts[1] || '').trim();
  }
  if (!values.firstName && !values.lastName && first('fn')) {
    const parts = first('fn').trim().split(/\s+/);
    values.firstName = parts[0] || '';
    values.lastName = parts.slice(1).join(' ');
  }

  values.phone = first('tel');
  values.email = first('email');
  values.company = first('org');
  values.jobTitle = first('title');
  values.website = first('url');

  writeForm(values);
  render();
  track('action', 'import_vcf');
  toast('Contact imported from the .vcf file');
  return true;
}

$('loadVcfBtn').addEventListener('click', () => $('vcfFileInput').click());

$('vcfFileInput').addEventListener('change', () => {
  const file = $('vcfFileInput').files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => importVcf(String(reader.result));
  reader.onerror = () => toast('Could not read that file', 'error');
  reader.readAsText(file);
  $('vcfFileInput').value = '';
});

$('fillSampleBtn').addEventListener('click', () => {
  writeForm(SAMPLE_CONTACT);
  render();
  track('action', 'fill_sample');
  toast('Sample contact loaded — edit anything you like');
});

FIELDS.forEach((field) => $(field).addEventListener('input', scheduleRender));
$('ecLevel').addEventListener('change', render);
$('downloadPngBtn').addEventListener('click', downloadPng);
$('downloadVcfBtn').addEventListener('click', downloadVcf);
$('copyVcfBtn').addEventListener('click', () => copyText(state.currentVcf, 'vCard text copied'));

/* ─────────────────────────── scanner: SDK ─────────────────────────── */

/* The hosted demo runs on the Codepool license, which is bound to dynamsoft.com.
   Anywhere else — localhost, a fork, a plain file server — that key cannot
   activate, so fall back to the SDK's public trial key and keep the page usable
   instead of showing an activation error. */
const BOUND_HOSTS = ['dynamsoft.com'];
const CODEPOOL_LICENSE_KEY =
  'DLS2eyJoYW5kc2hha2VDb2RlIjoiMjAwMDAwLTEwMTY0ODQ5MCIsIm1haW5TZXJ2ZXJVUkwiOiJodHRwczovL21sdHMuZHluYW1zb2Z0LmNvbS8iLCJvcmdhbml6YXRpb25JRCI6IjIwMDAwMCIsInN0YW5kYnlTZXJ2ZXJVUkwiOiJodHRwczovL3NsdHMuZHluYW1zb2Z0LmNvbS8iLCJjaGVja0NvZGUiOjE0MDA4MDY1Mjl9';
const TRIAL_LICENSE_KEY =
  'DLS2eyJoYW5kc2hha2VDb2RlIjoiMjAwMDAxLTE2NDk4Mjk3OTI2MzUiLCJvcmdhbml6YXRpb25JRCI6IjIwMDAwMSIsInNlc3Npb25QYXNzd29yZCI6IndTcGR6Vm05WDJrcEQ5YUoifQ==';

function resolveLicenseKey() {
  const host = window.location.hostname.toLowerCase();
  const bound = BOUND_HOSTS.some((name) => host === name || host.endsWith(`.${name}`));
  if (bound) return CODEPOOL_LICENSE_KEY;
  console.info(`[demo] Codepool license is bound to ${BOUND_HOSTS.join(', ')}; using the SDK trial key on "${host}".`);
  track('action', 'license_fallback', { host });
  return TRIAL_LICENSE_KEY;
}

function setStatus(text, kind = 'idle') {
  $('scanStatusText').textContent = text;
  const status = $('scanStatus');
  status.classList.toggle('is-live', kind === 'live');
  status.classList.toggle('is-hit', kind === 'hit');
  status.classList.toggle('is-error', kind === 'error');
}

async function initScanner() {
  setStatus('Initializing the barcode SDK…');
  const startedAt = performance.now();
  try {
    await Dynamsoft.License.LicenseManager.initLicense(resolveLicenseKey(), true);
    Dynamsoft.Core.CoreModule.loadWasm(['dbr']);

    state.cvRouter = await Dynamsoft.CVR.CaptureVisionRouter.createInstance();

    state.cameraView = await Dynamsoft.DCE.CameraView.createInstance();
    state.cameraEnhancer = await Dynamsoft.DCE.CameraEnhancer.createInstance(state.cameraView);
    $('cameraView').append(state.cameraView.getUIElement());
    state.cvRouter.setInput(state.cameraEnhancer);

    // The page draws its own frame and scan line; the bundle's scan-region mask
    // would be a second, slightly shifted set of guides on top of them.
    try {
      state.cameraEnhancer.setScanRegionMaskVisible(false);
    } catch (error) {
      console.warn('Scan region mask not adjustable:', error.message);
    }

    // One contact per code: cross-verification kills single-frame misreads,
    // deduplication stops the same card from firing on every frame.
    const filter = new Dynamsoft.Utility.MultiFrameResultCrossFilter();
    filter.enableResultCrossVerification('barcode', true);
    filter.enableResultDeduplication('barcode', true);
    await state.cvRouter.addResultFilter(filter);

    state.cvRouter.addResultReceiver({
      onDecodedBarcodesReceived: (result) => handleResult(result, 'camera')
    });

    state.sdkReady = true;
    track('ready', performance.now() - startedAt);
    setStatus('Ready — start the camera or pick an image');
    $('startScanBtn').disabled = false;
    $('readFromImageBtn').disabled = false;
    $('trySampleBtn').disabled = false;
    $('idleStartBtn').disabled = false;
    $('idleSampleBtn').disabled = false;
  } catch (error) {
    console.error(error);
    track('error', 'init', error && error.message);
    setStatus('The barcode SDK failed to load — check the network and reload', 'error');
  }
}

/* ─────────────────────────── scanner: camera ─────────────────────────── */

async function startCamera() {
  if (!state.sdkReady || state.busy) return;
  state.busy = true;
  $('startScanBtn').disabled = true;
  setStatus('Requesting the camera…');

  try {
    clearImagePreview();
    await state.cameraEnhancer.open();
    state.cameraOpen = true;
    $('vfIdle').hidden = true;
    $('vfOverlay').hidden = false;
    await state.cvRouter.startCapturing(TEMPLATE);
    state.capturing = true;
    track('start', 'camera', 'camera');
    setStatus('Scanning — hold a vCard QR code in frame', 'live');
    $('startScanBtn').textContent = 'Stop camera';
    showControls();
  } catch (error) {
    console.error(error);
    const name = error && error.name ? error.name : '';
    track('error', 'camera', name || 'camera_failed');
    const denied = name === 'NotAllowedError' || name === 'PermissionDeniedError';
    setStatus(
      denied
        ? 'Camera permission was blocked — allow it in the browser settings'
        : 'The camera could not be opened — try the sample card or an image',
      'error'
    );
    if (!denied) toast('Camera unavailable — the sample card still works', 'error');
  } finally {
    state.busy = false;
    $('startScanBtn').disabled = false;
  }
}

async function stopCamera() {
  if (!state.cameraOpen) return;
  state.busy = true;
  try {
    await state.cvRouter.stopCapturing();
    await state.cameraEnhancer.close();
  } catch (error) {
    console.warn(error);
  }
  state.capturing = false;
  state.cameraOpen = false;
  $('vfOverlay').hidden = true;
  $('vfIdle').hidden = false;
  $('startScanBtn').textContent = 'Start camera';
  setStatus('Camera off');
  showControls();
  state.busy = false;
}

async function toggleCamera() {
  if (state.cameraOpen) {
    await stopCamera();
  } else {
    await startCamera();
  }
}

/* ─────────────────────────── scanner: images ─────────────────────────── */

function showControls() {
  const hasVisual = state.cameraOpen || !$('imagePreview').hidden;
  $('scannerControls').classList.toggle('is-hidden', !hasVisual);
}

function showImagePreview(blob) {
  const image = $('imagePreview');
  if (image.dataset.url) URL.revokeObjectURL(image.dataset.url);
  const url = URL.createObjectURL(blob);
  image.dataset.url = url;
  image.src = url;
  image.hidden = false;
  // The stage takes the shape of the image instead of letterboxing a wide
  // screenshot inside the 4:3 camera frame.
  $('viewFinder').classList.add('is-image');
  $('vfIdle').hidden = true;
  $('vfOverlay').hidden = true;
  showControls();
}

function clearImagePreview() {
  const image = $('imagePreview');
  image.hidden = true;
  image.removeAttribute('src');
  $('viewFinder').classList.remove('is-image');
  if (image.dataset.url) {
    URL.revokeObjectURL(image.dataset.url);
    delete image.dataset.url;
  }
  $('vfIdle').hidden = state.cameraOpen;
  showControls();
}

async function decodeImage(blob, sourceLabel) {
  if (!state.sdkReady || state.busy) return;
  state.busy = true;
  state.scanningImage = true;
  showImagePreview(blob);
  track('start', 'image', sourceLabel);
  $('readFromImageBtn').disabled = true;
  $('trySampleBtn').disabled = true;
  setStatus(`Decoding ${sourceLabel}…`);

  try {
    let result;
    try {
      result = await state.cvRouter.capture(blob, TEMPLATE);
    } catch (blobError) {
      // Some builds reject a Blob here; a canvas is always accepted.
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      result = await state.cvRouter.capture(canvas, TEMPLATE);
    }
    handleResult(result, 'image');
  } catch (error) {
    console.error(error);
    setStatus('That image could not be decoded', 'error');
    showError('That image could not be read. Try a sharper photo with the QR code filling the frame.');
  } finally {
    state.scanningImage = false;
    state.busy = false;
    $('readFromImageBtn').disabled = false;
    $('trySampleBtn').disabled = false;
  }
}

async function scanSampleCard() {
  try {
    const response = await fetch('samples/sample-card.png');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await decodeImage(await response.blob(), 'the sample card');
  } catch (error) {
    console.error(error);
    toast('The bundled sample image is missing', 'error');
  }
}

$('startScanBtn').addEventListener('click', toggleCamera);
$('idleStartBtn').addEventListener('click', toggleCamera);
$('idleSampleBtn').addEventListener('click', scanSampleCard);
$('trySampleBtn').addEventListener('click', scanSampleCard);

$('readFromImageBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', () => {
  const file = $('fileInput').files[0];
  if (file) decodeImage(file, 'the image');
  $('fileInput').value = '';
});

const viewFinder = $('viewFinder');
['dragenter', 'dragover'].forEach((type) => {
  viewFinder.addEventListener(type, (event) => {
    event.preventDefault();
    viewFinder.classList.add('is-dragover');
  });
});
['dragleave', 'dragend', 'drop'].forEach((type) => {
  viewFinder.addEventListener(type, (event) => {
    event.preventDefault();
    viewFinder.classList.remove('is-dragover');
  });
});
viewFinder.addEventListener('drop', (event) => {
  const file = event.dataTransfer && event.dataTransfer.files[0];
  if (file) decodeImage(file, 'the dropped image');
});

/* ─────────────────────────── scanner: results ─────────────────────────── */

const ICONS = {
  phone: 'M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .6 3.6 1 1 0 0 1-.25 1l-2.25 2.2z',
  email: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6zm2 .5v.4l7 4.6 7-4.6v-.4H5zm14 2.7-6.4 4.2a1 1 0 0 1-1.1 0L5 9.2V18h14V9.2z',
  website: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm6.9 9h-3a15.5 15.5 0 0 0-1.4-5.3A8 8 0 0 1 18.9 11zM12 4.1c.9 1.3 1.6 3.6 1.8 6.9h-3.6c.2-3.3.9-5.6 1.8-6.9zM9.5 5.7A15.5 15.5 0 0 0 8.1 11h-3a8 8 0 0 1 4.4-5.3zM5.1 13h3a15.5 15.5 0 0 0 1.4 5.3A8 8 0 0 1 5.1 13zm5.1 0h3.6c-.2 3.3-.9 5.6-1.8 6.9-.9-1.3-1.6-3.6-1.8-6.9zm4.4 5.3A15.5 15.5 0 0 0 15.9 13h3a8 8 0 0 1-4.3 5.3z',
  company: 'M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v3h3a2 2 0 0 1 2 2v11h-6v-3h-4v3H4zm2-2h4v-3h4v3h2V10h-3V5H6v14zm2-10h2v2H8v-2zm0 4h2v2H8v-2zm0-8h2v2H8V5z',
  title: 'M9 4h6v2h-2v12h2v2H9v-2h2V6H9V4z'
};

function avatarInitials(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'VC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function renderContact(info) {
  $('resultCard').hidden = false;
  $('resultEmpty').hidden = true;
  $('resultError').hidden = true;

  const name = info.name || info.company || info.email || 'Contact';
  $('resultName').textContent = name;

  const subtitle = info.title || info.company || '';
  $('resultTitle').textContent = subtitle;
  $('resultAvatar').textContent = avatarInitials(name);

  const rows = [];
  if (info.company && info.company !== name) {
    rows.push(row('company', 'Company', info.company));
  }
  if (info.title) rows.push(row('title', 'Job title', info.title));
  if (info.phone) rows.push(row('phone', 'Phone', info.phone, `tel:${info.phone.replace(/[^\d+]/g, '')}`));
  if (info.email) rows.push(row('email', 'Email', info.email, `mailto:${info.email}`));
  if (info.website) {
    const href = /^https?:\/\//i.test(info.website) ? info.website : `https://${info.website}`;
    rows.push(row('website', 'Website', info.website, href, true));
  }

  $('resultRows').innerHTML = rows.join('');
}

function row(icon, label, value, href, external = false) {
  const target = external ? ' target="_blank" rel="noopener"' : '';
  const body = href
    ? `<a class="value" href="${escapeHtml(href)}"${target}>${escapeHtml(value)}</a>`
    : `<span class="value">${escapeHtml(value)}</span>`;
  return `<li><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="${ICONS[icon]}"/></svg>
    <div><span class="label">${label}</span>${body}</div></li>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

function showError(message, rawText) {
  $('resultCard').hidden = false;
  $('resultEmpty').hidden = true;
  $('resultError').hidden = false;
  $('resultError').textContent = message;
  $('resultRows').innerHTML = '';
  $('resultName').textContent = 'Not a vCard';
  $('resultTitle').textContent = '';
  $('resultAvatar').textContent = '!';
  $('rawScanned').textContent = rawText || '';
  $('downloadBtn').disabled = true;
  $('shareBtn').disabled = true;
  $('copyRawBtn').disabled = !rawText;
}

function resetScan() {
  $('resultCard').hidden = true;
  $('resultRows').innerHTML = '';
  $('resultError').hidden = true;
  $('resultEmpty').hidden = false;
  $('rawScanned').textContent = '';
  state.scannedVcf = '';
  clearImagePreview();
  if (state.cameraOpen && !state.capturing) {
    state.cvRouter.startCapturing(TEMPLATE);
    state.capturing = true;
    setStatus('Scanning — hold a vCard QR code in frame', 'live');
  } else if (!state.cameraOpen) {
    setStatus('Camera off — start it again or scan another image');
  }
}

/* The camera receiver hands over a DecodedBarcodesResult, while capture()
   returns a CapturedResult whose barcode items sit one level down. Both arrive
   here, so the shape is normalised once. */
function barcodeItems(result) {
  if (!result) return [];
  if (Array.isArray(result.barcodeResultItems)) return result.barcodeResultItems;
  const decoded = result.decodedBarcodesResult;
  if (decoded && Array.isArray(decoded.barcodeResultItems)) return decoded.barcodeResultItems;
  return (result.items || []).filter((item) => typeof item.text === 'string' && item.text);
}

function handleResult(result, source) {
  const items = barcodeItems(result);
  if (!items.length) {
    if (source === 'image') {
      track('fail', 'image', 'image');
      setStatus('No barcode found in that image', 'error');
      showError('No barcode was found. Use a sharper photo, or one where the entire QR code is visible.');
    }
    return;
  }

  const text = items[0].text;

  if (!/BEGIN:VCARD/i.test(text)) {
    if (source === 'camera') {
      // A plain QR code in front of the camera should not stop the scan; the
      // user is still aiming at the card.
      setStatus('That code is not a vCard — keep looking', 'error');
    } else {
      setStatus('Decoded, but it is not a vCard', 'error');
      showError('That QR code decoded fine, but it does not contain vCard data.', text);
    }
    return;
  }

  let parsed;
  try {
    parsed = parse(text);
  } catch (error) {
    console.warn(error);
    setStatus('Decoded, but the vCard could not be parsed', 'error');
    showError('The code is a vCard, but the parser could not read it.', text);
    return;
  }

  const first = (key) => firstValue(parsed, key);

  const given = first('n');
  let name = first('fn');
  if (!name && given) {
    const parts = given.split(';');
    name = [parts[1], parts[0]].filter(Boolean).join(' ');
  }

  const info = {
    name,
    company: first('org'),
    title: first('title'),
    phone: first('tel'),
    email: first('email'),
    website: first('url')
  };

  state.scannedVcf = text;
  $('rawScanned').textContent = text;
  renderContact(info);
  $('downloadBtn').disabled = false;
  $('shareBtn').disabled = false;
  $('copyRawBtn').disabled = false;

  if (source === 'camera' && state.capturing) {
    state.cvRouter.stopCapturing();
    state.capturing = false;
    $('startScanBtn').textContent = 'Restart camera';
  }
  track('success', source, source);
  setStatus('Contact captured — check the card on the right', 'hit');
  toast('vCard decoded');
}

$('downloadBtn').addEventListener('click', () => {
  if (!state.scannedVcf) return;
  saveBlob(new Blob([state.scannedVcf], { type: 'text/vcard' }), 'scanned.vcf');
  toast('.vcf file saved');
});

$('shareBtn').addEventListener('click', async () => {
  if (!state.scannedVcf) return;
  const file = new File([state.scannedVcf], 'contact.vcf', { type: 'text/vcard' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Contact card' });
    } catch (error) {
      if (error.name !== 'AbortError') toast('Sharing failed', 'error');
    }
  } else {
    toast('This browser cannot share files — download the .vcf instead', 'error');
  }
});

$('copyRawBtn').addEventListener('click', () => {
  const text = state.scannedVcf || $('rawScanned').textContent;
  if (text) copyText(text, 'vCard text copied');
});

$('resetScanBtn').addEventListener('click', resetScan);

/* ─────────────────────────── boot ─────────────────────────── */

['startScanBtn', 'readFromImageBtn', 'trySampleBtn', 'idleStartBtn', 'idleSampleBtn'].forEach((id) => {
  $(id).disabled = true;
});

clearSymbol();
setFormHint('');
initScanner();
