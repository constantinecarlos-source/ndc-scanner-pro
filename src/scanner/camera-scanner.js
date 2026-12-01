/**
 * @module scanner/camera-scanner
 * Multi-engine Pharmaceutical Barcode & OCR Scanner.
 *
 * Engine Priority:
 *  1. Native Android CameraX + Google ML Kit (when running inside NDC Scanner Pro APK)
 *  2. Browser Hardware BarcodeDetector API (Chrome/Brave on Android — supports DataMatrix, Code128, UPC, EAN, QR)
 *  3. ZXing Multi-Format JS Decoder fallback (with curved-vial ROI crop & contrast enhancement)
 *  4. OCR NDC text extractor (Native ML Kit Text Recognition in APK, or lazy-loaded Tesseract.js in PWA)
 *
 * Never freezes UI, handles camera permission errors gracefully, and never uploads vial photos.
 */

const WANTED_FORMATS = [
  'data_matrix',
  'code_128',
  'code_39',
  'upc_a',
  'upc_e',
  'ean_13',
  'ean_8',
  'qr_code',
  'codabar',
  'itf',
];

const ZXING_CDN_URL = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
const TESSERACT_CDN_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

let cachedZxingReader = null;
let lastScanDiagnostics = {
  engineUsed: 'Ninguno todavía',
  secureContext: typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false,
  protocol: typeof location !== 'undefined' ? location.protocol : '',
  hasAndroidNativeBridge: false,
  barcodeDetectorAvailable: false,
  barcodeDetectorFormats: [],
  cameraPermissionState: 'desconocido',
  cameraCapabilities: null,
  lastRawHex: null,
  lastSymbology: null,
  lastError: null,
  lastScanTimestamp: null,
};

/**
 * Checks whether the native Android CameraX + ML Kit bridge is available.
 */
export function hasAndroidNativeScanner() {
  return Boolean(
    typeof window !== 'undefined' &&
      window.AndroidBridge &&
      typeof window.AndroidBridge.launchNativeScanner === 'function'
  );
}

/**
 * Triggers gentle haptic feedback upon successful barcode detection.
 */
export function triggerScanHaptic(enabled = true) {
  if (!enabled) return;
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.vibrateSuccess === 'function') {
      window.AndroidBridge.vibrateSuccess();
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([45, 35, 55]);
    }
  } catch {
    // Ignore unsupported haptic hardware
  }
}

/**
 * Lazily loads ZXing UMD script if BarcodeDetector is unavailable or lacks DataMatrix.
 */
async function loadZxingReader() {
  if (cachedZxingReader) return cachedZxingReader;
  if (!window.ZXing) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = ZXING_CDN_URL;
      s.async = true;
      s.onload = resolve;
      s.onerror = () =>
        reject(new Error('No se pudo cargar el lector ZXing. Verifica tu conexión a internet o usa entrada manual.'));
      document.head.appendChild(s);
    });
  }
  const hints = new Map();
  const formats = [
    window.ZXing.BarcodeFormat.DATA_MATRIX,
    window.ZXing.BarcodeFormat.CODE_128,
    window.ZXing.BarcodeFormat.CODE_39,
    window.ZXing.BarcodeFormat.UPC_A,
    window.ZXing.BarcodeFormat.UPC_E,
    window.ZXing.BarcodeFormat.EAN_13,
    window.ZXing.BarcodeFormat.EAN_8,
    window.ZXing.BarcodeFormat.QR_CODE,
  ];
  hints.set(window.ZXing.DecodeHintType.POSSIBLE_FORMATS, formats);
  hints.set(window.ZXing.DecodeHintType.TRY_HARDER, true);

  cachedZxingReader = new window.ZXing.BrowserMultiFormatReader(hints);
  return cachedZxingReader;
}

/**
 * Creates a unified frame decoder combining native BarcodeDetector + ZXing fallback.
 * Includes a center-cropped contrast pass for small DataMatrix codes on curved vials.
 */
export async function createFrameDecoder() {
  let nativeDetector = null;

  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      lastScanDiagnostics.barcodeDetectorAvailable = true;
      lastScanDiagnostics.barcodeDetectorFormats = supported;
      const chosen = WANTED_FORMATS.filter((f) => supported.includes(f));
      if (chosen.includes('data_matrix') && chosen.includes('code_128')) {
        nativeDetector = new window.BarcodeDetector({ formats: chosen });
        lastScanDiagnostics.engineUsed = 'Browser BarcodeDetector (Hardware)';
      }
    } catch (err) {
      lastScanDiagnostics.lastError = `BarcodeDetector init: ${err.message}`;
    }
  }

  let zxingReader = null;
  if (!nativeDetector) {
    zxingReader = await loadZxingReader();
    lastScanDiagnostics.engineUsed = 'ZXing MultiFormat (TRY_HARDER)';
  }

  const fullCanvas = document.createElement('canvas');
  const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
  const cropCanvas = document.createElement('canvas');
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });

  let frameCounter = 0;

  return async function decodeSource(source, { highEffort = false } = {}) {
    frameCounter++;
    const w = source.videoWidth || source.naturalWidth || source.width;
    const h = source.videoHeight || source.naturalHeight || source.height;
    if (!w || !h) return null;

    // Pass 1: Fast native BarcodeDetector on full source
    if (nativeDetector) {
      try {
        const results = await nativeDetector.detect(source);
        if (results && results.length) {
          return recordHit(results[0].rawValue, results[0].format || 'barcode_detector');
        }
      } catch {
        // Fall through to crop / contrast pass
      }

      // Pass 2: Center ROI + contrast enhancement (helps tiny DataMatrix on curved reflective vials!)
      if (highEffort || frameCounter % 3 === 0) {
        const roiSize = Math.min(w, h) * 0.65;
        const sx = (w - roiSize) / 2;
        const sy = (h - roiSize) / 2;
        cropCanvas.width = Math.round(roiSize);
        cropCanvas.height = Math.round(roiSize);
        cropCtx.filter = 'contrast(1.45) grayscale(1)';
        cropCtx.drawImage(source, sx, sy, roiSize, roiSize, 0, 0, cropCanvas.width, cropCanvas.height);
        cropCtx.filter = 'none';
        try {
          const roiRes = await nativeDetector.detect(cropCanvas);
          if (roiRes && roiRes.length) {
            return recordHit(roiRes[0].rawValue, roiRes[0].format || 'barcode_detector_roi');
          }
        } catch {
          // ignore
        }
      }
    }

    // Pass 3: ZXing fallback (always used if no nativeDetector, or on highEffort photo decode)
    if (!nativeDetector || highEffort) {
      try {
        const reader = zxingReader || (await loadZxingReader());
        fullCanvas.width = Math.min(w, 1280);
        fullCanvas.height = Math.round((fullCanvas.width / w) * h);
        fullCtx.drawImage(source, 0, 0, fullCanvas.width, fullCanvas.height);
        try {
          const res = reader.decodeFromCanvas(fullCanvas);
          if (res?.getText()) {
            return recordHit(res.getText(), String(res.getBarcodeFormat?.() || 'zxing'));
          }
        } catch {
          // Try high-contrast center crop for curved/small vials
          const roiSize = Math.min(w, h) * 0.6;
          cropCanvas.width = Math.min(Math.round(roiSize), 800);
          cropCanvas.height = cropCanvas.width;
          cropCtx.filter = 'contrast(1.5) grayscale(1)';
          cropCtx.drawImage(
            source,
            (w - roiSize) / 2,
            (h - roiSize) / 2,
            roiSize,
            roiSize,
            0,
            0,
            cropCanvas.width,
            cropCanvas.height
          );
          cropCtx.filter = 'none';
          const res2 = reader.decodeFromCanvas(cropCanvas);
          if (res2?.getText()) {
            return recordHit(res2.getText(), String(res2.getBarcodeFormat?.() || 'zxing_roi'));
          }
        }
      } catch {
        // No barcode in this frame
      }
    }

    return null;
  };
}

function recordHit(rawValue, format) {
  const raw = String(rawValue || '');
  lastScanDiagnostics.lastSymbology = format;
  lastScanDiagnostics.lastScanTimestamp = new Date().toISOString();
  lastScanDiagnostics.lastRawHex = [...raw]
    .slice(0, 64)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 ? `<0x${code.toString(16).padStart(2, '0')}>` : ch;
    })
    .join('');
  return { rawValue: raw, format };
}

/**
 * Live Camera Controller with Torch, Zoom, Autofocus, and Non-Freezing Scan Loop.
 */
export class LiveCameraScanner {
  constructor(videoEl, { onDetect, onStatus, onError, haptics = true } = {}) {
    this.videoEl = videoEl;
    this.onDetect = onDetect;
    this.onStatus = onStatus;
    this.onError = onError;
    this.haptics = haptics;
    this.stream = null;
    this.track = null;
    this.capabilities = {};
    this.torchOn = false;
    this.running = false;
    this.rafTimer = null;
    this.decoder = null;
    this.busy = false;
  }

  async start() {
    this.stop();

    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      const msg =
        'La cámara en vivo requiere HTTPS (contexto seguro). Abre la aplicación desde GitHub Pages (HTTPS) o usa la app Android APK.';
      lastScanDiagnostics.lastError = msg;
      this.onError?.(msg);
      return { ok: false, error: msg };
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg =
        'Este navegador no soporta cámara en vivo (MediaDevices). Usa "Tomar foto", "Importar galería" o entrada manual del NDC.';
      lastScanDiagnostics.lastError = msg;
      this.onError?.(msg);
      return { ok: false, error: msg };
    }

    this.onStatus?.('Solicitando acceso a la cámara trasera…');

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          focusMode: { ideal: 'continuous' },
        },
        audio: false,
      });

      this.videoEl.srcObject = this.stream;
      await this.videoEl.play();

      this.track = this.stream.getVideoTracks()[0];
      this.capabilities = typeof this.track?.getCapabilities === 'function' ? this.track.getCapabilities() : {};
      lastScanDiagnostics.cameraCapabilities = {
        torch: Boolean(this.capabilities.torch),
        zoom: this.capabilities.zoom ? { min: this.capabilities.zoom.min, max: this.capabilities.zoom.max } : null,
        focusMode: this.capabilities.focusMode || null,
      };
      lastScanDiagnostics.cameraPermissionState = 'granted';

      // Apply continuous autofocus if supported
      if (this.capabilities.focusMode?.includes('continuous')) {
        try {
          await this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
        } catch {
          // Some Android WebViews ignore advanced focusMode safely
        }
      }

      this.onStatus?.('Inicializando motor de lectura GS1 / DataMatrix…');
      this.decoder = await createFrameDecoder();
      this.running = true;
      this.onStatus?.('Apunta al código de barras o DataMatrix del vial.');

      this._scheduleNextFrame();
      return { ok: true, capabilities: this.capabilities };
    } catch (err) {
      this.stop();
      const friendly = explainCameraError(err);
      lastScanDiagnostics.lastError = friendly;
      if (err?.name === 'NotAllowedError') lastScanDiagnostics.cameraPermissionState = 'denied';
      this.onError?.(friendly);
      return { ok: false, error: friendly };
    }
  }

  _scheduleNextFrame() {
    if (!this.running) return;
    this.rafTimer = setTimeout(async () => {
      if (!this.running || this.busy) return this._scheduleNextFrame();
      this.busy = true;
      try {
        const hit = await this.decoder(this.videoEl, { highEffort: false });
        if (hit && hit.rawValue) {
          triggerScanHaptic(this.haptics);
          this.stop();
          this.onDetect?.(hit);
          return;
        }
      } catch (err) {
        lastScanDiagnostics.lastError = err?.message || String(err);
      } finally {
        this.busy = false;
      }
      this._scheduleNextFrame();
    }, 240);
  }

  async setTorch(enabled) {
    if (!this.track || !this.capabilities.torch) return false;
    try {
      await this.track.applyConstraints({ advanced: [{ torch: Boolean(enabled) }] });
      this.torchOn = Boolean(enabled);
      return true;
    } catch {
      return false;
    }
  }

  async setZoom(zoomValue) {
    if (!this.track || !this.capabilities.zoom) return false;
    const min = this.capabilities.zoom.min ?? 1;
    const max = this.capabilities.zoom.max ?? 4;
    const clamped = Math.max(min, Math.min(max, Number(zoomValue)));
    try {
      await this.track.applyConstraints({ advanced: [{ zoom: clamped }] });
      return true;
    } catch {
      return false;
    }
  }

  async triggerRefocus() {
    if (!this.track || !this.capabilities.focusMode) return false;
    try {
      if (this.capabilities.focusMode.includes('single-shot')) {
        await this.track.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] });
        setTimeout(() => {
          if (this.running && this.capabilities.focusMode.includes('continuous')) {
            this.track?.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
          }
        }, 700);
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  stop() {
    this.running = false;
    if (this.rafTimer) {
      clearTimeout(this.rafTimer);
      this.rafTimer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.track = null;
    this.torchOn = false;
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }
}

/**
 * Decodes a barcode from an uploaded or captured image File/Blob (high-effort multi-pass).
 * @param {File|Blob} file
 * @returns {Promise<{ ok: boolean, rawValue?: string, format?: string, error?: string }>}
 */
export async function decodeImageFile(file) {
  if (!file) return { ok: false, error: 'No se seleccionó ninguna imagen.' };
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const decode = await createFrameDecoder();
    const hit = await decode(img, { highEffort: true });
    if (hit?.rawValue) {
      return { ok: true, rawValue: hit.rawValue, format: hit.format };
    }
    return {
      ok: false,
      error:
        'No se detectó un código de barras legible en la imagen. Intenta acercar el enfoque con buena luz, usa OCR de texto del NDC o escríbelo manualmente.',
    };
  } catch (err) {
    return { ok: false, error: `Error analizando imagen: ${err.message}` };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Extracts printed NDC strings from raw OCR text (e.g. "NDC 71288-023-20", "0409-7332-01").
 * Pure function — also tested directly in automated tests!
 * @param {string} text
 * @returns {string[]} Unique candidate NDCs found in OCR text
 */
export function extractNdcsFromOcrText(text) {
  const cleaned = String(text || '')
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[–—_]/g, '-');

  const matches = new Set();
  // Hyphenated 10-digit (4-4-2, 5-3-2, 5-4-1), 11-digit (5-4-2), or 12-digit (6-4-2)
  const regex = /\b(\d{4,6}\s*-\s*\d{3,4}\s*-\s*\d{1,2})\b/g;
  let m;
  while ((m = regex.exec(cleaned)) !== null) {
    matches.add(m[1].replace(/\s+/g, ''));
  }
  // Product NDC preceded by "NDC"
  const prodRegex = /NDC\s*:?\s*(\d{4,5}\s*-\s*\d{3,4})\b/gi;
  while ((m = prodRegex.exec(cleaned)) !== null) {
    matches.add(m[1].replace(/\s+/g, ''));
  }
  return [...matches];
}

/**
 * Runs local on-device OCR on a vial photo to extract printed NDCs (lazy-loads Tesseract.js).
 * Zero images are uploaded to external servers!
 * @param {File|Blob} file
 * @param {Function} [onProgress]
 */
export async function runOcrNdcFromImage(file, onProgress) {
  if (!file) return { ok: false, ndcs: [], rawText: '', error: 'No se seleccionó imagen.' };
  try {
    if (!window.Tesseract) {
      onProgress?.('Cargando motor OCR local (Tesseract)…');
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = TESSERACT_CDN_URL;
        s.async = true;
        s.onload = resolve;
        s.onerror = () => reject(new Error('No se pudo cargar el motor OCR. Verifica conexión a internet.'));
        document.head.appendChild(s);
      });
    }
    onProgress?.('Leyendo texto impreso del vial localmente…');
    const result = await window.Tesseract.recognize(file, 'eng', {
      logger: (info) => {
        if (info.status === 'recognizing text' && typeof info.progress === 'number') {
          onProgress?.(`Reconociendo texto OCR: ${Math.round(info.progress * 100)}%`);
        }
      },
    });
    const rawText = result?.data?.text || '';
    const ndcs = extractNdcsFromOcrText(rawText);
    return {
      ok: ndcs.length > 0,
      ndcs,
      rawText,
      error: ndcs.length ? null : 'No se encontró un patrón NDC impreso claro en la foto. Confirma o escríbelo manualmente.',
    };
  } catch (err) {
    return { ok: false, ndcs: [], rawText: '', error: err.message };
  }
}

/**
 * Runs 100% local on-device OCR on a photographed/imported medical order for Rx Vision.
 * Preprocesses image locally on an offscreen canvas (grayscale + contrast boost) and runs
 * Tesseract.js entirely in-browser memory — ZERO photos or patient PHI leave the device.
 * @param {File|Blob} file
 * @param {Function} [onProgress]
 * @returns {Promise<{ ok: boolean, rawText: string, confidence?: number, error?: string }>}
 */
export async function runLocalOrderOcr(file, onProgress) {
  if (!file) return { ok: false, rawText: '', error: 'No se seleccionó ninguna imagen.' };
  const objectUrl = URL.createObjectURL(file);
  let canvas = null;
  try {
    if (!window.Tesseract) {
      onProgress?.('Cargando motor OCR local en el dispositivo (Tesseract)…');
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = TESSERACT_CDN_URL;
        s.async = true;
        s.onload = resolve;
        s.onerror = () =>
          reject(new Error('No se pudo cargar el motor OCR local. Verifica conexión inicial o pega el texto manualmente.'));
        document.head.appendChild(s);
      });
    }

    onProgress?.('Optimizando contraste de imagen localmente (sin subir a servidores)…');
    const img = new Image();
    img.src = objectUrl;
    await img.decode();

    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
    ctx2d.fillStyle = '#ffffff';
    ctx2d.fillRect(0, 0, canvas.width, canvas.height);
    ctx2d.filter = 'grayscale(1) contrast(1.35)';
    ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
    ctx2d.filter = 'none';

    onProgress?.('Extrayendo texto de la orden localmente en el dispositivo…');
    const result = await window.Tesseract.recognize(canvas, 'eng', {
      logger: (info) => {
        if (info.status === 'recognizing text' && typeof info.progress === 'number') {
          onProgress?.(`Rx Vision OCR local: ${Math.round(info.progress * 100)}%`);
        }
      },
    });

    const rawText = String(result?.data?.text || '').trim();
    const confidence = typeof result?.data?.confidence === 'number' ? Math.round(result.data.confidence) : null;
    if (!rawText) {
      return {
        ok: false,
        rawText: '',
        confidence,
        error: 'No se pudo leer texto claro en la foto. Acerca la cámara con buena iluminación o pega el texto manualmente.',
      };
    }
    return { ok: true, rawText, confidence, error: null };
  } catch (err) {
    return { ok: false, rawText: '', error: `Error OCR local: ${err.message}` };
  } finally {
    URL.revokeObjectURL(objectUrl);
    // Wipe temporary pixel buffer immediately from memory
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * Translates browser getUserMedia errors into actionable Spanish explanations.
 */
export function explainCameraError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permiso de cámara denegado. En Chrome/Brave: toca el ícono de candado junto a la URL → Permisos → Cámara → Permitir, y vuelve a intentar.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No se detectó ninguna cámara disponible en este dispositivo. Usa "Importar foto" o entrada manual del NDC.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'La cámara está ocupada por otra aplicación. Cierra otras apps que usen la cámara e intenta nuevamente.';
  }
  if (name === 'OverconstrainedError') {
    return 'La cámara no soporta la resolución solicitada. Intenta nuevamente o usa "Tomar foto".';
  }
  if (name === 'SecurityError') {
    return 'Acceso a cámara bloqueado por política de seguridad (se requiere HTTPS).';
  }
  return `No se pudo iniciar la cámara (${name || 'Error'}): ${err?.message || 'error desconocido'}. Puedes usar "Tomar foto", "Importar galería" o entrada manual.`;
}

/**
 * Returns live diagnostic information for the Scanner Diagnostics screen.
 */
export async function getScannerDiagnostics() {
  let permState = lastScanDiagnostics.cameraPermissionState;
  try {
    if (navigator.permissions?.query) {
      const p = await navigator.permissions.query({ name: 'camera' });
      permState = p.state;
    }
  } catch {
    // Safari / some WebViews don't support camera permission query
  }

  let formats = lastScanDiagnostics.barcodeDetectorFormats;
  let bdAvail = 'BarcodeDetector' in window;
  if (bdAvail && !formats.length) {
    try {
      formats = await window.BarcodeDetector.getSupportedFormats();
    } catch {
      formats = [];
    }
  }

  return {
    ...lastScanDiagnostics,
    hasAndroidNativeBridge: hasAndroidNativeScanner(),
    barcodeDetectorAvailable: bdAvail,
    barcodeDetectorFormats: formats,
    cameraPermissionState: permState,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  };
}
