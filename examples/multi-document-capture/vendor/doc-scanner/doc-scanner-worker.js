import init, {
    setLicense,
    licenseStatus,
    engineVersion,
    WasmScanner,
} from "./pkg/doc_scanner_wasm.js";

let scanner = null;

self.onmessage = async (event) => {
    const msg = event.data;
    if (!msg) return;

    if (msg.type === "init") {
        try {
            await init();
            const ok = setLicense(msg.license);
            if (!ok) {
                throw new Error(`License rejected in worker: ${licenseStatus()}`);
            }
            scanner = WasmScanner.withOptions(
                msg.analysisSize || 480,
                msg.maxOutputSide || 2400,
                msg.minConfidence ?? 0.5,
            );
            scanner.setClassicalFallback(false);
            self.postMessage({
                type: "init",
                id: msg.id,
                ok: true,
                detector: scanner.detector,
                hasModel: scanner.hasModel,
                version: engineVersion(),
            });
        } catch (error) {
            self.postMessage({
                type: "init",
                id: msg.id,
                ok: false,
                error: error?.message || String(error),
            });
        }
        return;
    }

    if (msg.type === "reset") {
        if (scanner) scanner.reset();
        return;
    }

    if (msg.type === "detect") {
        if (!scanner) {
            self.postMessage({ type: "detect", id: msg.id, corners: null, confidence: null, source: null });
            return;
        }
        try {
            const rgba = new Uint8Array(msg.buffer);
            const det = scanner.detectRgba(rgba, msg.width, msg.height, 0, msg.timestamp || performance.now());
            if (!det) {
                self.postMessage({
                    type: "detect",
                    id: msg.id,
                    corners: null,
                    confidence: null,
                    source: scanner.detector,
                });
                return;
            }
            try {
                const corners = Array.from(det.corners);
                const confidence = det.confidence;
                const source = scanner.detector;
                self.postMessage({
                    type: "detect",
                    id: msg.id,
                    corners,
                    confidence,
                    source,
                });
            } finally {
                det.free();
            }
        } catch (error) {
            self.postMessage({
                type: "detect",
                id: msg.id,
                corners: null,
                confidence: null,
                source: scanner.detector,
                error: error?.message || String(error),
            });
        }
    }
};
