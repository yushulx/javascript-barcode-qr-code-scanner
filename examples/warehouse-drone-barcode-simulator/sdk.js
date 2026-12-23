/*
 * Dynamsoft Barcode Reader adapter for the warehouse drone simulator.
 *
 * Two templates, one engine instance, both derived from the SDK's own
 * ReadBarcodes_Default document:
 *
 *   drone_fast   "on-device" 720p scanner. Code 128 / QR / Data Matrix only,
 *                two localization modes, a single fast deblur mode
 *                (DM_BASED_ON_LOC_BIN), no candidate scale-up stage and a
 *                500 ms timeout — the kind of template an onboard companion
 *                computer can run on every frame without dropping the video.
 *
 *   drone_hires  "server" still-image pipeline. Same three formats (so the
 *                comparison is about the image and the algorithm, not the
 *                format list), four localization modes, linear scale-up for
 *                small modules, three grayscale enhancement modes, original +
 *                inverted polarity and five deblur modes ending in deep
 *                analysis and the neural network decoder, 8 s timeout.
 *
 * Why derive instead of writing template JSON by hand: initSettings() accepts
 * a hand-written document and then capture() rejects it with [-10038] naming a
 * parameter that is not the real fault. Reading the SDK preset back, editing
 * the fields in place and writing it back is the path that cannot drift from
 * the schema this bundle ships. The build is done once: initSettings()
 * REPLACES the whole template set, so both templates are applied together.
 */
(function () {
  'use strict';

  var BUNDLE_URL = 'https://cdn.jsdelivr.net/npm/dynamsoft-barcode-reader-bundle@11.6.6000/dist/dbr.bundle.js';
  var BOUND_HOSTS = ['dynamsoft.com'];
  var CODEPOOL_LICENSE_KEY = 'DLS2eyJoYW5kc2hha2VDb2RlIjoiMjAwMDAwLTEwMTY0ODQ5MCIsIm1haW5TZXJ2ZXJVUkwiOiJodHRwczovL21sdHMuZHluYW1zb2Z0LmNvbS8iLCJvcmdhbml6YXRpb25JRCI6IjIwMDAwMCIsInN0YW5kYnlTZXJ2ZXJVUkwiOiJodHRwczovL3NsdHMuZHluYW1zb2Z0LmNvbS8iLCJjaGVja0NvZGUiOjE0MDA4MDY1Mjl9';
  var TRIAL_LICENSE_KEY = 'DLS2eyJoYW5kc2hha2VDb2RlIjoiMjAwMDAxLTE2NDk4Mjk3OTI2MzUiLCJvcmdhbml6YXRpb25JRCI6IjIwMDAwMSIsInNlc3Npb25QYXNzd29yZCI6IndTcGR6Vm05WDJrcEQ5YUoifQ==';

  var BASE_PRESET = 'ReadBarcodes_Default';
  var FAST_TEMPLATE = 'drone_fast';
  var HIRES_TEMPLATE = 'drone_hires';
  var IPF_ABGR_8888 = 10;
  var BARCODE_ITEM_TYPE = 2;

  /* The only three symbologies printed on the simulated rack wall. Keeping the
     list identical in both templates means a difference in read count comes
     from the frame and the pipeline, never from one template looking for a
     format the other one skips. */
  var FORMATS = ['BF_CODE_128', 'BF_QR_CODE', 'BF_DATAMATRIX'];

  var router = null;
  var initPromise = null;

  /* ------------------------------------------------------------------ licence */

  function resolveLicenseKey() {
    var host = window.location.hostname.toLowerCase();
    var bound = BOUND_HOSTS.some(function (domain) {
      return host === domain || host.endsWith('.' + domain);
    });
    if (bound) return CODEPOOL_LICENSE_KEY;
    if (window.DemoAnalytics) window.DemoAnalytics.action('license_fallback', { host: host });
    return TRIAL_LICENSE_KEY;
  }

  /* ------------------------------------------------------------------- bundle */

  function loadBundle() {
    if (window.Dynamsoft && window.Dynamsoft.CVR && window.Dynamsoft.DBR) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      // Drop a script left behind by a failed attempt so a retry really refetches.
      var stale = document.querySelector('script[data-drone-sdk]');
      if (stale) stale.remove();
      var script = document.createElement('script');
      script.src = BUNDLE_URL;
      script.async = true;
      script.dataset.droneSdk = 'true';
      script.onload = function () { resolve(); };
      script.onerror = function () {
        script.remove();
        reject(new Error('The Dynamsoft Barcode Reader bundle could not be downloaded. Check your connection and try again.'));
      };
      document.head.appendChild(script);
    });
  }

  /* ---------------------------------------------------------------- templates */

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function modeNames(list) {
    return (list || []).map(function (name) { return { Mode: name }; });
  }

  /*
   * One template out of the SDK preset document. `spec` describes only what
   * differs between the two pipelines; everything else (image parameter
   * stages, binarization, texture removal, text-zone handling, model options)
   * stays exactly as the bundle shipped it.
   */
  function buildTemplate(base, spec) {
    var name = spec.name;
    var tpl = clone(base.CaptureVisionTemplates[0]);
    tpl.Name = name;
    tpl.Timeout = spec.timeout;
    tpl.ImageROIProcessingNameArray = ['roi-' + name];

    var roi = clone(base.TargetROIDefOptions[0]);
    roi.Name = 'roi-' + name;
    roi.TaskSettingNameArray = ['task-' + name];

    var task = clone(base.BarcodeReaderTaskSettingOptions[0]);
    task.Name = 'task-' + name;
    task.BarcodeFormatIds = FORMATS.slice();
    // The preset points at two shared format-spec entries tuned for its own
    // broad format list; with a three-format scope they would only add work.
    task.BarcodeFormatSpecificationNameArray = null;
    task.MaxThreadsInOneTask = spec.threads;

    task.SectionArray.forEach(function (section) {
      section.ImageParameterName = 'ip-' + name;
      section.StageArray = section.StageArray.filter(function (stage) {
        // Fast path drops the candidate scale-up stage entirely.
        return !(spec.scaleUp === false && stage.Stage === 'SST_SCALE_BARCODE_IMAGE');
      });
      section.StageArray.forEach(function (stage) {
        if (stage.Stage === 'SST_LOCALIZE_CANDIDATE_BARCODES') {
          stage.LocalizationModes = modeNames(spec.localizationModes);
        }
        if (stage.Stage === 'SST_SCALE_BARCODE_IMAGE' && spec.scaleMode) {
          stage.BarcodeScaleModes = [{ Mode: spec.scaleMode }];
        }
        if (stage.Stage === 'SST_DECODE_BARCODES') {
          stage.DeblurModes = spec.deblurModes.map(function (mode) {
            var entry = { Mode: mode.Mode, Level: mode.Level, Methods: mode.Methods || null, ModelNameArray: mode.ModelNameArray || null };
            return entry;
          });
        }
      });
    });

    var ip = clone(base.ImageParameterOptions[0]);
    ip.Name = 'ip-' + name;
    ip.ApplicableStages.forEach(function (stage) {
      if (stage.Stage === 'SST_ENHANCE_GRAYSCALE' && spec.enhanceModes) {
        stage.GrayscaleEnhancementModes = modeNames(spec.enhanceModes);
      }
      if (stage.Stage === 'SST_TRANSFORM_GRAYSCALE' && spec.transformModes) {
        stage.GrayscaleTransformationModes = modeNames(spec.transformModes);
      }
    });

    return { template: tpl, roi: roi, task: task, imageParameter: ip };
  }

  var FAST_SPEC = {
    name: FAST_TEMPLATE,
    timeout: 500,
    threads: 1,
    scaleUp: false,
    localizationModes: ['LM_CONNECTED_BLOCKS', 'LM_SCAN_DIRECTLY'],
    deblurModes: [{ Mode: 'DM_BASED_ON_LOC_BIN', Level: 3 }]
  };

  var HIRES_SPEC = {
    name: HIRES_TEMPLATE,
    timeout: 8000,
    threads: 4,
    scaleMode: 'BSM_LINEAR_INTERPOLATION',
    localizationModes: ['LM_CONNECTED_BLOCKS', 'LM_SCAN_DIRECTLY', 'LM_STATISTICS', 'LM_LINES'],
    enhanceModes: ['GEM_GENERAL', 'GEM_GRAY_EQUALIZE', 'GEM_SHARPEN_SMOOTH'],
    transformModes: ['GTM_ORIGINAL', 'GTM_INVERTED'],
    deblurModes: [
      { Mode: 'DM_BASED_ON_LOC_BIN', Level: 5 },
      { Mode: 'DM_THRESHOLD_BINARIZATION', Level: 5 },
      { Mode: 'DM_DIRECT_BINARIZATION', Level: 5 },
      { Mode: 'DM_NEURAL_NETWORK', Level: 5, ModelNameArray: ['Code128Decoder'] },
      { Mode: 'DM_DEEP_ANALYSIS', Level: 5, Methods: ['OneDGeneral', 'TwoDGeneral'] }
    ]
  };

  function buildSettingsDocument(base) {
    var fast = buildTemplate(base, FAST_SPEC);
    var hires = buildTemplate(base, HIRES_SPEC);
    return {
      Version: base.Version,
      GlobalParameter: base.GlobalParameter,
      CaptureVisionModelOptions: base.CaptureVisionModelOptions,
      // Both tasks drop the spec references; no entries are needed.
      BarcodeFormatSpecificationOptions: [],
      CaptureVisionTemplates: [fast.template, hires.template],
      TargetROIDefOptions: [fast.roi, hires.roi],
      BarcodeReaderTaskSettingOptions: [fast.task, hires.task],
      ImageParameterOptions: [fast.imageParameter, hires.imageParameter]
    };
  }

  /* --------------------------------------------------------------------- init */

  async function init(onStatus) {
    if (router) return router;
    if (initPromise) return initPromise;
    initPromise = (async function () {
      var report = typeof onStatus === 'function' ? onStatus : function () {};
      var started = performance.now();
      report('Downloading the barcode engine\u2026');
      await loadBundle();
      var D = window.Dynamsoft;
      if (!D || !D.CVR || !D.DBR) {
        throw new Error('The SDK bundle loaded but did not expose CaptureVisionRouter.');
      }
      report('Activating the license\u2026');
      await D.License.LicenseManager.initLicense(resolveLicenseKey(), true);
      report('Loading the WebAssembly engine\u2026');
      await D.Core.CoreModule.loadWasm(['DBR']);
      var instance = await D.CVR.CaptureVisionRouter.createInstance();

      report('Building the fast and high-resolution templates\u2026');
      var base = await instance.outputSettings(BASE_PRESET, true);
      if (!base || !base.CaptureVisionTemplates || !base.BarcodeReaderTaskSettingOptions) {
        throw new Error('The bundle did not return the ' + BASE_PRESET + ' template this demo derives from.');
      }
      var info = await instance.initSettings(JSON.stringify(buildSettingsDocument(base)));
      if (info && info.errorCode) {
        throw new Error('The barcode templates were rejected: [' + info.errorCode + '] ' + (info.errorString || ''));
      }
      var names = await instance.getTemplateNames();
      if (names.indexOf(FAST_TEMPLATE) === -1 || names.indexOf(HIRES_TEMPLATE) === -1) {
        throw new Error('The custom templates did not survive initSettings().');
      }

      router = instance;
      if (window.DemoAnalytics) window.DemoAnalytics.ready(performance.now() - started);
      return router;
    })().catch(function (error) {
      initPromise = null;
      router = null;
      throw error;
    });
    return initPromise;
  }

  /* ------------------------------------------------------------------ capture */

  function pixelsFrom(canvas) {
    var context = canvas.getContext('2d', { willReadFrequently: true });
    var image = context.getImageData(0, 0, canvas.width, canvas.height);
    // capture() takes ownership of the buffer it is given, so every call gets a copy.
    return {
      bytes: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.length),
      width: canvas.width,
      height: canvas.height,
      stride: 4 * canvas.width,
      format: IPF_ABGR_8888
    };
  }

  function normalizeItems(result) {
    var items = (result && result.items) || [];
    var out = [];
    items.forEach(function (item) {
      if (!item || !(item.type === BARCODE_ITEM_TYPE || item.type === 'CRIT_BARCODE')) return;
      var points = (item.location && item.location.points) || [];
      out.push({
        text: item.text || '',
        format: item.formatString || String(item.format || ''),
        confidence: typeof item.confidence === 'number' ? item.confidence : null,
        points: points.map(function (point) { return { x: point.x, y: point.y }; })
      });
    });
    return out;
  }

  async function capture(canvas, templateName) {
    var instance = await init();
    var image = pixelsFrom(canvas);
    var started = performance.now();
    var result = await instance.capture(image, templateName);
    var ms = performance.now() - started;
    return {
      items: normalizeItems(result),
      ms: ms,
      errorCode: result && result.errorCode ? result.errorCode : 0,
      errorString: (result && result.errorString) || ''
    };
  }

  /* A throwaway run for each template so the first visible scan is not paying
     for WASM instantiation and lazy model loads. */
  async function warmUp() {
    var instance = await init();
    var canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#111111';
    for (var x = 40; x < 600; x += 14) {
      if ((x - 40) % 28 === 0) ctx.fillRect(x, 120, 8, 120);
    }
    var names = [FAST_TEMPLATE, HIRES_TEMPLATE];
    for (var i = 0; i < names.length; i += 1) {
      try {
        await instance.capture(pixelsFrom(canvas), names[i]);
      } catch (error) {
        /* A warm-up failure is not a run failure; the first real scan reports it. */
      }
    }
  }

  window.DroneSdk = {
    FAST_TEMPLATE: FAST_TEMPLATE,
    HIRES_TEMPLATE: HIRES_TEMPLATE,
    init: init,
    warmUp: warmUp,
    capture: capture
  };
})();
