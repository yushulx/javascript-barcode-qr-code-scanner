/*
 * Barcode Stress Test — browser adapter over the SymbolGen Synth engine.
 *
 * The dataset generator (symbol payloads, layout, printing/camera degradations,
 * ground-truth geometry, benchmark annotations and the STORE-only ZIP archive)
 * runs in the dedicated `symbolgen_synth_bg.wasm` module through
 * `SymbolGenSynth.openBarcodeSession()`. This file keeps only the UI metadata
 * table (ranges, presets and hints), the spec normalizer and small DOM helpers.
 */
(function (global) {
    'use strict';

    var script = global.document && global.document.currentScript;
    var scriptSrc = script && script.src ? script.src
        : (global.location && global.location.href ? global.location.href : '');
    var backgroundBase;
    try {
        backgroundBase = new URL('backgrounds/', scriptSrc).href;
    } catch (error) {
        backgroundBase = 'backgrounds/';
    }

    var DEGRADATIONS = [
        {
            id: 'module', label: 'Module size', unit: 'px/module', min: 2, max: 6, step: 1,
            worse: 'high',
            integer: true,
            hint: 'Encoder scale in pixels per module, before the capture effects.'
        },
        {
            id: 'frame', label: 'Frame padding', unit: '× symbol', min: 1.2, max: 4, step: 0.1,
            worse: 'low',
            hint: 'The symbol occupies 1/frame of its cell, so a larger value puts a '
                + 'smaller barcode in a larger frame — the harder end is the larger one.'
        },
        {
            id: 'rotate', label: 'Rotation', unit: '°', min: -25, max: 25, step: 1,
            worse: 'symmetric',
            hint: 'Clockwise rotation of the whole frame — the camera was tilted.'
        },
        {
            id: 'tilt', label: 'Symbol tilt', unit: '°', min: -180, max: 180, step: 1,
            worse: 'symmetric', scope: 'symbol',
            hint: 'How far each symbol is rotated on its own, independently of the others and '
                + 'of the frame. Separate from Frame rotation on purpose: a tilted camera turns '
                + 'everything together, while codes affixed to a sheet by hand sit at their own '
                + 'angles — which is what a multi-code image in the wild actually looks like.'
        },
        {
            id: 'persp', label: 'Perspective', unit: 'strength', min: 0, max: 0.18, step: 0.01,
            worse: 'low',
            hint: 'Corner displacement as a fraction of the frame, i.e. photographing '
                + 'a label at an angle.'
        },
        {
            id: 'crop', label: 'Frame kept', unit: '× frame', min: 0.4, max: 1, step: 0.01,
            worse: 'high',
            hint: 'How much of the frame survives — it trims the empty border the scene leaves '
                + 'around its symbols. The frame never cuts into a symbol: a cut barcode cannot '
                + 'be read by anything, so it could only ever be a guaranteed miss. Loose framing '
                + 'therefore crops a lot, tight framing hardly at all, and the value actually '
                + 'used is recorded per image.'
        },
        {
            id: 'blur', label: 'Blur', unit: 'px', min: 0, max: 3, step: 0.1,
            worse: 'low',
            hint: 'Gaussian-ish blur radius (three box passes).'
        },
        {
            id: 'motion', label: 'Motion blur', unit: 'px', min: 0, max: 12, step: 1,
            worse: 'low',
            hint: 'Streak length; the direction is drawn from the seed.'
        },
        {
            id: 'contrast', label: 'Contrast', unit: 'factor', min: 0.48, max: 1, step: 0.01,
            worse: 'high',
            hint: 'Contrast multiplier around mid grey. 1 leaves the image alone; a low '
                + 'value lifts the black level (a faded print or a low-contrast capture).'
        },
        {
            id: 'noise', label: 'Noise', unit: 'σ', min: 0, max: 30, step: 1,
            worse: 'low',
            hint: 'Uniform sensor noise added to every channel.'
        },
        {
            id: 'light', label: 'Uneven lighting', unit: 'strength', min: 0, max: 0.7, step: 0.01,
            worse: 'low',
            hint: 'Linear illumination falloff across the frame, at a random angle.'
        },
        {
            id: 'glare', label: 'Glare', unit: 'strength', min: 0, max: 0.6, step: 0.01,
            worse: 'low',
            hint: 'A specular highlight that washes out part of the frame.'
        },
        {
            id: 'occlusion', label: 'Partial occlusion', unit: 'fraction', min: 0, max: 0.16, step: 0.01,
            worse: 'low',
            hint: 'Maximum fraction of the symbol covered by a small patch. QR finder patterns and the quiet zone are preserved.'
        },
        {
            id: 'scale', label: 'Output scale', unit: 'factor', min: 0.5, max: 1, step: 0.05,
            worse: 'high',
            hint: 'Final resampling of the whole frame. This is the only step that '
                + 'reduces resolution globally. Fine symbol detail limits the amount of downscaling.'
        }
    ];

    var PRESETS = {
        clean: {
            label: 'Clean',
            note: 'No degradation — the control group. Everything here should decode, and every '
                + 'symbol sits upright, so this is also the reference for what a clean read looks like.',
            symbols: 1,
            values: {
                module: [3, 3], frame: [1.6, 1.6], contrast: [1, 1], crop: [1, 1], scale: [1, 1]
            }
        },
        easy: {
            label: 'Easy',
            note: 'A well-lit handheld shot: a little blur and a little rotation.',
            symbols: 2,
            difficulty: true,
            values: {
                module: [3, 4], frame: [1.4, 2.2], rotate: [-6, 6], tilt: [-10, 10], persp: [0, 0.06],
                crop: [0.9, 1], blur: [0, 0.8], motion: [0, 6], contrast: [0.8, 1],
                noise: [0, 6], light: [0, 0.15], scale: [1, 1]
            }
        },
        medium: {
            label: 'Medium',
            note: 'A phone photo of a label in a room: rotation, some glare, visible noise, and '
                + 'codes that are not all parallel.',
            symbols: 4,
            difficulty: true,
            values: {
                module: [2, 3], frame: [1.4, 2.8], rotate: [-14, 14], tilt: [-35, 35], persp: [0, 0.16],
                crop: [0.8, 1], blur: [0, 1.6], motion: [0, 12], contrast: [0.6, 0.9],
                noise: [0, 14], light: [0, 0.3], glare: [0, 0.15], occlusion: [0, 0.06],
                scale: [0.6, 1]
            }
        },
        hard: {
            label: 'Hard',
            note: 'Small symbols and motion blur in an angled capture, with independently rotated labels.',
            symbols: 6,
            difficulty: true,
            values: {
                module: [2, 3], frame: [1.3, 3.5], rotate: [-25, 25], tilt: [-90, 90], persp: [0.04, 0.18],
                crop: [0.6, 0.95], blur: [0.4, 2.6], motion: [2, 10], contrast: [0.48, 0.8],
                noise: [6, 26], light: [0.1, 0.6], glare: [0, 0.35], occlusion: [0, 0.14],
                scale: [0.55, 0.95]
            }
        },
        mixed: {
            label: 'Mixed',
            note: 'A varied set: every degradation is available, each symbol is tilted on its own, '
                + 'and a per-image difficulty factor scales them, so the set runs from nearly clean '
                + 'to thoroughly degraded.',
            symbols: 4,
            difficulty: true,
            values: {
                module: [2, 5], frame: [1.2, 4], rotate: [-25, 25], tilt: [-90, 90], persp: [0, 0.18],
                crop: [0.5, 1], blur: [0, 2.6], motion: [0, 10], contrast: [0.48, 1],
                noise: [0, 26], light: [0, 0.6], glare: [0, 0.35], occlusion: [0, 0.14],
                scale: [0.55, 1]
            }
        }
    };

    var MAX_SAMPLES = 60;
    var MAX_SYMBOLS = 16;
    var MAX_PAGE_SIDE = 2200;              // the pre-crop frame is capped here
    var MIN_FRAME = 1.05;                  // below this the cells stop containing their symbol
    var QUIET_ZONE_MODULES = 4;            // SymbolGen padding, per the standards
    var PAGE_MARGIN_MODULES = 8;

    var SYMBOLOGY_IDS = ['qrcode', 'pdf417', 'datamatrix', 'azteccode', 'maxicode',
        'dotcode', 'ean13', 'code128', 'code39', 'interleaved2of5', 'msi',
        'pharmacode', 'rationalizedCodabar'];

    function ean13CheckDigit(twelve) {
        var sum = 0;
        for (var i = 0; i < 12; i++) {
            sum += Number(twelve.charAt(i)) * (i % 2 === 0 ? 1 : 3);
        }
        return String((10 - (sum % 10)) % 10);
    }

    /* ================================================================== *
     * Spec normalization (mirrors the Rust normalizer)
     * ================================================================== */

    function normalizeSpec(input) {
        var spec = input || {};
        var payload = spec.payload === undefined || spec.payload === null
            ? '' : String(spec.payload).trim();
        var symbology = spec.symbology || 'mixed';
        var pool = symbology === 'mixed' ? SYMBOLOGY_IDS.slice() : [symbology];
        var narrowed = Array.isArray(spec.symbologies) ? spec.symbologies
            : (Array.isArray(spec.pool) ? spec.pool : null);
        if (payload && narrowed) {
            var allowed = SYMBOLOGY_IDS.filter(function (id) {
                return narrowed.indexOf(id) !== -1;
            });
            if (allowed.length) pool = allowed;
        }
        return {
            seed: spec.seed === undefined ? 'codepool' : String(spec.seed),
            samples: Math.max(1, Math.min(MAX_SAMPLES, parseInt(spec.samples, 10) || 1)),
            symbols: Math.max(1, Math.min(MAX_SYMBOLS, parseInt(spec.symbols, 10) || 1)),
            symbology: symbology,
            payload: payload,
            pool: pool,
            difficulty: !!spec.difficulty,
            degradations: spec.degradations || {}
        };
    }

    /* Conditions reported by the Rust engine, already trimmed, ordered by
       severity and annotated with clamped/requested values. */
    function describeApplied(sample) {
        return sample && sample.degradations ? sample.degradations : {};
    }

    function blobToImage(blob) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(blob);
            var image = new Image();
            image.onload = function () {
                URL.revokeObjectURL(url);
                resolve(image);
            };
            image.onerror = function () {
                URL.revokeObjectURL(url);
                reject(new Error('The generated PNG could not be decoded for preview.'));
            };
            image.src = url;
        });
    }

    /* ================================================================== *
     * Dataset
     * ================================================================== */

    function generateDataset(input, onProgress) {
        var spec = normalizeSpec(input);
        if (!global.SymbolGenSynth || typeof global.SymbolGenSynth.openBarcodeSession !== 'function') {
            return Promise.reject(new Error(
                'The SymbolGen Synth engine did not load. Reload the page and check the console.'));
        }
        return global.SymbolGenSynth.openBarcodeSession(spec, {
            backgroundsBaseUrl: backgroundBase,
            workers: 'auto'
        }).then(function (session) {
            var total = session.count();
            var samples = [];
            /* Prefer the parallel Worker pool; fall back to the synchronous
               main-thread API when the wrapper does not provide it. */
            var generated = typeof session.generateAllAsync === 'function'
                ? session.generateAllAsync(function (done, count) {
                    if (onProgress) onProgress(Math.max(0, Math.min(done - 1, count - 1)), count);
                })
                : Promise.resolve(null);
            return generated.then(function (entries) {
                var chain = Promise.resolve();
                if (entries) {
                    entries.forEach(function (entry, index) {
                        chain = chain.then(function () {
                            return blobToImage(entry.blob).then(function (image) {
                                samples.push(Object.assign({}, entry.meta, {
                                    canvas: image,
                                    blob: entry.blob,
                                    preview: null
                                }));
                                if (onProgress) onProgress(index, total);
                            });
                        });
                    });
                    return chain;
                }
                for (var i = 0; i < total; i++) {
                    (function (index) {
                        chain = chain.then(function () {
                            if (onProgress) onProgress(index, total);
                            var meta = session.sampleMeta(index);
                            var png = session.samplePng(index);
                            var blob = new Blob([png], { type: 'image/png' });
                            return blobToImage(blob).then(function (image) {
                                samples.push(Object.assign({}, meta, {
                                    canvas: image,
                                    blob: blob,
                                    preview: null
                                }));
                            });
                        });
                    })(i);
                }
                return chain;
            }).then(function () {
                var annotation = session.annotations();
                var seedInfo = session.seedInfo();
                var finalize = typeof session.buildZipAsync === 'function'
                    ? session.buildZipAsync()
                    : Promise.resolve(session.buildZip());
                return finalize.then(function (zipBytes) {
                    session.dispose();
                    return {
                        spec: spec,
                        seedHash: seedInfo.seedHash,
                        samples: samples,
                        annotation: annotation,
                        zipBytes: zipBytes
                    };
                });
            }).catch(function (error) {
                try { session.dispose(); } catch (e) { /* ignore */ }
                throw error;
            });
        });
    }

    /* ================================================================== *
     * ZIP helper kept for callers that assemble their own entries
     * ================================================================== */

    var CRC_TABLE = (function () {
        var table = new Uint32Array(256);
        for (var n = 0; n < 256; n++) {
            var c = n;
            for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c >>> 0;
        }
        return table;
    })();

    function crc32(bytes) {
        var c = 0xffffffff;
        for (var i = 0; i < bytes.length; i++) {
            c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
        }
        return (c ^ 0xffffffff) >>> 0;
    }

    function utf8(text) {
        if (global.TextEncoder) return new global.TextEncoder().encode(text);
        var out = [];
        for (var i = 0; i < text.length; i++) {
            var code = text.charCodeAt(i);
            if (code < 0x80) out.push(code);
            else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
            else out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
        return new Uint8Array(out);
    }

    /* entries: [{ name, data: Uint8Array }] */
    function buildZip(entries) {
        var now = new Date();
        var dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        var dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

        var prepared = entries.map(function (entry) {
            return {
                name: utf8(entry.name),
                data: entry.data,
                crc: crc32(entry.data)
            };
        });

        var localSize = 0;
        var centralSize = 0;
        prepared.forEach(function (entry) {
            localSize += 30 + entry.name.length + entry.data.length;
            centralSize += 46 + entry.name.length;
        });
        var total = localSize + centralSize + 22;

        var buffer = new ArrayBuffer(total);
        var view = new DataView(buffer);
        var bytes = new Uint8Array(buffer);
        var offset = 0;
        var offsets = [];

        prepared.forEach(function (entry) {
            offsets.push(offset);
            view.setUint32(offset, 0x04034b50, true);
            view.setUint16(offset + 4, 20, true);      // version needed
            view.setUint16(offset + 6, 0, true);       // flags: names are ASCII
            view.setUint16(offset + 8, 0, true);       // method: store
            view.setUint16(offset + 10, dosTime, true);
            view.setUint16(offset + 12, dosDate, true);
            view.setUint32(offset + 14, entry.crc, true);
            view.setUint32(offset + 18, entry.data.length, true);
            view.setUint32(offset + 22, entry.data.length, true);
            view.setUint16(offset + 26, entry.name.length, true);
            view.setUint16(offset + 28, 0, true);
            offset += 30;
            bytes.set(entry.name, offset);
            offset += entry.name.length;
            bytes.set(entry.data, offset);
            offset += entry.data.length;
        });

        var centralStart = offset;
        prepared.forEach(function (entry, index) {
            view.setUint32(offset, 0x02014b50, true);
            view.setUint16(offset + 4, 20, true);      // version made by
            view.setUint16(offset + 6, 20, true);      // version needed
            view.setUint16(offset + 8, 0, true);
            view.setUint16(offset + 10, 0, true);
            view.setUint16(offset + 12, dosTime, true);
            view.setUint16(offset + 14, dosDate, true);
            view.setUint32(offset + 16, entry.crc, true);
            view.setUint32(offset + 20, entry.data.length, true);
            view.setUint32(offset + 24, entry.data.length, true);
            view.setUint16(offset + 28, entry.name.length, true);
            view.setUint16(offset + 30, 0, true);
            view.setUint16(offset + 32, 0, true);
            view.setUint16(offset + 34, 0, true);
            view.setUint16(offset + 36, 0, true);
            view.setUint32(offset + 38, 0, true);
            view.setUint32(offset + 42, offsets[index], true);
            offset += 46;
            bytes.set(entry.name, offset);
            offset += entry.name.length;
        });

        view.setUint32(offset, 0x06054b50, true);
        view.setUint16(offset + 4, 0, true);
        view.setUint16(offset + 6, 0, true);
        view.setUint16(offset + 8, prepared.length, true);
        view.setUint16(offset + 10, prepared.length, true);
        view.setUint32(offset + 12, offset - centralStart, true);
        view.setUint32(offset + 16, centralStart, true);
        view.setUint16(offset + 20, 0, true);

        return new Blob([buffer], { type: 'application/zip' });
    }

    global.BarcodeStress = {
        DEGRADATIONS: DEGRADATIONS,
        PRESETS: PRESETS,
        SYMBOLOGY_IDS: SYMBOLOGY_IDS,
        MAX_SAMPLES: MAX_SAMPLES,
        MAX_SYMBOLS: MAX_SYMBOLS,
        ean13CheckDigit: ean13CheckDigit,
        normalizeSpec: normalizeSpec,
        describeApplied: describeApplied,
        generateDataset: generateDataset,
        buildZip: buildZip,
        crc32: crc32
    };
})(typeof window !== 'undefined' ? window : this);
