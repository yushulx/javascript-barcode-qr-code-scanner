/* @ts-self-types="./doc_scanner_wasm.d.ts" */

/**
 * Read-only view of the embedded BN-folded neural network weights, used by
 * the browser WebGPU backend to upload layer parameters once into GPU buffers
 * without shipping plaintext `.onnx` model files.
 */
export class BuiltinGraph {
    static __wrap(ptr) {
        const obj = Object.create(BuiltinGraph.prototype);
        obj.__wbg_ptr = ptr;
        BuiltinGraphFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        BuiltinGraphFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_builtingraph_free(ptr, 0);
    }
    /**
     * Output grid side length (`96`).
     * @returns {number}
     */
    get gridSize() {
        const ret = wasm.builtingraph_gridSize(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Bias vector (`cout` floats) for layer `index`.
     * @param {number} index
     * @returns {Float32Array}
     */
    layerBias(index) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.builtingraph_layerBias(retptr, this.__wbg_ptr, index);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Number of layers in the graph (`39`).
     * @returns {number}
     */
    get layerCount() {
        const ret = wasm.builtingraph_layerCount(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Layer metadata `[cin, cout, k, stride, groups, relu6]` for layer `index`.
     * @param {number} index
     * @returns {Uint32Array}
     */
    layerMeta(index) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.builtingraph_layerMeta(retptr, this.__wbg_ptr, index);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayU32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Convolution weights for layer `index` in `(kh, kw, cin_per_group, cout)` order.
     * @param {number} index
     * @returns {Float32Array}
     */
    layerWeights(index) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.builtingraph_layerWeights(retptr, this.__wbg_ptr, index);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
}
if (Symbol.dispose) BuiltinGraph.prototype[Symbol.dispose] = BuiltinGraph.prototype.free;

/**
 * Detection result for one frame.
 */
export class DetectResult {
    static __wrap(ptr) {
        const obj = Object.create(DetectResult.prototype);
        obj.__wbg_ptr = ptr;
        DetectResultFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        DetectResultFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_detectresult_free(ptr, 0);
    }
    /**
     * Calibrated confidence in `[0, 1]`.
     * @returns {number}
     */
    get confidence() {
        const ret = wasm.detectresult_confidence(this.__wbg_ptr);
        return ret;
    }
    /**
     * Corners as `[x0, y0, x1, y1, x2, y2, x3, y3]` in normalised `[0, 1]`
     * coordinates, ordered top-left, top-right, bottom-right, bottom-left.
     * @returns {Float32Array}
     */
    get corners() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.detectresult_corners(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * `true` when the auto-shutter condition is met.
     * @returns {boolean}
     */
    get isStable() {
        const ret = wasm.detectresult_isStable(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Per-frame corner motion in normalised units, after smoothing.
     * @returns {number}
     */
    get motion() {
        const ret = wasm.detectresult_motion(this.__wbg_ptr);
        return ret;
    }
    /**
     * Progress towards the auto-shutter condition, in `[0, 1]`.
     * @returns {number}
     */
    get stabilityProgress() {
        const ret = wasm.detectresult_stabilityProgress(this.__wbg_ptr);
        return ret;
    }
}
if (Symbol.dispose) DetectResult.prototype[Symbol.dispose] = DetectResult.prototype.free;

/**
 * A rectified page with the dimensions the engine chose.
 *
 * `processRgba` returns a bare `Vec<u8>`, which leaves the caller to guess the
 * width and height from the byte count. That guess is wrong whenever more than
 * one plausible factorisation exists: a 578x486 page and a 486x578 page are the
 * same number of bytes, and picking the wrong one renders a correct scan as a
 * skewed smear. This type carries the dimensions instead.
 */
export class PageImage {
    static __wrap(ptr) {
        const obj = Object.create(PageImage.prototype);
        obj.__wbg_ptr = ptr;
        PageImageFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        PageImageFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_pageimage_free(ptr, 0);
    }
    /**
     * RGBA8888 bytes, `width * height * 4` long, alpha 255 throughout.
     *
     * This is a getter, so each access copies the buffer out of linear memory
     * into a fresh JS `Uint8Array`. Read it once and reuse the result; calling
     * it inside a loop over the pixels copies the whole page per iteration.
     * @returns {Uint8Array}
     */
    get data() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.pageimage_data(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayU8FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 1, 1);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Height in pixels.
     * @returns {number}
     */
    get height() {
        const ret = wasm.pageimage_height(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Width in pixels.
     * @returns {number}
     */
    get width() {
        const ret = wasm.pageimage_width(this.__wbg_ptr);
        return ret >>> 0;
    }
}
if (Symbol.dispose) PageImage.prototype[Symbol.dispose] = PageImage.prototype.free;

/**
 * The scanner. Create one per camera session and reuse it: the temporal filter
 * state lives here, and recreating it every frame defeats the smoothing.
 */
export class WasmScanner {
    static __wrap(ptr) {
        const obj = Object.create(WasmScanner.prototype);
        obj.__wbg_ptr = ptr;
        WasmScannerFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmScannerFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmscanner_free(ptr, 0);
    }
    /**
     * Analyse one RGBA frame from `ImageData`.
     *
     * `rotationDegrees` must be a multiple of 90. `timestampMs` should come from
     * `performance.now()`; it drives the temporal filter and the auto-shutter.
     * @param {Uint8Array | number[]} rgba
     * @param {number} width
     * @param {number} height
     * @param {number} rotation_degrees
     * @param {number} timestamp_ms
     * @returns {DetectResult | undefined}
     */
    detectRgba(rgba, width, height, rotation_degrees, timestamp_ms) {
        const val2 = +width;
        const val3 = +height;
        const val4 = +rotation_degrees;
        const val5 = +timestamp_ms;
        const ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmscanner_detectRgba(this.__wbg_ptr, ptr0, len0, val2, val3, val4, val5);
        return ret === 0 ? undefined : DetectResult.__wrap(ret);
    }
    /**
     * Name of the active detector ("builtin", "onnx", or "classical").
     * @returns {string}
     */
    get detector() {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmscanner_detector(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * `true` when a learned model is loaded.
     * @returns {boolean}
     */
    get hasModel() {
        const ret = wasm.wasmscanner_hasModel(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Create a scanner with default settings.
     */
    constructor() {
        const ret = wasm.wasmscanner_new();
        this.__wbg_ptr = ret;
        WasmScannerFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * As [`process_rgba_page`](Self::process_rgba_page), with an explicit
     * output size cap (0 = engine default).
     * @param {Uint8Array | number[]} rgba
     * @param {number} width
     * @param {number} height
     * @param {Float32Array | number[]} corners
     * @param {number} mode
     * @param {number} max_output_side
     * @returns {PageImage | undefined}
     */
    processRgbaPageSized(rgba, width, height, corners, mode, max_output_side) {
        const val3 = +width;
        const val4 = +height;
        const val5 = +mode;
        const val6 = +max_output_side;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF32ToWasm0(corners, wasm.__wbindgen_export2);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.wasmscanner_processRgbaPageSized(this.__wbg_ptr, ptr0, len0, val3, val4, ptr1, len1, val5, val6);
        return ret === 0 ? undefined : PageImage.__wrap(ret);
    }
    /**
     * Rectify and enhance, returning the page *with its dimensions*.
     *
     * Prefer this over `processRgba` when rendering the result: see
     * [`PageImage`]. Returns `undefined` when the corners are degenerate or the
     * buffer is too short.
     * @param {Uint8Array | number[]} rgba
     * @param {number} width
     * @param {number} height
     * @param {Float32Array | number[]} corners
     * @param {number} mode
     * @returns {PageImage | undefined}
     */
    processRgbaPage(rgba, width, height, corners, mode) {
        const val3 = +width;
        const val4 = +height;
        const val5 = +mode;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF32ToWasm0(corners, wasm.__wbindgen_export2);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.wasmscanner_processRgbaPage(this.__wbg_ptr, ptr0, len0, val3, val4, ptr1, len1, val5);
        return ret === 0 ? undefined : PageImage.__wrap(ret);
    }
    /**
     * Rectify with an explicit output size cap (0 = engine default).
     * @param {Uint8Array | number[]} rgba
     * @param {number} width
     * @param {number} height
     * @param {Float32Array | number[]} corners
     * @param {number} mode
     * @param {number} max_output_side
     * @returns {Uint8Array}
     */
    processRgbaSized(rgba, width, height, corners, mode, max_output_side) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const val3 = +width;
            const val4 = +height;
            const val5 = +mode;
            const val6 = +max_output_side;
            let ptr0, len0, ptr1, len1;
            try {
                ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
                len0 = WASM_VECTOR_LEN;
                ptr1 = passArrayF32ToWasm0(corners, wasm.__wbindgen_export2);
                len1 = WASM_VECTOR_LEN;
            } catch (e) {
                if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 4, 4); }
                if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 1, 1); }
                throw e;
            }
            wasm.wasmscanner_processRgbaSized(retptr, this.__wbg_ptr, ptr0, len0, val3, val4, ptr1, len1, val5, val6);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v7 = getArrayU8FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 1, 1);
            return v7;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Rectify and enhance an RGBA frame using corners from `detectRgba`.
     *
     * Returns RGBA8888 bytes, or an empty array on failure.
     * @param {Uint8Array | number[]} rgba
     * @param {number} width
     * @param {number} height
     * @param {Float32Array | number[]} corners
     * @param {number} mode
     * @returns {Uint8Array}
     */
    processRgba(rgba, width, height, corners, mode) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const val3 = +width;
            const val4 = +height;
            const val5 = +mode;
            let ptr0, len0, ptr1, len1;
            try {
                ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
                len0 = WASM_VECTOR_LEN;
                ptr1 = passArrayF32ToWasm0(corners, wasm.__wbindgen_export2);
                len1 = WASM_VECTOR_LEN;
            } catch (e) {
                if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 4, 4); }
                if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 1, 1); }
                throw e;
            }
            wasm.wasmscanner_processRgba(retptr, this.__wbg_ptr, ptr0, len0, val3, val4, ptr1, len1, val5);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v6 = getArrayU8FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 1, 1);
            return v6;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Drop temporal state. Call when the camera restarts or resolution changes.
     */
    reset() {
        wasm.wasmscanner_reset(this.__wbg_ptr);
    }
    /**
     * Detect and rectify in one call, returning the page with its dimensions.
     * @param {Uint8Array | number[]} rgba
     * @param {number} width
     * @param {number} height
     * @param {number} mode
     * @returns {PageImage | undefined}
     */
    scanRgbaPage(rgba, width, height, mode) {
        const val2 = +width;
        const val3 = +height;
        const val4 = +mode;
        const ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmscanner_scanRgbaPage(this.__wbg_ptr, ptr0, len0, val2, val3, val4);
        return ret === 0 ? undefined : PageImage.__wrap(ret);
    }
    /**
     * Detect and rectify in one call. Returns an empty array when nothing is
     * found.
     * @param {Uint8Array | number[]} rgba
     * @param {number} width
     * @param {number} height
     * @param {number} mode
     * @returns {Uint8Array}
     */
    scanRgba(rgba, width, height, mode) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const val2 = +width;
            const val3 = +height;
            const val4 = +mode;
            const ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
            const len0 = WASM_VECTOR_LEN;
            wasm.wasmscanner_scanRgba(retptr, this.__wbg_ptr, ptr0, len0, val2, val3, val4);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v5 = getArrayU8FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 1, 1);
            return v5;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Enable or disable the classical geometry fallback when the neural model
     * returns no document. Disabling this keeps live previews jitter-free.
     * @param {boolean} enabled
     */
    setClassicalFallback(enabled) {
        wasm.wasmscanner_setClassicalFallback(this.__wbg_ptr, enabled);
    }
    /**
     * Create a scanner tuned for a specific workload.
     *
     * `analysisSize` trades accuracy for speed: 480 is a good choice for a
     * 30 FPS phone preview, 960 for a desktop webcam.
     * @param {number} analysis_size
     * @param {number} max_output_side
     * @param {number} min_confidence
     * @returns {WasmScanner}
     */
    static withOptions(analysis_size, max_output_side, min_confidence) {
        const ret = wasm.wasmscanner_withOptions(analysis_size, max_output_side, min_confidence);
        return WasmScanner.__wrap(ret);
    }
}
if (Symbol.dispose) WasmScanner.prototype[Symbol.dispose] = WasmScanner.prototype.free;

/**
 * Forget any presented license (back to unset/dev state).
 */
export function clearLicense() {
    wasm.clearLicense();
}

/**
 * Decode the three head tensors and refine the resulting corners against
 * luminance gradient ridges in the `width x height` RGBA input frame
 * (matching the native `ModelRefined` hybrid policy).
 * @param {Float32Array | number[]} seg
 * @param {Float32Array | number[]} heatmap
 * @param {Float32Array | number[]} offset
 * @param {Uint8Array | number[]} rgba
 * @param {number} width
 * @param {number} height
 * @returns {Float32Array}
 */
export function decodeAndRefineModelOutputs(seg, heatmap, offset, rgba, width, height) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val5 = +width;
        const val6 = +height;
        let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3;
        try {
            ptr0 = passArrayF32ToWasm0(seg, wasm.__wbindgen_export2);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF32ToWasm0(heatmap, wasm.__wbindgen_export2);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF32ToWasm0(offset, wasm.__wbindgen_export2);
            len2 = WASM_VECTOR_LEN;
            ptr3 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
            len3 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr3) { wasm.__wbindgen_export(ptr3, len3 * 1, 1); }
            if (ptr2) { wasm.__wbindgen_export(ptr2, len2 * 4, 4); }
            if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 4, 4); }
            throw e;
        }
        wasm.decodeAndRefineModelOutputs(retptr, ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, val5, val6);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var v7 = getArrayF32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export(r0, r1 * 4, 4);
        return v7;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * Decode the three head tensors into `[x0, y0, .. x3, y3, confidence]`.
 *
 * The tensors come back from `onnxruntime-web` flattened: `seg` `1x1x96x96`,
 * `heatmap` `1x4x96x96`, `offset` `1x8x96x96`. Empty means "no document", which is
 * also what a wrong-sized tensor produces - the caller treats both as a miss, the
 * same way the native detector does.
 *
 * `width` and `height` are the frame the corners are reported in; the decoder works
 * in grid cells and converts to pixels here.
 * @param {Float32Array | number[]} seg
 * @param {Float32Array | number[]} heatmap
 * @param {Float32Array | number[]} offset
 * @param {number} width
 * @param {number} height
 * @returns {Float32Array}
 */
export function decodeModelOutputs(seg, heatmap, offset, width, height) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val4 = +width;
        const val5 = +height;
        let ptr0, len0, ptr1, len1, ptr2, len2;
        try {
            ptr0 = passArrayF32ToWasm0(seg, wasm.__wbindgen_export2);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF32ToWasm0(heatmap, wasm.__wbindgen_export2);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF32ToWasm0(offset, wasm.__wbindgen_export2);
            len2 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr2) { wasm.__wbindgen_export(ptr2, len2 * 4, 4); }
            if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 4, 4); }
            throw e;
        }
        wasm.decodeModelOutputs(retptr, ptr0, len0, ptr1, len1, ptr2, len2, val4, val5);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var v6 = getArrayF32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export(r0, r1 * 4, 4);
        return v6;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * Engine version, for build verification from JavaScript.
 * @returns {string}
 */
export function engineVersion() {
    let deferred1_0;
    let deferred1_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        wasm.engineVersion(retptr);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        deferred1_0 = r0;
        deferred1_1 = r1;
        return getStringFromWasm0(r0, r1);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
    }
}

/**
 * License state: "unset" | "valid" | "expired" | "invalid".
 * @returns {string}
 */
export function licenseStatus() {
    let deferred1_0;
    let deferred1_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        wasm.licenseStatus(retptr);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        deferred1_0 = r0;
        deferred1_1 = r1;
        return getStringFromWasm0(r0, r1);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
    }
}

/**
 * Unpack the embedded model weights for WebGPU execution when the active
 * license permits neural detection. Returns `undefined` when locked or unpermitted.
 * @returns {BuiltinGraph | undefined}
 */
export function loadBuiltinGraph() {
    const ret = wasm.loadBuiltinGraph();
    return ret === 0 ? undefined : BuiltinGraph.__wrap(ret);
}

/**
 * Model input for one frame: planar `f32` RGB, 384x384, normalised to `[-1, 1]`.
 *
 * The browser cannot use `ort` (the crate has no wasm backend), so the graph runs
 * through `onnxruntime-web` and this module is left with everything around it:
 * producing the tensor here and decoding it in [`decode_model_outputs`] keeps the
 * preprocessing and the corner maths byte-identical to the native build. A second
 * implementation in JavaScript would drift.
 *
 * Returns an empty array when the frame is too small for `width * height * 4`.
 * @param {Uint8Array | number[]} rgba
 * @param {number} width
 * @param {number} height
 * @param {number} rotation_degrees
 * @returns {Float32Array}
 */
export function modelInput(rgba, width, height, rotation_degrees) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +width;
        const val3 = +height;
        const val4 = +rotation_degrees;
        const ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        wasm.modelInput(retptr, ptr0, len0, val2, val3, val4);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var v5 = getArrayF32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export(r0, r1 * 4, 4);
        return v5;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * Present an offline license string. Returns true iff currently valid.
 * Process-global, matching the native bindings (see docs/licensing.md).
 * Free functions (not WasmScanner methods) so `engine.js` can reach them via
 * the module namespace alongside `modelInput`/`decodeModelOutputs`.
 * @param {string} text
 * @returns {boolean}
 */
export function setLicense(text) {
    const ptr0 = passStringToWasm0(text, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.setLicense(ptr0, len0);
    return ret !== 0;
}

/**
 * Number of worker threads available to the engine. Always 1 in the default
 * single-threaded build; higher when compiled with the `parallel` feature and
 * served with cross-origin isolation.
 * @returns {number}
 */
export function threadCount() {
    const ret = wasm.threadCount();
    return ret >>> 0;
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_error_757e9472f8410341: function(arg0, arg1) {
            let deferred0_0;
            let deferred0_1;
            try {
                deferred0_0 = arg0;
                deferred0_1 = arg1;
                console.error(getStringFromWasm0(arg0, arg1));
            } finally {
                wasm.__wbindgen_export(deferred0_0, deferred0_1, 1);
            }
        },
        __wbg_new_bb74001155cb8ca8: function() {
            const ret = new Error();
            return ret;
        },
        __wbg_now_463ac581d2fc7ea3: function() {
            const ret = Date.now();
            return ret;
        },
        __wbg_stack_575c4e0918581b9c: function(arg0, arg1) {
            const ret = arg1.stack;
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 1, len1, true);
            getDataViewMemory0().setInt32((arg0 >>> 0) + 4 * 0, ptr1, true);
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./doc_scanner_wasm_bg.js": import0,
    };
}

const BuiltinGraphFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_builtingraph_free(ptr, 1));
const DetectResultFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_detectresult_free(ptr, 1));
const PageImageFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_pageimage_free(ptr, 1));
const WasmScannerFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmscanner_free(ptr, 1));

function getArrayF32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedFloat32ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('doc_scanner_wasm_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
