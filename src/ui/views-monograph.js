/**
 * @module ui/views-monograph
 * Quick Reference Sheet (Ficha Técnica Rápida) — Primary screen after scanning or selecting a vial.
 *
 * Prioritizes operational IV compounding facts in scannable cards with large values:
 *  1. Identificación
 *  2. Reconstitución
 *  3. Dilución & Piggyback Habitual (5-tier provenance + 9-size selector + internal protocols)
 *  4. Administración
 *  5. Estabilidad y Almacenamiento (physicochemical vs USP <797> BUD)
 *  6. Alertas IV + Expandable Compatibility & Full Official SPL
 */

import { h, verifiedValue, provenanceBadge, copyToClipboard, openModal, showToast, formatLocalDate } from './components.js';
import { ndc10ToNdc11 } from '../core/ndc-normalizer.js';
import { lookupNioshStatus } from '../core/usp-bud.js';
import { PIGGYBACK_SIZES_ML, EVIDENCE_TIERS, matchInternalProtocols, createInternalProtocol } from '../core/piggyback.js';
import { COMPATIBILITY_MODES, STANDARD_SOLUTIONS, checkCompatibility } from '../core/compatibility.js';
import { isFavorite, toggleFavorite, getInternalProtocols, saveInternalProtocol, saveErrorReport } from '../data/storage.js';
import { DRUG_LIBRARY } from '../data/drug-library.js';
import { renderGs1Breakdown } from './views-scanner.js';

export function renderMonographView(ctx, monograph, scanContext = null) {
  const wrap = h('div', {});

  if (!monograph) {
    wrap.append(
      h('section', { className: 'card' }, h('h2', {}, 'Sin ficha seleccionada'), h('p', { className: 'text-muted' }, 'Escanea un vial o busca un medicamento desde Inicio o Biblioteca.'))
    );
    return wrap;
  }

  const primaryNdc = monograph.matchedNdc || monograph.packageNdcs?.[0] || monograph.productNdc || '';
  const ndc11Conv = primaryNdc ? ndc10ToNdc11(primaryNdc) : null;
  const niosh = lookupNioshStatus(monograph.genericName);
  const protoMatch = matchInternalProtocols(getInternalProtocols(), {
    drugName: monograph.genericName,
    manufacturer: monograph.manufacturer,
    ndc: primaryNdc,
  });

  // Back & Quick Actions Top Strip
  let favNow = isFavorite(monograph.id);
  const favBtn = h(
    'button',
    {
      id: 'btn-toggle-fav',
      className: 'btn btn-secondary btn-sm',
      onClick: () => {
        const res = toggleFavorite(monograph);
        favNow = res.favorited;
        favBtn.textContent = favNow ? '★ En Favoritos' : '☆ Favorito';
        showToast(favNow ? 'Guardado en Favoritos y caché offline' : 'Eliminado de Favoritos');
      },
    },
    favNow ? '★ En Favoritos' : '☆ Favorito'
  );

  wrap.append(
    h(
      'div',
      { className: 'row-between', style: 'margin-bottom:12px' },
      h('button', { className: 'btn btn-ghost btn-sm', onClick: () => ctx.navigate('home') }, '← Inicio'),
      h(
        'div',
        { className: 'row-flex' },
        favBtn,
        h('button', { className: 'btn btn-ghost btn-sm', onClick: () => openErrorReportModal(monograph, scanContext) }, '⚑ Reportar')
      )
    )
  );

  // 0. Critical Clinical Banners (Expiration, NIOSH Hazardous, Repackager, Offline Staleness)
  if (scanContext?.barcode?.expiryStatus && scanContext.barcode.expiryStatus.status !== 'UNKNOWN') {
    const es = scanContext.barcode.expiryStatus;
    const cls = es.severity === 'danger' ? 'alert-danger' : es.severity === 'warning' ? 'alert-warning' : 'alert-ok';
    wrap.append(
      h(
        'div',
        { className: `alert-box ${cls}` },
        h('strong', {}, `Fecha de expiración escaneada (${scanContext.barcode.expiry.iso}): `),
        es.labelEs,
        scanContext.barcode.lot ? ` · Lote: ${scanContext.barcode.lot}` : ''
      )
    );
  }

  if (niosh.status === 'HAZARDOUS') {
    wrap.append(
      h(
        'div',
        { className: 'alert-box alert-danger' },
        h('strong', {}, `☣ MEDICAMENTO PELIGROSO — ${niosh.table}: `),
        `${niosh.category}. ${niosh.usp800Requirements}`
      )
    );
  }

  if (monograph.isRepackager) {
    wrap.append(
      h(
        'div',
        { className: 'alert-box alert-warning' },
        h('strong', {}, '⚠ REEMPAQUETADOR / DISTRIBUIDOR DETECTADO: '),
        `La etiqueta corresponde a "${monograph.manufacturer}". Confirma siempre la etiqueta aplicable al NDC del vial y NO apliques automáticamente instrucciones de otro fabricante.`
      )
    );
  }

  if (monograph._offlineMeta) {
    wrap.append(
      h(
        'div',
        { className: `alert-box ${monograph._offlineMeta.isStale ? 'alert-warning' : 'alert-protocol'}` },
        `Modo sin internet · Última descarga: ${formatLocalDate(monograph._offlineMeta.cachedAt)} (${monograph._offlineMeta.ageDays} día(s)).`,
        monograph._offlineMeta.isStale ? ' ⚠ Ficha con más de 90 días sin actualizar: reconecta a internet para verificar cambios en el SPL oficial.' : ''
      )
    );
  }

  // 1. IDENTIFICACIÓN CARD (Always first on screen after critical banners!)
  wrap.append(
    h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          {},
          h('span', { className: 'section-label' }, monograph.category || 'Identificación del Producto'),
          h('h1', { style: 'margin-bottom:4px' }, monograph.genericName),
          monograph.brandName && monograph.brandName.toLowerCase() !== monograph.genericName.toLowerCase()
            ? h('p', { className: 'text-secondary', style: 'margin:0;font-weight:600' }, monograph.brandName)
            : null
        ),
        h(
          'div',
          { className: 'row-flex', style: 'justify-content:flex-end' },
          provenanceBadge(monograph.source?.verificationStatus),
          niosh.status === 'HAZARDOUS' ? provenanceBadge('HAZARDOUS') : null
        )
      ),
      monograph.exactVialStrength
        ? h(
            'div',
            { className: 'alert-box alert-ok', style: 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px' },
            h(
              'div',
              {},
              h('div', { style: 'font-size:0.74rem;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;opacity:0.9' }, `Potencia exacta de este vial (NDC ${primaryNdc})`),
              h('div', { className: 'big-metric', style: 'font-size:1.55rem;color:inherit;margin-top:2px' }, monograph.exactVialStrength)
            ),
            h('span', { className: 'badge badge-verified' }, monograph.vialType || 'Vial')
          )
        : null,
      h(
        'div',
        { className: 'kv-grid', style: 'margin-bottom:14px' },
        kv('Potencia / Concentración', monograph.strength),
        kv('Fabricante / Etiqueta', monograph.manufacturer),
        kv('NDC Empaque (10d)', primaryNdc || null, true),
        kv('NDC HIPAA (11d)', ndc11Conv?.ndc11Hyphenated || null, true),
        kv('Tipo de Vial', monograph.vialTypeLabel),
        kv('Vía de Administración', monograph.route),
        kv('Presentación', monograph.presentation),
        kv('Preservativos', monograph.preservative)
      ),
      h(
        'div',
        { className: 'row-between', style: 'border-top:1px solid var(--border-subtle);padding-top:12px' },
        h(
          'div',
          { className: 'text-muted', style: 'font-size:0.8rem' },
          `Fuente: ${monograph.source?.name || 'FDA / DailyMed'} · Revisión SPL: ${monograph.source?.revisionDate || 'No indicada'}`
        ),
        monograph.source?.url
          ? h('a', { href: monograph.source.url, target: '_blank', rel: 'noopener noreferrer', className: 'btn btn-secondary btn-sm' }, 'Etiqueta Oficial DailyMed ↗')
          : null
      ),
      // Quick Workflow Action Buttons
      h(
        'div',
        { className: 'row-flex', style: 'margin-top:14px' },
        h('button', { id: 'btn-goto-calc', className: 'btn btn-primary btn-sm', onClick: () => ctx.openCalculatorWith(monograph) }, '🧮 Calcular Dosis'),
        h('button', { id: 'btn-goto-compounding', className: 'btn btn-secondary btn-sm', onClick: () => ctx.openCompoundingWith(monograph) }, '🧪 Compounding'),
        h('button', { id: 'btn-goto-compare', className: 'btn btn-secondary btn-sm', onClick: () => ctx.openComparatorWith(monograph) }, '⇄ Comparar Fabricante')
      ),
      scanContext?.barcode?.raw
        ? (() => {
            const inner = h('div', { className: 'disclosure-body' });
            renderGs1Breakdown(inner, scanContext.barcode, scanContext.gtinInfo, ctx);
            return h(
              'details',
              { className: 'disclosure' },
              h(
                'summary',
                {},
                `Detalles GS1 escaneados${scanContext.barcode.lot ? ` · Lote ${scanContext.barcode.lot}` : ''}${scanContext.barcode.expiry ? ` · Exp ${scanContext.barcode.expiry.iso}` : ''}`
              ),
              inner
            );
          })()
        : null
    )
  );

  // Same-generic reference banner ONLY when openFDA returned DIRECTORY_ONLY (no SPL text)
  if (monograph.source?.verificationStatus === 'DIRECTORY_ONLY') {
    const firstWord = String(monograph.genericName || '').toLowerCase().split(/\s+/)[0];
    const sameGenericRefs =
      firstWord.length >= 4
        ? DRUG_LIBRARY.filter((d) => d.genericName.toLowerCase().includes(firstWord))
        : [];
    if (sameGenericRefs.length) {
      wrap.append(
        h(
          'section',
          { className: 'card card-compact', style: 'border-color:var(--warn-border)' },
          h('span', { className: 'section-label' }, 'Referencia de Otro Fabricante (Confirmar contra DailyMed)'),
          h(
            'p',
            { className: 'text-muted', style: 'font-size:0.85rem;margin-bottom:10px' },
            `openFDA no indexó el texto completo del insert para este NDC específico (${primaryNdc}). Puedes abrir el enlace oficial de DailyMed arriba o consultar como referencia orientativa otra presentación verificada del mismo genérico (NO aplicar automáticamente sin confirmar el vial):`
          ),
          h(
            'div',
            { className: 'chip-group' },
            ...sameGenericRefs.map((ref) =>
              h(
                'button',
                { className: 'btn btn-secondary btn-sm', onClick: () => ctx.openMonograph(ref, scanContext) },
                `Ver ref: ${ref.genericName} (${ref.manufacturer}) →`
              )
            )
          )
        )
      );
    }
  }

  // 2. RECONSTITUCIÓN CARD
  const recon = monograph.reconstitution || {};
  const reconTables = monograph.splTables?.reconstitution || [];
  wrap.append(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, '1 · Reconstitución'),
      h('h2', { style: 'margin-bottom:12px' }, 'Preparación Inicial del Vial'),
      h(
        'div',
        { className: 'kv-grid', style: 'margin-bottom:12px' },
        kv('Diluyente Recomendado', recon.diluent),
        kv('Cantidad Exacta de Diluyente', recon.volumeText),
        kv('Concentración Resultante', recon.resultingConcentration),
        kv('Volumen Resultante', recon.resultingVolume),
        kv('Desplazamiento del Polvo', recon.powderDisplacement)
      ),
      ...reconTables.map((tbl, idx) => renderSplTableBlock(`Tabla Oficial SPL de Reconstitución${reconTables.length > 1 ? ` #${idx + 1}` : ''}`, tbl)),
      recon.specialInstructions
        ? h('div', { className: 'alert-box alert-protocol', style: 'margin-bottom:0;margin-top:10px' }, h('strong', {}, 'Instrucciones especiales: '), recon.specialInstructions)
        : null
    )
  );

  // 3. DILUCIÓN + PIGGYBACK HABITUAL CARD
  const dil = monograph.dilution || {};
  const pb = dil.piggybackHabitual;
  const pbSection = buildPiggybackBlock(ctx, monograph, pb, protoMatch);
  const dilTables = monograph.splTables?.dilution || [];

  wrap.append(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, '2 · Dilución y Piggyback Habitual'),
      h('h2', { style: 'margin-bottom:12px' }, 'Dilución en Bolsa IV'),
      pbSection,
      h(
        'div',
        { className: 'kv-grid', style: 'margin-top:12px' },
        kv('Soluciones Compatibles', dil.compatibleSolutions?.length ? dil.compatibleSolutions.join(' · ') : null),
        kv('Concentración Final Permitida', dil.allowedFinalConcentration),
        kv('Volumen Recomendado (Etiqueta)', dil.recommendedVolume),
        kv('Volúmenes Alternativos', dil.alternativeVolumes?.length ? dil.alternativeVolumes.join(', ') : null)
      ),
      ...dilTables.map((tbl, idx) => renderSplTableBlock(`Tabla Oficial SPL de Dilución${dilTables.length > 1 ? ` #${idx + 1}` : ''}`, tbl)),
      dil.restrictions
        ? h('div', { className: 'alert-box alert-warning', style: 'margin-top:12px;margin-bottom:0' }, h('strong', {}, 'Restricciones importantes: '), dil.restrictions)
        : null
    )
  );

  // 4. ADMINISTRACIÓN CARD
  const adm = monograph.administration || {};
  wrap.append(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, '3 · Administración IV'),
      h('h2', { style: 'margin-bottom:12px' }, 'Infusión y Límites de Velocidad'),
      h(
        'div',
        { className: 'kv-grid', style: 'margin-bottom:10px' },
        kv('Vía', adm.route),
        kv('Tiempo de Infusión', adm.infusionTime),
        kv('Velocidad Máxima', adm.maxRate),
        kv('Requisitos de Filtro', adm.filterRequirement)
      ),
      adm.specialPrecautions
        ? h('p', { className: 'text-secondary', style: 'margin:8px 0 0' }, h('strong', {}, 'Precauciones: '), adm.specialPrecautions)
        : null
    )
  );

  // 5. ESTABILIDAD CARD
  const stab = monograph.stability || {};
  const stabTables = monograph.splTables?.stability || [];
  wrap.append(
    h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('div', {}, h('span', { className: 'section-label' }, '4 · Estabilidad Fisicoquímica'), h('h2', {}, 'Almacenamiento y Estabilidad')),
        h('button', { className: 'btn btn-ghost btn-sm', onClick: () => ctx.navigate('compounding', { tab: 'usp', drug: monograph }) }, 'Evaluar BUD USP <797>')
      ),
      h(
        'div',
        { className: 'alert-box alert-protocol', style: 'font-size:0.86rem' },
        'Estabilidad fisicoquímica de etiqueta ≠ BUD microbiológico USP <797>. Asigna siempre el menor entre estabilidad fisicoquímica, límite USP <797>, expiración comercial y política institucional.'
      ),
      h(
        'div',
        { className: 'kv-grid' },
        kv('Tras Reconstitución', stab.afterReconstitution),
        kv('Tras Dilución', stab.afterDilution),
        kv('Temperatura Ambiente', stab.roomTemp),
        kv('Refrigeración (2°C–8°C)', stab.refrigeration),
        kv('Congelación', stab.freezing),
        kv('Protección de la Luz', stab.lightProtection),
        kv('Tipo de Recipiente / Restricciones', stab.containerRestrictions),
        kv('Producto Sin Abrir', stab.storageUnopened)
      ),
      ...stabTables.map((tbl, idx) => renderSplTableBlock(`Tabla Oficial SPL de Estabilidad${stabTables.length > 1 ? ` #${idx + 1}` : ''}`, tbl))
    )
  );

  // 6. ALERTAS DE PREPARACIÓN IV
  wrap.append(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, '5 · Alertas Operacionales IV'),
      h('h2', { style: 'margin-bottom:12px' }, 'Advertencias Relevantes para Preparación'),
      ...(monograph.alerts?.length
        ? monograph.alerts.map((a) => h('div', { className: 'alert-box alert-warning' }, a))
        : [h('p', { className: 'text-muted' }, 'Sin alertas adicionales registradas en ficha rápida. Revisar insert oficial.')])
    )
  );

  // 7. EXPANDABLE: VERIFICADOR DE COMPATIBILIDAD
  wrap.append(buildCompatibilityDisclosure(monograph));

  // 8. EXPANDABLE: SECCIONES COMPLETAS DEL SPL (cuando procede de openFDA en vivo)
  if (monograph.rawSections && Object.keys(monograph.rawSections).length) {
    const body = h('div', { className: 'disclosure-body' });
    for (const [secName, secText] of Object.entries(monograph.rawSections)) {
      body.append(
        h('h4', { style: 'margin:12px 0 6px;text-transform:capitalize;color:var(--accent)' }, secName.replaceAll('_', ' ')),
        h('pre', { style: 'white-space:pre-wrap;font-size:0.82rem;color:var(--text-secondary);max-height:260px;overflow:auto;background:var(--bg-input);padding:12px;border-radius:12px' }, secText)
      );
    }
    wrap.append(
      h('details', { className: 'disclosure' }, h('summary', {}, 'Ver secciones originales completas del SPL oficial (en inglés)'), body)
    );
  }

  return wrap;
}

/**
 * Builds the Piggyback Habitual panel with 5-tier evidence distinction, 9-size selector, and internal protocol support.
 */
function buildPiggybackBlock(ctx, monograph, pb, protoMatch) {
  const container = h('div', {});

  // Show approved internal protocol FIRST if exact manufacturer match exists!
  if (protoMatch.exactMatches.length) {
    for (const p of protoMatch.exactMatches) {
      container.append(
        h(
          'div',
          { className: 'alert-box alert-protocol' },
          h(
            'div',
            { className: 'row-between', style: 'margin-bottom:6px' },
            h('strong', {}, `★ Protocolo Interno Aprobado · ${p.doseValue} ${p.doseUnit}`),
            provenanceBadge('INTERNAL_VALIDATED_PROTOCOL')
          ),
          h('div', { className: 'big-metric', style: 'font-size:1.35rem;margin-bottom:4px' }, `${p.bagVolumeMl} mL de ${p.diluent}`),
          h('div', { style: 'font-size:0.86rem' }, `Infusión: ${p.infusionMinutes} min · BUD: ${p.budText} · Aprobado por: ${p.approvedBy} (Rev: ${p.reviewDate})`),
          h(
            'button',
            {
              className: 'btn btn-primary btn-sm',
              style: 'margin-top:8px',
              onClick: () =>
                ctx.openCalculatorWith(monograph, {
                  doseValue: p.doseValue,
                  doseUnit: p.doseUnit,
                  nominalBagVolumeMl: p.bagVolumeMl,
                  infusionTimeMinutes: p.infusionMinutes,
                  dilutionSolution: p.diluent,
                }),
            },
            'Usar en Calculadora IV'
          )
        )
      );
    }
  }

  // Warn if internal protocols exist for OTHER manufacturers (never auto-apply!)
  if (protoMatch.otherManufacturerMatches.length) {
    container.append(
      h(
        'div',
        { className: 'alert-box alert-warning', style: 'font-size:0.84rem' },
        `Nota de seguridad: Existen ${protoMatch.otherManufacturerMatches.length} protocolo(s) interno(s) guardados para otro fabricante (${protoMatch.otherManufacturerMatches.map((x) => x.manufacturer).join(', ')}). No se aplican automáticamente a "${monograph.manufacturer}".`
      )
    );
  }

  // Show documented Piggyback Habitual or explicit "No establecido"
  if (pb) {
    const tierInfo = EVIDENCE_TIERS[pb.tier] || EVIDENCE_TIERS.REFERENCED_PRACTICE;
    container.append(
      h(
        'div',
        { className: 'kv-item', style: 'border-color:var(--ok-border);background:var(--ok-bg)' },
        h(
          'div',
          { className: 'row-between', style: 'margin-bottom:6px' },
          h('span', { className: 'kv-label', style: 'color:var(--ok-fg);margin:0' }, `PIGGYBACK HABITUAL · ${pb.doseLabel}`),
          provenanceBadge(pb.tier)
        ),
        h('div', { className: 'big-metric big-metric-accent', style: 'margin-bottom:4px' }, `${pb.nominalVolumeMl} mL ${pb.diluent}`),
        h('div', { style: 'font-weight:700;font-size:0.92rem;margin-bottom:6px' }, `Concentración nominal: ${pb.nominalConcentration}`),
        h('p', { style: 'font-size:0.84rem;margin:0 0 4px' }, h('strong', {}, 'Base etiqueta oficial: '), pb.officialLabelBasis),
        h('p', { style: 'font-size:0.84rem;margin:0 0 6px' }, h('strong', {}, `${tierInfo.badge}: `), pb.referenceNote),
        pb.referenceUrl
          ? h('a', { href: pb.referenceUrl, target: '_blank', rel: 'noopener noreferrer', style: 'font-size:0.82rem' }, 'Ver referencia IVPB externa ↗')
          : null
      )
    );
  } else {
    // Check if our verified home-infusion library has a documented Piggyback for the SAME active ingredient
    // from another manufacturer — show ONLY as clearly labeled orientative reference (never as official for this manufacturer!)
    const firstWord = String(monograph.genericName || '').toLowerCase().split(/[\s/,]+/)[0];
    const refMatch =
      firstWord.length >= 4
        ? DRUG_LIBRARY.find(
            (d) =>
              d.id !== monograph.id &&
              d.genericName.toLowerCase().includes(firstWord) &&
              d.dilution?.piggybackHabitual
          )
        : null;

    if (refMatch) {
      const refPb = refMatch.dilution.piggybackHabitual;
      container.append(
        h(
          'div',
          { className: 'kv-item', style: 'border-color:var(--warn-border);background:var(--warn-bg)' },
          h(
            'div',
            { className: 'row-between', style: 'margin-bottom:6px' },
            h('span', { className: 'kv-label', style: 'color:var(--warn-fg);margin:0' }, `REFERENCIA DE DILUCIÓN · ${refPb.doseLabel}`),
            h('span', { className: 'badge badge-pending' }, '⚠ Referencia Otro Fabricante')
          ),
          h('div', { className: 'big-metric', style: 'font-size:1.35rem;margin-bottom:4px' }, `${refPb.nominalVolumeMl} mL ${refPb.diluent}`),
          h('div', { style: 'font-weight:700;font-size:0.88rem;margin-bottom:6px' }, `Concentración nominal de referencia: ${refPb.nominalConcentration}`),
          h(
            'p',
            { style: 'font-size:0.82rem;margin:0' },
            `Esta etiqueta específica (${monograph.manufacturer}) no indicó un volumen fijo en texto simple. Referencia orientativa basada en ${refMatch.manufacturer} (${refMatch.source?.name}). Confirma siempre contra el insert oficial de DailyMed del vial escaneado y tu protocolo interno.`
          )
        )
      );
    } else {
      container.append(
        h(
          'div',
          { className: 'alert-box alert-warning', style: 'font-size:0.88rem' },
          'Piggyback habitual no establecido con evidencia suficiente para esta presentación. Consulta la etiqueta oficial o guarda un protocolo interno validado por el farmacéutico.'
        )
      );
    }
  }

  // 9-Size Quick Piggyback Selector (25..1000 mL) -> opens Calculator directly with chosen custom bag!
  container.append(
    h(
      'div',
      { style: 'margin-top:12px' },
      h('span', { className: 'kv-label' }, 'Biblioteca rápida de Piggybacks (mL nominales → abre Calculadora con cálculo de volumen real/overfill):'),
      h(
        'div',
        { className: 'chip-group', style: 'margin-top:6px' },
        ...PIGGYBACK_SIZES_ML.map((sz) =>
          h(
            'button',
            {
              className: `chip ${pb?.nominalVolumeMl === sz ? 'active' : ''}`,
              onClick: () => ctx.openCalculatorWith(monograph, { nominalBagVolumeMl: sz }),
            },
            `${sz} mL`
          )
        ),
        h(
          'button',
          {
            className: 'btn btn-secondary btn-sm',
            onClick: () => openNewProtocolModal(monograph, () => ctx.openMonograph(monograph)),
          },
          '+ Guardar Protocolo Interno'
        )
      )
    )
  );

  return container;
}

/**
 * Expandable Documented Compatibility Checker (strictly distinguishes Diluent vs Y-site vs Admixture).
 */
function buildCompatibilityDisclosure(monograph) {
  let mode = 'diluent';
  let solId = 'NSS';
  const resultBox = h('div', { style: 'margin-top:12px' });

  function updateResult() {
    const res = checkCompatibility(monograph, solId, mode);
    const cls =
      res.status === 'COMPATIBLE'
        ? 'alert-ok'
        : res.status === 'INCOMPATIBLE'
          ? 'alert-danger'
          : 'alert-warning';
    resultBox.replaceChildren(
      h(
        'div',
        { className: `alert-box ${cls}` },
        h('div', { style: 'font-weight:800;margin-bottom:4px' }, `${res.label} — ${solId} (${COMPATIBILITY_MODES[mode.toUpperCase()]?.label})`),
        h('div', { style: 'font-size:0.9rem;margin-bottom:4px' }, res.detail),
        h('div', { className: 'text-muted', style: 'font-size:0.78rem' }, `Fuente: ${res.source}`)
      )
    );
  }

  const modeSelect = h(
    'select',
    {
      className: 'select',
      onChange: () => {
        mode = modeSelect.value;
        updateResult();
      },
    },
    ...Object.values(COMPATIBILITY_MODES).map((m) => h('option', { value: m.id }, m.label))
  );

  const solSelect = h(
    'select',
    {
      className: 'select',
      onChange: () => {
        solId = solSelect.value;
        updateResult();
      },
    },
    ...STANDARD_SOLUTIONS.map((s) => h('option', { value: s.id }, s.name))
  );

  updateResult();

  return h(
    'details',
    { className: 'disclosure' },
    h('summary', {}, 'Verificador de Compatibilidad (Diluyente · Y-Site · Mezcla)'),
    h(
      'div',
      { className: 'disclosure-body' },
      h('p', { className: 'text-muted', style: 'font-size:0.84rem' }, 'Diferencia estrictamente compatibilidad como diluyente, Y-site y mezcla en el mismo recipiente. Nunca deduce compatibilidad por ausencia de datos.'),
      h(
        'div',
        { className: 'grid-2' },
        h('div', { className: 'field' }, h('label', {}, 'Modalidad'), modeSelect),
        h('div', { className: 'field' }, h('label', {}, 'Solución IV'), solSelect)
      ),
      resultBox
    )
  );
}

/**
 * Modal to save an approved internal pharmacy protocol scoped to this specific drug + manufacturer.
 */
export function openNewProtocolModal(monograph, onSaved) {
  const fDrug = h('input', { className: 'input', value: monograph?.genericName || '' });
  const fMfr = h('input', { className: 'input', value: monograph?.manufacturer || '' });
  const fNdc = h('input', { className: 'input mono', value: monograph?.matchedNdc || monograph?.packageNdcs?.[0] || '' });
  const fDose = h('input', { className: 'input', type: 'number', step: 'any', value: monograph?.calcPreset?.doseValue || '' });
  const fUnit = h('select', { className: 'select' }, ...['mg', 'g', 'mcg', 'units', 'mL'].map((u) => h('option', { value: u, selected: u === (monograph?.calcPreset?.doseUnit || 'mg') }, u)));
  const fDiluent = h('input', { className: 'input', value: monograph?.calcPreset?.dilutionSolution || 'NSS 0.9%' });
  const fVol = h('select', { className: 'select' }, ...PIGGYBACK_SIZES_ML.map((sz) => h('option', { value: sz, selected: sz === (monograph?.calcPreset?.nominalBagVolumeMl || 250) }, `${sz} mL`)));
  const fMins = h('input', { className: 'input', type: 'number', value: monograph?.calcPreset?.infusionTimeMinutes || 60 });
  const fBud = h('input', { className: 'input', placeholder: 'Ej. 9 días refrigerado (USP <797> Cat 2)' });
  const fApprover = h('input', { className: 'input', placeholder: 'Nombre / iniciales del farmacéutico responsable' });
  const fDate = h('input', { className: 'input', type: 'date', value: new Date().toISOString().slice(0, 10) });
  const errSlot = h('div', {});

  const body = h(
    'div',
    {},
    errSlot,
    h('div', { className: 'grid-2' },
      h('div', { className: 'field' }, h('label', {}, 'Medicamento *'), fDrug),
      h('div', { className: 'field' }, h('label', {}, 'Fabricante específico *'), fMfr),
      h('div', { className: 'field' }, h('label', {}, 'NDC (opcional)'), fNdc),
      h('div', { className: 'field' }, h('label', {}, 'Diluyente *'), fDiluent),
      h('div', { className: 'field' }, h('label', {}, 'Dosis *'), fDose),
      h('div', { className: 'field' }, h('label', {}, 'Unidad *'), fUnit),
      h('div', { className: 'field' }, h('label', {}, 'Piggyback (mL) *'), fVol),
      h('div', { className: 'field' }, h('label', {}, 'Tiempo de infusión (min) *'), fMins),
      h('div', { className: 'field' }, h('label', {}, 'BUD validado'), fBud),
      h('div', { className: 'field' }, h('label', {}, 'Aprobado por (Farmacéutico) *'), fApprover),
      h('div', { className: 'field' }, h('label', {}, 'Fecha de revisión *'), fDate)
    )
  );

  const modal = openModal({
    title: 'Guardar Protocolo Interno Validado',
    subtitle: 'Se aplicará únicamente a este medicamento y fabricante específico',
    body,
    actions: [
      h(
        'button',
        {
          className: 'btn btn-primary',
          onClick: () => {
            const res = createInternalProtocol({
              drugName: fDrug.value,
              manufacturer: fMfr.value,
              ndc: fNdc.value,
              doseValue: fDose.value,
              doseUnit: fUnit.value,
              diluent: fDiluent.value,
              bagVolumeMl: fVol.value,
              infusionMinutes: fMins.value,
              budText: fBud.value,
              approvedBy: fApprover.value,
              reviewDate: fDate.value,
            });
            if (!res.ok) {
              errSlot.replaceChildren(h('div', { className: 'alert-box alert-danger' }, res.errors.join(' ')));
              return;
            }
            saveInternalProtocol(res.protocol);
            modal.close();
            showToast('Protocolo interno aprobado guardado');
            onSaved?.(res.protocol);
          },
        },
        'Guardar Protocolo'
      ),
    ],
  });
}

/**
 * Error / Barcode / Clinical Discrepancy Reporting Modal (ZERO patient PHI).
 */
export function openErrorReportModal(monograph = null, scanContext = null) {
  const fType = h(
    'select',
    { className: 'select' },
    h('option', { value: 'barcode_unrecognized' }, 'Código de barras no reconocido / mal interpretado'),
    h('option', { value: 'ndc_mismatch' }, 'Problema de identificación NDC / fabricante'),
    h('option', { value: 'clinical_data' }, 'Dato técnico / preparación incorrecto o desactualizado'),
    h('option', { value: 'other' }, 'Otro error técnico')
  );
  const fCode = h('input', {
    className: 'input mono',
    value: scanContext?.barcode?.raw || monograph?.matchedNdc || monograph?.packageNdcs?.[0] || '',
    placeholder: 'NDC o código sin datos de pacientes',
  });
  const fDesc = h('textarea', {
    className: 'textarea',
    placeholder: 'Describe el error detectado (NO incluyas nombres ni datos de pacientes).',
  });

  const body = h(
    'div',
    {},
    h('div', { className: 'alert-box alert-warning', style: 'font-size:0.84rem' }, 'Privacidad: NO introduzcas nombres de pacientes, fechas de nacimiento ni números de historia clínica (cero PHI).'),
    h('div', { className: 'field' }, h('label', {}, 'Tipo de reporte'), fType),
    h('div', { className: 'field' }, h('label', {}, 'NDC / Código afectado'), fCode),
    h('div', { className: 'field' }, h('label', {}, 'Descripción y fuente oficial correcta'), fDesc)
  );

  const modal = openModal({
    title: 'Reportar Error o Discrepancia',
    subtitle: 'Se registra localmente y genera un reporte copiable para auditoría de calidad',
    body,
    actions: [
      h(
        'button',
        {
          className: 'btn btn-primary',
          onClick: () => {
            if (!fDesc.value.trim()) {
              showToast('Describe brevemente el problema antes de guardar.');
              return;
            }
            const saved = saveErrorReport({
              type: fType.value,
              code: fCode.value.trim(),
              drugName: monograph?.genericName || '',
              manufacturer: monograph?.manufacturer || '',
              description: fDesc.value.trim(),
            });
            copyToClipboard(JSON.stringify(saved, null, 2), 'Reporte guardado localmente y copiado al portapapeles');
            modal.close();
          },
        },
        'Guardar y Copiar Reporte'
      ),
    ],
  });
}

/**
 * Renders ambiguity disambiguation screen when a GTIN or unhyphenated NDC matches multiple products.
 */
export function renderDisambiguationView(ctx, lookupResult) {
  const wrap = h('div', {});
  wrap.append(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, 'Confirmación Obligatoria de Seguridad'),
      h('h1', { style: 'margin-bottom:8px' }, 'Múltiples coincidencias posibles'),
      h('div', { className: 'alert-box alert-warning' }, lookupResult.message || 'Confirma visualmente el NDC exacto impreso en el vial antes de abrir la ficha técnica.'),
      ...lookupResult.ambiguousCandidates.map((m) =>
        h(
          'button',
          {
            className: 'drug-list-item',
            onClick: () => ctx.openMonograph(m, lookupResult),
          },
          h(
            'div',
            {},
            h('div', { style: 'font-weight:800' }, `${m.genericName} — ${m.manufacturer}`),
            h('div', { className: 'text-muted mono', style: 'font-size:0.85rem' }, `NDC: ${m.matchedNdc || m.packageNdcs?.join(', ')} · ${m.presentation}`)
          ),
          h('span', { className: 'badge badge-protocol' }, 'Confirmar →')
        )
      )
    )
  );
  return wrap;
}

function kv(label, value, isMono = false) {
  return h(
    'div',
    { className: 'kv-item' },
    h('span', { className: 'kv-label' }, label),
    h('span', { className: `kv-value ${isMono ? 'mono' : ''}` }, verifiedValue(value))
  );
}

function renderSplTableBlock(title, tbl) {
  if (!tbl?.rows?.length) return null;
  const headerRow = tbl.rows[0];
  const matchedIdxSet = new Set(tbl.matchedRowIndices || []);
  const hasMatches = matchedIdxSet.size > 0;

  const makeRow = (cells, isHeader = false, isHighlight = false) =>
    h(
      'tr',
      { style: isHighlight ? 'background:var(--ok-bg);font-weight:800;color:var(--ok-fg)' : '' },
      ...cells.map((c) => h(isHeader ? 'th' : 'td', { style: 'padding:7px 8px' }, c))
    );

  // If the scanned vial's exact strength matched row(s) in this table, show ONLY header + matching row(s) first!
  if (hasMatches) {
    const matchedRows = tbl.rows.filter((_, i) => matchedIdxSet.has(i));
    const otherRows = tbl.rows.slice(1).filter((_, i) => !matchedIdxSet.has(i + 1));

    return h(
      'div',
      { style: 'margin-top:12px;overflow-x:auto;border:1.5px solid var(--ok-border);border-radius:14px;padding:10px;background:var(--bg-input)' },
      h('div', { className: 'section-label', style: 'margin-bottom:8px' }, `${title} · Filtrada para tu vial`),
      h(
        'table',
        { className: 'compare-table', style: 'font-size:0.84rem' },
        h('tbody', {}, makeRow(headerRow, true, false), ...matchedRows.map((r) => makeRow(r, false, true)))
      ),
      otherRows.length
        ? h(
            'details',
            { className: 'disclosure', style: 'margin-top:8px;padding:8px 12px' },
            h('summary', { style: 'font-size:0.8rem' }, `Ver otras ${otherRows.length} potencia(s) del mismo insert`),
            h(
              'div',
              { className: 'disclosure-body', style: 'overflow-x:auto' },
              h(
                'table',
                { className: 'compare-table', style: 'font-size:0.8rem' },
                h('tbody', {}, makeRow(headerRow, true, false), ...otherRows.slice(0, 12).map((r) => makeRow(r, false, false)))
              )
            )
          )
        : null
    );
  }

  const rows = tbl.rows.slice(0, 14);
  return h(
    'div',
    { style: 'margin-top:12px;overflow-x:auto;border:1px solid var(--border-subtle);border-radius:14px;padding:10px;background:var(--bg-input)' },
    h('div', { className: 'section-label', style: 'margin-bottom:8px' }, title),
    h(
      'table',
      { className: 'compare-table', style: 'font-size:0.82rem' },
      h('tbody', {}, ...rows.map((cells, idx) => makeRow(cells, idx === 0, false)))
    )
  );
}
