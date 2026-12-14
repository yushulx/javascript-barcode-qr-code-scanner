/* tslint:disable */
/* eslint-disable */

/**
 * Read-only view of the embedded BN-folded neural network weights, used by
 * the browser WebGPU backend to upload layer parameters once into GPU buffers
 * without shipping plaintext `.onnx` model files.
 */
export class BuiltinGraph {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Bias vector (`cout` floats) for layer `index`.
     */
    layerBias(index: number): Float32Array;
    /**
     * Layer metadata `[cin, cout, k, stride, groups, relu6]` for layer `index`.
     */
    layerMeta(index: number): Uint32Array;
    /**
     * Convolution weights for layer `index` in `(kh, kw, cin_per_group, cout)` order.
     */
    layerWeights(index: number): Float32Array;
    /**
     * Output grid side length (`96`).
     */
    readonly gridSize: number;
    /**
     * Number of layers in the graph (`39`).
     */
    readonly layerCount: number;
}

/**
 * Detection result for one frame.
 */
export class DetectResult {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Calibrated confidence in `[0, 1]`.
     */
    readonly confidence: number;
    /**
     * Corners as `[x0, y0, x1, y1, x2, y2, x3, y3]` in normalised `[0, 1]`
     * coordinates, ordered top-left, top-right, bottom-right, bottom-left.
     */
    readonly corners: Float32Array;
    /**
     * `true` when the auto-shutter condition is met.
     */
    readonly isStable: boolean;
    /**
     * Per-frame corner motion in normalised units, after smoothing.
     */
    readonly motion: number;
    /**
     * Progress towards the auto-shutter condition, in `[0, 1]`.
     */
    readonly stabilityProgress: number;
}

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
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * RGBA8888 bytes, `width * height * 4` long, alpha 255 throughout.
     *
     * This is a getter, so each access copies the buffer out of linear memory
     * into a fresh JS `Uint8Array`. Read it once and reuse the result; calling
     * it inside a loop over the pixels copies the whole page per iteration.
     */
    readonly data: Uint8Array;
    /**
     * Height in pixels.
     */
    readonly height: number;
    /**
     * Width in pixels.
     */
    readonly width: number;
}

/**
 * The scanner. Create one per camera session and reuse it: the temporal filter
 * state lives here, and recreating it every frame defeats the smoothing.
 */
export class WasmScanner {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Analyse one RGBA frame from `ImageData`.
     *
     * `rotationDegrees` must be a multiple of 90. `timestampMs` should come from
     * `performance.now()`; it drives the temporal filter and the auto-shutter.
     */
    detectRgba(rgba: Uint8Array | number[], width: number, height: number, rotation_degrees: number, timestamp_ms: number): DetectResult | undefined;
    /**
     * Create a scanner with default settings.
     */
    constructor();
    /**
     * As [`process_rgba_page`](Self::process_rgba_page), with an explicit
     * output size cap (0 = engine default).
     */
    processRgbaPageSized(rgba: Uint8Array | number[], width: number, height: number, corners: Float32Array | number[], mode: number, max_output_side: number): PageImage | undefined;
    /**
     * Rectify and enhance, returning the page *with its dimensions*.
     *
     * Prefer this over `processRgba` when rendering the result: see
     * [`PageImage`]. Returns `undefined` when the corners are degenerate or the
     * buffer is too short.
     */
    processRgbaPage(rgba: Uint8Array | number[], width: number, height: number, corners: Float32Array | number[], mode: number): PageImage | undefined;
    /**
     * Rectify with an explicit output size cap (0 = engine default).
     */
    processRgbaSized(rgba: Uint8Array | number[], width: number, height: number, corners: Float32Array | number[], mode: number, max_output_side: number): Uint8Array;
    /**
     * Rectify and enhance an RGBA frame using corners from `detectRgba`.
     *
     * Returns RGBA8888 bytes, or an empty array on failure.
     */
    processRgba(rgba: Uint8Array | number[], width: number, height: number, corners: Float32Array | number[], mode: number): Uint8Array;
    /**
     * Drop temporal state. Call when the camera restarts or resolution changes.
     */
    reset(): void;
    /**
     * Detect and rectify in one call, returning the page with its dimensions.
     */
    scanRgbaPage(rgba: Uint8Array | number[], width: number, height: number, mode: number): PageImage | undefined;
    /**
     * Detect and rectify in one call. Returns an empty array when nothing is
     * found.
     */
    scanRgba(rgba: Uint8Array | number[], width: number, height: number, mode: number): Uint8Array;
    /**
     * Enable or disable the classical geometry fallback when the neural model
     * returns no document. Disabling this keeps live previews jitter-free.
     */
    setClassicalFallback(enabled: boolean): void;
    /**
     * Create a scanner tuned for a specific workload.
     *
     * `analysisSize` trades accuracy for speed: 480 is a good choice for a
     * 30 FPS phone preview, 960 for a desktop webcam.
     */
    static withOptions(analysis_size: number, max_output_side: number, min_confidence: number): WasmScanner;
    /**
     * Name of the active detector ("builtin", "onnx", or "classical").
     */
    readonly detector: string;
    /**
     * `true` when a learned model is loaded.
     */
    readonly hasModel: boolean;
}

/**
 * Forget any presented license (back to unset/dev state).
 */
export function clearLicense(): void;

/**
 * Decode the three head tensors and refine the resulting corners against
 * luminance gradient ridges in the `width x height` RGBA input frame
 * (matching the native `ModelRefined` hybrid policy).
 */
export function decodeAndRefineModelOutputs(seg: Float32Array | number[], heatmap: Float32Array | number[], offset: Float32Array | number[], rgba: Uint8Array | number[], width: number, height: number): Float32Array;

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
 */
export function decodeModelOutputs(seg: Float32Array | number[], heatmap: Float32Array | number[], offset: Float32Array | number[], width: number, height: number): Float32Array;

/**
 * Engine version, for build verification from JavaScript.
 */
export function engineVersion(): string;

/**
 * License state: "unset" | "valid" | "expired" | "invalid".
 */
export function licenseStatus(): string;

/**
 * Unpack the embedded model weights for WebGPU execution when the active
 * license permits neural detection. Returns `undefined` when locked or unpermitted.
 */
export function loadBuiltinGraph(): BuiltinGraph | undefined;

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
 */
export function modelInput(rgba: Uint8Array | number[], width: number, height: number, rotation_degrees: number): Float32Array;

/**
 * Present an offline license string. Returns true iff currently valid.
 * Process-global, matching the native bindings (see docs/licensing.md).
 * Free functions (not WasmScanner methods) so `engine.js` can reach them via
 * the module namespace alongside `modelInput`/`decodeModelOutputs`.
 */
export function setLicense(text: string): boolean;

/**
 * Number of worker threads available to the engine. Always 1 in the default
 * single-threaded build; higher when compiled with the `parallel` feature and
 * served with cross-origin isolation.
 */
export function threadCount(): number;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_builtingraph_free: (a: number, b: number) => void;
    readonly __wbg_detectresult_free: (a: number, b: number) => void;
    readonly __wbg_pageimage_free: (a: number, b: number) => void;
    readonly __wbg_wasmscanner_free: (a: number, b: number) => void;
    readonly builtingraph_gridSize: (a: number) => number;
    readonly builtingraph_layerBias: (a: number, b: number, c: number) => void;
    readonly builtingraph_layerCount: (a: number) => number;
    readonly builtingraph_layerMeta: (a: number, b: number, c: number) => void;
    readonly builtingraph_layerWeights: (a: number, b: number, c: number) => void;
    readonly clearLicense: () => void;
    readonly decodeAndRefineModelOutputs: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => void;
    readonly decodeModelOutputs: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly detectresult_confidence: (a: number) => number;
    readonly detectresult_corners: (a: number, b: number) => void;
    readonly detectresult_isStable: (a: number) => number;
    readonly detectresult_motion: (a: number) => number;
    readonly detectresult_stabilityProgress: (a: number) => number;
    readonly engineVersion: (a: number) => void;
    readonly licenseStatus: (a: number) => void;
    readonly loadBuiltinGraph: () => number;
    readonly modelInput: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly pageimage_data: (a: number, b: number) => void;
    readonly pageimage_height: (a: number) => number;
    readonly pageimage_width: (a: number) => number;
    readonly setLicense: (a: number, b: number) => number;
    readonly threadCount: () => number;
    readonly wasmscanner_detectRgba: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly wasmscanner_detector: (a: number, b: number) => void;
    readonly wasmscanner_hasModel: (a: number) => number;
    readonly wasmscanner_new: () => number;
    readonly wasmscanner_processRgba: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly wasmscanner_processRgbaPage: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => number;
    readonly wasmscanner_processRgbaPageSized: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => number;
    readonly wasmscanner_processRgbaSized: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wasmscanner_reset: (a: number) => void;
    readonly wasmscanner_scanRgba: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly wasmscanner_scanRgbaPage: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly wasmscanner_setClassicalFallback: (a: number, b: number) => void;
    readonly wasmscanner_withOptions: (a: number, b: number, c: number) => number;
    readonly __wbindgen_export: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export2: (a: number, b: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
