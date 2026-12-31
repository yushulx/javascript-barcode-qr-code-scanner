/*
 * SymbolGen Synth classic-script browser API.
 *
 * Exposes `window.SymbolGenSynth`, an asynchronous facade over the dedicated
 * `symbolgen_synth_bg.wasm` dataset engine (scene synthesis, deterministic
 * degradations, benchmark annotations and STORE-only ZIP archives).
 *
 *   <script src="vendor/symbolgen/symbolgen-synth-global.js"></script>
 *   <script>
 *     const session = await SymbolGenSynth.openBarcodeSession(spec, {
 *       backgroundsBaseUrl: new URL('backgrounds/', location.href).href
 *     });
 *     const sample = await session.sample(0);   // { meta, png, blob }
 *     const zip = await session.buildZip();     // Uint8Array
 *   </script>
 *
 * The wrapper loads `symbolgen_synth_glue.js` and `symbolgen_synth_bg.wasm`
 * from the same directory as this file (query strings such as `?v=0.4.1` are
 * forwarded). The heavy WASM module is only requested on first use, so pages
 * that never open a dataset tab pay no download cost.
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

  var readyPromise = null;
  var bindings = null;
  var backgroundCache = {};
  var backgroundNamesCache = null;

  function toError(e) {
    if (e instanceof Error) return e;
    if (e && e.message) return new Error(e.message);
    return new Error(String(e));
  }

  async function loadGlue() {
    var url = base + 'symbolgen_synth_glue.js' + query;
    var response = await fetch(url);
    if (!response.ok) {
      throw new Error('SymbolGenSynth: failed to load ' + url + ' (HTTP ' + response.status + ')');
    }
    var source = await response.text();
    /* Indirect eval runs in global scope; export the closure-scoped binding to
       a dedicated global so it cannot collide with the base engine glue. */
    (0, eval)(source + '\n;window.__symbolGenSynthBindings = wasm_bindgen;');
    if (!window.__symbolGenSynthBindings) {
      throw new Error('SymbolGenSynth: the WebAssembly glue did not load');
    }
    return window.__symbolGenSynthBindings;
  }

  function ensureReady() {
    if (readyPromise) return readyPromise;
    readyPromise = (async function () {
      if (typeof WebAssembly === 'undefined') {
        throw new Error('SymbolGenSynth: WebAssembly is not supported in this browser');
      }
      var wb = bindings || window.__symbolGenSynthBindings || null;
      if (!wb) {
        wb = await loadGlue();
      }
      if (!wb.__symbolGenSynthInitialized) {
        await wb({ module_or_path: base + 'symbolgen_synth_bg.wasm' + query });
        wb.__symbolGenSynthInitialized = true;
      }
      bindings = wb;
      return wb;
    })().catch(function (e) {
      readyPromise = null;
      throw toError(e);
    });
    return readyPromise;
  }

  function bytesOf(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return new Uint8Array(value);
  }

  async function fetchBackgroundBytes(url) {
    if (backgroundCache[url] !== undefined) {
      return backgroundCache[url];
    }
    var response = await fetch(url);
    if (!response.ok) {
      backgroundCache[url] = null;
      return null;
    }
    var bytes = new Uint8Array(await response.arrayBuffer());
    backgroundCache[url] = bytes;
    return bytes;
  }

  function normalizeSpecForRust(spec, backgroundNames) {
    var out = Object.assign({}, spec || {});
    if (!out.backgroundNames && backgroundNames && backgroundNames.length) {
      out.backgroundNames = backgroundNames.slice();
    }
    if (out.docType === undefined && spec && spec.docType !== undefined) out.docType = spec.docType;
    return out;
  }


  /* ------------------------------------------------------------------ *
   * Parallel worker pool (barcode datasets)
   *
   * Each worker loads the same glue/WASM pair, opens its own deterministic
   * session and renders a dynamic share of the sample indices. The main
   * session imports the returned samples, so annotations and ZIP export keep
   * using the Rust engine without regenerating any image.
   * ------------------------------------------------------------------ */

  function workerScriptSource() {
    return [
      "'use strict';",
      "var sessions = {};",
      "self.onmessage = function (event) {",
      "  var msg = event.data || {};",
      "  Promise.resolve().then(function () {",
      "    if (msg.type === 'init') {",
      "      return fetch(msg.glueUrl).then(function (res) {",
      "        if (!res.ok) throw new Error('failed to load the WebAssembly glue (HTTP ' + res.status + ')');",
      "        return res.text();",
      "      }).then(function (source) {",
      "        (0, eval)(source + ';self.__symbolGenSynthWorkerBindings = wasm_bindgen;');",
      "        var wb = self.__symbolGenSynthWorkerBindings;",
      "        if (!wb) throw new Error('the WebAssembly glue did not load in the worker');",
      "        return wb({ module_or_path: msg.wasmUrl }).then(function () {",
      "          var inner = new wb.SynthBarcodeSession(msg.specJson);",
      "          var backgrounds = msg.backgrounds || [];",
      "          for (var i = 0; i < backgrounds.length; i++) {",
      "            inner.add_background(backgrounds[i].name, new Uint8Array(backgrounds[i].bytes));",
      "          }",
      "          sessions[msg.sessionId] = inner;",
      "          return { type: 'ready', id: msg.id, count: inner.count() };",
      "        });",
      "      });",
      "    }",
      "    if (msg.type === 'sample') {",
      "      var session = sessions[msg.sessionId];",
      "      if (!session) throw new Error('session not initialised');",
      "      var meta = session.sample_meta_json(msg.index);",
      "      var png = session.sample_png(msg.index);",
      "      return { type: 'sample', id: msg.id, index: msg.index, meta: meta, png: png };",
      "    }",
      "    if (msg.type === 'dispose') {",
      "      var s = sessions[msg.sessionId];",
      "      if (s) { try { s.free(); } catch (e) { /* already freed */ } delete sessions[msg.sessionId]; }",
      "      return { type: 'disposed', id: msg.id };",
      "    }",
      "    throw new Error('unknown worker message: ' + msg.type);",
      "  }).then(function (response) {",
      "    var transfer = response && response.png ? [response.png.buffer] : [];",
      "    self.postMessage(response, transfer);",
      "  }).catch(function (err) {",
      "    self.postMessage({ type: 'error', id: msg.id, message: err && err.message ? err.message : String(err) });",
      "  });",
      "};"
    ].join('\n');
  }

  function resolveWorkerCount(options) {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' ||
        typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return 0;
    }
    var requested = options ? options.workers : undefined;
    if (requested === 0 || requested === false || requested === '0' || requested === 'none') {
      return 0;
    }
    var cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
    var count;
    if (requested === undefined || requested === null || requested === 'auto' || requested === true) {
      count = Math.max(1, Math.min(4, cores - 1));
    } else {
      count = Math.min(8, Math.max(1, Number(requested) || 1));
    }
    return count > 1 ? Math.floor(count) : 0;
  }

  function createBarcodePool(specJson, backgrounds, count) {
    var blobUrl = URL.createObjectURL(new Blob([workerScriptSource()], { type: 'text/javascript' }));
    var glueUrl = base + 'symbolgen_synth_glue.js' + query;
    var wasmUrl = base + 'symbolgen_synth_bg.wasm' + query;
    var sessionId = 'pool';
    var slots = [];
    var messageId = 0;
    var disposed = false;

    function disposeAll() {
      if (disposed) return;
      disposed = true;
      var list = slots;
      slots = [];
      for (var i = 0; i < list.length; i++) {
        try {
          list[i].worker.postMessage({ type: 'dispose', id: ++messageId, sessionId: sessionId });
          list[i].worker.terminate();
        } catch (e) { /* ignore */ }
      }
      try { URL.revokeObjectURL(blobUrl); } catch (e) { /* ignore */ }
    }

    function run(total, onSample, onProgress) {
      return new Promise(function (resolve, reject) {
        var nextIndex = 0;
        var pending = 0;
        var completed = 0;
        var failed = false;

        function fail(error) {
          if (failed) return;
          failed = true;
          disposeAll();
          reject(toError(error));
        }

        function dispatch(slot) {
          if (failed || disposed) return;
          if (nextIndex >= total) {
            if (pending === 0 && completed >= total) {
              disposeAll();
              resolve();
            }
            return;
          }
          var index = nextIndex++;
          slot.busy = true;
          pending++;
          slot.worker.postMessage({
            type: 'sample', id: ++messageId, sessionId: sessionId, index: index
          });
        }

        function initSlot(slot) {
          slot.worker.onmessage = function (event) {
            var msg = event.data || {};
            if (msg.type === 'ready') {
              dispatch(slot);
              return;
            }
            if (msg.type === 'error') {
              fail(new Error(msg.message || 'worker error'));
              return;
            }
            if (msg.type === 'sample') {
              pending--;
              slot.busy = false;
              try {
                onSample(msg.index, msg.meta, new Uint8Array(msg.png));
              } catch (e) {
                fail(e);
                return;
              }
              completed++;
              if (onProgress) {
                try { onProgress(completed, total); } catch (e) { /* ignore UI errors */ }
              }
              dispatch(slot);
            }
          };
          slot.worker.onerror = function (event) {
            fail(new Error('worker error: ' + (event && event.message ? event.message : 'failed to load')));
          };
          slot.worker.postMessage({
            type: 'init',
            id: ++messageId,
            sessionId: sessionId,
            glueUrl: glueUrl,
            wasmUrl: wasmUrl,
            specJson: specJson,
            backgrounds: backgrounds.map(function (entry) {
              return { name: entry.name, bytes: entry.bytes };
            })
          });
        }

        try {
          for (var i = 0; i < count; i++) {
            var slot = { worker: new Worker(blobUrl), busy: false };
            slots.push(slot);
            initSlot(slot);
          }
        } catch (e) {
          fail(e);
        }
      });
    }

    return { run: run, dispose: disposeAll };
  }

  async function openBarcodeSession(spec, options) {
    var wb = await ensureReady();
    options = options || {};
    var names = options.backgroundNames || null;
    if (!names) {
      names = JSON.parse(wb.barcode_background_names_json());
    }
    var rustSpec = normalizeSpecForRust(spec, names);
    var inner;
    try {
      inner = new wb.SynthBarcodeSession(JSON.stringify(rustSpec));
    } catch (e) {
      throw toError(e);
    }
    var count = inner.count();

    var backgroundEntries = [];
    // Preload the background artwork so samples can be composed without
    // yielding to the network in the middle of the loop. Missing files are
    // skipped and the Rust engine falls back to a procedural paper surface.
    if (options.backgroundsBaseUrl && options.preloadBackgrounds !== false) {
      var baseUrl = options.backgroundsBaseUrl;
      if (!/\/$/.test(baseUrl)) baseUrl += '/';
      var jobs = names.map(function (name) {
        return fetchBackgroundBytes(baseUrl + name + '.webp').then(function (bytes) {
          if (bytes) {
            try { inner.add_background(name, bytes); } catch (e) { /* ignore one bad asset */ }
            backgroundEntries.push({ name: name, bytes: bytes });
          }
        }).catch(function () { });
      });
      await Promise.all(jobs);
    } else if (Array.isArray(options.backgrounds)) {
      options.backgrounds.forEach(function (entry) {
        if (entry && entry.name && entry.bytes) {
          var bytes = bytesOf(entry.bytes);
          inner.add_background(entry.name, bytes);
          backgroundEntries.push({ name: entry.name, bytes: bytes });
        }
      });
    }

    var workerCount = resolveWorkerCount(options);
    var generatePromise = null;

    function checkIndex(index) {
      if (index < 0 || index >= count) {
        throw new Error('SymbolGenSynth: sample index out of range: ' + index);
      }
    }

    function generateOnMain(onProgress) {
      var out = new Array(count);
      var chain = Promise.resolve();
      for (var i = 0; i < count; i++) {
        (function (index) {
          chain = chain.then(function () {
            try {
              var meta = JSON.parse(inner.sample_meta_json(index));
              var png = inner.sample_png(index);
              out[index] = { meta: meta, png: png, blob: new Blob([png], { type: 'image/png' }) };
            } catch (e) {
              throw toError(e);
            }
            if (onProgress) onProgress(index + 1, count);
          });
        })(i);
      }
      return chain.then(function () { return out; });
    }

    function generateSamples(onProgress) {
      var workers = workerCount;
      if (!workers) return generateOnMain(onProgress);
      var out = new Array(count);
      var pool;
      try {
        pool = createBarcodePool(JSON.stringify(rustSpec), backgroundEntries, workers);
      } catch (e) {
        return generateOnMain(onProgress);
      }
      return pool.run(count, function (index, metaJson, png) {
        inner.import_sample(index, metaJson, png);
        out[index] = {
          meta: JSON.parse(metaJson),
          png: png,
          blob: new Blob([png], { type: 'image/png' })
        };
      }, onProgress).then(function () {
        return out;
      }).catch(function (error) {
        // A blocked Worker (CSP, missing blob URL support) falls back to the
        // main thread; samples imported so far are reused from the cache.
        try { pool.dispose(); } catch (e) { /* ignore */ }
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('SymbolGenSynth: worker pool unavailable, generating on the main thread:',
            error && error.message ? error.message : error);
        }
        return generateOnMain(onProgress);
      });
    }

    function generateAllAsync(onProgress) {
      if (!generatePromise) generatePromise = generateSamples(onProgress);
      return generatePromise;
    }

    function buildZipAsync(onProgress) {
      return generateAllAsync(onProgress).then(function () {
        try { return inner.build_zip(); } catch (e) { throw toError(e); }
      });
    }

    return {
      count: function () { return count; },
      workers: workerCount,
      generateAllAsync: generateAllAsync,
      buildZipAsync: buildZipAsync,
      seedInfo: function () {
        try { return JSON.parse(inner.seed_json()); } catch (e) { throw toError(e); }
      },
      sampleMeta: function (index) {
        checkIndex(index);
        try { return JSON.parse(inner.sample_meta_json(index)); } catch (e) { throw toError(e); }
      },
      samplePng: function (index) {
        checkIndex(index);
        try { return inner.sample_png(index); } catch (e) { throw toError(e); }
      },
      sample: function (index) {
        checkIndex(index);
        try {
          var meta = JSON.parse(inner.sample_meta_json(index));
          var png = inner.sample_png(index);
          var blob = new Blob([png], { type: 'image/png' });
          return { meta: meta, png: png, blob: blob };
        } catch (e) {
          throw toError(e);
        }
      },
      annotations: function () {
        try { return JSON.parse(inner.annotations_json()); } catch (e) { throw toError(e); }
      },
      buildZip: function () {
        try { return inner.build_zip(); } catch (e) { throw toError(e); }
      },
      dispose: function () {
        try { inner.free(); } catch (e) { /* already freed */ }
      }
    };
  }

  async function openMrzSession(spec) {
    var wb = await ensureReady();
    var rustSpec = normalizeSpecForRust(spec, null);
    var inner;
    try {
      inner = new wb.SynthMrzSession(JSON.stringify(rustSpec));
    } catch (e) {
      throw toError(e);
    }
    var count = inner.count();
    return {
      count: function () { return count; },
      seedInfo: function () {
        try { return JSON.parse(inner.seed_json()); } catch (e) { throw toError(e); }
      },
      plan: function (index) {
        try { return JSON.parse(inner.plan_json(index)); } catch (e) { throw toError(e); }
      },
      renderSample: function (index, rgba, width, height, mrzRect) {
        try {
          return JSON.parse(inner.render_sample(
            index, bytesOf(rgba), width, height, JSON.stringify(mrzRect || {})
          ));
        } catch (e) {
          throw toError(e);
        }
      },
      samplePng: function (index) {
        try { return inner.sample_png(index); } catch (e) { throw toError(e); }
      },
      annotations: function () {
        try { return JSON.parse(inner.annotations_json()); } catch (e) { throw toError(e); }
      },
      buildZip: function () {
        try { return inner.build_zip(); } catch (e) { throw toError(e); }
      },
      dispose: function () {
        try { inner.free(); } catch (e) { /* already freed */ }
      }
    };
  }

  async function taxStampRender(request, backgroundBytes, symbolPngBytes) {
    var wb = await ensureReady();
    var result;
    try {
      result = wb.taxstamp_render(
        JSON.stringify(request || {}),
        bytesOf(backgroundBytes),
        bytesOf(symbolPngBytes)
      );
    } catch (e) {
      throw toError(e);
    }
    try {
      var png = result.get_png();
      var meta = JSON.parse(result.get_meta_json());
      return { png: png, meta: meta };
    } finally {
      try { result.free(); } catch (e) { /* ignore */ }
    }
  }

  async function version() {
    var wb = await ensureReady();
    return wb.synth_version();
  }

  async function barcodeBackgroundNames() {
    if (backgroundNamesCache) return backgroundNamesCache.slice();
    var wb = await ensureReady();
    backgroundNamesCache = JSON.parse(wb.barcode_background_names_json());
    return backgroundNamesCache.slice();
  }

  window.SymbolGenSynth = {
    ready: ensureReady,
    version: version,
    barcodeBackgroundNames: barcodeBackgroundNames,
    openBarcodeSession: openBarcodeSession,
    openMrzSession: openMrzSession,
    taxStampRender: taxStampRender
  };
})();
