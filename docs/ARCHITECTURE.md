# Arquitectura Técnica — NDC Scanner Pro · IV Pharmacy (v2.0.0)

Este documento describe la arquitectura modular del proyecto para facilitar su mantenimiento y evolución por otros desarrolladores o inteligencias artificiales.

## 1. Principios de Diseño

1. **Separación estricta de responsabilidades**: el escáner, el parser GS1, el normalizador NDC, las consultas oficiales, las calculadoras clínicas, los protocolos internos y la interfaz viven en módulos ES independientes sin acoplamiento circular.
2. **Privacidad por diseño (Cero PHI)**: ningún módulo almacena ni transmite información identificable de pacientes. Los códigos de barras (incluidos lotes `AI 10` y números de serie `AI 21`) se decodifican 100 % en el dispositivo y jamás se envían a servidores externos.
3. **Exactitud farmacológica auditable**: cada ficha técnica local está anclada a un `set_id` real del SPL de la FDA/DailyMed y a su fecha `effective_time`. Cuando un dato no está confirmado, el sistema muestra explícitamente: `Dato no confirmado. Consultar etiqueta oficial o farmacéutico.`
4. **Doble canal de entrega (PWA + Android APK nativo)**:
   - **PWA (GitHub Pages HTTPS)**: funciona en Chrome y Brave en Android (Samsung Galaxy S25 Ultra), instalable con `manifest.json` y `sw.js` offline.
   - **Android APK (`android/`)**: aplicación Kotlin nativa con **CameraX + Google ML Kit Barcode Scanning + Google ML Kit OCR** y `WebViewAssetLoader`, cargando el mismo núcleo verificado offline más un puente HTTP nativo a DailyMed REST API v2 (sin restricciones CORS).

## 2. Estructura de Directorios

```text
ndc-scanner/
├── index.html                  # Shell semántico HTML5 (One UI dark/light)
├── manifest.json               # Web App Manifest (standalone, shortcuts, maskable icons)
├── sw.js                       # Service Worker v2.0.0 (precache completo + actualización controlada)
├── css/
│   ├── tokens.css              # Design tokens One UI (navy, teal, white, slate; alertas red/amber)
│   ├── components.css          # Tarjetas, badges de procedencia, modales, tablas, checklist
│   └── layouts.css             # Layout móvil de una mano (S25 Ultra) y tablet
├── src/
│   ├── app.js                  # Enrutador, estado global, tema, instalación PWA y ciclo SW
│   ├── core/
│   │   ├── gs1-parser.js       # Parser GS1 (DataMatrix, GS1-128, Code 128/39, UPC-A/E, EAN-13/8, QR)
│   │   ├── ndc-normalizer.js   # NDC 10d (4-4-2/5-3-2/5-4-1), 11d HIPAA, 12d futuro, GTIN->NDC, ambigüedad
│   │   ├── piggyback.js        # Biblioteca 25–1000 mL, overfill, 5 niveles de evidencia, protocolos
│   │   ├── iv-calculator.js    # Calculadora IV con validación dimensional y velocidad máxima
│   │   ├── compounding.js      # Hojas de lote multi-dosis + checklist de materiales + reglas SDV
│   │   ├── usp-bud.js          # Marco USP <797> (2023) y tabla NIOSH 2024 / USP <800>
│   │   ├── cpr-generator.js    # Generador CPR+ y CareTend (ES/EN, corto <=5 líneas y detallado)
│   │   └── compatibility.js    # Verificador Diluyente / Y-Site / Mezcla (nunca deduce por ausencia)
│   ├── data/
│   │   ├── drug-library.js     # 30 presentaciones verificadas offline (27 medicamentos prioritarios)
│   │   ├── label-extractor.js  # Extractor verbatim de SPLs de openFDA y Directorio NDC
│   │   ├── api-client.js       # Resolución multi-fuente (Local -> openFDA -> NIH RxNav -> DailyMed)
│   │   └── storage.js          # Persistencia local cero-PHI (favoritos, historial, caché offline)
│   ├── scanner/
│   │   └── camera-scanner.js   # Cámara en vivo, linterna, zoom, foto, galería, OCR, diagnóstico
│   └── ui/                     # Vistas desacopladas (DOM seguro vía textContent)
├── android/                    # Proyecto Android Gradle/Kotlin (CameraX + Google ML Kit)
├── dist/                       # APK compilada y firmada lista para instalar
├── tests/
│   ├── run-tests.mjs           # Suite automatizada Node.js (18 grupos de pruebas)
│   └── e2e_playwright.py       # Pruebas E2E reales en Chromium (viewport Galaxy S25 Ultra)
├── legacy/v1.3/                # Copia preservada de la versión anterior V1.3
└── docs/                       # Documentación técnica, instalación, fuentes y limitaciones
```

## 3. Flujo de Resolución de Códigos de Barras

```text
Cámara (ML Kit / BarcodeDetector / ZXing) o Foto / OCR / Manual
   │
   ▼
[core/gs1-parser.js]
  • Elimina/registra prefijos ISO 15424 (]d2, ]C1, ]Q3, ]E0)
  • Procesa FNC1 / ASCII 29 (\x1d), paréntesis y GS1 Digital Link
  • Extrae AI (01) GTIN, (17) Expiración (incl. DD=00), (10) Lote, (21) Serie, (11) Fab.
  • Valida dígito verificador Mod-10 y expande UPC-E -> UPC-A
   │
   ▼
[core/ndc-normalizer.js]
  • Valida prefijo farmacéutico FDA "03" en GTIN-14
  • Distingue unidad individual (indicador 0) vs caja/cartón (indicadores 1-8)
  • Convierte NDC 10d <-> 11d HIPAA preservando ceros iniciales
  • Detecta formatos futuros de 12 dígitos (6-4-2) y reempaquetadores
   │
   ▼
[data/api-client.js] (solo envía NDC/nombre; NUNCA lote ni serie)
  1. Biblioteca verificada local offline (30 presentaciones)
  2. openFDA Drug Label API (CORS abierto)
  3. NIH/NLM RxNav NDC Properties API (CORS abierto -> resuelve 11d/10d a SPL set_id)
  4. openFDA NDC Directory API
  5. Puente nativo Android DailyMed REST API v2 (en APK)
  6. Caché local offline con advertencia de antigüedad (>90 días)
   │
   ▼
Si >1 NDC distinto coincide en un código ambiguo → Pantalla de Desambiguación Obligatoria.
```
