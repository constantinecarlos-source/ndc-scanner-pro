# NDC Scanner Pro — IV Pharmacy (v2.0.0)

Aplicación profesional sin anuncios ni suscripciones para técnicos de farmacia y farmacéuticos en farmacias de infusión, home infusion y preparación de medicamentos estériles, optimizada para **Samsung Galaxy S25 Ultra** (Android APK nativo + PWA HTTPS para Chrome y Brave).

> **Flujo cotidiano**: **Escanear vial → Identificar medicamento → Confirmar presentación → Consultar preparación → Calcular dosis → Copiar instrucciones CPR+ / CareTend.**

## Características Principales

- **Escáner Farmacéutico GS1 Completo**: GS1 DataMatrix, ECC200, GS1-128, Code 128/39, UPC-A/E, EAN-13/8, GTIN-12/13/14 y GS1 QR. Interpreta AI `(01)` GTIN, `(17)` Expiración con alertas automáticas, `(10)` Lote, `(21)` Serie y `(11)` Fabricación, FNC1/ASCII 29, linterna, zoom, foto, galería, OCR de NDC impreso y pantalla de Diagnóstico.
- **Fuentes Oficiales Verificables**: openFDA Drug Label & NDC Directory + NIH/NLM RxNav + DailyMed SPL + biblioteca offline de 30 presentaciones verificadas (los 27 medicamentos prioritarios de home infusion).
- **Piggyback Habitual (25–1,000 mL)**: distingue claramente entre etiqueta oficial, rango de concentración permitido, práctica habitual referenciada, protocolo interno aprobado por fabricante y volumen personalizado; diferencia volumen nominal vs volumen final real (overfill + volumen del fármaco).
- **Calculadora Inteligente IV + Doble Verificación**: conversiones seguras (`mg`/`g`/`mcg`/`units`/`mL`) con guardrails contra errores de factor 10/100/1,000, cumplimiento de velocidad máxima (ej. Vancomycin 1 g → ≥ 100 min a ≤ 10 mg/min) y reglas de viales de dosis única (SDV).
- **Modo Compounding + USP `<797>` (2023) / USP `<800>` (NIOSH 2024)** y **Generador CPR+ / CareTend** (ES/EN, ≤ 5 líneas y detallado).
- **Cero PHI**: todo el escaneo y almacenamiento ocurre localmente en el dispositivo.

## Documentación

- [Instalación (Android APK y PWA HTTPS)](docs/INSTALLATION.md)
- [Arquitectura Técnica](docs/ARCHITECTURE.md)
- [Fuentes Farmacológicas Verificadas](docs/SOURCES.md)
- [Reporte de Pruebas](docs/TEST_REPORT.md)
- [Funciones Verificadas y Limitaciones](docs/LIMITATIONS.md)
- [Registro de Cambios](CHANGELOG.md)
