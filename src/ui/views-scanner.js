/**
 * @module ui/views-scanner
 * Full Pharmaceutical Barcode & OCR Scanner View:
 * - Live camera viewfinder (BarcodeDetector + ZXing fallback) or Android Native ML Kit CameraX
 * - Torch toggle, Zoom slider, Tap-to-Refocus, Haptic feedback
 * - Take photo, Import from gallery, Local OCR printed NDC extraction, Manual input
 * - Complete GS1 Application Identifier breakdown (01 GTIN, 17 Expiry + Alert, 10 Lot, 21 Serial, 11 Mfg)
 * - Copy raw scanned barcode button & Scanner Diagnostics modal
 */

import { h, copyToClipboard, openModal, showToast } from './components.js';
import {
  LiveCameraScanner,
  decodeImageFile,
  runOcrNdcFromImage,
  getScannerDiagnostics,
  hasAndroidNativeScanner,
} from '../scanner/camera-scanner.js';
import { parseBarcode } from '../core/gs1-parser.js';
import { gtinToNdcCandidates } from '../core/ndc-normalizer.js';
import { getSettings } from '../data/storage.js';
import { renderRxVisionPanel } from './views-rx-vision.js';

let activeScanner = null;

export function stopActiveCamera() {
  if (activeScanner) {
    activeScanner.stop();
    activeScanner = null;
  }
}

export function renderScannerView(ctx, opts = {}) {
  stopActiveCamera();
  const outer = h('div', {});
  let activeTab = opts.tab === 'rxvision' ? 'rxvision' : 'barcode';
  const bodySlot = h('div', {});

  const tabBarcode = h(
    'button',
    {
      id: 'scanner-tab-barcode',
      className: `chip ${activeTab === 'barcode' ? 'active' : ''}`,
      onClick: () => selectScannerTab('barcode', { autoStart: false }),
    },
    '▣ Código de Barras / Vial'
  );
  const tabRxVision = h(
    'button',
    {
      id: 'scanner-tab-rxvision',
      className: `chip ${activeTab === 'rxvision' ? 'active' : ''}`,
      onClick: () => selectScannerTab('rxvision'),
    },
    '👁 Rx Vision (Orden)'
  );

  function selectScannerTab(nextTab, tabOpts = {}) {
    stopActiveCamera();
    activeTab = nextTab;
    tabBarcode.classList.toggle('active', nextTab === 'barcode');
    tabRxVision.classList.toggle('active', nextTab === 'rxvision');
    bodySlot.replaceChildren(
      nextTab === 'rxvision' ? renderRxVisionPanel(ctx) : buildBarcodeScannerPanel(ctx, tabOpts)
    );
  }

  outer.append(
    h('div', { className: 'chip-group', style: 'margin-bottom:14px' }, tabBarcode, tabRxVision),
    bodySlot
  );

  selectScannerTab(activeTab, opts);
  return outer;
}

function buildBarcodeScannerPanel(ctx, opts = {}) {
  const wrap = h('div', {});
  const settings = getSettings();

  const statusEl = h('p', { id: 'scanner-status', className: 'text-secondary', role: 'status', 'aria-live': 'polite' }, 'Listo para escanear códigos GS1 DataMatrix, GS1-128, Code 128/39, UPC/EAN o QR.');
  const errorBox = h('div', { id: 'scanner-error', className: 'alert-box alert-danger', hidden: true });
  const breakdownSlot = h('div', { id: 'gs1-breakdown-slot' });

  const videoEl = h('video', {
    id: 'scanner-video',
    className: 'viewfinder-video',
    playsinline: true,
    muted: true,
    onClick: () => {
      activeScanner?.triggerRefocus();
      showToast('Reenfocando cámara…');
    },
  });

  const viewfinder = h(
    'div',
    { id: 'scanner-viewfinder', className: 'viewfinder-wrap', hidden: true },
    videoEl,
    h('div', { className: 'viewfinder-reticle' }, h('div', { className: 'reticle-box' }, h('div', { className: 'reticle-line' })))
  );

  // Camera Hardware Controls (Torch, Zoom, Refocus, Stop)
  let torchState = false;
  const torchBtn = h(
    'button',
    {
      id: 'btn-torch',
      className: 'btn btn-secondary btn-sm',
      disabled: true,
      onClick: async () => {
        if (!activeScanner) return;
        const ok = await activeScanner.setTorch(!torchState);
        if (ok) {
          torchState = !torchState;
          torchBtn.textContent = torchState ? '🔦 Linterna: ON' : '🔦 Linterna: OFF';
        } else {
          showToast('Linterna no soportada por este navegador/cámara.');
        }
      },
    },
    '🔦 Linterna'
  );

  const zoomLabel = h('span', { className: 'text-muted mono', style: 'min-width:48px' }, '1.0x');
  const zoomRange = h('input', {
    id: 'scanner-zoom',
    type: 'range',
    min: '1',
    max: '4',
    step: '0.1',
    value: '1',
    disabled: true,
    style: 'flex:1;accent-color:var(--accent)',
    onInput: () => {
      zoomLabel.textContent = `${Number(zoomRange.value).toFixed(1)}x`;
      activeScanner?.setZoom(zoomRange.value);
    },
  });

  const focusBtn = h(
    'button',
    {
      className: 'btn btn-secondary btn-sm',
      onClick: () => {
        activeScanner?.triggerRefocus();
        showToast('Enfoque automático solicitado');
      },
    },
    '◎ Enfocar'
  );

  const stopBtn = h(
    'button',
    {
      id: 'btn-stop-camera',
      className: 'btn btn-danger btn-sm',
      onClick: () => {
        stopActiveCamera();
        viewfinder.hidden = true;
        camControls.hidden = true;
        statusEl.textContent = 'Cámara detenida.';
      },
    },
    '⏹ Detener'
  );

  const camControls = h(
    'div',
    { id: 'camera-controls', className: 'card card-compact', hidden: true },
    h('div', { className: 'row-flex', style: 'margin-bottom:10px' }, torchBtn, focusBtn, stopBtn),
    h(
      'div',
      { className: 'row-flex' },
      h('span', { className: 'text-muted', style: 'font-size:0.85rem' }, 'Zoom:'),
      zoomRange,
      zoomLabel
    )
  );

  // Hidden file inputs for Take Photo, Gallery Import, and OCR Photo
  const photoInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const galleryInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const ocrInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });

  // Manual / Raw Barcode Input
  const manualInput = h('input', {
    id: 'scanner-manual-input',
    className: 'input mono',
    placeholder: 'Ej. 71288-023-20 o (01)00371288023204(17)270831(10)A123',
    autocomplete: 'off',
    onKeydown: (e) => {
      if (e.key === 'Enter' && manualInput.value.trim()) {
        handleDetectedCode(manualInput.value.trim(), 'manual');
      }
    },
  });

  function showError(msg) {
    if (!msg) {
      errorBox.hidden = true;
      return;
    }
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  function handleDetectedCode(rawValue, symbologyHint = '') {
    showError('');
    manualInput.value = rawValue;
    const parsed = parseBarcode(rawValue, symbologyHint);
    const gtinMap = parsed.gtin ? gtinToNdcCandidates(parsed.gtin) : null;

    renderGs1Breakdown(breakdownSlot, parsed, gtinMap, ctx);

    // Automatically trigger lookup so daily workflow is 1-step smooth!
    statusEl.textContent = `Código detectado (${parsed.format}). Buscando medicamento…`;
    ctx.performLookup(rawValue, { symbologyHint, fromScanner: true, keepBreakdown: false });
  }

  async function startLiveCamera() {
    showError('');
    // If running inside Native Android APK with ML Kit CameraX, prefer native scanner!
    if (hasAndroidNativeScanner()) {
      statusEl.textContent = 'Abriendo escáner nativo CameraX + Google ML Kit…';
      window.__onNativeBarcodeScanned = (raw, format) => {
        handleDetectedCode(raw, format || 'mlkit');
      };
      window.AndroidBridge.launchNativeScanner();
      return;
    }

    viewfinder.hidden = false;
    camControls.hidden = false;
    activeScanner = new LiveCameraScanner(videoEl, {
      haptics: settings.hapticsEnabled,
      onStatus: (msg) => {
        statusEl.textContent = msg;
      },
      onError: (errMsg) => {
        viewfinder.hidden = true;
        camControls.hidden = true;
        showError(errMsg);
        statusEl.textContent = 'Cámara no disponible. Usa foto, galería, OCR o entrada manual.';
      },
      onDetect: (hit) => {
        viewfinder.hidden = true;
        camControls.hidden = true;
        handleDetectedCode(hit.rawValue, hit.format);
      },
    });

    const res = await activeScanner.start();
    if (res.ok) {
      const caps = res.capabilities || {};
      torchBtn.disabled = !caps.torch;
      if (caps.zoom) {
        zoomRange.disabled = false;
        zoomRange.min = String(caps.zoom.min ?? 1);
        zoomRange.max = String(Math.min(caps.zoom.max ?? 5, 6));
        zoomRange.value = String(Math.min(Math.max(1.5, caps.zoom.min ?? 1), caps.zoom.max ?? 1));
        zoomLabel.textContent = `${Number(zoomRange.value).toFixed(1)}x`;
        activeScanner.setZoom(zoomRange.value);
      } else {
        zoomRange.disabled = true;
      }
    }
  }

  async function handleImageFile(file) {
    if (!file) return;
    showError('');
    statusEl.textContent = 'Analizando imagen en alta resolución…';
    const res = await decodeImageFile(file);
    if (res.ok) {
      handleDetectedCode(res.rawValue, res.format);
    } else {
      showError(res.error);
      statusEl.textContent = 'No se detectó código de barras en la imagen.';
    }
  }

  photoInput.onchange = () => {
    const f = photoInput.files[0];
    photoInput.value = '';
    handleImageFile(f);
  };

  galleryInput.onchange = () => {
    const f = galleryInput.files[0];
    galleryInput.value = '';
    handleImageFile(f);
  };

  ocrInput.onchange = async () => {
    const f = ocrInput.files[0];
    ocrInput.value = '';
    if (!f) return;
    showError('');
    const res = await runOcrNdcFromImage(f, (msg) => {
      statusEl.textContent = msg;
    });
    if (res.ok && res.ndcs.length) {
      statusEl.textContent = `OCR encontró ${res.ndcs.length} NDC candidato(s): ${res.ndcs.join(', ')}`;
      if (res.ndcs.length === 1) {
        handleDetectedCode(res.ndcs[0], 'OCR');
      } else {
        breakdownSlot.replaceChildren(
          h(
            'div',
            { className: 'card card-compact' },
            h('span', { className: 'section-label' }, 'OCR · Confirma el NDC impreso en el vial'),
            h(
              'div',
              { className: 'chip-group' },
              ...res.ndcs.map((n) =>
                h('button', { className: 'btn btn-primary btn-sm mono', onClick: () => handleDetectedCode(n, 'OCR') }, n)
              )
            )
          )
        );
      }
    } else {
      showError(res.error || 'No se detectó texto NDC claro.');
      statusEl.textContent = 'OCR finalizado sin coincidencia NDC.';
    }
  };

  // Diagnostics Modal
  async function openDiagnosticsModal() {
    const diag = await getScannerDiagnostics();
    const body = h(
      'div',
      {},
      h(
        'div',
        { className: 'kv-grid', style: 'margin-bottom:14px' },
        diagItem('Motor activo', diag.engineUsed),
        diagItem('Puente Android ML Kit', diag.hasAndroidNativeBridge ? 'Disponible (APK Nativo)' : 'No (Modo Navegador PWA)'),
        diagItem('Contexto Seguro (HTTPS)', diag.secureContext ? 'Sí ✓' : 'No ⚠ (bloquea cámara)'),
        diagItem('Permiso de Cámara', diag.cameraPermissionState),
        diagItem('BarcodeDetector API', diag.barcodeDetectorAvailable ? 'Soportado ✓' : 'Usa ZXing JS'),
        diagItem('Estado de Red', diag.online ? 'En línea' : 'Sin conexión (Offline)'),
        diagItem('Última Simbología', diag.lastSymbology || 'Ninguna'),
        diagItem('Linterna / Zoom', diag.cameraCapabilities ? `Linterna: ${diag.cameraCapabilities.torch ? 'Sí' : 'No'} · Zoom: ${diag.cameraCapabilities.zoom ? `${diag.cameraCapabilities.zoom.min}-${diag.cameraCapabilities.zoom.max}x` : 'No'}` : 'Iniciar cámara para detectar')
      ),
      h('span', { className: 'section-label' }, 'Formatos BarcodeDetector Soportados'),
      h('p', { className: 'text-muted mono', style: 'font-size:0.8rem' }, diag.barcodeDetectorFormats.join(', ') || 'Ninguno nativo (ZXing activo)'),
      h('span', { className: 'section-label' }, 'Última Lectura Cruda (con caracteres de control ASCII/FNC1)'),
      h('div', { className: 'instruction-box', style: 'font-size:0.82rem;margin-bottom:12px' }, diag.lastRawHex || 'Sin lecturas en esta sesión'),
      diag.lastError ? h('div', { className: 'alert-box alert-danger' }, `Último error: ${diag.lastError}`) : null
    );

    openModal({
      title: 'Diagnóstico del Escáner',
      subtitle: 'Verificación técnica de cámara, GS1, FNC1 y motores de decodificación',
      body,
      actions: [
        h(
          'button',
          {
            className: 'btn btn-secondary btn-sm',
            onClick: () => copyToClipboard(JSON.stringify(diag, null, 2), 'Diagnóstico copiado'),
          },
          'Copiar Diagnóstico JSON'
        ),
      ],
    });
  }

  // Primary Action Buttons
  const nativeOcrBtn = hasAndroidNativeScanner()
    ? h(
        'button',
        {
          className: 'btn btn-secondary btn-sm',
          onClick: () => {
            window.__onNativeOcrScanned = (ndc) => handleDetectedCode(ndc, 'MLKit-OCR');
            window.AndroidBridge.launchNativeOcr?.();
          },
        },
        '🔤 OCR ML Kit'
      )
    : h('button', { className: 'btn btn-secondary btn-sm', onClick: () => ocrInput.click() }, '🔤 OCR NDC Impreso');

  wrap.append(
    h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('div', {}, h('span', { className: 'section-label' }, 'Escáner Farmacéutico GS1'), h('h1', {}, 'Escanear Vial')),
        h('button', { id: 'btn-scanner-diag', className: 'btn btn-ghost btn-sm', onClick: openDiagnosticsModal }, '⚙ Diagnóstico')
      ),
      viewfinder,
      camControls,
      errorBox,
      statusEl,
      h(
        'div',
        { className: 'grid-2', style: 'margin-bottom:12px' },
        h('button', { id: 'btn-start-live-scan', className: 'btn btn-primary btn-block', onClick: startLiveCamera }, hasAndroidNativeScanner() ? '📷 Abrir Escáner Nativo ML Kit' : '📷 Iniciar Cámara en Vivo'),
        h('button', { id: 'btn-take-photo', className: 'btn btn-secondary btn-block', onClick: () => photoInput.click() }, '📸 Tomar Fotografía')
      ),
      h(
        'div',
        { className: 'row-flex' },
        h('button', { id: 'btn-gallery-import', className: 'btn btn-secondary btn-sm', onClick: () => galleryInput.click() }, '🖼 Importar Galería'),
        nativeOcrBtn
      ),
      photoInput,
      galleryInput,
      ocrInput
    ),
    h(
      'section',
      { className: 'card card-compact' },
      h('span', { className: 'section-label' }, 'Entrada Manual de NDC o Cadena GS1'),
      h('div', { className: 'field', style: 'margin-bottom:10px' }, manualInput),
      h(
        'div',
        { className: 'row-flex' },
        h(
          'button',
          {
            id: 'btn-manual-lookup',
            className: 'btn btn-primary btn-sm',
            onClick: () => {
              if (manualInput.value.trim()) handleDetectedCode(manualInput.value.trim(), 'manual');
            },
          },
          'Interpretar y Buscar'
        ),
        h(
          'button',
          {
            className: 'btn btn-ghost btn-sm',
            onClick: () => {
              const sample = ']d201003712880232041727083110VANC26A\x1d21SN004921';
              handleDetectedCode(sample, 'data_matrix');
            },
          },
          'Probar GS1 DataMatrix (Vancomycin)'
        )
      )
    ),
    breakdownSlot
  );

  if (opts.autoStart && !hasAndroidNativeScanner()) {
    setTimeout(() => startLiveCamera(), 120);
  }

  return wrap;
}

function diagItem(label, value) {
  return h('div', { className: 'kv-item' }, h('span', { className: 'kv-label' }, label), h('span', { className: 'kv-value', style: 'font-size:0.86rem' }, String(value)));
}

/**
 * Renders complete GS1 parsed fields (GTIN, Expiry + Alert, Lot, Serial, Mfg Date) & Copy Raw Code button.
 */
export function renderGs1Breakdown(container, parsed, gtinMap, ctx) {
  container.replaceChildren();
  if (!parsed || !parsed.raw) return;

  const items = [
    h('div', { className: 'kv-item' }, h('span', { className: 'kv-label' }, 'Simbología / Formato'), h('span', { className: 'kv-value' }, parsed.format)),
  ];

  if (parsed.gtin) {
    items.push(
      h(
        'div',
        { className: 'kv-item' },
        h('span', { className: 'kv-label' }, 'AI (01) GTIN-14'),
        h('span', { className: 'kv-value mono' }, `${parsed.gtin} ${parsed.gtinValid ? '✓' : '✕'}`)
      )
    );
  }
  if (parsed.expiry) {
    items.push(
      h(
        'div',
        { className: 'kv-item' },
        h('span', { className: 'kv-label' }, 'AI (17) Expiración'),
        h('span', { className: 'kv-value mono' }, parsed.expiry.iso + (parsed.expiry.isEndOfMonth ? ' (fin de mes)' : ''))
      )
    );
  }
  if (parsed.lot) {
    items.push(h('div', { className: 'kv-item' }, h('span', { className: 'kv-label' }, 'AI (10) Lote'), h('span', { className: 'kv-value mono' }, parsed.lot)));
  }
  if (parsed.serial) {
    items.push(h('div', { className: 'kv-item' }, h('span', { className: 'kv-label' }, 'AI (21) Serie'), h('span', { className: 'kv-value mono' }, parsed.serial)));
  }
  if (parsed.productionDate) {
    items.push(h('div', { className: 'kv-item' }, h('span', { className: 'kv-label' }, 'AI (11) Fabricación'), h('span', { className: 'kv-value mono' }, parsed.productionDate.iso)));
  }
  if (gtinMap?.packagingLevelLabel) {
    items.push(h('div', { className: 'kv-item' }, h('span', { className: 'kv-label' }, 'Nivel de Empaque'), h('span', { className: 'kv-value' }, gtinMap.packagingLevelLabel)));
  }

  const expBanner =
    parsed.expiryStatus && parsed.expiryStatus.status !== 'UNKNOWN'
      ? h(
          'div',
          {
            className: `alert-box ${
              parsed.expiryStatus.severity === 'danger'
                ? 'alert-danger'
                : parsed.expiryStatus.severity === 'warning'
                  ? 'alert-warning'
                  : 'alert-ok'
            }`,
          },
          `Expiración del vial (${parsed.expiry.iso}): ${parsed.expiryStatus.labelEs}`
        )
      : null;

  container.append(
    h(
      'section',
      { className: 'card card-compact' },
      h(
        'div',
        { className: 'card-header' },
        h('div', {}, h('span', { className: 'section-label' }, 'Interpretación GS1 Local (Sin Envío de Lote/Serie)'), h('h3', {}, 'Datos Decodificados del Código')),
        h(
          'button',
          {
            className: 'btn btn-secondary btn-sm',
            onClick: () => copyToClipboard(parsed.raw, 'Código original copiado'),
          },
          '📋 Copiar Código'
        )
      ),
      expBanner,
      h('div', { className: 'kv-grid', style: 'margin-bottom:10px' }, ...items),
      ...(parsed.warnings || []).map((w) => h('div', { className: 'alert-box alert-warning' }, w)),
      gtinMap?.note ? h('p', { className: 'text-muted', style: 'margin:6px 0 0' }, gtinMap.note) : null
    )
  );
}
