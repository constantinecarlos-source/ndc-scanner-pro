# Guía de Instalación y Publicación — NDC Scanner Pro · IV Pharmacy

## Opción 1 (Recomendada en Samsung Galaxy S25 Ultra): Instalar APK Nativa Android

La APK nativa incluye **CameraX + Google ML Kit Barcode Scanning + Google ML Kit OCR** para lectura superior de GS1 DataMatrix pequeños en viales curvos, linterna y zoom nativos, funcionamiento offline completo y puente directo a DailyMed sin restricciones CORS.

1. Descarga o transfiere el archivo firmado:
   `dist/NDC-Scanner-Pro-IV-Pharmacy-v2.0.0.apk`
   a tu Samsung Galaxy S25 Ultra.
2. Abre **Mis Archivos (My Files)** y toca el archivo `.apk`.
3. Si Android solicita permiso para instalar apps de esta fuente, toca **Ajustes → Permitir desde esta fuente** y confirma **Instalar**.
4. Al abrir la app por primera vez y tocar **Escanear Vial**, concede el permiso de **Cámara**.

---

## Opción 2: Instalar como PWA en Chrome o Brave (Android HTTPS)

1. Abre la URL HTTPS publicada en **Google Chrome** o **Brave**:
   `https://constantinecarlos-source.github.io/ndc-scanner/`
2. Toca el botón **Instalar App** en la barra superior (o el menú `⋮` → **Añadir a pantalla de inicio / Instalar aplicación**).
3. La aplicación quedará instalada en modo pantalla completa (`standalone`), con accesos directos manteniendo pulsado el ícono (**Escanear Vial**, **Calculadora IV**, **Modo Compounding**) y acceso offline a las 30 fichas verificadas.

### Permisos de Cámara en Chrome / Brave
Si denegaste el permiso de cámara accidentalmente:
- Toca el ícono de candado/ajustes junto a la barra de dirección → **Permisos** → **Cámara** → **Permitir** → recarga la página.

---

## Publicación en GitHub y GitHub Pages

Por seguridad, la versión anterior **V1.3** se conservó intacta en la rama `main` (etiquetada como `v1.3-legacy`) y en `legacy/v1.3/`. Todo el desarrollo v2.0.0 se encuentra en la rama `feat/ndc-scanner-pro-v2`.

Para publicar en `https://github.com/constantinecarlos-source/ndc-scanner`:

```bash
# 1. Subir la rama de desarrollo y la etiqueta de respaldo V1.3
git push origin v1.3-legacy
git push -u origin feat/ndc-scanner-pro-v2

# 2. (Cuando estés listo para actualizar GitHub Pages)
# Abre un Pull Request en GitHub de feat/ndc-scanner-pro-v2 -> main,
# o fusiona localmente:
git checkout main
git merge feat/ndc-scanner-pro-v2
git push origin main
```

GitHub Pages publicará automáticamente la nueva PWA en HTTPS en:
`https://constantinecarlos-source.github.io/ndc-scanner/`

## Recompilación Local de la APK (Desarrolladores)

```bash
# 1. Sincronizar activos web al proyecto Android
cp -r index.html manifest.json sw.js icon192.png icon512.png icons css src android/app/src/main/assets/www/

# 2. Compilar APK release
gradle -p android assembleRelease --no-daemon

# 3. Ejecutar pruebas automatizadas
node --test tests/run-tests.mjs
python3 tests/e2e_playwright.py
```
