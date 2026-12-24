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
  var currentSettings = null;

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
      var settingsDoc = buildSettingsDocument(base);
      var info = await instance.initSettings(JSON.stringify(settingsDoc));
      if (info && info.errorCode) {
        throw new Error('The barcode templates were rejected: [' + info.errorCode + '] ' + (info.errorString || ''));
      }
      var names = await instance.getTemplateNames();
      if (names.indexOf(FAST_TEMPLATE) === -1 || names.indexOf(HIRES_TEMPLATE) === -1) {
        throw new Error('The custom templates did not survive initSettings().');
      }

      currentSettings = settingsDoc;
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


  /* --------------------------------------------------- template export / import */

  function findEntryByName(list, name) {
    var items = Array.isArray(list) ? list : [];
    for (var i = 0; i < items.length; i += 1) {
      if (items[i] && items[i].Name === name) return items[i];
    }
    return null;
  }

  /*
   * Pulls one template and every entry it references out of a Capture Vision
   * settings document: template -> ROI(s) -> task(s) -> image parameter(s),
   * plus any barcode format specifications the task names.
   */
  function collectTemplateParts(doc, name) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      throw new Error('The template file must be a JSON object.');
    }
    var templates = Array.isArray(doc.CaptureVisionTemplates) ? doc.CaptureVisionTemplates : [];
    var template = findEntryByName(templates, name);
    if (!template) {
      var found = templates.map(function (item) { return item && item.Name; }).filter(Boolean).join(', ');
      throw new Error('Expected a template named "' + name + '"' + (found ? ' (found: ' + found + ')' : '') + '.');
    }
    var roiNames = Array.isArray(template.ImageROIProcessingNameArray) ? template.ImageROIProcessingNameArray : [];
    if (!roiNames.length) throw new Error('Template "' + name + '" has no ImageROIProcessingNameArray.');
    var rois = [];
    var tasks = [];
    var imageParameters = [];
    var formatSpecs = [];

    function pushUnique(list, entry) {
      for (var j = 0; j < list.length; j += 1) {
        if (list[j].Name === entry.Name) return;
      }
      list.push(entry);
    }

    roiNames.forEach(function (roiName) {
      var roi = findEntryByName(doc.TargetROIDefOptions, roiName);
      if (!roi) throw new Error('Template "' + name + '" references missing ROI definition "' + roiName + '".');
      pushUnique(rois, roi);
      var taskNames = Array.isArray(roi.TaskSettingNameArray) ? roi.TaskSettingNameArray : [];
      taskNames.forEach(function (taskName) {
        var task = findEntryByName(doc.BarcodeReaderTaskSettingOptions, taskName);
        if (!task) throw new Error('ROI "' + roiName + '" references missing task setting "' + taskName + '".');
        pushUnique(tasks, task);
        (Array.isArray(task.SectionArray) ? task.SectionArray : []).forEach(function (section) {
          if (!section || !section.ImageParameterName) return;
          var ip = findEntryByName(doc.ImageParameterOptions, section.ImageParameterName);
          if (!ip) throw new Error('Task "' + taskName + '" references missing image parameter "' + section.ImageParameterName + '".');
          pushUnique(imageParameters, ip);
        });
        (Array.isArray(task.BarcodeFormatSpecificationNameArray) ? task.BarcodeFormatSpecificationNameArray : []).forEach(function (specName) {
          var spec = findEntryByName(doc.BarcodeFormatSpecificationOptions, specName);
          if (!spec) throw new Error('Task "' + taskName + '" references missing barcode format specification "' + specName + '".');
          pushUnique(formatSpecs, spec);
        });
      });
    });
    if (!tasks.length) throw new Error('Template "' + name + '" has no task setting.');
    if (!imageParameters.length) throw new Error('Template "' + name + '" has no image parameter.');
    return { template: template, rois: rois, tasks: tasks, imageParameters: imageParameters, formatSpecs: formatSpecs };
  }

  /* One self-contained settings document for a single template. It can be
     edited and imported back, and is also valid on its own for DBR. */
  function exportTemplate(name) {
    if (!currentSettings) throw new Error('The templates have not been initialised yet.');
    var parts = collectTemplateParts(currentSettings, name);
    var doc = { Version: currentSettings.Version };
    if (currentSettings.GlobalParameter !== undefined) doc.GlobalParameter = clone(currentSettings.GlobalParameter);
    if (currentSettings.CaptureVisionModelOptions !== undefined) doc.CaptureVisionModelOptions = clone(currentSettings.CaptureVisionModelOptions);
    doc.BarcodeFormatSpecificationOptions = clone(parts.formatSpecs);
    doc.CaptureVisionTemplates = [clone(parts.template)];
    doc.TargetROIDefOptions = clone(parts.rois);
    doc.BarcodeReaderTaskSettingOptions = clone(parts.tasks);
    doc.ImageParameterOptions = clone(parts.imageParameters);
    return doc;
  }

  /*
   * Replaces one template (and only the entries it references) inside the live
   * settings, then applies both templates with a single initSettings() call.
   * If the SDK rejects the document the previous settings are restored.
   */
  async function importTemplate(name, input) {
    var instance = await init();
    if (!currentSettings) throw new Error('The templates have not been initialised yet.');
    var doc = input;
    if (typeof input === 'string') {
      try {
        doc = JSON.parse(input);
      } catch (error) {
        throw new Error('The template file is not valid JSON.');
      }
    }
    var oldDoc = currentSettings;
    var parts = collectTemplateParts(doc, name);
    var newDoc = clone(oldDoc);
    if (doc.Version !== undefined) newDoc.Version = doc.Version;
    if (doc.GlobalParameter !== undefined) newDoc.GlobalParameter = clone(doc.GlobalParameter);
    if (doc.CaptureVisionModelOptions !== undefined) newDoc.CaptureVisionModelOptions = clone(doc.CaptureVisionModelOptions);

    var oldTemplate = findEntryByName(newDoc.CaptureVisionTemplates, name);
    if (!oldTemplate) throw new Error('The current settings are missing template "' + name + '".');
    var oldRoiNames = Array.isArray(oldTemplate.ImageROIProcessingNameArray) ? oldTemplate.ImageROIProcessingNameArray : [];
    var oldRois = (newDoc.TargetROIDefOptions || []).filter(function (entry) {
      return entry && oldRoiNames.indexOf(entry.Name) !== -1;
    });
    var oldTaskNames = [];
    oldRois.forEach(function (roi) {
      (roi.TaskSettingNameArray || []).forEach(function (taskName) {
        if (oldTaskNames.indexOf(taskName) === -1) oldTaskNames.push(taskName);
      });
    });
    var oldTasks = (newDoc.BarcodeReaderTaskSettingOptions || []).filter(function (entry) {
      return entry && oldTaskNames.indexOf(entry.Name) !== -1;
    });
    var oldIpNames = [];
    var oldSpecNames = [];
    oldTasks.forEach(function (task) {
      (task.SectionArray || []).forEach(function (section) {
        if (section && section.ImageParameterName && oldIpNames.indexOf(section.ImageParameterName) === -1) {
          oldIpNames.push(section.ImageParameterName);
        }
      });
      (task.BarcodeFormatSpecificationNameArray || []).forEach(function (specName) {
        if (oldSpecNames.indexOf(specName) === -1) oldSpecNames.push(specName);
      });
    });

    function mergeSection(key, removedNames, incoming, kind) {
      var current = Array.isArray(newDoc[key]) ? newDoc[key] : [];
      incoming.forEach(function (entry) {
        var clash = current.some(function (existing) {
          return existing && existing.Name === entry.Name && removedNames.indexOf(existing.Name) === -1;
        });
        if (clash) throw new Error('Imported ' + kind + ' "' + entry.Name + '" conflicts with an existing entry.');
      });
      newDoc[key] = current.filter(function (entry) {
        return !entry || removedNames.indexOf(entry.Name) === -1;
      }).concat(clone(incoming));
    }

    newDoc.CaptureVisionTemplates = (newDoc.CaptureVisionTemplates || []).filter(function (entry) {
      return !entry || entry.Name !== name;
    }).concat([clone(parts.template)]);
    mergeSection('TargetROIDefOptions', oldRoiNames, parts.rois, 'ROI definition');
    mergeSection('BarcodeReaderTaskSettingOptions', oldTaskNames, parts.tasks, 'task setting');
    mergeSection('ImageParameterOptions', oldIpNames, parts.imageParameters, 'image parameter');
    mergeSection('BarcodeFormatSpecificationOptions', oldSpecNames, parts.formatSpecs, 'barcode format specification');

    try {
      var info = await instance.initSettings(JSON.stringify(newDoc));
      if (info && info.errorCode) {
        throw new Error('[' + info.errorCode + '] ' + (info.errorString || 'The template was rejected.'));
      }
      var names = await instance.getTemplateNames();
      if (names.indexOf(FAST_TEMPLATE) === -1 || names.indexOf(HIRES_TEMPLATE) === -1) {
        throw new Error('Both templates must remain defined after the import.');
      }
    } catch (error) {
      try {
        await instance.initSettings(JSON.stringify(oldDoc));
      } catch (restoreError) {
        /* keep the original error */
      }
      throw error;
    }
    currentSettings = newDoc;
    return { template: name };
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
    capture: capture,
    exportTemplate: exportTemplate,
    importTemplate: importTemplate
  };
})();
