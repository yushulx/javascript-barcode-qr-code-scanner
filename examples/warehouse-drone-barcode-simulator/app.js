/*
 * Warehouse Drone Barcode Simulator — page controller.
 *
 * Three loops share one WebGL scene:
 *   - requestAnimationFrame renders the 3D aisle at display refresh rate;
 *   - the scan pump copies a 1280x720 frame roughly six times per second and
 *     sends it through the lightweight on-device template;
 *   - a capture click freezes the pose, scores the same pose at 720p, renders
 *     a 2560x1440 / 3840x2160 still and sends that through the heavy template.
 */
import {
  createSimulator,
  LIVE_EXPOSURE_SECONDS,
  STILL_EXPOSURE_SECONDS,
  DEFAULT_HEIGHT,
  DEFAULT_YAW,
  DEFAULT_PITCH
} from './drone-scene.js?v=20261229a';

/* The HUD draws every box in a virtual 1280x720 frame, whatever resolution the
   live camera or the still capture ran at. */
const HUD_W = 1280;
const HUD_H = 720;
const FRAME_INTERVAL = 150; // ms between sampled frames (~6.6 scans/s)
const AVERAGE_WINDOW = 10;

/* Live camera sensor sizes for the on-device fast scan. */
const LIVE_RESOLUTIONS = {
  '640x360': { width: 640, height: 360, label: '640\u00d7360' },
  '1280x720': { width: 1280, height: 720, label: '1280\u00d7720' },
  '1920x1080': { width: 1920, height: 1080, label: '1920\u00d71080' }
};

const CAPTURE_RESOLUTIONS = {
  '2560x1440': { width: 2560, height: 1440, label: '2560\u00d71440' },
  '3840x2160': { width: 3840, height: 2160, label: '3840\u00d72160' }
};

const FORMAT_LABELS = {
  CODE_128: 'C128',
  GS1_128: 'GS1-128',
  QR_CODE: 'QR',
  DATAMATRIX: 'DM'
};

function shortFormat(format) {
  return FORMAT_LABELS[format] || String(format || '').slice(0, 6);
}

function $(id) {
  return document.getElementById(id);
}

const dom = {
  app: $('app'),
  viewport: $('viewport'),
  sceneCanvas: $('scene-canvas'),
  hudCanvas: $('hud-canvas'),
  loadingOverlay: $('loading-overlay'),
  loadingTitle: $('loading-title'),
  loadingText: $('loading-text'),
  loadingBar: $('loading-bar'),
  loadingProgress: $('loading-progress'),
  errorOverlay: $('error-overlay'),
  errorText: $('error-text'),
  retryButton: $('retry-button'),
  liveChip: $('live-chip'),
  liveLabel: $('live-label'),
  liveMeta: $('live-meta'),
  inviewChip: $('inview-chip'),
  toggleButton: $('toggle-button'),
  toggleLabel: $('toggle-label'),
  captureButton: $('capture-button'),
  captureLabel: $('capture-label'),
  resolutionSelect: $('resolution-select'),
  liveResolutionSelect: $('live-resolution-select'),
  copyButton: $('copy-button'),
  copyLabel: $('copy-label'),
  restartButton: $('restart-button'),
  fastPill: $('fast-pill'),
  fastCaption: $('fast-caption'),
  fastCount: $('fast-count'),
  fastInframe: $('fast-inframe'),
  fastMs: $('fast-ms'),
  fastAvg: $('fast-avg'),
  hiresPill: $('hires-pill'),
  hiresDim: $('hires-dim'),
  hiresCount: $('hires-count'),
  hiresInframe: $('hires-inframe'),
  hiresMs: $('hires-ms'),
  hiresDelta: $('hires-delta'),
  speedRange: $('speed-range'),
  speedValue: $('speed-value'),
  standoffRange: $('standoff-range'),
  standoffValue: $('standoff-value'),
  glareRange: $('glare-range'),
  glareValue: $('glare-value'),
  heightRange: $('height-range'),
  heightValue: $('height-value'),
  yawRange: $('yaw-range'),
  yawValue: $('yaw-value'),
  pitchRange: $('pitch-range'),
  pitchValue: $('pitch-value'),
  resetView: $('reset-view'),
  scanLog: $('scan-log'),
  uniqueCount: $('unique-count'),
  logEmpty: $('log-empty'),
  clearLog: $('clear-log'),
  fullscreenButton: $('fullscreen-button'),
  exportFrameButton: $('export-frame-button'),
  toast: $('toast'),
  fastTemplateExport: $('fast-template-export'),
  fastTemplateImport: $('fast-template-import'),
  fastTemplateFile: $('fast-template-file'),
  hiresTemplateExport: $('hires-template-export'),
  hiresTemplateImport: $('hires-template-import'),
  hiresTemplateFile: $('hires-template-file')
};

const frameCanvas = document.createElement('canvas');
frameCanvas.width = 1280;
frameCanvas.height = 720;
const hiresCanvas = document.createElement('canvas');

const state = {
  ready: false,
  playing: true,
  capturing: false,
  fastBusy: false,
  templateBusy: false,
  hasScanError: false,
  fast: {
    count: 0,
    inFrame: 0,
    ms: 0,
    samples: [],
    boxes: [],
    frames: 0,
    frameTimes: []
  },
  hires: null, // { width, height, count, inFrame, ms, fastCount, boxes }
  live: LIVE_RESOLUTIONS['1280x720'],
  codes: new Map(),
  nextOrder: 0,
  logDirty: true,
  loopGeneration: 0,
  loopTimer: null
};

let scene = null;
let hudResizePending = true;

/* -------------------------------------------------------------------- ui */

function setLoading(title, text, percent) {
  if (title) dom.loadingTitle.textContent = title;
  if (text) dom.loadingText.textContent = text;
  const pct = Math.max(0, Math.min(100, percent));
  dom.loadingBar.style.width = pct + '%';
  dom.loadingProgress.setAttribute('aria-valuenow', String(Math.round(pct)));
}

function showFatal(error) {
  dom.loadingOverlay.hidden = true;
  dom.errorText.textContent = (error && error.message) || String(error);
  dom.errorOverlay.hidden = false;
  dom.app.setAttribute('aria-busy', 'false');
}

function hideFatal() {
  dom.errorOverlay.hidden = true;
}

function formatMs(ms) {
  if (!isFinite(ms)) return '\u2013';
  return ms >= 100 ? Math.round(ms) + ' ms' : (Math.round(ms * 10) / 10) + ' ms';
}

function setCaptureBusy(busy) {
  dom.captureButton.disabled = busy || !state.ready;
  dom.resolutionSelect.disabled = busy || !state.ready;
  dom.liveResolutionSelect.disabled = busy || !state.ready;
  dom.copyButton.disabled = !state.ready;
  dom.captureButton.classList.toggle('is-busy', busy);
  if (busy) {
    dom.captureLabel.textContent = 'Capturing\u2026';
  } else {
    updateCaptureLabel();
  }
  syncActionButtons();
}

function syncActionButtons() {
  const disabled = !state.ready || state.capturing || state.templateBusy;
  dom.exportFrameButton.disabled = disabled;
  dom.fastTemplateExport.disabled = disabled;
  dom.fastTemplateImport.disabled = disabled;
  dom.hiresTemplateExport.disabled = disabled;
  dom.hiresTemplateImport.disabled = disabled;
}

let toastTimer = null;

function showToast(message, isError) {
  dom.toast.textContent = message;
  dom.toast.classList.toggle('is-error', Boolean(isError));
  dom.toast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { dom.toast.hidden = true; }, isError ? 4200 : 2400);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
}

function updateCaptureLabel() {
  const res = CAPTURE_RESOLUTIONS[dom.resolutionSelect.value] || CAPTURE_RESOLUTIONS['2560x1440'];
  dom.captureLabel.textContent = 'Capture ' + res.label;
  if (!state.hires) dom.hiresDim.textContent = res.label + ' still on demand';
}

/* ------------------------------------------------------------------ codes */

function codeKey(item) {
  return (item.format || '') + '|' + item.text;
}

function dedupeItems(items) {
  const map = new Map();
  items.forEach(function (item) {
    const key = codeKey(item);
    const existing = map.get(key);
    if (!existing || (item.confidence || 0) > (existing.confidence || 0)) {
      map.set(key, item);
    }
  });
  return Array.from(map.values());
}

function registerCode(item, source) {
  const key = codeKey(item);
  let entry = state.codes.get(key);
  let isNew = false;
  if (!entry) {
    entry = {
      key: key,
      text: item.text,
      format: item.format,
      fast: false,
      hires: false,
      confidence: 0,
      order: state.nextOrder++
    };
    state.codes.set(key, entry);
    isNew = true;
  }
  let flagChanged = false;
  if (source === 'fast' && !entry.fast) {
    entry.fast = true;
    flagChanged = true;
  }
  if (source === 'hires' && !entry.hires) {
    entry.hires = true;
    flagChanged = true;
  }
  if (typeof item.confidence === 'number') {
    entry.confidence = Math.max(entry.confidence, item.confidence);
  }
  if (isNew || flagChanged) state.logDirty = true;
  return isNew;
}

function renderLog() {
  if (!state.logDirty) return;
  state.logDirty = false;
  const entries = Array.from(state.codes.values()).sort(function (a, b) {
    return b.order - a.order;
  });
  dom.uniqueCount.textContent = entries.length + ' unique';
  dom.logEmpty.hidden = entries.length > 0;
  dom.clearLog.hidden = entries.length === 0;

  const fragment = document.createDocumentFragment();
  entries.slice(0, 80).forEach(function (entry) {
    const li = document.createElement('li');
    const format = document.createElement('span');
    format.className = 'dws-log-format';
    format.dataset.format = entry.format;
    format.textContent = shortFormat(entry.format);
    const text = document.createElement('span');
    text.className = 'dws-log-text';
    text.textContent = entry.text;
    text.title = entry.text + '  \u00b7  confidence ' + Math.round(entry.confidence || 0);
    const srcs = document.createElement('span');
    srcs.className = 'dws-log-src';
    const fastTag = document.createElement('span');
    fastTag.className = 'dws-src-tag' + (entry.fast ? ' is-fast' : '');
    fastTag.textContent = '720p';
    fastTag.title = entry.fast ? 'Read by the 720p fast scan' : 'Not read at 720p';
    const hiresTag = document.createElement('span');
    hiresTag.className = 'dws-src-tag' + (entry.hires ? ' is-hires' : '');
    hiresTag.textContent = 'Hi-res';
    hiresTag.title = entry.hires ? 'Read by a high-resolution capture' : 'Not read by a high-resolution capture yet';
    srcs.appendChild(fastTag);
    srcs.appendChild(hiresTag);
    li.appendChild(format);
    li.appendChild(text);
    li.appendChild(srcs);
    fragment.appendChild(li);
  });
  dom.scanLog.replaceChildren(fragment);
}

/* -------------------------------------------------------------------- hud */

function boxTag(ctx, box, color, text) {
  const label = text.length > 22 ? text.slice(0, 21) + '\u2026' : text;
  ctx.font = '600 19px "Open Sans", Arial, sans-serif';
  const width = Math.min(360, ctx.measureText(label).width + 16);
  let minX = Infinity;
  let minY = Infinity;
  box.points.forEach(function (point) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
  });
  const x = Math.max(4, Math.min(HUD_W - width - 4, minX));
  const y = Math.max(26, minY - 30);
  ctx.fillStyle = 'rgba(6, 12, 22, 0.84)';
  ctx.beginPath();
  ctx.roundRect(x, y - 24, width, 26, 5);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(label, x + 8, y - 10);
}

function drawBoxes(ctx, boxes, stroke, fill) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  boxes.forEach(function (box) {
    if (!box.points || box.points.length < 3) return;
    ctx.beginPath();
    box.points.forEach(function (point, index) {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = 'rgba(4, 9, 16, 0.62)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 3.5;
    ctx.stroke();
  });
}

function drawTags(ctx, boxes, color, limit) {
  boxes.slice(0, limit).forEach(function (box) {
    if (box.points && box.points.length >= 3) boxTag(ctx, box, color, box.text || '');
  });
}

function drawHud() {
  const canvas = dom.hudCanvas;
  if (!canvas.width || !canvas.height) return;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // Draw in virtual 1280x720 frame coordinates; the canvas is 16:9 like the viewport.
  ctx.setTransform(canvas.width / HUD_W, 0, 0, canvas.height / HUD_H, 0, 0);

  const fastBoxes = state.fast.boxes;
  const heavyBoxes = state.hires ? state.hires.boxes : [];
  drawBoxes(ctx, fastBoxes, '#2dd4bf', 'rgba(45, 212, 191, 0.14)');
  if (heavyBoxes.length) {
    drawBoxes(ctx, heavyBoxes, '#fbbf24', 'rgba(251, 191, 36, 0.12)');
    // While the high-res overlay is on screen, tag only what it recovered.
    const fastTexts = new Set(fastBoxes.map(function (box) { return box.text; }));
    const recovered = heavyBoxes.filter(function (box) { return !fastTexts.has(box.text); });
    drawTags(ctx, recovered, '#fbbf24', 8);
  } else {
    drawTags(ctx, fastBoxes, '#2dd4bf', 6);
  }
}

function resizeHud() {
  const rect = dom.viewport.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(2, Math.round(rect.width * dpr));
  const height = Math.max(2, Math.round(rect.height * dpr));
  if (dom.hudCanvas.width !== width || dom.hudCanvas.height !== height) {
    dom.hudCanvas.width = width;
    dom.hudCanvas.height = height;
  }
}

/* ------------------------------------------------------------------ scan */

function scanRate() {
  const times = state.fast.frameTimes;
  if (times.length < 2) return 0;
  const span = times[times.length - 1] - times[0];
  if (span <= 0) return 0;
  return (times.length - 1) * 1000 / span;
}

function updateFastCard() {
  dom.fastCount.textContent = String(state.fast.count);
  dom.fastInframe.textContent = String(state.fast.inFrame);
  dom.fastMs.textContent = formatMs(state.fast.ms);
  if (state.fast.samples.length) {
    const sum = state.fast.samples.reduce(function (total, value) { return total + value; }, 0);
    dom.fastAvg.textContent = formatMs(sum / state.fast.samples.length);
  }
  const rate = scanRate();
  dom.fastCaption.textContent = state.live.label + ' frames' + (rate > 0 ? ' \u00b7 ' + (Math.round(rate * 10) / 10) + ' scans/s' : '');
  dom.inviewChip.textContent = 'in frame ' + state.fast.inFrame;
}

function updateHiresCard() {
  const capture = state.hires;
  if (!capture) return;
  dom.hiresCount.textContent = String(capture.count);
  dom.hiresInframe.textContent = String(capture.inFrame);
  dom.hiresMs.textContent = formatMs(capture.ms);
  dom.hiresDim.textContent = capture.width + '\u00d7' + capture.height + ' still \u00b7 '
    + (capture.width * capture.height / 1e6).toFixed(1) + ' MP';
  dom.hiresPill.textContent = 'captured';
  dom.hiresPill.classList.add('is-active');
  const delta = capture.count - capture.fastCount;
  if (delta > 0) dom.hiresDelta.textContent = '+' + delta + ' vs 720p';
  else if (delta === 0) dom.hiresDelta.textContent = 'same as 720p';
  else dom.hiresDelta.textContent = delta + ' vs 720p';
}

function toHudPoints(points, frameWidth) {
  const scale = HUD_W / frameWidth;
  return points.map(function (point) {
    return { x: point.x * scale, y: point.y * scale };
  });
}

function applyFastResult(result, inFrameCount) {
  const items = dedupeItems(result.items);
  state.fast.count = items.length;
  state.fast.inFrame = inFrameCount;
  state.fast.ms = result.ms;
  state.fast.frames += 1;
  state.fast.samples.push(result.ms);
  if (state.fast.samples.length > AVERAGE_WINDOW) state.fast.samples.shift();
  state.fast.frameTimes.push(performance.now());
  if (state.fast.frameTimes.length > 8) state.fast.frameTimes.shift();
  state.fast.boxes = items.map(function (item) {
    return { points: toHudPoints(item.points, state.live.width), text: item.text };
  });
  items.forEach(function (item) {
    registerCode(item, 'fast');
  });
  updateFastCard();
  renderLog();
}

async function runFastFrame(force) {
  if (!state.ready || state.fastBusy || (state.capturing && !force)) return null;
  state.fastBusy = true;
  try {
    // The WebGL buffer is the live camera frame (640x360 / 1280x720 / 1920x1080);
    // copy it with motion blur and hand that exact frame to the fast template.
    scene.blitTo(frameCanvas);
    const inFrame = scene.labelsInFrame().length;
    const result = await window.DroneSdk.capture(frameCanvas, window.DroneSdk.FAST_TEMPLATE);
    if (!state.ready) return null;
    applyFastResult(result, inFrame);
    return result;
  } catch (error) {
    if (!state.hasScanError) {
      state.hasScanError = true;
      console.error('[drone-sim] fast scan failed', error);
      showFatal(error);
    }
    return null;
  } finally {
    state.fastBusy = false;
  }
}

function scheduleLoop() {
  state.loopGeneration += 1;
  const generation = state.loopGeneration;
  if (state.loopTimer) {
    clearTimeout(state.loopTimer);
    state.loopTimer = null;
  }
  if (!state.ready || !state.playing || state.capturing) return;

  const tick = async function () {
    if (generation !== state.loopGeneration) return;
    if (!state.ready || !state.playing || state.capturing) return;
    const started = performance.now();
    await runFastFrame();
    if (generation !== state.loopGeneration) return;
    if (!state.ready || !state.playing || state.capturing) return;
    const wait = Math.max(0, FRAME_INTERVAL - (performance.now() - started));
    state.loopTimer = setTimeout(tick, wait);
  };
  state.loopTimer = setTimeout(tick, 0);
}

function waitForIdle() {
  return new Promise(function (resolve) {
    const check = function () {
      if (!state.fastBusy) resolve();
      else setTimeout(check, 20);
    };
    check();
  });
}

async function captureStill() {
  if (!state.ready || state.capturing || state.templateBusy) return;
  const resolution = CAPTURE_RESOLUTIONS[dom.resolutionSelect.value] || CAPTURE_RESOLUTIONS['2560x1440'];
  state.capturing = true;
  setCaptureBusy(true);
  if (state.playing) setPlaying(false);
  try {
    await waitForIdle();
    // 1) score the frozen pose on the 720p fast pipeline
    await runFastFrame(true);
    const fastCount = state.fast.count;

    // 2) render the same pose as a still and decode with the heavy template
    scene.renderHighRes(resolution.width, resolution.height);
    scene.blitTo(hiresCanvas, resolution.width, resolution.height, STILL_EXPOSURE_SECONDS);
    scene.restoreDisplay();

    const inFrame = scene.labelsInFrame().length;
    const result = await window.DroneSdk.capture(hiresCanvas, window.DroneSdk.HIRES_TEMPLATE);
    const items = dedupeItems(result.items);
    items.forEach(function (item) {
      registerCode(item, 'hires');
    });

    state.hires = {
      width: resolution.width,
      height: resolution.height,
      count: items.length,
      inFrame: inFrame,
      ms: result.ms,
      fastCount: fastCount,
      boxes: items.map(function (item) {
        return { points: toHudPoints(item.points, resolution.width), text: item.text };
      })
    };
    updateHiresCard();
    updateFastCard();
    renderLog();
    if (window.DemoAnalytics) {
      window.DemoAnalytics.action('drone_capture', {
        width: resolution.width,
        height: resolution.height,
        read: items.length,
        in_frame: inFrame,
        fast_read: fastCount,
        ms: Math.round(result.ms)
      });
    }
  } catch (error) {
    if (!state.hasScanError) {
      state.hasScanError = true;
      console.error('[drone-sim] capture failed', error);
      showFatal(error);
    }
  } finally {
    state.capturing = false;
    setCaptureBusy(false);
  }
}

/* --------------------------------------------------------------- controls */

/*
 * Bounding boxes belong to one pose. Whenever the pose changes outside the scan
 * pump — resuming flight or moving a slider while paused — the overlays are
 * dropped; the scorecard numbers stay as the record of the last measurement.
 */
function invalidateOverlays() {
  state.fast.boxes = [];
  if (state.hires) state.hires.boxes = [];
}

function formatDegrees(value) {
  const rounded = Math.round(value);
  return (rounded > 0 ? '+' : '') + rounded + '\u00b0';
}

/* Applies altitude, pan and tilt, then mirrors the clamped values back into
   the three sliders and their readouts. */
function applyView(view) {
  scene.setView(view);
  const current = scene.getState();
  dom.heightRange.value = current.height.toFixed(2);
  dom.yawRange.value = String(Math.round(current.yaw));
  dom.pitchRange.value = String(Math.round(current.pitch));
  dom.heightValue.textContent = current.height.toFixed(2) + ' m';
  dom.yawValue.textContent = formatDegrees(current.yaw);
  dom.pitchValue.textContent = formatDegrees(current.pitch);
  invalidateOverlays();
}

/* Drag inside the 3D view to look around: pulling the picture right pans the
   camera toward the aisle's -z end, pulling it down tilts the camera up. */
function bindViewDrag() {
  const element = dom.viewport;
  let drag = null;

  element.addEventListener('pointerdown', function (event) {
    if (event.target && event.target.closest && event.target.closest('button')) return;
    if (!state.ready || state.capturing) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const current = scene.getState();
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      yaw: current.yaw,
      pitch: current.pitch
    };
    element.classList.add('is-dragging');
    if (element.setPointerCapture) element.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  element.addEventListener('pointermove', function (event) {
    if (!drag || event.pointerId !== drag.id) return;
    applyView({
      yaw: drag.yaw + (event.clientX - drag.x) * 0.18,
      pitch: drag.pitch + (event.clientY - drag.y) * 0.14
    });
  });

  function endDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    element.classList.remove('is-dragging');
  }
  element.addEventListener('pointerup', endDrag);
  element.addEventListener('pointercancel', endDrag);
}

/* Switches the live camera sensor size used by the on-device fast scan. */
function applyLiveResolution(key) {
  const resolution = LIVE_RESOLUTIONS[key] || LIVE_RESOLUTIONS['1280x720'];
  state.live = resolution;
  scene.setLiveSize(resolution.width, resolution.height);
  state.fast.boxes = [];
  if (state.hires) state.hires.boxes = [];
  dom.liveMeta.textContent = resolution.label + ' \u00b7 drone_fast';
  dom.fastCaption.textContent = resolution.label + ' frames';
}

function exposureFraction(seconds) {
  return '1/' + Math.round(1 / seconds) + ' s';
}

/*
 * Everything a reader would otherwise copy out of the sliders by hand: the
 * camera, the flight, the environment and the two templates, as JSON.
 */
function parameterSnapshot() {
  const s = scene.getState();
  const still = CAPTURE_RESOLUTIONS[dom.resolutionSelect.value] || CAPTURE_RESOLUTIONS['2560x1440'];
  return {
    demo: 'warehouse-drone-barcode-simulator',
    camera: {
      liveResolution: state.live.width + 'x' + state.live.height,
      stillResolution: still.width + 'x' + still.height,
      liveExposure: exposureFraction(LIVE_EXPOSURE_SECONDS),
      stillExposure: exposureFraction(STILL_EXPOSURE_SECONDS),
      heightM: Math.round(s.height * 100) / 100,
      panDeg: Math.round(s.yaw * 10) / 10,
      tiltDeg: Math.round(s.pitch * 10) / 10,
      standoffM: Math.round(s.standoff * 100) / 100,
      verticalFovDeg: 50
    },
    flight: {
      cruiseSpeedMps: Math.round(s.speed * 100) / 100,
      positionZM: Math.round(s.z * 100) / 100,
      direction: s.dir < 0 ? 'ahead (-z)' : 'back (+z)',
      moving: s.playing
    },
    environment: {
      shrinkWrapGlarePercent: Math.round(s.glare)
    },
    templates: {
      fast: 'drone_fast',
      hires: 'drone_hires'
    }
  };
}

function legacyCopy(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (error) {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(function () {
      if (!legacyCopy(text)) throw new Error('Clipboard is not available.');
    });
  }
  if (!legacyCopy(text)) return Promise.reject(new Error('Clipboard is not available.'));
  return Promise.resolve();
}

let copyFeedbackTimer = null;

function showCopyFeedback(ok) {
  dom.copyLabel.textContent = ok ? 'Copied' : 'Copy failed';
  dom.copyButton.classList.toggle('is-copied', ok);
  if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
  copyFeedbackTimer = setTimeout(function () {
    dom.copyLabel.textContent = 'Copy parameters';
    dom.copyButton.classList.remove('is-copied');
  }, 1600);
}

function frameFilename() {
  const s = scene.getState();
  const now = new Date();
  const pad = function (value) { return String(value).padStart(2, '0'); };
  const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate())
    + '-' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
  const z = (s.z >= 0 ? '+' : '-') + Math.abs(s.z).toFixed(2);
  return 'drone-live-' + state.live.width + 'x' + state.live.height + '-z' + z + '-' + stamp + '.png';
}

async function exportFrame() {
  if (!state.ready || state.capturing || state.templateBusy) return;
  const wasPlaying = state.playing;
  if (wasPlaying) setPlaying(false);
  try {
    await waitForIdle();
    await runFastFrame(true);
    const blob = await new Promise(function (resolve, reject) {
      frameCanvas.toBlob(function (result) {
        if (result) resolve(result);
        else reject(new Error('The frame could not be encoded as PNG.'));
      }, 'image/png');
    });
    downloadBlob(blob, frameFilename());
    dom.exportFrameButton.classList.add('is-done');
    setTimeout(function () { dom.exportFrameButton.classList.remove('is-done'); }, 1300);
    showToast('Saved ' + state.live.label + ' live frame' + (wasPlaying ? ' · flight paused' : ''));
    if (window.DemoAnalytics) {
      window.DemoAnalytics.action('drone_export_frame', { width: state.live.width, height: state.live.height });
    }
  } catch (error) {
    showToast('Frame export failed: ' + (error && error.message ? error.message : String(error)), true);
  }
}

function exportTemplate(name) {
  if (!state.ready || state.templateBusy) return;
  try {
    const doc = window.DroneSdk.exportTemplate(name);
    downloadBlob(new Blob([JSON.stringify(doc, null, 2) + '\n'], { type: 'application/json' }), name + '.template.json');
    showToast('Exported ' + name + '.template.json');
    if (window.DemoAnalytics) window.DemoAnalytics.action('drone_export_template', { template: name });
  } catch (error) {
    showToast('Template export failed: ' + (error && error.message ? error.message : String(error)), true);
  }
}

function readFileText(file) {
  if (file.text) return file.text();
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || '')); };
    reader.onerror = function () { reject(new Error('Could not read the file.')); };
    reader.readAsText(file);
  });
}

async function importTemplateFromFile(name, file) {
  if (!state.ready || state.templateBusy) return;
  let doc;
  try {
    doc = JSON.parse(await readFileText(file));
  } catch (error) {
    showToast('Import failed: ' + name + ' file is not valid JSON', true);
    return;
  }
  const wasPlaying = state.playing;
  state.templateBusy = true;
  syncActionButtons();
  if (wasPlaying) setPlaying(false);
  try {
    await waitForIdle();
    await window.DroneSdk.importTemplate(name, doc);
    state.fast.boxes = [];
    if (state.hires) state.hires.boxes = [];
    await runFastFrame(true);
    showToast('Imported ' + name + ' template');
    if (window.DemoAnalytics) window.DemoAnalytics.action('drone_import_template', { template: name });
  } catch (error) {
    showToast('Import failed: ' + (error && error.message ? error.message : String(error)), true);
  } finally {
    state.templateBusy = false;
    syncActionButtons();
    if (wasPlaying && state.ready) setPlaying(true);
  }
}

function setPlaying(playing) {
  state.playing = Boolean(playing);
  if (state.playing) invalidateOverlays();
  scene.setPlaying(state.playing);
  dom.toggleLabel.textContent = state.playing ? 'Pause flight' : 'Resume flight';
  dom.toggleButton.setAttribute('aria-pressed', String(!state.playing));
  dom.toggleButton.classList.toggle('is-paused', !state.playing);
  dom.liveChip.classList.toggle('is-paused', !state.playing);
  dom.liveLabel.textContent = state.playing ? 'LIVE' : 'PAUSED';
  dom.fastPill.textContent = state.playing ? 'running' : 'paused';
  dom.fastPill.classList.toggle('is-paused', !state.playing);
  scheduleLoop();
}

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

let lastFullscreen = false;

function syncFullscreenUi() {
  const active = fullscreenElement() === dom.app;
  dom.fullscreenButton.classList.toggle('is-fullscreen', active);
  dom.fullscreenButton.setAttribute('aria-pressed', String(active));
  dom.fullscreenButton.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
  dom.fullscreenButton.title = active ? 'Exit fullscreen' : 'Enter fullscreen';
  hudResizePending = true;
}

function onFullscreenChange() {
  const active = fullscreenElement() === dom.app;
  syncFullscreenUi();
  if (active !== lastFullscreen) {
    lastFullscreen = active;
    if (window.DemoAnalytics) window.DemoAnalytics.action('drone_fullscreen', { fullscreen: active });
  }
}

function toggleFullscreen() {
  if (fullscreenElement() === dom.app) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (!exit) return;
    const result = exit.call(document);
    if (result && typeof result.catch === 'function') result.catch(function () {});
    return;
  }
  const request = dom.app.requestFullscreen || dom.app.webkitRequestFullscreen;
  if (!request) return;
  const result = request.call(dom.app);
  if (result && typeof result.catch === 'function') result.catch(function () {});
}

function bindControls() {
  dom.toggleButton.addEventListener('click', function () {
    if (!state.ready || state.capturing || state.templateBusy) return;
    setPlaying(!state.playing);
  });

  dom.captureButton.addEventListener('click', function () {
    captureStill();
  });

  dom.resolutionSelect.addEventListener('change', updateCaptureLabel);

  dom.liveResolutionSelect.addEventListener('change', function () {
    if (!state.ready) return;
    applyLiveResolution(dom.liveResolutionSelect.value);
    if (window.DemoAnalytics) {
      window.DemoAnalytics.action('drone_live_resolution', {
        width: state.live.width,
        height: state.live.height
      });
    }
  });

  dom.copyButton.addEventListener('click', function () {
    if (!state.ready) return;
    const text = JSON.stringify(parameterSnapshot(), null, 2);
    copyText(text).then(function () {
      showCopyFeedback(true);
      if (window.DemoAnalytics) window.DemoAnalytics.action('drone_copy_parameters', {});
    }).catch(function () {
      showCopyFeedback(false);
    });
  });

  dom.restartButton.addEventListener('click', function () {
    if (!state.ready) return;
    scene.restart();
    state.hires = null;
    dom.hiresCount.textContent = '\u2013';
    dom.hiresInframe.textContent = '\u2013';
    dom.hiresMs.textContent = '\u2013';
    dom.hiresDelta.textContent = '\u2013';
    dom.hiresPill.textContent = 'idle';
    dom.hiresPill.classList.remove('is-active');
    updateCaptureLabel();
    if (!state.playing) setPlaying(true);
  });

  dom.clearLog.addEventListener('click', function () {
    state.codes.clear();
    state.logDirty = true;
    renderLog();
  });

  dom.speedRange.addEventListener('input', function () {
    const value = Number(dom.speedRange.value);
    scene.setSpeed(value);
    dom.speedValue.textContent = value.toFixed(2) + ' m/s';
    invalidateOverlays();
  });
  dom.standoffRange.addEventListener('input', function () {
    const value = Number(dom.standoffRange.value);
    scene.setStandoff(value);
    dom.standoffValue.textContent = value.toFixed(2) + ' m';
    invalidateOverlays();
  });
  dom.glareRange.addEventListener('input', function () {
    const value = Number(dom.glareRange.value);
    scene.setGlare(value);
    dom.glareValue.textContent = Math.round(value) + '%';
    invalidateOverlays();
  });

  dom.heightRange.addEventListener('input', function () {
    applyView({ height: Number(dom.heightRange.value) });
  });
  dom.yawRange.addEventListener('input', function () {
    applyView({ yaw: Number(dom.yawRange.value) });
  });
  dom.pitchRange.addEventListener('input', function () {
    applyView({ pitch: Number(dom.pitchRange.value) });
  });
  dom.resetView.addEventListener('click', function () {
    applyView({ height: DEFAULT_HEIGHT, yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH });
  });

  dom.retryButton.addEventListener('click', function () {
    boot();
  });

  dom.exportFrameButton.addEventListener('click', exportFrame);

  dom.fastTemplateExport.addEventListener('click', function () {
    exportTemplate(window.DroneSdk.FAST_TEMPLATE);
  });
  dom.hiresTemplateExport.addEventListener('click', function () {
    exportTemplate(window.DroneSdk.HIRES_TEMPLATE);
  });
  dom.fastTemplateImport.addEventListener('click', function () {
    dom.fastTemplateFile.click();
  });
  dom.hiresTemplateImport.addEventListener('click', function () {
    dom.hiresTemplateFile.click();
  });
  dom.fastTemplateFile.addEventListener('change', function () {
    const file = dom.fastTemplateFile.files && dom.fastTemplateFile.files[0];
    dom.fastTemplateFile.value = '';
    if (file) importTemplateFromFile(window.DroneSdk.FAST_TEMPLATE, file);
  });
  dom.hiresTemplateFile.addEventListener('change', function () {
    const file = dom.hiresTemplateFile.files && dom.hiresTemplateFile.files[0];
    dom.hiresTemplateFile.value = '';
    if (file) importTemplateFromFile(window.DroneSdk.HIRES_TEMPLATE, file);
  });

  dom.fullscreenButton.addEventListener('click', toggleFullscreen);
  if (!(dom.app.requestFullscreen || dom.app.webkitRequestFullscreen)) {
    dom.fullscreenButton.hidden = true;
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
}

/* ------------------------------------------------------------------- loop */

let lastTimestamp = 0;

function animationFrame(timestamp) {
  requestAnimationFrame(animationFrame);
  if (!scene) return;
  const dt = lastTimestamp ? Math.min(0.06, (timestamp - lastTimestamp) / 1000) : 0;
  lastTimestamp = timestamp;

  if (hudResizePending) {
    resizeHud();
    hudResizePending = false;
  }
  scene.advance(dt);
  scene.update();
  drawHud();
}

/* ------------------------------------------------------------------- boot */

async function boot() {
  hideFatal();
  state.hasScanError = false;
  dom.loadingOverlay.hidden = false;
  dom.app.setAttribute('aria-busy', 'true');
  setLoading('Preparing the warehouse\u2026', 'Generating barcode labels', 4);

  // Give the browser a frame to paint the overlay before the synchronous build.
  await new Promise(function (resolve) { requestAnimationFrame(function () { setTimeout(resolve, 30); }); });

  try {
    if (typeof window.SymbolGen === 'undefined') {
      throw new Error('The barcode generator (SymbolGen) could not be loaded. Check that vendor/symbolgen/ is served next to this page and reload.');
    }
    if (!window.DroneSdk) {
      throw new Error('The barcode engine script did not load.');
    }

    if (!scene) {
      setLoading('Building the warehouse\u2026', 'Racks, pallets, cartons and ' + 'barcode labels', 12);
      scene = createSimulator(dom.sceneCanvas);
      bindControls();
      bindViewDrag();
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(function () {
          hudResizePending = true;
        });
        observer.observe(dom.viewport);
      }
      resizeHud();
      // Apply the slider defaults to the scene.
      scene.setSpeed(Number(dom.speedRange.value));
      scene.setStandoff(Number(dom.standoffRange.value));
      scene.setGlare(Number(dom.glareRange.value));
      applyLiveResolution(dom.liveResolutionSelect.value);
      applyView({
        height: Number(dom.heightRange.value),
        yaw: Number(dom.yawRange.value),
        pitch: Number(dom.pitchRange.value)
      });
      scene.update();
    }

    setLoading('Starting the barcode engine\u2026', 'Downloading the WebAssembly engine', 40);
    await window.DroneSdk.init(function (status) {
      setLoading('Starting the barcode engine\u2026', status, 58);
    });

    setLoading('Starting the barcode engine\u2026', 'Warming up the fast and high-resolution templates', 84);
    await window.DroneSdk.warmUp();

    setLoading('Ready', 'Taking off', 100);
    state.ready = true;
    dom.app.setAttribute('aria-busy', 'false');
    dom.loadingOverlay.hidden = true;
    setCaptureBusy(false);
    updateCaptureLabel();
    setPlaying(true);
    if (window.DemoAnalytics) window.DemoAnalytics.action('drone_ready', { labels: scene.labelCount });
  } catch (error) {
    state.ready = false;
    showFatal(error);
  }
}

/* Debug / automation hook used by the repository test harness. */
window.__droneSim = {
  state: state,
  captureStill: captureStill,
  setPlaying: setPlaying,
  runFastFrame: runFastFrame,
  parameterSnapshot: parameterSnapshot,
  drawHud: drawHud,
  frameCanvas: frameCanvas,
  hiresCanvas: hiresCanvas,
  getScene: function () { return scene; },
  isReady: function () { return state.ready; },
  toggleFullscreen: toggleFullscreen,
  isFullscreen: function () { return fullscreenElement() === dom.app; },
  exportFrame: exportFrame,
  exportTemplate: exportTemplate
};

requestAnimationFrame(animationFrame);
boot();
