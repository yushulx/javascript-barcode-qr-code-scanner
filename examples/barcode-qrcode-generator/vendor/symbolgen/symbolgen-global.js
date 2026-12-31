/*
 * SymbolGen classic-script browser API.
 *
 * Exposes the synchronous global `SymbolGen` object for pages that do not use ES modules:
 *
 *   <script src="vendor/symbolgen/symbolgen-global.js"></script>
 *   <script>
 *     SymbolGen.toCanvas(document.getElementById('out'), {
 *       symbology: 'qrcode', text: 'HELLO', scale: 8
 *     });
 *   </script>
 *
 * The script loads `symbolgen_glue.js` and `symbolgen_bg.wasm` synchronously from the same
 * directory as this file. Query string parameters such as `?v=0.4.0` are forwarded to both
 * requests.
 */
(function () {
  'use strict';

  var script = document.currentScript;
  var scriptSrc = script && script.src ? script.src : '';
  var base = scriptSrc ? scriptSrc.replace(/[?#].*$/, '').replace(/[^/]*$/, '') : './';
  var query = '';
  var qi = scriptSrc.indexOf('?');
  if (qi >= 0) {
    query = scriptSrc.slice(qi);
  }

  function syncGet(url) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.send(null);
    if (xhr.status && xhr.status !== 200 && xhr.status !== 304) {
      throw new Error('SymbolGen: failed to load ' + url + ' (HTTP ' + xhr.status + ')');
    }
    return xhr.responseText;
  }

  function syncGetBinary(url) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.overrideMimeType('text/plain; charset=x-user-defined');
    xhr.send(null);
    if (xhr.status && xhr.status !== 200 && xhr.status !== 304) {
      throw new Error('SymbolGen: failed to load ' + url + ' (HTTP ' + xhr.status + ')');
    }
    var text = xhr.responseText;
    var bytes = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) {
      bytes[i] = text.charCodeAt(i) & 0xff;
    }
    return bytes;
  }

  var bindings = window.wasm_bindgen || null;
  if (!bindings) {
    var glueSrc = syncGet(base + 'symbolgen_glue.js' + query);
    /* Indirect eval runs in global scope; export the closure-scoped binding to window. */
    (0, eval)(glueSrc + '\n;window.wasm_bindgen = wasm_bindgen;');
    bindings = window.wasm_bindgen;
  }
  if (!bindings || typeof bindings.initSync !== 'function') {
    throw new Error('SymbolGen: the WebAssembly glue did not expose initSync()');
  }
  if (!bindings.__symbolGenInitialized) {
    if (typeof WebAssembly === 'undefined') {
      throw new Error('SymbolGen: WebAssembly is not supported in this browser');
    }
    var wasmBytes = syncGetBinary(base + 'symbolgen_bg.wasm' + query);
    bindings.initSync({ module: new WebAssembly.Module(wasmBytes) });
    bindings.__symbolGenInitialized = true;
  }

  function toError(e) {
    if (e && e.message) {
      return new Error(e.message);
    }
    return new Error(String(e));
  }

  function requestJson(request) {
    if (!request || typeof request !== 'object') {
      throw new Error('SymbolGen: a request object is required');
    }
    if (request.bytes != null && !Array.isArray(request.bytes)) {
      var b = request.bytes;
      var list;
      if (typeof ArrayBuffer !== 'undefined' && b instanceof ArrayBuffer) {
        list = Array.prototype.slice.call(new Uint8Array(b));
      } else if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(b)) {
        list = Array.prototype.slice.call(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
      } else {
        list = b;
      }
      var copy = {};
      for (var k in request) {
        if (Object.prototype.hasOwnProperty.call(request, k)) {
          copy[k] = request[k];
        }
      }
      copy.bytes = list;
      return JSON.stringify(copy);
    }
    return JSON.stringify(request);
  }

  function isCanvas(elt) {
    return elt && typeof elt.getContext === 'function';
  }

  function resolveCanvas(target) {
    if (isCanvas(target)) {
      return target;
    }
    if (typeof target === 'string') {
      var elt = document.getElementById(target) || document.querySelector(target);
      if (!isCanvas(elt)) {
        throw new Error('SymbolGen: `' + target + '`: not a canvas');
      }
      return elt;
    }
    throw new Error('SymbolGen: not a canvas');
  }

  /**
   * Renders a request synchronously into a canvas element (or canvas id) and returns the canvas.
   * Accepts `toCanvas(canvas, request)` or `toCanvas(request, canvas)`.
   */
  function toCanvas(target, request) {
    if (typeof request === 'string' || isCanvas(request)) {
      var swap = target;
      target = request;
      request = swap;
    }
    var canvas = resolveCanvas(target);
    var img;
    try {
      img = bindings.render_rgba(requestJson(request));
    } catch (e) {
      throw toError(e);
    }
    canvas.width = img.width;
    canvas.height = img.height;
    var ctx = canvas.getContext('2d');
    var clamped = new Uint8ClampedArray(img.data.length);
    clamped.set(img.data);
    ctx.putImageData(new ImageData(clamped, img.width, img.height), 0, 0);
    return canvas;
  }

  /** Encodes and renders a request to an SVG document string. */
  function toSvg(request) {
    try {
      return bindings.render_svg(requestJson(request));
    } catch (e) {
      throw toError(e);
    }
  }

  /** Encodes and renders a request to PNG bytes (Uint8Array). */
  function toPng(request) {
    try {
      return bindings.render_png(requestJson(request));
    } catch (e) {
      throw toError(e);
    }
  }

  /** Encodes and renders a request to an RGBA8 pixel buffer `{ width, height, data }`. */
  function toRgba(request) {
    try {
      return bindings.render_rgba(requestJson(request));
    } catch (e) {
      throw toError(e);
    }
  }

  /** Encodes a request and returns the structure-annotated Symbol object. */
  function structure(request) {
    try {
      return JSON.parse(bindings.encode_json(requestJson(request)));
    } catch (e) {
      throw toError(e);
    }
  }

  /** Encodes a request and returns its core module matrix `{ width, height, modules }`. */
  function matrix(request) {
    try {
      var m = bindings.module_matrix(requestJson(request));
      return { width: m.width, height: m.height, modules: m.modules };
    } catch (e) {
      throw toError(e);
    }
  }

  function payloadProfiles() {
    return JSON.parse(bindings.payload_profiles());
  }

  function validatePayload(profile, fields) {
    return JSON.parse(bindings.payload_validate(profile, JSON.stringify(fields)));
  }

  function buildPayload(profile, fields) {
    try {
      return bindings.payload_build(profile, JSON.stringify(fields));
    } catch (e) {
      throw toError(e);
    }
  }

  function parsePayload(profile, rawText) {
    return JSON.parse(bindings.payload_parse(profile, rawText));
  }

  function applyFix(fields, fix) {
    return JSON.parse(bindings.payload_apply_fix(JSON.stringify(fields), JSON.stringify(fix)));
  }

  function expectedFields(profile, fields) {
    return JSON.parse(bindings.payload_expected(profile, JSON.stringify(fields)));
  }

  function templateCatalog() {
    return JSON.parse(bindings.template_catalog());
  }

  function markCatalog() {
    return JSON.parse(bindings.mark_catalog());
  }

  function renderTemplate(template, request) {
    var req = JSON.stringify(request || {});
    try {
      var result = JSON.parse(bindings.template_meta(template, req));
      result.png = bindings.template_png(template, req);
      return result;
    } catch (e) {
      throw toError(e);
    }
  }

  function renderMark(kind, request) {
    var req = JSON.stringify(request || {});
    try {
      var result = JSON.parse(bindings.mark_meta(kind, req));
      result.png = bindings.mark_png(kind, req);
      return result;
    } catch (e) {
      throw toError(e);
    }
  }

  function renderArtQr(request) {
    var req = JSON.stringify(request || {});
    try {
      var result = JSON.parse(bindings.art_qr_meta(req));
      result.png = bindings.art_qr_png(req);
      return result;
    } catch (e) {
      throw toError(e);
    }
  }

  var api = {
    toCanvas: toCanvas,
    toSvg: toSvg,
    toPng: toPng,
    toRgba: toRgba,
    structure: structure,
    matrix: matrix,
    listSymbologies: function () {
      return JSON.parse(bindings.list_symbologies());
    },
    payloadProfiles: payloadProfiles,
    validatePayload: validatePayload,
    buildPayload: buildPayload,
    parsePayload: parsePayload,
    applyFix: applyFix,
    expectedFields: expectedFields,
    templateCatalog: templateCatalog,
    markCatalog: markCatalog,
    renderTemplate: renderTemplate,
    renderMark: renderMark,
    renderArtQr: renderArtQr
  };
  Object.defineProperty(api, 'version', {
    enumerable: true,
    get: function () {
      return bindings.version();
    }
  });

  window.SymbolGen = api;
  window.SymbolGenWasm = bindings;
})();
