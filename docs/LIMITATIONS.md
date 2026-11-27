# Funciones Verificadas y Limitaciones Pendientes — NDC Scanner Pro (v2.0.0)

## Funciones Probadas y Verificadas

- **Parser GS1 y Multi-Simbología**: probado con pruebas unitarias reales para GS1 DataMatrix (`]d2`), GS1-128 (`]C1`), Code 128, UPC-A, UPC-E (expansión estándar), EAN-13, EAN-8, GS1 Digital Link QR, FNC1 / ASCII 29 (`\x1d`), paréntesis, AI `01`/`17`/`10`/`21`/`11`, fin de mes `DD=00`, validación Mod-10 y rechazo de GTINs no farmacéuticos.
- **Normalización NDC**: probado con ceros iniciales (`0409-7332-01` ↔ `00409733201`), 10 dígitos (`4-4-2`, `5-3-2`, `5-4-1`), 11 dígitos HIPAA, formato futuro 12 dígitos (`6-4-2`), detección de ambigüedad con pantalla de confirmación obligatoria y detección de reempaquetadores.
- **Resolución Oficial Multi-Fuente**: probada en vivo contra `api.fda.gov` (Label + NDC Directory) y `rxnav.nlm.nih.gov` (NIH/NLM RxNav), más pruebas simuladas de caída de API (HTTP 503), sin resultados (404) y modo offline.
- **Calculadora IV y Seguridad Dimensional**: probadas conversiones `mcg`/`mg`/`g`/`units`/`mL`, detección de errores de factor 10, 100 y 1,000, velocidad máxima documentada (ej. Vancomycin 1 g ≤ 10 mg/min → alerta roja si se intenta 60 min; mínimo 100 min), volumen nominal vs volumen final real (overfill + fármaco añadido), restricción de no reutilización de sobrantes en SDV y Modal de Verificación Doble.
- **Piggyback Habitual y Protocolos Internos**: biblioteca completa de 9 volúmenes (25–1,000 mL), distinción visual de 5 niveles de evidencia, y vinculación estricta por fabricante con fecha de revisión y aprobación farmacéutica.
- **Modo Compounding y USP `<797>` / `<800>`**: generación de hoja por lote + checklist interactivo de materiales + evaluador USP `<797>` (2023) + detección NIOSH 2024 (`Ganciclovir` Tabla 2).
- **Generador CPR+ / CareTend**: verificado en español e inglés, formato corto (≤ 5 líneas) y detallado, abreviaturas configurables y copiado directo.
- **PWA + Chromium E2E**: 9 pruebas E2E ejecutadas en Chromium real sobre viewport Samsung Galaxy S25 Ultra (`412×915`), con 0 errores de consola y Service Worker activo.

## Limitaciones Conocidas y Puntos Pendientes

1. **Publicación remota en GitHub**: en el entorno de construcción no estuvo conectada una sesión autenticada de GitHub (`git push` requiere credenciales personales del propietario del repositorio). La rama `feat/ndc-scanner-pro-v2` y el respaldo `v1.3-legacy` quedaron listos localmente para push en un solo comando (ver `docs/INSTALLATION.md`).
2. **CORS de DailyMed REST API v2 en navegador puro (PWA)**: `dailymed.nlm.nih.gov/dailymed/services/v2/` no envía cabeceras `Access-Control-Allow-Origin` para peticiones directas desde el navegador. La PWA usa openFDA + NIH RxNav (ambos con CORS `*`) + enlaces directos a DailyMed; la **APK nativa Android** supera esta limitación mediante `AndroidBridge.fetchDailyMedByNdc`.
3. **Compatibilidad Y-Site y estabilidad extendida licenciada (ASHP / Trissel's)**: las bases de datos propietarias como *ASHP Injectable Drug Information* requieren licencia institucional y no pueden redistribuirse públicamente. Cuando un par fármaco-solución o Y-site no figura en el SPL oficial, la app muestra explícitamente `Dato no confirmado`.
4. **Pruebas ópticas físicas en viales curvos**: la compilación, firma criptográfica y verificación de la APK (`apksigner verify`) y los flujos E2E en viewport S25 Ultra fueron ejecutados y verificados; se recomienda validar el escaneo físico en vivo de DataMatrix grabados en vidrio curvo/reflectante directamente sobre la cámara real del Samsung Galaxy S25 Ultra (donde la APK nativa con ML Kit + zoom 1.3x + linterna ofrece el mejor rendimiento).
5. **Firma de APK para distribución**: la APK entregada está firmada con un certificado release autofirmado generado localmente (válido para instalación directa en Android). Para futura publicación en Google Play Store se debe firmar con la llave privada institucional de Play App Signing.
