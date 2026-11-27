# Registro de Cambios (CHANGELOG)

## [2.0.0] — 2026-11-27 · NDC Scanner Pro — IV Pharmacy

### Añadido
- **Aplicación Android Nativa (APK firmada)** con CameraX + Google ML Kit Barcode Scanning + Google ML Kit OCR + puente HTTP nativo a DailyMed REST API v2 + `WebViewAssetLoader` offline.
- **Arquitectura modular** separando `core/`, `data/`, `scanner/`, `ui/`, `css/`, `tests/` y `android/`.
- **Motor GS1 completo (`gs1-parser.js`)**: GS1 DataMatrix (`]d2`), ECC200, GS1-128 (`]C1`), Code 128, Code 39, UPC-A, expansión UPC-E, EAN-13, EAN-8, GTIN-12/13/14, GS1 Digital Link QR, separadores FNC1 / ASCII 29, AI `01`/`17`/`10`/`21`/`11`, fin de mes `DD=00` y alertas automáticas de expiración.
- **Normalizador NDC (`ndc-normalizer.js`)**: formatos FDA 10d (`4-4-2`, `5-3-2`, `5-4-1`), HIPAA 11d (`5-4-2`) preservando ceros iniciales, soporte regulatorio futuro 12d (`6-4-2`), desambiguación obligatoria y detección de reempaquetadores.
- **Escáner avanzado**: linterna, zoom ajustable, enfoque automático/tap-to-focus, vibración háptica, foto, galería, OCR local de NDC impreso, copia de código original y pantalla de Diagnóstico del Escáner.
- **Resolución multi-fuente oficial**: biblioteca offline verificada (30 presentaciones / 27 medicamentos home infusion con `set_id` y `effective_time` reales) + openFDA Label + NIH/NLM RxNav + openFDA NDC Directory + caché offline con alerta de desactualización (>90 días).
- **Función especial Piggyback Habitual**: biblioteca de 9 tamaños (25–1,000 mL), sobrellenado comercial (overfill), volumen nominal vs volumen final real, distinción visual en 5 niveles de evidencia y gestor de protocolos internos aprobados por fabricante.
- **Calculadora Inteligente IV**: unidades `mg`/`g`/`mcg`/`units`/`mL`, prevención de errores de factor 10/100/1,000, velocidad máxima obligatoria (ej. Vancomycin ≤ 10 mg/min → ≥ 100 min para 1 g), reglas SDV y Modal de Verificación Doble.
- **Modo Compounding + USP `<797>` (2023) + USP `<800>` / NIOSH 2024**.
- **Generador CPR+ y CareTend** (ES/EN, formato corto ≤ 5 líneas y detallado, abreviaturas configurables).
- **Comparador de Fabricantes**, **Verificador de Compatibilidad** (Diluyente / Y-Site / Mezcla) y **Reportar Errores** sin PHI.
- **Diseño Samsung One UI** en modo oscuro y claro con navegación inferior de una mano.
- **Suite de pruebas automatizadas**: 18 grupos de pruebas Node.js + 9 pruebas E2E en Chromium real.

### Preservado
- Versión anterior **V1.3** preservada íntegramente en la rama `main`, etiqueta `v1.3-legacy` y carpeta `legacy/v1.3/`.

---

## [1.3] — Versión previa en repositorio
- Soporte inicial de códigos GS1 de empaque agrupado y referencia verificada de Vancomycin 1 g Meitheal.
