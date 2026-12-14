// Pure-WebGPU compute engine for the embedded 39-layer DocScanner network.
// Weights are unpacked once from the license-gated WASM module into GPU buffers
// (zero external .onnx files, zero onnxruntime-web).

const INPUT_SIZE = 384;
const GRID_SIZE = 96;
const FPN_C = 40;

const SHADER_WGSL = /* wgsl */ `
struct LayerParams {
    ih: u32,
    iw: u32,
    oh: u32,
    ow: u32,
    cin4: u32,
    cout4: u32,
    k: u32,
    stride: u32,
    relu6: u32,
    add_res: u32,
    _pad0: u32,
    _pad1: u32,
};

@group(0) @binding(0) var in_tex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> pre_out: array<vec4<f32>>;

@compute @workgroup_size(8, 8, 1)
fn preprocess_384(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= 384u || gid.y >= 384u) {
        return;
    }
    let px = textureLoad(in_tex, vec2<i32>(i32(gid.x), i32(gid.y)), 0);
    let idx = gid.y * 384u + gid.x;
    pre_out[idx] = vec4<f32>(
        px.r * 2.0 - 1.0,
        px.g * 2.0 - 1.0,
        px.b * 2.0 - 1.0,
        0.0
    );
}

@group(0) @binding(0) var<uniform> p: LayerParams;
@group(0) @binding(1) var<storage, read> src: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> w_buf: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> b_buf: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> dst: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> res_buf: array<vec4<f32>>;

@compute @workgroup_size(8, 8, 1)
fn conv3x3_vec4(@builtin(global_invocation_id) gid: vec3<u32>) {
    let ox = gid.x;
    let oy = gid.y;
    let oc4 = gid.z;
    if (ox >= p.ow || oy >= p.oh || oc4 >= p.cout4) {
        return;
    }

    var acc = b_buf[oc4];
    let cout4 = p.cout4;
    let cin4 = p.cin4;
    let base_iy = i32(oy * p.stride) - 1;
    let base_ix = i32(ox * p.stride) - 1;

    for (var kh = 0u; kh < 3u; kh = kh + 1u) {
        let iy = base_iy + i32(kh);
        if (iy < 0 || iy >= i32(p.ih)) {
            continue;
        }
        let row_base = u32(iy) * p.iw;
        for (var kw = 0u; kw < 3u; kw = kw + 1u) {
            let ix = base_ix + i32(kw);
            if (ix < 0 || ix >= i32(p.iw)) {
                continue;
            }
            let in_pix = (row_base + u32(ix)) * cin4;
            let k_off = (kh * 3u + kw) * cin4;
            for (var ic4 = 0u; ic4 < cin4; ic4 = ic4 + 1u) {
                let iv = src[in_pix + ic4];
                let w_idx = (k_off + ic4) * 4u * cout4 + oc4;
                acc = fma(vec4<f32>(iv.x), w_buf[w_idx], acc);
                acc = fma(vec4<f32>(iv.y), w_buf[w_idx + cout4], acc);
                acc = fma(vec4<f32>(iv.z), w_buf[w_idx + cout4 * 2u], acc);
                acc = fma(vec4<f32>(iv.w), w_buf[w_idx + cout4 * 3u], acc);
            }
        }
    }

    if (p.relu6 != 0u) {
        acc = clamp(acc, vec4<f32>(0.0), vec4<f32>(6.0));
    }
    dst[(oy * p.ow + ox) * cout4 + oc4] = acc;
}

@compute @workgroup_size(64, 1, 1)
fn conv1x1_vec4(@builtin(global_invocation_id) gid: vec3<u32>) {
    let pix = gid.x;
    let oc4 = gid.z;
    let total_pix = p.oh * p.ow;
    if (pix >= total_pix || oc4 >= p.cout4) {
        return;
    }

    var acc = b_buf[oc4];
    let cin4 = p.cin4;
    let cout4 = p.cout4;
    let in_pix = pix * cin4;

    for (var ic4 = 0u; ic4 < cin4; ic4 = ic4 + 1u) {
        let iv = src[in_pix + ic4];
        let w_idx = ic4 * 4u * cout4 + oc4;
        acc = fma(vec4<f32>(iv.x), w_buf[w_idx], acc);
        acc = fma(vec4<f32>(iv.y), w_buf[w_idx + cout4], acc);
        acc = fma(vec4<f32>(iv.z), w_buf[w_idx + cout4 * 2u], acc);
        acc = fma(vec4<f32>(iv.w), w_buf[w_idx + cout4 * 3u], acc);
    }

    if (p.relu6 != 0u) {
        acc = clamp(acc, vec4<f32>(0.0), vec4<f32>(6.0));
    }
    let out_idx = pix * cout4 + oc4;
    if (p.add_res != 0u) {
        acc = acc + res_buf[out_idx];
    }
    dst[out_idx] = acc;
}

@compute @workgroup_size(8, 8, 1)
fn dw3x3_vec4(@builtin(global_invocation_id) gid: vec3<u32>) {
    let ox = gid.x;
    let oy = gid.y;
    let c4 = gid.z;
    if (ox >= p.ow || oy >= p.oh || c4 >= p.cout4) {
        return;
    }

    var acc = b_buf[c4];
    let c4_stride = p.cout4;
    let base_iy = i32(oy) - 1;
    let base_ix = i32(ox) - 1;

    for (var kh = 0u; kh < 3u; kh = kh + 1u) {
        let iy = base_iy + i32(kh);
        if (iy < 0 || iy >= i32(p.ih)) {
            continue;
        }
        let row_base = u32(iy) * p.iw;
        for (var kw = 0u; kw < 3u; kw = kw + 1u) {
            let ix = base_ix + i32(kw);
            if (ix < 0 || ix >= i32(p.iw)) {
                continue;
            }
            let iv = src[(row_base + u32(ix)) * c4_stride + c4];
            let wv = w_buf[(kh * 3u + kw) * c4_stride + c4];
            acc = fma(iv, wv, acc);
        }
    }

    if (p.relu6 != 0u) {
        acc = clamp(acc, vec4<f32>(0.0), vec4<f32>(6.0));
    }
    dst[(oy * p.ow + ox) * c4_stride + c4] = acc;
}

struct UpsampleParams {
    sh: u32,
    sw: u32,
    dh: u32,
    dw: u32,
    c4: u32,
    _pad0: u32,
    _pad1: u32,
    _pad2: u32,
};

@group(0) @binding(0) var<uniform> up_p: UpsampleParams;
@group(0) @binding(1) var<storage, read> up_src: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> up_dst: array<vec4<f32>>;

@compute @workgroup_size(8, 8, 1)
fn upsample_2x_add(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dx = gid.x;
    let dy = gid.y;
    let c4 = gid.z;
    if (dx >= up_p.dw || dy >= up_p.dh || c4 >= up_p.c4) {
        return;
    }
    let sx = min(dx / 2u, up_p.sw - 1u);
    let sy = min(dy / 2u, up_p.sh - 1u);
    let s_idx = (sy * up_p.sw + sx) * up_p.c4 + c4;
    let d_idx = (dy * up_p.dw + dx) * up_p.c4 + c4;
    up_dst[d_idx] = up_dst[d_idx] + up_src[s_idx];
}

@group(0) @binding(0) var<storage, read> seg_in: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> hm_in: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> off_in: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> packed_out: array<f32>;

@compute @workgroup_size(64, 1, 1)
fn pack_heads_nchw(@builtin(global_invocation_id) gid: vec3<u32>) {
    let pix = gid.x;
    let cells = 9216u;
    if (pix >= cells) {
        return;
    }
    // seg: (1, 96, 96)
    packed_out[pix] = seg_in[pix].x;

    // heatmap: (4, 96, 96) starting at cells
    let hm = hm_in[pix];
    let hm_base = cells + pix;
    packed_out[hm_base] = hm.x;
    packed_out[hm_base + cells] = hm.y;
    packed_out[hm_base + cells * 2u] = hm.z;
    packed_out[hm_base + cells * 3u] = hm.w;

    // offset: (8, 96, 96) starting at 5 * cells
    let o0 = off_in[pix * 2u];
    let o1 = off_in[pix * 2u + 1u];
    let off_base = cells * 5u + pix;
    packed_out[off_base] = o0.x;
    packed_out[off_base + cells] = o0.y;
    packed_out[off_base + cells * 2u] = o0.z;
    packed_out[off_base + cells * 3u] = o0.w;
    packed_out[off_base + cells * 4u] = o1.x;
    packed_out[off_base + cells * 5u] = o1.y;
    packed_out[off_base + cells * 6u] = o1.z;
    packed_out[off_base + cells * 7u] = o1.w;
}
`;

function ceilDiv(a, b) {
    return Math.ceil(a / b);
}

function packLayerWeights(meta, bias, weights) {
    const [cin, cout, k, , groups] = meta;
    const cout4 = ceilDiv(cout, 4);
    const biasPad = new Float32Array(cout4 * 4);
    biasPad.set(bias);

    if (groups > 1) {
        // DW: source is (kh, kw, cout), destination is (kh * kw * cout4 * 4)
        const wPad = new Float32Array(k * k * cout4 * 4);
        for (let pos = 0; pos < k * k; pos += 1) {
            const sOff = pos * cout;
            const dOff = pos * cout4 * 4;
            for (let c = 0; c < cout; c += 1) {
                wPad[dOff + c] = weights[sOff + c];
            }
        }
        return { biasPad, wPad, cin4: cout4, cout4 };
    }

    // Standard / PW: source is ((kh * k + kw) * cin + ic) * cout + oc
    // Packed as ((((kh * k + kw) * cin4 + ic4) * 4 + lane) * cout4 + oc4) * 4 + lane_o
    const cin4 = ceilDiv(cin, 4);
    const wPad = new Float32Array(k * k * cin4 * 4 * cout4 * 4);
    for (let pos = 0; pos < k * k; pos += 1) {
        for (let ic = 0; ic < cin; ic += 1) {
            const ic4 = ic >> 2;
            const laneI = ic & 3;
            const sRow = (pos * cin + ic) * cout;
            const dRow = ((pos * cin4 + ic4) * 4 + laneI) * cout4 * 4;
            for (let oc = 0; oc < cout; oc += 1) {
                wPad[dRow + oc] = weights[sRow + oc];
            }
        }
    }
    return { biasPad, wPad, cin4, cout4 };
}

function makeBuffer(device, usage, data) {
    const size = Math.max(16, (data.byteLength + 15) & ~15);
    const buf = device.createBuffer({
        size,
        usage: usage | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buf, 0, data);
    return buf;
}

function makeVec4Storage(device, float4Count) {
    return device.createBuffer({
        size: Math.max(16, float4Count * 16),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
}

export async function createWebGpuDetector(docScannerModule) {
    if (!navigator.gpu) {
        throw new Error("navigator.gpu is unavailable");
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) {
        throw new Error("No WebGPU adapter available");
    }

    const device = await adapter.requestDevice();
    if (!docScannerModule || typeof docScannerModule.loadBuiltinGraph !== "function") {
        throw new Error("loadBuiltinGraph export missing in WASM module");
    }
    const graph = docScannerModule.loadBuiltinGraph();
    if (!graph) {
        throw new Error("DocScanner license does not permit embedded model");
    }

    const resources = [];
    const trackBuf = (buf) => {
        resources.push(buf);
        return buf;
    };

    try {
        const layerCount = graph.layerCount;
        const grid = graph.gridSize;
        if (layerCount !== 39 || grid !== GRID_SIZE) {
            throw new Error(`Unexpected graph geometry: layers=${layerCount}, grid=${grid}`);
        }

        const shaderModule = device.createShaderModule({ code: SHADER_WGSL });
        const compilationInfo = await shaderModule.getCompilationInfo();
        for (const msg of compilationInfo.messages) {
            if (msg.type === "error") {
                throw new Error(`WGSL compile error (line ${msg.lineNum}): ${msg.message}`);
            }
        }

        const prePipeline = device.createComputePipeline({
            layout: "auto",
            compute: { module: shaderModule, entryPoint: "preprocess_384" },
        });
        const conv3Pipeline = device.createComputePipeline({
            layout: "auto",
            compute: { module: shaderModule, entryPoint: "conv3x3_vec4" },
        });
        const conv1Pipeline = device.createComputePipeline({
            layout: "auto",
            compute: { module: shaderModule, entryPoint: "conv1x1_vec4" },
        });
        const dw3Pipeline = device.createComputePipeline({
            layout: "auto",
            compute: { module: shaderModule, entryPoint: "dw3x3_vec4" },
        });
        const upAddPipeline = device.createComputePipeline({
            layout: "auto",
            compute: { module: shaderModule, entryPoint: "upsample_2x_add" },
        });
        const packPipeline = device.createComputePipeline({
            layout: "auto",
            compute: { module: shaderModule, entryPoint: "pack_heads_nchw" },
        });

        // Pre-allocate activation buffers (vec4<f32> elements).
        const cells = grid * grid; // 9216
        const cells4 = cells / 4;  // 2304 (48x48)
        const cells16 = cells / 16; // 576 (24x24)

        const bufIn = trackBuf(makeVec4Storage(device, INPUT_SIZE * INPUT_SIZE));
        const bufA = trackBuf(makeVec4Storage(device, 4 * cells * 12));     // max 192x192 * 16 (cout4=4) or 48x48 * 64 (cout4=16) or 24x24 * 120 (cout4=30)
        const bufMid = trackBuf(makeVec4Storage(device, cells * 40));       // max 96x96 * 160 (40 vec4) / 48x48 * 256 (64 vec4) / 24x24 * 480 (120 vec4)
        const bufExp = trackBuf(makeVec4Storage(device, cells * 40));       // same
        const bufC3 = trackBuf(makeVec4Storage(device, cells * 10));        // 96x96 * 40
        const bufP3 = trackBuf(makeVec4Storage(device, cells * 10));        // 96x96 * 40
        const bufC4 = trackBuf(makeVec4Storage(device, cells4 * 18));       // 48x48 * 72
        const bufP4 = trackBuf(makeVec4Storage(device, cells4 * 16));       // 48x48 * 64
        const bufC5 = trackBuf(makeVec4Storage(device, cells16 * 30));      // 24x24 * 120
        const bufLat5 = trackBuf(makeVec4Storage(device, cells16 * 10));    // 24x24 * 40
        const bufFpn = trackBuf(makeVec4Storage(device, cells * 10));       // 96x96 * 40
        const bufTrunk = trackBuf(makeVec4Storage(device, cells * 16));     // 96x96 * 64
        const bufHeadTmp = trackBuf(makeVec4Storage(device, cells * 16));   // 96x96 * 64
        const bufSeg = trackBuf(makeVec4Storage(device, cells));            // 96x96 * vec4
        const bufHm = trackBuf(makeVec4Storage(device, cells));             // 96x96 * vec4
        const bufOff = trackBuf(makeVec4Storage(device, cells * 2));        // 96x96 * 2*vec4
        const dummyRes = trackBuf(makeVec4Storage(device, 1));

        const outFloatCount = cells * 13; // 1 + 4 + 8 channels = 119,808 floats
        const outByteSize = outFloatCount * 4;
        const bufPackedOut = trackBuf(device.createBuffer({
            size: outByteSize,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        }));
        const stagingBuf = trackBuf(device.createBuffer({
            size: outByteSize,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        }));

        const inputTexture = device.createTexture({
            size: [INPUT_SIZE, INPUT_SIZE, 1],
            format: "rgba8unorm",
            usage:
                GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST |
                GPUTextureUsage.RENDER_ATTACHMENT,
        });

        const preBindGroup = device.createBindGroup({
            layout: prePipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: inputTexture.createView() },
                { binding: 1, resource: { buffer: bufIn } },
            ],
        });

        const packBindGroup = device.createBindGroup({
            layout: packPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: bufSeg } },
                { binding: 1, resource: { buffer: bufHm } },
                { binding: 2, resource: { buffer: bufOff } },
                { binding: 3, resource: { buffer: bufPackedOut } },
            ],
        });

        // Unpack all 39 layer weights once into GPU buffers.
        const gpuLayers = [];
        for (let i = 0; i < layerCount; i += 1) {
            const meta = graph.layerMeta(i);
            const bias = graph.layerBias(i);
            const weights = graph.layerWeights(i);
            const packed = packLayerWeights(meta, bias, weights);
            gpuLayers.push({
                meta,
                cin4: packed.cin4,
                cout4: packed.cout4,
                bBuf: trackBuf(makeBuffer(device, GPUBufferUsage.STORAGE, packed.biasPad)),
                wBuf: trackBuf(makeBuffer(device, GPUBufferUsage.STORAGE, packed.wPad)),
            });
        }

        const passes = [];
        const addConv = (layerIdx, ih, iw, srcBuf, dstBuf, resBuf = null) => {
            const layer = gpuLayers[layerIdx];
            const [, , k, stride, groups, relu6] = layer.meta;
            const oh = Math.floor((ih + stride - 1) / stride);
            const ow = Math.floor((iw + stride - 1) / stride);
            const isDw = groups > 1;
            const pipeline = isDw ? dw3Pipeline : (k === 1 ? conv1Pipeline : conv3Pipeline);

            const uData = new Uint32Array([
                ih, iw, oh, ow,
                layer.cin4, layer.cout4, k, stride,
                relu6 ? 1 : 0, resBuf ? 1 : 0, 0, 0,
            ]);
            const uBuf = trackBuf(makeBuffer(device, GPUBufferUsage.UNIFORM, uData));
            const entries = [
                { binding: 0, resource: { buffer: uBuf } },
                { binding: 1, resource: { buffer: srcBuf } },
                { binding: 2, resource: { buffer: layer.wBuf } },
                { binding: 3, resource: { buffer: layer.bBuf } },
                { binding: 4, resource: { buffer: dstBuf } },
            ];
            if (pipeline === conv1Pipeline) {
                entries.push({ binding: 5, resource: { buffer: resBuf || dummyRes } });
            }
            const bg = device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries,
            });
            const workgroups = k === 1
                ? [ceilDiv(oh * ow, 64), 1, layer.cout4]
                : [ceilDiv(ow, 8), ceilDiv(oh, 8), layer.cout4];
            passes.push({ pipeline, bindGroup: bg, workgroups });
        };

        const addUpsample = (sh, sw, dh, dw, c, srcBuf, dstBuf) => {
            const c4 = ceilDiv(c, 4);
            const uData = new Uint32Array([sh, sw, dh, dw, c4, 0, 0, 0]);
            const uBuf = trackBuf(makeBuffer(device, GPUBufferUsage.UNIFORM, uData));
            const bg = device.createBindGroup({
                layout: upAddPipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: { buffer: uBuf } },
                    { binding: 1, resource: { buffer: srcBuf } },
                    { binding: 2, resource: { buffer: dstBuf } },
                ],
            });
            passes.push({
                pipeline: upAddPipeline,
                bindGroup: bg,
                workgroups: [ceilDiv(dw, 8), ceilDiv(dh, 8), c4],
            });
        };

        const addUib = (startIdx, h, w, srcBuf, dstBuf, hasRes) => {
            addConv(startIdx, h, w, srcBuf, bufMid);
            addConv(startIdx + 1, h, w, bufMid, bufExp);
            addConv(startIdx + 2, h, w, bufExp, bufMid);
            addConv(startIdx + 3, h, w, bufMid, dstBuf, hasRes ? srcBuf : null);
        };

        // Exact layer topology matching builtin.rs::forward_all
        const g8 = grid;
        const g16 = grid >> 1;
        const g32 = grid >> 2;

        // 1. Stem: 384 -> 192 -> 96
        addConv(0, 384, 384, bufIn, bufA);
        addConv(1, 192, 192, bufA, bufC3);

        // 2. Stage 3 (96x96)
        addUib(2, g8, g8, bufC3, bufP3, false);
        addUib(6, g8, g8, bufP3, bufC3, true);

        // 3. Down4 + Stage 4 (48x48)
        addConv(10, g8, g8, bufC3, bufP4);
        addUib(11, g16, g16, bufP4, bufA, true);
        addUib(15, g16, g16, bufA, bufC4, false);

        // 4. Down5 + Stage 5 (24x24)
        addConv(19, g16, g16, bufC4, bufA);
        addUib(20, g32, g32, bufA, bufC5, true);
        addUib(24, g32, g32, bufC5, bufA, true);

        // 5. FPN
        addConv(28, g32, g32, bufA, bufLat5);
        addConv(29, g16, g16, bufC4, bufP4);
        addUpsample(g32, g32, g16, g16, FPN_C, bufLat5, bufP4);
        addConv(30, g8, g8, bufC3, bufP3);
        addUpsample(g16, g16, g8, g8, FPN_C, bufP4, bufP3);
        addConv(31, g8, g8, bufP3, bufFpn);

        // 6. DualHead (96x96)
        addConv(32, g8, g8, bufFpn, bufTrunk);
        addConv(33, g8, g8, bufTrunk, bufHeadTmp);
        addConv(34, g8, g8, bufHeadTmp, bufSeg);
        addConv(35, g8, g8, bufTrunk, bufHeadTmp);
        addConv(36, g8, g8, bufHeadTmp, bufHm);
        addConv(37, g8, g8, bufTrunk, bufHeadTmp);
        addConv(38, g8, g8, bufHeadTmp, bufOff);

        let queue = Promise.resolve();
        let destroyed = false;

        async function runNow(source384) {
            if (destroyed) {
                throw new Error("WebGPU detector destroyed");
            }
            device.queue.copyExternalImageToTexture(
                { source: source384 },
                { texture: inputTexture },
                { width: INPUT_SIZE, height: INPUT_SIZE },
            );

            const encoder = device.createCommandEncoder();
            const compute = encoder.beginComputePass();
            compute.setPipeline(prePipeline);
            compute.setBindGroup(0, preBindGroup);
            compute.dispatchWorkgroups(INPUT_SIZE / 8, INPUT_SIZE / 8, 1);

            for (const step of passes) {
                compute.setPipeline(step.pipeline);
                compute.setBindGroup(0, step.bindGroup);
                compute.dispatchWorkgroups(step.workgroups[0], step.workgroups[1], step.workgroups[2]);
            }

            compute.setPipeline(packPipeline);
            compute.setBindGroup(0, packBindGroup);
            compute.dispatchWorkgroups(ceilDiv(cells, 64), 1, 1);
            compute.end();

            encoder.copyBufferToBuffer(bufPackedOut, 0, stagingBuf, 0, outByteSize);
            device.queue.submit([encoder.finish()]);

            await stagingBuf.mapAsync(GPUMapMode.READ);
            try {
                const view = new Float32Array(stagingBuf.getMappedRange());
                const seg = new Float32Array(cells);
                const heatmap = new Float32Array(cells * 4);
                const offset = new Float32Array(cells * 8);
                seg.set(view.subarray(0, cells));
                heatmap.set(view.subarray(cells, cells * 5));
                offset.set(view.subarray(cells * 5, cells * 13));
                return { seg, heatmap, offset };
            } finally {
                stagingBuf.unmap();
            }
        }

        function run(source384) {
            const p = queue.then(() => runNow(source384));
            queue = p.catch(() => {});
            return p;
        }

        // Warmup once to ensure shader pipelines & GPU buffers execute cleanly.
        const warmupCanvas = document.createElement("canvas");
        warmupCanvas.width = INPUT_SIZE;
        warmupCanvas.height = INPUT_SIZE;
        warmupCanvas.getContext("2d").fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
        const warmOut = await run(warmupCanvas);
        if (!warmOut || !Number.isFinite(warmOut.seg[0])) {
            throw new Error("WebGPU warmup produced non-finite output");
        }

        return {
            backend: "WebGPU",
            run,
            destroy() {
                destroyed = true;
                inputTexture.destroy();
                for (const b of resources) {
                    b.destroy();
                }
                device.destroy();
            },
        };
    } catch (error) {
        try {
            for (const b of resources) b.destroy();
            device.destroy();
        } catch (_) {
            /* ignore cleanup error */
        }
        throw error;
    } finally {
        graph.free();
    }
}
