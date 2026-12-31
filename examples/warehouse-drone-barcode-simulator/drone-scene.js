/*
 * Procedural warehouse aisle for the drone barcode simulator.
 *
 * Everything is built from BoxGeometry / PlaneGeometry — no external 3D
 * assets. Barcode labels are real Code 128, GS1-128, QR Code and Data Matrix
 * symbols generated with SymbolGen on offscreen canvases and wrapped as
 * CanvasTextures.
 *
 * Three rendering details exist for scanning, not for looks:
 *
 *   1. Label textures are 512-1024 px wide and sampled with the renderer's
 *      maximum anisotropy. A 1D label seen at an oblique angle is minified
 *      mostly along one axis; trilinear filtering alone averages the bars into
 *      grey at the far edge of the frame.
 *   2. Every pallet load is wrapped in a 1% larger transparent shell with a
 *      clearcoat physical material, and a spot light rides on the camera. As
 *      the drone moves, the specular highlight sweeps across the film — the
 *      shrink-wrap glare that makes on-device 720p frames fail in real aisles.
 *   3. Labels stay on MeshBasicMaterial so the printed black stays black; the
 *      glare sits on the transparent film in front of them, exactly where it
 *      would sit on a wrapped pallet.
 */
import * as THREE from 'three';

/* ------------------------------------------------------------------ layout */

const BAYS = 4;
const BAY_WIDTH = 1.7;
const TIERS = 3;
const TIER_PITCH = 0.84;
const BEAM_Y0 = 0.24;
const RACK_FRONT_X = 1.7;
const RACK_DEPTH = 0.9;
const AISLE_AMPLITUDE = 2.9;
const CAMERA_FOV = 50;
const IN_FRAME_MIN_WIDTH = 20; // px at the 1280-wide ground-truth frame: narrower labels are not practically in view
const GROUND_TRUTH_WIDTH = 1280;
const DEFAULT_LIVE_W = 1280;
const DEFAULT_LIVE_H = 720;
/* The live video loop runs a 1/125 s exposure (drone camera at 60 fps); the
   still capture uses a 1/500 s fast shutter, which is why the high-resolution
   pass keeps its edges while the live frames smear. */
export const LIVE_EXPOSURE_SECONDS = 0.008;
export const STILL_EXPOSURE_SECONDS = 0.002;

/* Out-of-the-box patrol defaults favour a readable first pass: at 1.20 m the
   123-module Code 128 rack labels get ~3 px per module, a small +4° pan keeps
   labels close to frontal instead of foreshortened along the aisle, and 0.10 m/s
   at 1/125 s is ~0.5 px of motion blur — below the 0.75 px blur cutoff in blitTo().
   Dense 244-module GS1-128 pallet labels still exceed the fast template's 720p
   budget; pushing speed, stand-off or glare shows where the live pass drops them. */
export const STANDOFF_MIN = 1.15;
export const STANDOFF_MAX = 3.05;
export const DEFAULT_STANDOFF = 1.2;

/* Camera view, independent of the flight path: altitude, pan along the aisle
   (positive looks ahead toward -z) and tilt (positive looks up). */
export const VIEW_HEIGHT_MIN = 0.65;
export const VIEW_HEIGHT_MAX = 2.35;
export const VIEW_YAW_MIN = -40;
export const VIEW_YAW_MAX = 40;
export const VIEW_PITCH_MIN = -25;
export const VIEW_PITCH_MAX = 25;
export const DEFAULT_HEIGHT = 1.3;
export const DEFAULT_YAW = 4;
export const DEFAULT_PITCH = 2;
export const SPEED_MIN = 0;
export const SPEED_MAX = 1.6;
export const DEFAULT_SPEED = 0.1;
export const GLARE_MIN = 0;
export const GLARE_MAX = 100;
export const DEFAULT_GLARE = 20;

/* ---------------------------------------------------------------- geometry */

const LABEL_KINDS = {
  location: {
    symbology: 'code128',
    type: '1d',
    texW: 1024,
    texH: 256,
    worldW: 0.5,
    worldH: 0.094,
    caption: 'RACK LOCATION',
    format: 'CODE_128',
  },
  pallet: {
    symbology: 'gs1-128',
    type: '1d',
    texW: 1024,
    texH: 256,
    worldW: 0.56,
    worldH: 0.112,
    caption: 'PALLET SSCC',
    format: 'CODE_128',
  },
  cartonQr: {
    symbology: 'qrcode',
    type: '2d',
    texW: 512,
    texH: 512,
    worldW: 0.16,
    worldH: 0.16,
    caption: 'CARTON SKU',
    format: 'QR_CODE',
  },
  cartonDm: {
    symbology: 'datamatrix',
    type: '2d',
    texW: 512,
    texH: 512,
    worldW: 0.17,
    worldH: 0.17,
    caption: 'CARTON SKU',
    format: 'DATAMATRIX',
  },
  cartonC128: {
    symbology: 'code128',
    type: '1d',
    texW: 512,
    texH: 256,
    worldW: 0.33,
    worldH: 0.105,
    caption: 'CARTON SKU',
    format: 'CODE_128',
  }
};

/* --------------------------------------------------------------- utilities */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gs1CheckDigit(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    const digit = digits.charCodeAt(digits.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return String((10 - (sum % 10)) % 10);
}

function pad2(value) {
  return value < 10 ? '0' + value : String(value);
}

/* ------------------------------------------------------------ label canvas */

function drawLabelHeader(ctx, spec, width, rightText) {
  ctx.fillStyle = '#101827';
  ctx.fillRect(0, 0, width, 36);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 19px "Open Sans", Arial, sans-serif';
  ctx.fillText(spec.caption, 14, 19);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fbbf24';
  ctx.font = '600 17px "Open Sans", Arial, sans-serif';
  ctx.fillText(rightText, width - 14, 19);
}

/*
 * Renders one barcode at an integer pixel scale so module edges stay sharp in
 * the texture. Linear barcodes are asked for a bar height that fills the
 * remaining label area; 2D symbols take the largest integer module size that
 * fits the square.
 */
function renderBarcodeCanvas(spec, text, boxW, boxH) {
  const base = {
    symbology: spec.symbology,
    text: text,
    backgroundcolor: '#ffffff',
    paddingwidth: 0,
    paddingheight: 0
  };

  if (spec.type === '1d') {
    base.includetext = true;
    base.textxalign = 'center';
    base.textcolor = '#000000';
    base.barcolor = '#000000';
    const probe = document.createElement('canvas');
    SymbolGen.toCanvas(probe, Object.assign({}, base, { scale: 4, height: 8 }));
    let scale = Math.max(1, Math.min(8, Math.floor(4 * boxW / probe.width)));
    let out = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const textAllowance = 26 + scale * 9;
      const barPx = Math.max(36, boxH - textAllowance);
      const heightMm = Math.max(5, barPx / (scale * 2.8346));
      out = document.createElement('canvas');
      SymbolGen.toCanvas(out, Object.assign({}, base, {
        scale: scale,
        height: Math.round(heightMm * 10) / 10
      }));
      if (out.width <= boxW) break;
      scale -= 1;
      if (scale < 1) break;
    }
    return out;
  }

  const probe = document.createElement('canvas');
  SymbolGen.toCanvas(probe, Object.assign({}, base, { scale: 8, ecLevel: 'M' }));
  const modules = probe.width / 8;
  const scale = Math.max(1, Math.floor(Math.min(boxW, boxH) / modules));
  const out = document.createElement('canvas');
  SymbolGen.toCanvas(out, Object.assign({}, base, { scale: scale, ecLevel: 'M' }));
  return out;
}

function makeLabelCanvas(spec, text, headerRight) {
  const canvas = document.createElement('canvas');
  canvas.width = spec.texW;
  canvas.height = spec.texH;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#fbfbf7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawLabelHeader(ctx, spec, canvas.width, headerRight);

  const padX = Math.round(canvas.width * 0.055);
  const top = 48;
  const footer = spec.type === '2d' ? 34 : 6;
  const boxW = canvas.width - padX * 2;
  const boxH = canvas.height - top - footer;
  const barcode = renderBarcodeCanvas(spec, text, boxW, boxH);

  const dx = Math.round((canvas.width - barcode.width) / 2);
  const dy = top + Math.round((boxH - barcode.height) / 2);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(barcode, dx, dy);

  if (spec.type === '2d') {
    ctx.fillStyle = '#1f2937';
    ctx.font = '600 22px "Consolas", "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = text.length > 32 ? text.slice(0, 31) + '\u2026' : text;
    ctx.fillText(label, canvas.width / 2, canvas.height - 16);
  }
  return canvas;
}

function makeCardboardTexture(rng) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#b98b5f';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 340; i += 1) {
    const x = rng() * 128;
    const y = rng() * 128;
    const w = 2 + rng() * 14;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(90, 62, 36, 0.07)' : 'rgba(255, 235, 205, 0.05)';
    ctx.fillRect(x, y, w, 1.5);
  }
  ctx.strokeStyle = 'rgba(74, 50, 28, 0.28)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, 125, 125);
  return canvas;
}

function makePalletTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#9d7c4f';
  ctx.fillRect(0, 0, 256, 128);
  // three deck boards and the dark gaps between them
  for (let i = 0; i < 3; i += 1) {
    const x = 8 + i * 84;
    ctx.fillStyle = '#a98756';
    ctx.fillRect(x, 6, 72, 116);
    ctx.fillStyle = 'rgba(60, 40, 18, 0.35)';
    ctx.fillRect(x, 6, 3, 116);
    ctx.fillRect(x + 69, 6, 3, 116);
  }
  ctx.fillStyle = '#241a10';
  ctx.fillRect(0, 0, 256, 6);
  ctx.fillRect(0, 122, 256, 6);
  return canvas;
}

/*
 * A soft diagonal sheen band for the shrink-wrap film. Three variants with the
 * band at different offsets and angles keep neighbouring pallets from showing
 * an identical highlight. The film itself is a transparent clearcoat shell; this
 * additive-looking wash is what makes strong glare actually bleach the printed
 * bars underneath, the way a specular reflection off stretch film does.
 */
function makeSheenCanvas(offset, angle) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  ctx.save();
  ctx.translate(128, 128);
  ctx.rotate(angle);
  const gradient = ctx.createLinearGradient(-200, 0, 200, 0);
  const centre = offset;
  gradient.addColorStop(Math.max(0, centre - 0.4), 'rgba(255, 255, 255, 0)');
  gradient.addColorStop(Math.max(0, centre - 0.2), 'rgba(244, 250, 255, 0.34)');
  gradient.addColorStop(Math.max(0, centre - 0.08), 'rgba(255, 255, 255, 0.96)');
  gradient.addColorStop(Math.min(1, centre + 0.08), 'rgba(255, 255, 255, 0.96)');
  gradient.addColorStop(Math.min(1, centre + 0.2), 'rgba(244, 250, 255, 0.34)');
  gradient.addColorStop(Math.min(1, centre + 0.4), 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(-320, -320, 640, 640);
  ctx.restore();
  return canvas;
}

function makeFloorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#6d737b';
  ctx.fillRect(0, 0, 512, 512);
  const rng = mulberry32(77);
  for (let i = 0; i < 2600; i += 1) {
    const x = rng() * 512;
    const y = rng() * 512;
    const r = 0.6 + rng() * 1.8;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(30, 34, 40, 0.10)' : 'rgba(210, 214, 220, 0.06)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // expansion joints: one tile per texture repeat
  ctx.strokeStyle = 'rgba(28, 32, 38, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 508);
  ctx.strokeStyle = 'rgba(28, 32, 38, 0.18)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 512);
  ctx.moveTo(0, 256);
  ctx.lineTo(512, 256);
  ctx.stroke();
  return canvas;
}

/* ------------------------------------------------------------ the simulator */

export function createSimulator(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas: canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    // The scan pump copies the canvas from a timer callback, after the browser
    // has composited the frame; without this the drawing buffer would be cleared.
    preserveDrawingBuffer: true
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  /*
   * The WebGL drawing buffer is the drone camera sensor: CSS scales it to the
   * viewport, and setLiveSize() switches it between 640x360, 1280x720 and
   * 1920x1080 so the live scan always reads a real frame of the chosen size
   * regardless of how large the page is on this screen. The still capture
   * temporarily resizes the same buffer.
   */
  renderer.setPixelRatio(1);
  renderer.setSize(DEFAULT_LIVE_W, DEFAULT_LIVE_H, false);

  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a111c);
  scene.fog = new THREE.Fog(0x0a111c, 8, 26);

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, DEFAULT_LIVE_W / DEFAULT_LIVE_H, 0.05, 60);
  scene.add(camera);

  /* --------------------------------------------------------------- lighting */

  scene.add(new THREE.HemisphereLight(0xdce9f8, 0x2a2f38, 1.45));

  const keyLight = new THREE.DirectionalLight(0xfff3e2, 1.85);
  keyLight.position.set(-2.4, 5.2, 2.6);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xb9d2ff, 0.75);
  fillLight.position.set(-3.5, 2.4, -4.5);
  scene.add(fillLight);

  // The drone's own light: rides on the camera and produces the shrink-wrap sheen.
  const spot = new THREE.SpotLight(0xfff0d8, 0, 10, THREE.MathUtils.degToRad(30), 0.55, 1.4);
  spot.position.set(0, 0, 0.05);
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, 0, -1);
  camera.add(spotTarget);
  camera.add(spot);
  spot.target = spotTarget;

  /* ------------------------------------------------------------------ floor */

  const floorTex = new THREE.CanvasTexture(makeFloorTexture());
  floorTex.wrapS = THREE.RepeatWrapping;
  floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(12, 12);
  floorTex.colorSpace = THREE.SRGBColorSpace;
  floorTex.anisotropy = maxAniso;

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(48, 48),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.94, metalness: 0.0 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, 0);
  scene.add(floor);

  // Yellow aisle edge lines and the rack footplates.
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xd7a52c, roughness: 0.8 });
  [-1.42, 1.42].forEach(function (x) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.006, 40), lineMat);
    line.position.set(x, 0.004, 0);
    scene.add(line);
  });

  /* -------------------------------------------------------------- materials */

  const rng = mulberry32(20261223);
  const cardboardTex = new THREE.CanvasTexture(makeCardboardTexture(rng));
  cardboardTex.colorSpace = THREE.SRGBColorSpace;
  cardboardTex.anisotropy = maxAniso;
  const cardboardMats = [0xffffff, 0xf3ece2, 0xe8dccd, 0xfaf3ea].map(function (tint) {
    return new THREE.MeshStandardMaterial({ map: cardboardTex, color: tint, roughness: 0.88, metalness: 0 });
  });

  const palletTex = new THREE.CanvasTexture(makePalletTexture());
  palletTex.colorSpace = THREE.SRGBColorSpace;
  const palletMat = new THREE.MeshStandardMaterial({ map: palletTex, roughness: 0.9 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2f5d8c, roughness: 0.42, metalness: 0.55 });
  const beamMat = new THREE.MeshStandardMaterial({ color: 0xc97a31, roughness: 0.48, metalness: 0.35 });

  const wrapMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xd6ecff,
    transparent: true,
    opacity: 0.16,
    roughness: 0.1,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    depthWrite: false,
    side: THREE.FrontSide
  });

  const sheenMaterials = [
    [0.44, -0.26],
    [0.54, -0.18],
    [0.36, -0.32]
  ].map(function (variant) {
    const texture = new THREE.CanvasTexture(makeSheenCanvas(variant[0], variant[1]));
    texture.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false
    });
  });

  /* ------------------------------------------------------------- label store */

  const labelTextures = new Map();
  const labels = [];
  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  function addBox(parent, material, w, h, d, x, y, z) {
    const mesh = new THREE.Mesh(unitBox, material);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  function labelTexture(kind, text, headerRight) {
    const spec = LABEL_KINDS[kind];
    const key = kind + '|' + text;
    let texture = labelTextures.get(key);
    if (!texture) {
      const labelCanvas = makeLabelCanvas(spec, text, headerRight);
      texture = new THREE.CanvasTexture(labelCanvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = maxAniso;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      labelTextures.set(key, texture);
    }
    return texture;
  }

  function addLabel(parent, kind, text, headerRight, x, y, z) {
    const spec = LABEL_KINDS[kind];
    const material = new THREE.MeshBasicMaterial({ map: labelTexture(kind, text, headerRight) });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(spec.worldW, spec.worldH), material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = -Math.PI / 2;
    parent.add(mesh);
    labels.push({
      kind: kind,
      text: text,
      format: spec.format,
      worldWidth: spec.worldW,
      worldHeight: spec.worldH,
      center: new THREE.Vector3(x, y, z)
    });
  }

  /* ----------------------------------------------------------- rack building */

  const warehouse = new THREE.Group();
  scene.add(warehouse);

  const postHeight = 2.98;
  const beamDepth = 0.12;
  const beamHeight = 0.1;
  const loadFrontOffset = 0.02; // load face behind the beam front
  const cartonFrontOffset = 0.04;
  const cartonHeight = 0.29;
  const cartonDepth = 0.7;
  const palletHeight = 0.13;

  function bayCenter(bay) {
    return (bay - (BAYS - 1) / 2) * BAY_WIDTH;
  }

  function buildSide(side) {
    const right = side > 0;
    const frontX = side * RACK_FRONT_X;

    // uprights: front row and back row, at every bay boundary
    for (let i = 0; i <= BAYS; i += 1) {
      const z = (i - BAYS / 2) * BAY_WIDTH;
      addBox(warehouse, postMat, 0.09, postHeight, 0.09, frontX + side * 0.045, postHeight / 2, z);
      addBox(warehouse, postMat, 0.09, postHeight, 0.09, frontX + side * (RACK_DEPTH - 0.045), postHeight / 2, z);
    }

    // horizontal beams, three load levels plus the top frame
    for (let tier = 0; tier <= TIERS; tier += 1) {
      const y = BEAM_Y0 + tier * TIER_PITCH;
      addBox(warehouse, beamMat, beamDepth, beamHeight, BAYS * BAY_WIDTH - 0.09,
        frontX + side * (beamDepth / 2), y, 0);
    }

    for (let bay = 0; bay < BAYS; bay += 1) {
      const zc = bayCenter(bay);
      const bayNo = bay + 1;
      for (let tier = 0; tier < TIERS; tier += 1) {
        const tierNo = tier + 1;
        const beamY = BEAM_Y0 + tier * TIER_PITCH;
        const palletBottom = beamY + beamHeight / 2 + 0.005;
        const cartonBottom = palletBottom + palletHeight;

        // pallet
        addBox(warehouse, palletMat, 0.82, palletHeight, 1.44,
          frontX + side * (loadFrontOffset + 0.41), palletBottom + palletHeight / 2, zc);

        // cartons: 2 columns along the aisle x 2 rows high
        for (let row = 0; row < 2; row += 1) {
          for (let col = 0; col < 2; col += 1) {
            const z = zc + (col === 0 ? -0.35 : 0.35);
            const y = cartonBottom + cartonHeight / 2 + row * (cartonHeight + 0.006);
            const matIndex = (bay * 5 + tier * 3 + row * 2 + col) % cardboardMats.length;
            addBox(warehouse, cardboardMats[matIndex], cartonDepth, cartonHeight, 0.68,
              frontX + side * (cartonFrontOffset + cartonDepth / 2), y, z);
          }
        }

        if (!right) continue;

        /* ---------------------------------------------- labels (right rack) */

        const locationText = 'A01B0' + bayNo + 'L0' + tierNo;
        addLabel(warehouse, 'location', locationText, 'A01',
          RACK_FRONT_X - 0.003, beamY, zc);

        const serial = ('53000' + pad2(bayNo) + tierNo + '000').slice(0, 9);
        const base17 = '09501101' + serial;
        const sscc = base17 + gs1CheckDigit(base17);
        addLabel(warehouse, 'pallet', '(00)' + sscc, 'SSCC',
          RACK_FRONT_X + loadFrontOffset - 0.003, palletBottom + palletHeight / 2, zc);

        for (let row = 0; row < 2; row += 1) {
          for (let col = 0; col < 2; col += 1) {
            const z = zc + (col === 0 ? -0.35 : 0.35);
            const y = cartonBottom + cartonHeight / 2 + row * (cartonHeight + 0.006);
            const slot = row * 2 + col;
            const variant = (bay + tier + slot) % 4;
            const sku = String(4400 + bay * 40 + tier * 10 + slot);
            const lot = String(88200 + bay * 137 + tier * 53 + slot * 11);
            const labelX = RACK_FRONT_X + cartonFrontOffset - 0.003;
            if (variant === 0 || variant === 3) {
              addLabel(warehouse, 'cartonQr', 'SKU ' + sku + ' QTY 24 LOT ' + lot, 'QR', labelX, y, z);
            } else if (variant === 1) {
              addLabel(warehouse, 'cartonDm', sku + '-L' + lot, 'DM', labelX, y, z);
            } else {
              addLabel(warehouse, 'cartonC128', sku + '-24', 'C128', labelX, y, z);
            }
          }
        }

        // 1% oversized shrink-wrap shell around the whole pallet load
        const loadBottom = palletBottom - 0.012;
        const loadTop = cartonBottom + cartonHeight * 2 + 0.006 + 0.02;
        const wrap = new THREE.Mesh(
          unitBox,
          wrapMaterial
        );
        wrap.scale.set(0.86, loadTop - loadBottom, 1.48);
        wrap.position.set(
          frontX + loadFrontOffset + 0.41 - 0.008,
          (loadTop + loadBottom) / 2,
          zc
        );
        wrap.renderOrder = 4;
        warehouse.add(wrap);

        // glare band on the film, just in front of the wrap's aisle face
        const sheenMat = sheenMaterials[(bay + tier) % sheenMaterials.length];
        const sheen = new THREE.Mesh(new THREE.PlaneGeometry(1.44, loadTop - loadBottom), sheenMat);
        sheen.position.set(frontX + loadFrontOffset + 0.41 - 0.008 - 0.432, (loadTop + loadBottom) / 2, zc);
        sheen.rotation.y = -Math.PI / 2;
        sheen.renderOrder = 5;
        warehouse.add(sheen);
      }
    }
  }

  buildSide(1);
  buildSide(-1);

  // Ceiling light battens above the aisle: geometry only, the fill comes from the lights above.
  const battenMat = new THREE.MeshBasicMaterial({ color: 0xfff6e4 });
  for (let z = -7.2; z <= 7.2; z += 2.4) {
    const batten = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 1.7), battenMat);
    batten.position.set(0, 3.55, z);
    warehouse.add(batten);
  }

  /*
   * Roof, roof trusses and back walls. The drone camera can be panned, tilted
   * and raised, so the space behind and above the racks has to exist too —
   * otherwise tilting up shows a flat void instead of a warehouse.
   */
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 36),
    new THREE.MeshStandardMaterial({ color: 0x151d29, roughness: 0.95, metalness: 0.05 })
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, 4.75, 0);
  scene.add(ceiling);

  const trussMat = new THREE.MeshStandardMaterial({ color: 0x24303f, roughness: 0.8, metalness: 0.2 });
  for (let z = -10.8; z <= 10.8; z += 2.4) {
    const truss = new THREE.Mesh(new THREE.BoxGeometry(24, 0.24, 0.16), trussMat);
    truss.position.set(0, 4.55, z);
    scene.add(truss);
  }

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x1d2838, roughness: 0.95, metalness: 0.05 });
  const backRight = new THREE.Mesh(new THREE.PlaneGeometry(36, 7), wallMat);
  backRight.position.set(3.35, 3.2, 0);
  backRight.rotation.y = -Math.PI / 2;
  scene.add(backRight);
  const backLeft = new THREE.Mesh(new THREE.PlaneGeometry(36, 7), wallMat);
  backLeft.position.set(-3.35, 3.2, 0);
  backLeft.rotation.y = Math.PI / 2;
  scene.add(backLeft);

  /* ----------------------------------------------------------------- flight */

  const state = {
    playing: true,
    z: AISLE_AMPLITUDE,
    dir: -1,
    speed: DEFAULT_SPEED,
    standoff: DEFAULT_STANDOFF,
    glare: DEFAULT_GLARE,
    height: DEFAULT_HEIGHT,
    yaw: DEFAULT_YAW,
    pitch: DEFAULT_PITCH,
    liveWidth: DEFAULT_LIVE_W,
    liveHeight: DEFAULT_LIVE_H
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  const lookTarget = new THREE.Vector3();

  function updateCamera() {
    const standoff = state.standoff;
    camera.position.set(RACK_FRONT_X - standoff, state.height, state.z);
    lookTarget.set(
      RACK_FRONT_X,
      state.height + Math.tan(THREE.MathUtils.degToRad(state.pitch)) * standoff,
      state.z - Math.tan(THREE.MathUtils.degToRad(state.yaw)) * standoff
    );
    camera.lookAt(lookTarget);
    camera.updateMatrixWorld();
  }

  function applyGlare() {
    const amount = state.glare / 100;
    wrapMaterial.opacity = 0.04 + amount * 0.18;
    wrapMaterial.roughness = 0.22 - amount * 0.18;
    spot.intensity = amount * 26;
    spot.visible = amount > 0.01;
    const sheen = Math.pow(amount, 1.2) * 0.95;
    sheenMaterials.forEach(function (material) {
      material.opacity = sheen;
      material.visible = sheen > 0.005;
    });
  }

  function update() {
    updateCamera();
    renderer.render(scene, camera);
  }

  /* ------------------------------------------------------------ frame export */

  const scratch = document.createElement('canvas');
  const scratchCtx = scratch.getContext('2d');

  function blurPixelsAt(frameHeight, exposureSeconds) {
    const exposure = typeof exposureSeconds === 'number' ? exposureSeconds : LIVE_EXPOSURE_SECONDS;
    const pxPerMeter = frameHeight / (2 * state.standoff * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV) / 2));
    return state.speed * exposure * pxPerMeter;
  }

  /*
   * Copies the WebGL canvas into a 2D canvas at an arbitrary output size and
   * applies horizontal motion blur by averaging shifted copies with additive
   * blending. Blur length comes from the same exposure model for the live
   * 720p frames and for a high-resolution still, so a capture at 2560 px is
   * blurred twice as far in pixels as the 1280 px frame of the same pose.
   */
  function blitTo(target, width, height, exposureSeconds) {
    width = width || state.liveWidth;
    height = height || state.liveHeight;
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    if (scratch.width !== width) scratch.width = width;
    if (scratch.height !== height) scratch.height = height;

    scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
    scratchCtx.globalCompositeOperation = 'source-over';
    scratchCtx.globalAlpha = 1;
    scratchCtx.drawImage(renderer.domElement, 0, 0, width, height);

    const ctx = target.getContext('2d', { willReadFrequently: true });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    const blur = blurPixelsAt(height, exposureSeconds);
    if (blur < 0.75) {
      ctx.drawImage(scratch, 0, 0);
      return 0;
    }

    const samples = Math.min(21, Math.max(3, (Math.round(blur / 1.4) | 1)));
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 1 / samples;
    for (let i = 0; i < samples; i += 1) {
      const offset = ((i / (samples - 1)) - 0.5) * blur;
      ctx.drawImage(scratch, offset, 0);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    return blur;
  }

  /* Renders the same pose at a still-image resolution into the WebGL canvas
     without touching its CSS size, so the next display frame simply redraws. */
  function renderHighRes(width, height) {
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    updateCamera();
    renderer.render(scene, camera);
  }

  /* The size of the WebGL buffer the drone camera renders into. */
  const frameSize = { width: DEFAULT_LIVE_W, height: DEFAULT_LIVE_H };

  function restoreDisplay() {
    renderer.setPixelRatio(1);
    renderer.setSize(state.liveWidth, state.liveHeight, false);
    camera.aspect = state.liveWidth / state.liveHeight;
    camera.updateProjectionMatrix();
    updateCamera();
    renderer.render(scene, camera);
  }

  /* Switches the live camera sensor size: 640x360, 1280x720 or 1920x1080. */
  function setLiveSize(width, height) {
    state.liveWidth = Math.max(64, Math.round(width));
    state.liveHeight = Math.max(36, Math.round(height));
    renderer.setPixelRatio(1);
    renderer.setSize(state.liveWidth, state.liveHeight, false);
    camera.aspect = state.liveWidth / state.liveHeight;
    camera.updateProjectionMatrix();
    updateCamera();
    renderer.render(scene, camera);
    frameSize.width = state.liveWidth;
    frameSize.height = state.liveHeight;
  }

  /* ------------------------------------------------------------ ground truth */

  const projected = new THREE.Vector3();
  const cameraSpace = new THREE.Vector3();
  const edgePoint = new THREE.Vector3();
  const edgeProjected = new THREE.Vector3();

  /*
   * Labels whose centre is inside the 16:9 frame, that face the camera and that
   * are wide enough to be practically in view (20 px at a 1280-wide frame).
   * This is the denominator on the mode cards: it is resolution independent, so
   * both pipelines are scored against the same set at the same pose. A label
   * whose centre is just inside the border may still be clipped by the frame
   * edge — the high-resolution pass reports that honestly as one or two short.
   */
  function labelsInFrame() {
    camera.updateMatrixWorld();
    const inFrame = [];
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i];
      cameraSpace.copy(label.center).applyMatrix4(camera.matrixWorldInverse);
      if (cameraSpace.z > -0.25) continue;
      projected.copy(label.center).project(camera);
      if (Math.abs(projected.x) > 0.97 || Math.abs(projected.y) > 0.97) continue;
      // The plane's local +x runs along world +z, so the two horizontal edges
      // are centre +/- half the world width on z.
      edgePoint.copy(label.center);
      edgePoint.z += label.worldWidth / 2;
      edgeProjected.copy(edgePoint).project(camera);
      const widthPx = Math.abs(edgeProjected.x - projected.x) * GROUND_TRUTH_WIDTH;
      if (widthPx < IN_FRAME_MIN_WIDTH) continue;
      inFrame.push(label);
    }
    return inFrame;
  }

  /* -------------------------------------------------------------- public API */

  applyGlare();
  updateCamera();

  return {
    labels: labels,
    labelCount: labels.length,
    maxAnisotropy: maxAniso,
    frameSize: frameSize,
    update: update,
    blitTo: blitTo,
    renderHighRes: renderHighRes,
    restoreDisplay: restoreDisplay,
    setLiveSize: setLiveSize,
    labelsInFrame: labelsInFrame,
    blurPixelsAt: blurPixelsAt,
    setSpeed: function (speed) { state.speed = Math.max(SPEED_MIN, Math.min(SPEED_MAX, speed)); },
    setStandoff: function (standoff) {
      state.standoff = Math.max(STANDOFF_MIN, Math.min(STANDOFF_MAX, standoff));
      updateCamera();
    },
    setGlare: function (percent) {
      state.glare = Math.max(GLARE_MIN, Math.min(GLARE_MAX, percent));
      applyGlare();
    },
    /* Altitude, pan and tilt. Any field may be omitted; values are clamped. */
    setView: function (view) {
      if (view && typeof view.height === 'number') {
        state.height = clamp(view.height, VIEW_HEIGHT_MIN, VIEW_HEIGHT_MAX);
      }
      if (view && typeof view.yaw === 'number') {
        state.yaw = clamp(view.yaw, VIEW_YAW_MIN, VIEW_YAW_MAX);
      }
      if (view && typeof view.pitch === 'number') {
        state.pitch = clamp(view.pitch, VIEW_PITCH_MIN, VIEW_PITCH_MAX);
      }
      updateCamera();
    },
    setPlaying: function (playing) { state.playing = Boolean(playing); },
    restart: function () { state.z = AISLE_AMPLITUDE; state.dir = -1; updateCamera(); },
    setZ: function (z) {
      state.z = Math.max(-AISLE_AMPLITUDE, Math.min(AISLE_AMPLITUDE, z));
      updateCamera();
    },
    advance: function (dt) {
      if (state.playing && dt > 0) {
        state.z += state.dir * state.speed * dt;
        if (state.z >= AISLE_AMPLITUDE) {
          state.z = AISLE_AMPLITUDE;
          state.dir = -1;
        } else if (state.z <= -AISLE_AMPLITUDE) {
          state.z = -AISLE_AMPLITUDE;
          state.dir = 1;
        }
      }
      updateCamera();
    },
    getState: function () {
      return {
        playing: state.playing,
        z: state.z,
        dir: state.dir,
        speed: state.speed,
        standoff: state.standoff,
        glare: state.glare,
        height: state.height,
        yaw: state.yaw,
        pitch: state.pitch,
        liveWidth: state.liveWidth,
        liveHeight: state.liveHeight
      };
    }
  };
}
