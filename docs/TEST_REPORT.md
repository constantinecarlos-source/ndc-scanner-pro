# Reporte de Pruebas Automatizadas y Verificación — NDC Scanner Pro (v2.0.0)

**Fecha de ejecución**: 2026-11-27  
**Entorno**: Ubuntu 24.04 · Node.js 22 · Chromium Playwright (viewport Galaxy S25 Ultra `412×915`) · OpenJDK 21 / Gradle 8.8 / Android SDK 35

---

## 1. Suite Automatizada Unitaria e Integración (`node --test tests/run-tests.mjs`)

**Resultado**: **18 / 18 pruebas aprobadas (0 fallos)**

| # | Escenario Obligatorio (Sección 18) | Resultado |
|---|---|---|
| 1 | GS1 DataMatrix (`]d2`) con separadores FNC1 / ASCII 29 (`\x1d`) y AIs `01`, `17`, `10`, `21`, `11` | PASS |
| 2 | GS1-128 (`]C1`) empaque agrupado (indicador `2`), fecha fin de mes `DD=00` (año bisiesto `280200` → `2028-02-29`) y formato con paréntesis | PASS |
| 3 | UPC-A, expansión estándar UPC-E → UPC-A/GTIN-14, EAN-13 (rechazo seguro de prefijo no-FDA), EAN-8, Code 128 NDC directo y GS1 Digital Link QR | PASS |
| 4 | Rechazo estricto de GTIN con dígito verificador Mod-10 inválido | PASS |
| 5 | Alertas de expiración: expirado (rojo), ≤30 días crítico (rojo), ≤90 días precaución (amarillo), vigente (verde) | PASS |
| 6 | NDC con ceros iniciales (`0409-7332-01` ↔ `00409733201`) y formatos 10d (`4-4-2`, `5-3-2`, `5-4-1`) ↔ 11d HIPAA (`5-4-2`) | PASS |
| 7 | Formato regulatorio futuro FDA de 12 dígitos (`6-4-2`) y detección de reempaquetadores | PASS |
| 8 | **Guardrails de conversión de unidades (errores de factor 10, 100 y 1,000)** (`mcg`/`mg`/`g`, bloqueo dimensional `mg`→`units`/`mL`, alertas de volumen extremo) | PASS |
| 9 | **Vancomycin 1 g IV**: velocidad máxima `10 mg/min` → mínimo `100 min` (alerta roja si se intenta `60 min`), volumen nominal (`250 mL`) vs volumen final real (`290 mL` con overfill + fármaco), velocidad real `174 mL/h` | PASS |
| 10 | Rechazo de cálculo automático cuando faltan datos críticos | PASS |
| 11 | Reglas de Vial de Dosis Única (SDV): múltiples dosis no reutilizan sobrantes automáticamente (1,250 mg × 4 dosis = 8 viales de 1 g + alerta SDV) | PASS |
| 12 | Biblioteca Piggyback (9 volúmenes: 25–1,000 mL) y aislamiento estricto de protocolos internos por fabricante (protocolo Meitheal NO se aplica a Hospira) | PASS |
| 13 | Hoja de Compounding multi-dosis (Ganciclovir 14 dosis + checklist USP `<800>`), USP `<797>` BUD (2023), NIOSH 2024, CPR+ ≤ 5 líneas (ES/EN) y Compatibilidad (`Ceftriaxone+LR` INCOMPATIBLE, `Ertapenem+D5W` INCOMPATIBLE, Y-site faltante → `UNCONFIRMED`) | PASS |
| 14 | Extracción OCR de NDC impreso (manejo de errores `O/0`, `I/l/1`) y mensaje accionable ante permiso de cámara denegado (`NotAllowedError`) | PASS |
| 15 | Cobertura de biblioteca local (30 presentaciones / 27 medicamentos prioritarios + grupos multi-fabricante) | PASS |
| 16 | Simulación de NDC ambiguo (desambiguación obligatoria), caída de API (HTTP 503), respaldo offline y búsqueda sin resultados (404) | PASS |
| 17 | Validación íntegra de `manifest.json` y existencia en disco de todos los archivos precacheados en `sw.js` | PASS |
| 18 | **Prueba de integración en vivo** contra `api.fda.gov` y `rxnav.nlm.nih.gov` (NDC HIPAA 11d `00409733201` → Ceftriaxone Hospira; medicamento fuera de biblioteca `Linezolid` → SPL oficial + enlace DailyMed) | PASS |

---

## 2. Pruebas E2E en Navegador Chromium Real (`python3 tests/e2e_playwright.py`)

**Viewport**: Samsung Galaxy S25 Ultra (`412×915`, `deviceScaleFactor: 3`, táctil móvil)  
**Resultado**: **9 / 9 flujos aprobados · 0 errores de consola · 0 excepciones JS**

1. Carga inicial de Inicio y accesos rápidos One UI.
2. Cambio dinámico Modo Oscuro ↔ Modo Claro.
3. Vista Escáner y Modal de Diagnóstico del Escáner.
4. Decodificación de GS1 DataMatrix (Vancomycin Meitheal + Lote `VANC26A` + Expiración `2027-08-31`) → Ficha Técnica Rápida + Piggyback Habitual `250 mL NSS 0.9%`.
5. Calculadora IV desde ficha: bloqueo de alerta roja en `60 min` (exige `100 min`), cálculo correcto y generación CPR+ ≤ 5 líneas.
6. Modal de Verificación Doble Obligatoria (confirmación bloqueada hasta marcar todos los parámetros).
7. Modo Compounding (14 dosis + checklist de materiales) + Evaluador USP `<797>` ante parámetros faltantes.
8. Biblioteca y Comparador de Fabricantes (Meitheal vs Hospira).
9. Registro y activación real del Service Worker (`sw.js`).

---

## 3. Compilación, Firma y Verificación de APK Nativa Android

- **Archivo generado**: `dist/NDC-Scanner-Pro-IV-Pharmacy-v2.0.0.apk` (68 MB — incluye CameraX 1.3.4, Google ML Kit Barcode Scanning 17.3.0, Google ML Kit Text Recognition OCR 16.0.1 y activos offline completos)
- **Compilación**: `gradle -p android assembleRelease --no-daemon` → `BUILD SUCCESSFUL` (Android SDK 35, `minSdk 26`, `targetSdk 35`, Kotlin 1.9.25)
- **Alineación**: `zipalign -f -p 4` → OK
- **Firma y Verificación (`apksigner verify --verbose`)**:
  - `Verifies`
  - `Verified using v2 scheme (APK Signature Scheme v2): true`
  - `Verified using v3 scheme (APK Signature Scheme v3): true`
  - `Number of signers: 1`
