/**
 * @module core/usp-bud
 * USP <797> (Official Revision effective Nov 1, 2023) BUD Reference &
 * USP <800> / NIOSH 2024 List of Hazardous Drugs in Healthcare Settings.
 *
 * Strictly differentiates:
 * 1. Physicochemical stability (manufacturer SPL / licensed stability literature)
 * 2. Microbiological stability (USP <797> compounding category & aseptic environment)
 * 3. Assigned Beyond-Use Date (BUD) — MUST NEVER exceed the shortest applicable limit
 * 4. Commercial expiration date printed on the manufacturer's vial/bag
 */

export const USP_797_VERSION = 'USP <797> Revisión Oficial vigente (efectiva 1 nov 2023)';
export const NIOSH_VERSION = 'NIOSH List of Hazardous Drugs in Healthcare Settings, 2024 (DHHS/NIOSH Pub. 2025-103)';

/**
 * Official USP <797> (2023) maximum BUD limits in hours (for exact comparison with physicochemical stability).
 */
export const USP_797_MAX_BUD_HOURS = {
  cat1: {
    label: 'Categoría 1 (PEC ISO 5 en SCA no clasificada)',
    sterile_aseptic_notest: { crt: 12, refrig: 24, frozen: null },
  },
  cat2: {
    label: 'Categoría 2 (PEC ISO 5 en Sala Limpia ISO 7 / Antesala ISO 8)',
    sterile_aseptic_notest: { crt: 96, refrig: 240, frozen: 1080 },         // 4d / 10d / 45d
    nonsterile_aseptic_notest: { crt: 24, refrig: 96, frozen: 1080 },      // 1d / 4d / 45d
    terminal_notest: { crt: 336, refrig: 672, frozen: 1080 },              // 14d / 28d / 45d
    aseptic_tested: { crt: 720, refrig: 1080, frozen: 1440 },              // 30d / 45d / 60d
    terminal_tested: { crt: 1080, refrig: 1440, frozen: 2160 },            // 45d / 60d / 90d
  },
  cat3: {
    label: 'Categoría 3 (Controles ampliados + prueba de esterilidad USP <71> + estabilidad validada)',
    aseptic_tested: { crt: 1440, refrig: 2160, frozen: 2880 },             // 60d / 90d / 120d
    terminal_tested: { crt: 2160, refrig: 2880, frozen: 4320 },            // 90d / 120d / 180d
  },
};

/**
 * Curated NIOSH 2024 Hazardous Drug status for home-infusion & common IV agents.
 * Only lists verified entries from NIOSH 2024 (Pub. 2025-103) — never invents classifications.
 */
const NIOSH_2024_INDEX = {
  ganciclovir: {
    listed: true,
    table: 'Tabla 2 (NIOSH 2024)',
    category: 'Medicamento peligroso no antineoplásico (riesgo reproductivo / carcinogenicidad / mutagenicidad)',
    usp800Requirements:
      'Requiere contención USP <800> (C-PEC presión negativa en C-SEC, doble guante ASTM D6978, bata HD, CSTD para administración y evaluación de riesgo institucional para formas de dosificación específicas).',
    source: NIOSH_VERSION,
  },
  cidofovir: {
    listed: true,
    table: 'Tabla 2 (NIOSH 2024)',
    category: 'Antiviral peligroso (carcinogenicidad / toxicidad reproductiva)',
    usp800Requirements: 'Requiere contención completa USP <800>, EPP HD y CSTD.',
    source: NIOSH_VERSION,
  },
  voriconazole: {
    listed: true,
    table: 'Tabla 2 (NIOSH 2024)',
    category: 'Antifúngico con toxicidad del desarrollo / reproductiva',
    usp800Requirements: 'Requiere evaluación de riesgo y controles USP <800> vigentes.',
    source: NIOSH_VERSION,
  },
  fosphenytoin: {
    listed: true,
    table: 'Tabla 2 (NIOSH 2024)',
    category: 'Anticonvulsivo con riesgo teratogénico / reproductivo',
    usp800Requirements: 'Requiere evaluación de riesgo y EPP según USP <800>.',
    source: NIOSH_VERSION,
  },
  phenytoin: {
    listed: true,
    table: 'Tabla 2 (NIOSH 2024)',
    category: 'Anticonvulsivo con riesgo teratogénico / carcinogenicidad',
    usp800Requirements: 'Requiere evaluación de riesgo y EPP según USP <800>.',
    source: NIOSH_VERSION,
  },
  methotrexate: {
    listed: true,
    table: 'Tabla 1 (NIOSH 2024)',
    category: 'Antineoplásico / inmunomodulador de alto riesgo',
    usp800Requirements: 'Contención estricta USP <800> obligatoria (C-PEC presión negativa, CSTD, doble guante ASTM D6978, bata HD).',
    source: NIOSH_VERSION,
  },
  cyclophosphamide: {
    listed: true,
    table: 'Tabla 1 (NIOSH 2024)',
    category: 'Antineoplásico alquilante',
    usp800Requirements: 'Contención estricta USP <800> obligatoria.',
    source: NIOSH_VERSION,
  },
  fluorouracil: {
    listed: true,
    table: 'Tabla 1 (NIOSH 2024)',
    category: 'Antineoplásico antimetabolito',
    usp800Requirements: 'Contención estricta USP <800> obligatoria.',
    source: NIOSH_VERSION,
  },
  // Explicitly verified NON-NIOSH common home infusion anti-infectives (confirmed absent from NIOSH 2024 Tables 1 & 2)
  vancomycin: { listed: false, source: NIOSH_VERSION },
  ceftriaxone: { listed: false, source: NIOSH_VERSION },
  cefepime: { listed: false, source: NIOSH_VERSION },
  cefazolin: { listed: false, source: NIOSH_VERSION },
  ceftazidime: { listed: false, source: NIOSH_VERSION },
  ceftaroline: { listed: false, source: NIOSH_VERSION },
  ertapenem: { listed: false, source: NIOSH_VERSION },
  meropenem: { listed: false, source: NIOSH_VERSION },
  piperacillin: { listed: false, source: NIOSH_VERSION },
  ampicillin: { listed: false, source: NIOSH_VERSION },
  daptomycin: { listed: false, source: NIOSH_VERSION },
  doxycycline: { listed: false, source: NIOSH_VERSION },
  aztreonam: { listed: false, source: NIOSH_VERSION },
  gentamicin: { listed: false, source: NIOSH_VERSION },
  tobramycin: { listed: false, source: NIOSH_VERSION },
  amikacin: { listed: false, source: NIOSH_VERSION },
  clindamycin: { listed: false, source: NIOSH_VERSION },
  metronidazole: { listed: false, source: NIOSH_VERSION },
  acyclovir: { listed: false, source: NIOSH_VERSION },
  fluconazole: { listed: false, source: NIOSH_VERSION },
  micafungin: { listed: false, source: NIOSH_VERSION },
  caspofungin: { listed: false, source: NIOSH_VERSION },
  ondansetron: { listed: false, source: NIOSH_VERSION },
  'sodium chloride': { listed: false, source: NIOSH_VERSION },
  dextrose: { listed: false, source: NIOSH_VERSION },
  'lactated ringer': { listed: false, source: NIOSH_VERSION },
  infuvite: { listed: false, source: NIOSH_VERSION },
  multivitamin: { listed: false, source: NIOSH_VERSION },
};

/**
 * Looks up NIOSH 2024 Hazardous Drug status by generic/brand drug name.
 * If the drug is not in the curated NIOSH 2024 table, returns status='UNVERIFIED' (never invents!).
 * @param {string} drugName
 * @returns {{ status: 'HAZARDOUS'|'NOT_LISTED'|'UNVERIFIED', table: string|null, category: string|null, usp800Requirements: string|null, source: string }}
 */
export function lookupNioshStatus(drugName) {
  const norm = String(drugName || '').toLowerCase().trim();
  if (!norm) {
    return {
      status: 'UNVERIFIED',
      table: null,
      category: null,
      usp800Requirements: 'Dato no confirmado. Consultar la lista NIOSH vigente y el farmacéutico responsable.',
      source: NIOSH_VERSION,
    };
  }

  for (const [key, entry] of Object.entries(NIOSH_2024_INDEX)) {
    if (norm.includes(key)) {
      if (entry.listed) {
        return {
          status: 'HAZARDOUS',
          table: entry.table,
          category: entry.category,
          usp800Requirements: entry.usp800Requirements,
          source: entry.source,
        };
      }
      return {
        status: 'NOT_LISTED',
        table: 'No listado en NIOSH 2024 (Tablas 1 y 2)',
        category: 'Medicamento no clasificado como peligroso en NIOSH 2024',
        usp800Requirements: 'Seguir precauciones estándar de preparación estéril USP <797> y política institucional.',
        source: entry.source,
      };
    }
  }

  return {
    status: 'UNVERIFIED',
    table: null,
    category: null,
    usp800Requirements:
      'Dato no confirmado en la tabla local NIOSH 2024. Consultar la lista oficial vigente de CDC/NIOSH y al farmacéutico antes de manipular.',
    source: NIOSH_VERSION,
  };
}

/**
 * Evaluates maximum allowable BUD under USP <797> (2023) combined with documented physicochemical stability.
 *
 * CRITICAL RULE: If required data are missing (category, method, storage, or physicochemical stability),
 * explicitly reports that BUD requires professional pharmacist determination.
 *
 * @param {object} params
 * @param {'cat1'|'cat2'|'cat3'|''} params.category USP <797> CSP Category
 * @param {'sterile_aseptic_notest'|'nonsterile_aseptic_notest'|'terminal_notest'|'aseptic_tested'|'terminal_tested'|''} params.prepMethod
 * @param {'crt'|'refrig'|'frozen'|''} params.storageCondition
 * @param {number|null} [params.physicochemicalStabilityHours] Verified physicochemical stability in hours for the exact diluent/container/temp
 * @param {number|null} [params.institutionalPolicyMaxHours] Optional stricter institutional cap in hours
 * @param {boolean} [params.hasValidatedStabilityStudy=false] Required for Category 3
 * @returns {object}
 */
export function evaluateUsp797Bud({
  category,
  prepMethod,
  storageCondition,
  physicochemicalStabilityHours = null,
  institutionalPolicyMaxHours = null,
  hasValidatedStabilityStudy = false,
}) {
  const missing = [];
  if (!category || !USP_797_MAX_BUD_HOURS[category]) missing.push('Categoría USP <797> (1, 2 o 3)');
  if (!prepMethod) missing.push('Técnica de preparación y componentes (estériles/no estériles/pruebas)');
  if (!storageCondition || !['crt', 'refrig', 'frozen'].includes(storageCondition)) {
    missing.push('Condición de almacenamiento (CRT, refrigeración o congelación)');
  }

  if (missing.length) {
    return {
      determined: false,
      status: 'REQUIRES_PHARMACIST',
      message: 'El BUD requiere determinación profesional del farmacéutico.',
      missingParameters: missing,
      uspVersion: USP_797_VERSION,
    };
  }

  const catObj = USP_797_MAX_BUD_HOURS[category];
  const methodTable = catObj[prepMethod];

  if (!methodTable) {
    return {
      determined: false,
      status: 'INVALID_COMBINATION',
      message: `La combinación de ${catObj.label} y método seleccionado no es aplicable según ${USP_797_VERSION}. Requiere determinación profesional.`,
      missingParameters: [],
      uspVersion: USP_797_VERSION,
    };
  }

  const microLimitHours = methodTable[storageCondition];
  if (microLimitHours === null || microLimitHours === undefined) {
    return {
      determined: false,
      status: 'NOT_PERMITTED',
      message: `El almacenamiento "${storageCondition}" no cuenta con BUD estándar para ${catObj.label} bajo ${USP_797_VERSION}. Requiere determinación profesional.`,
      missingParameters: [],
      uspVersion: USP_797_VERSION,
    };
  }

  if (category === 'cat3' && !hasValidatedStabilityStudy) {
    return {
      determined: false,
      status: 'REQUIRES_VALIDATION',
      message:
        'Categoría 3 exige estudios de estabilidad validados específicos para el contenedor y formulación, además de pruebas USP <71> y <85>. BUD requiere determinación profesional.',
      microbiologicalLimitHours: microLimitHours,
      uspVersion: USP_797_VERSION,
    };
  }

  const physHours =
    physicochemicalStabilityHours !== null &&
    physicochemicalStabilityHours !== '' &&
    Number(physicochemicalStabilityHours) > 0
      ? Number(physicochemicalStabilityHours)
      : null;

  const instHours =
    institutionalPolicyMaxHours !== null &&
    institutionalPolicyMaxHours !== '' &&
    Number(institutionalPolicyMaxHours) > 0
      ? Number(institutionalPolicyMaxHours)
      : null;

  if (physHours === null) {
    return {
      determined: false,
      status: 'MISSING_PHYSICOCHEMICAL',
      message:
        'Límite microbiológico USP <797> identificado, pero falta confirmar la estabilidad fisicoquímica para la concentración, diluyente y recipiente exactos. El BUD final requiere determinación profesional.',
      microbiologicalLimitHours: microLimitHours,
      microbiologicalLimitDisplay: formatHoursDisplay(microLimitHours),
      uspVersion: USP_797_VERSION,
    };
  }

  const candidates = [
    { source: 'Límite microbiológico USP <797>', hours: microLimitHours },
    { source: 'Estabilidad fisicoquímica documentada', hours: physHours },
  ];
  if (instHours !== null) {
    candidates.push({ source: 'Política institucional', hours: instHours });
  }

  candidates.sort((a, b) => a.hours - b.hours);
  const limiting = candidates[0];

  return {
    determined: true,
    status: 'CALCULATED_REFERENCE',
    assignedMaxBudHours: limiting.hours,
    assignedMaxBudDisplay: formatHoursDisplay(limiting.hours),
    limitingFactor: limiting.source,
    microbiologicalLimitHours: microLimitHours,
    microbiologicalLimitDisplay: formatHoursDisplay(microLimitHours),
    physicochemicalLimitHours: physHours,
    physicochemicalLimitDisplay: formatHoursDisplay(physHours),
    institutionalLimitHours: instHours,
    uspVersion: USP_797_VERSION,
    mandatoryNotice:
      'El BUD asignado nunca puede superar la fecha de expiración comercial más próxima de cualquier componente ni las políticas institucionales vigentes. Requiere verificación y firma del farmacéutico.',
  };
}

/**
 * Formats hours into human-readable pharmacy duration (hours or days).
 * @param {number} hours
 * @returns {string}
 */
export function formatHoursDisplay(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return 'No determinado';
  if (hours < 48 || hours % 24 !== 0) {
    return `${hours} hora(s)`;
  }
  const days = hours / 24;
  return `${days} día(s) (${hours} h)`;
}
