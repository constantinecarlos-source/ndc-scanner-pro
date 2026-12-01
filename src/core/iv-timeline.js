/**
 * @module core/iv-timeline
 * Home Infusion IV Therapy Timeline Calculator.
 *
 * Computes:
 *  - Exact start date/time, last dose date/time, and therapy completion date
 *  - Total doses, doses already completed, remaining doses, and % progress
 *  - Home infusion dispense / refill schedule (respecting USP <797> BUD limits & delivery lead time)
 *  - Weekend delivery alerts (flags Sunday delivery dates for early Friday/Saturday dispatch)
 *  - Per-dispatch and total remaining sterile supplies & line-care materials (NS flushes, Heparin,
 *    tubing sets, alcohol pads, dressing kits, Huber needles, vials)
 *  - Visual month-by-month calendar grid metadata (Dom–Sáb)
 *
 * PRIVACY GUARANTEE:
 *  - Zero patient identifiers (NO name, DOB, MRN, address). Runs 100% locally in memory.
 *  - For real patient scheduling/charting, use within an authorized institutional environment.
 */

export const TIMELINE_FREQUENCIES = [
  { id: 'q24h', label: 'q24h (Cada 24 h · 1×/día)', intervalHours: 24, dosesPerDay: 1 },
  { id: 'q12h', label: 'q12h (Cada 12 h · 2×/día)', intervalHours: 12, dosesPerDay: 2 },
  { id: 'q8h', label: 'q8h (Cada 8 h · 3×/día)', intervalHours: 8, dosesPerDay: 3 },
  { id: 'q6h', label: 'q6h (Cada 6 h · 4×/día)', intervalHours: 6, dosesPerDay: 4 },
  { id: 'q4h', label: 'q4h (Cada 4 h · 6×/día)', intervalHours: 4, dosesPerDay: 6 },
  { id: 'q48h', label: 'q48h (Cada 48 h)', intervalHours: 48, dosesPerDay: 0.5 },
  { id: 'continuous_24h', label: 'Infusión Continua (1 bolsa/casete cada 24 h)', intervalHours: 24, dosesPerDay: 1 },
  { id: 'q7d', label: 'Semanal (Cada 7 días)', intervalHours: 168, dosesPerDay: 1 / 7 },
];

export const DELIVERY_SYSTEMS = [
  { id: 'gravity_ivpb', label: 'Bolsa Piggyback (Gravedad / Bomba IV)', unitLabel: 'bolsa(s) IVPB' },
  { id: 'elastomeric', label: 'Bola Elastomérica (Easypump / Homepump)', unitLabel: 'bola(s) elastomérica(s)' },
  { id: 'cadd_pump', label: 'Bomba Ambulatoria CADD (Casete / Bolsa)', unitLabel: 'casete(s) / bolsa(s) CADD' },
  { id: 'iv_push', label: 'IV Push (Jeringa directa)', unitLabel: 'jeringa(s) prellenada(s) IV Push' },
];

export const LINE_TYPES = [
  { id: 'picc_cvc', label: 'PICC / CVC (Protocolo SASH: NS + Heparin + Curación semanal)' },
  { id: 'midline_piv', label: 'Midline / Periférica (Solo NS flushes · sin Heparin)' },
  { id: 'port', label: 'Port-a-Cath Implantado (SASH + Aguja Huber semanal)' },
];

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const DAYS_SHORT_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Parses YYYY-MM-DD + HH:MM safely in UTC so DST/local timezone never shifts calendar days.
 */
function parseUtcDateTime(dateStr, timeStr = '08:00') {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const tm = String(timeStr || '08:00').match(/^(\d{1,2}):(\d{2})$/);
  const hr = tm ? Math.min(23, Math.max(0, Number(tm[1]))) : 8;
  const min = tm ? Math.min(59, Math.max(0, Number(tm[2]))) : 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hr, min, 0);
}

function msToIsoDate(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function msToTime(ms) {
  const d = new Date(ms);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

export function formatIsoDateEs(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = DAYS_SHORT_ES[dt.getUTCDay()];
  return `${dow}, ${d} ${MONTHS_ES[m - 1].slice(0, 3)} ${y}`;
}

function addDaysIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + deltaDays * 86_400_000;
  return msToIsoDate(ms);
}

function diffCalendarDays(isoA, isoB) {
  const [ya, ma, da] = isoA.split('-').map(Number);
  const [yb, mb, db] = isoB.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

function getDayOfWeekUtc(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 6=Sat
}

/**
 * Computes sterile supplies needed for a given number of doses & therapy days.
 */
function computeSupplies({ doseCount, therapyDays, deliverySystem, lineType, vialsPerDose }) {
  const sys = DELIVERY_SYSTEMS.find((s) => s.id === deliverySystem) || DELIVERY_SYSTEMS[0];
  const d = Math.max(0, Number(doseCount) || 0);
  const days = Math.max(0, Number(therapyDays) || 0);
  const vpd = Math.max(1, Number(vialsPerDose) || 1);

  const nsFlushes = d * 2; // Pre- and post-infusion (SAS/SASH)
  const heparinFlushes = lineType === 'picc_cvc' || lineType === 'port' ? d : 0;
  const alcoholPads = d * 4;
  const disinfectingCaps = d; // 1 Curos/SwabCap per access
  const dressingKits = days > 0 ? Math.ceil(days / 7) : 0;
  const huberNeedles = lineType === 'port' && days > 0 ? Math.ceil(days / 7) : 0;

  let tubingSets = 0;
  let tubingNote = 'No requiere set separado';
  if (deliverySystem === 'gravity_ivpb') {
    tubingSets = days; // INS standard: primary intermittent tubing changed every 24h
    tubingNote = '1 set primario c/24h (estándar INS intermitente; confirmar política)';
  } else if (deliverySystem === 'cadd_pump') {
    tubingSets = Math.ceil(days / 1); // 1 CADD set per cassette/24h (or per policy)
    tubingNote = '1 set CADD por cambio de casete (confirmar intervalo 24–96h institucional)';
  } else if (deliverySystem === 'elastomeric') {
    tubingSets = 0;
    tubingNote = 'Línea integrada en cada bola elastomérica';
  }

  const caddBatteries = deliverySystem === 'cadd_pump' && days > 0 ? Math.ceil(days / 7) * 2 : 0;

  return {
    deliveryUnits: d,
    deliveryUnitLabel: sys.unitLabel,
    vials: d * vpd,
    tubingSets,
    tubingNote,
    nsFlushes,
    heparinFlushes,
    alcoholPads,
    disinfectingCaps,
    dressingKits,
    huberNeedles,
    caddBatteries,
  };
}

/**
 * Calculates complete IV Therapy Timeline, refill/delivery schedule, supplies, and visual calendar.
 * @param {object} params
 */
export function calculateIvTimeline(params = {}) {
  const errors = [];
  const alerts = [];

  const drugName = String(params.drugName || 'Terapia IV').trim() || 'Terapia IV';
  const doseDisplay = String(params.doseDisplay || '').trim();
  const freq = TIMELINE_FREQUENCIES.find((f) => f.id === params.frequencyId) || TIMELINE_FREQUENCIES[0];
  const startDate = params.startDate || msToIsoDate(Date.now());
  const startTime = params.startTime || '08:00';
  const startMs = parseUtcDateTime(startDate, startTime);

  if (startMs === null) {
    errors.push('Fecha de inicio inválida (usa formato AAAA-MM-DD).');
  }

  const durationMode = params.durationMode === 'doses' ? 'doses' : 'days';
  let totalDoses = 0;
  let requestedDays = null;

  if (durationMode === 'doses') {
    const td = Math.floor(Number(params.totalDoses));
    if (!Number.isFinite(td) || td < 1 || td > 730) {
      errors.push('Ingresa una cantidad total de dosis válida (entre 1 y 730).');
    } else {
      totalDoses = td;
    }
  } else {
    const dy = Number(params.totalDays);
    if (!Number.isFinite(dy) || dy < 1 || dy > 180) {
      errors.push('Ingresa una duración válida en días (entre 1 y 180).');
    } else {
      requestedDays = dy;
      totalDoses = Math.max(1, Math.ceil(dy * freq.dosesPerDay));
    }
  }

  const dispenseCycleDaysRaw = Number(params.dispenseCycleDays ?? 7);
  if (!Number.isFinite(dispenseCycleDaysRaw) || dispenseCycleDaysRaw < 1 || dispenseCycleDaysRaw > 90) {
    errors.push('El ciclo de despacho debe estar entre 1 y 90 días.');
  }

  const budDays = params.budDays !== '' && params.budDays != null && Number(params.budDays) > 0
    ? Number(params.budDays)
    : null;

  const deliveryLeadDays = Math.max(0, Math.min(7, Math.floor(Number(params.deliveryLeadDays ?? 1) || 0)));
  const vialsPerDose = Math.max(1, Math.ceil(Number(params.vialsPerDose ?? 1) || 1));
  const dosesAlreadyGiven = Math.max(0, Math.floor(Number(params.dosesAlreadyGiven ?? 0) || 0));
  const deliverySystem = params.deliverySystem || 'gravity_ivpb';
  const lineType = params.lineType || 'picc_cvc';

  if (errors.length) {
    return { ok: false, errors, alerts };
  }

  // Enforce BUD cap on dispense cycle!
  let effectiveCycleDays = Math.floor(dispenseCycleDaysRaw);
  if (budDays !== null && budDays < effectiveCycleDays) {
    effectiveCycleDays = Math.max(1, Math.floor(budDays));
    alerts.push({
      severity: 'warning',
      code: 'BUD_CAPS_CYCLE',
      message: `Límite USP <797> / Estabilidad (BUD ${budDays} día(s)): el ciclo de despacho se ajustó automáticamente de ${dispenseCycleDaysRaw} días a ${effectiveCycleDays} día(s) para no exceder el BUD.`,
    });
  }

  // Build exact individual dose schedule
  const doses = [];
  for (let i = 0; i < totalDoses; i++) {
    const ms = startMs + i * freq.intervalHours * 3_600_000;
    const isoDate = msToIsoDate(ms);
    doses.push({
      doseNumber: i + 1,
      ms,
      isoDate,
      time: msToTime(ms),
      completed: i < dosesAlreadyGiven,
    });
  }

  const firstDose = doses[0];
  const lastDose = doses[doses.length - 1];
  const therapySpanDays = diffCalendarDays(firstDose.isoDate, lastDose.isoDate) + 1;

  const dosesCompleted = Math.min(totalDoses, dosesAlreadyGiven);
  const dosesRemaining = Math.max(0, totalDoses - dosesCompleted);
  const percentComplete = Math.round((dosesCompleted / totalDoses) * 100);
  const nextDose = dosesRemaining > 0 ? doses[dosesCompleted] : null;
  const remainingSpanDays = nextDose ? diffCalendarDays(nextDose.isoDate, lastDose.isoDate) + 1 : 0;

  // Build Home Infusion Dispatch / Refill Schedule for REMAINING doses
  const dispatches = [];
  const deliveryDateSet = new Set();
  const dispatchStartSet = new Set();

  if (dosesRemaining > 0) {
    let cursorIdx = dosesCompleted;
    let dispatchNum = 1;

    while (cursorIdx < totalDoses) {
      const batchFirst = doses[cursorIdx];
      const windowEndIso = addDaysIso(batchFirst.isoDate, effectiveCycleDays - 1);
      let endIdx = cursorIdx;

      while (endIdx + 1 < totalDoses && doses[endIdx + 1].isoDate <= windowEndIso) {
        endIdx++;
      }

      const batchLast = doses[endIdx];
      const batchDoseCount = endIdx - cursorIdx + 1;
      const batchSpanDays = diffCalendarDays(batchFirst.isoDate, batchLast.isoDate) + 1;

      // For dispatch #1: deliver on start date (or lead days before if specified? Usually Day 1 = start of therapy or 1 day prior).
      // For dispatches #2+: deliver `deliveryLeadDays` before batchFirst so patient never runs out!
      let recDeliveryIso = dispatchNum === 1 ? batchFirst.isoDate : addDaysIso(batchFirst.isoDate, -deliveryLeadDays);
      let sundayAdjusted = false;
      if (getDayOfWeekUtc(recDeliveryIso) === 0) {
        // Sunday delivery -> shift to Saturday (or Friday) and alert coordinator!
        recDeliveryIso = addDaysIso(recDeliveryIso, -1);
        sundayAdjusted = true;
      }

      deliveryDateSet.add(recDeliveryIso);
      dispatchStartSet.add(batchFirst.isoDate);

      const batchSupplies = computeSupplies({
        doseCount: batchDoseCount,
        therapyDays: batchSpanDays,
        deliverySystem,
        lineType,
        vialsPerDose,
      });

      dispatches.push({
        dispatchNumber: dispatchNum,
        firstDoseNumber: batchFirst.doseNumber,
        lastDoseNumber: batchLast.doseNumber,
        doseCount: batchDoseCount,
        startDate: batchFirst.isoDate,
        endDate: batchLast.isoDate,
        spanDays: batchSpanDays,
        recommendedDeliveryDate: recDeliveryIso,
        sundayAdjusted,
        supplies: batchSupplies,
      });

      cursorIdx = endIdx + 1;
      dispatchNum++;
    }
  }

  if (dispatches.some((d) => d.sundayAdjusted)) {
    alerts.push({
      severity: 'info',
      code: 'SUNDAY_DELIVERY_SHIFTED',
      message: 'Uno o más despachos caían domingo; la fecha sugerida de entrega se adelantó automáticamente a sábado (confirmar ventana de mensajería/viernes según logística).',
    });
  }

  if (lineType === 'picc_cvc' || lineType === 'port') {
    alerts.push({
      severity: 'info',
      code: 'LINE_FLUSH_REMINDER',
      message: 'Confirmar tipo de catéter (valvulado vs no valvulado) y protocolo institucional antes de dispensar Heparin Lock.',
    });
  }

  // Total remaining supplies
  const totalRemainingSupplies = computeSupplies({
    doseCount: dosesRemaining,
    therapyDays: remainingSpanDays,
    deliverySystem,
    lineType,
    vialsPerDose,
  });

  // Build day-by-day lookup map & visual month calendars (Dom-Sáb)
  const dosesByDate = new Map();
  for (const d of doses) {
    if (!dosesByDate.has(d.isoDate)) {
      dosesByDate.set(d.isoDate, { total: 0, completed: 0 });
    }
    const entry = dosesByDate.get(d.isoDate);
    entry.total++;
    if (d.completed) entry.completed++;
  }

  const dressingDateSet = new Set();
  if (therapySpanDays >= 7) {
    for (let offset = 7; offset < therapySpanDays; offset += 7) {
      dressingDateSet.add(addDaysIso(firstDose.isoDate, offset));
    }
  }

  const calendarMonths = buildCalendarMonths({
    firstIso: firstDose.isoDate,
    lastIso: lastDose.isoDate,
    dosesByDate,
    deliveryDateSet,
    dispatchStartSet,
    dressingDateSet,
  });

  return {
    ok: true,
    errors: [],
    alerts,
    timeline: {
      drugName,
      doseDisplay,
      frequencyId: freq.id,
      frequencyLabel: freq.label,
      intervalHours: freq.intervalHours,
      deliverySystem,
      lineType,
      startDate: firstDose.isoDate,
      startTime: firstDose.time,
      endDate: lastDose.isoDate,
      lastDoseTime: lastDose.time,
      requestedDays,
      therapySpanDays,
      totalDoses,
      dosesCompleted,
      dosesRemaining,
      percentComplete,
      nextDose,
      remainingSpanDays,
      effectiveCycleDays,
      budDays,
      dispatches,
      totalRemainingSupplies,
      calendarMonths,
    },
  };
}

function buildCalendarMonths({ firstIso, lastIso, dosesByDate, deliveryDateSet, dispatchStartSet, dressingDateSet }) {
  const [yStart, mStart] = firstIso.split('-').map(Number);
  const [yEnd, mEnd] = lastIso.split('-').map(Number);

  const months = [];
  let y = yStart;
  let m = mStart;

  while (y < yEnd || (y === yEnd && m <= mEnd)) {
    const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = [];

    for (let blank = 0; blank < firstDow; blank++) {
      cells.push({ empty: true });
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${y}-${pad2(m)}-${pad2(day)}`;
      const doseInfo = dosesByDate.get(iso) || null;
      const inTherapy = iso >= firstIso && iso <= lastIso;
      cells.push({
        empty: false,
        iso,
        day,
        inTherapy,
        dosesCount: doseInfo ? doseInfo.total : 0,
        allCompleted: Boolean(doseInfo && doseInfo.completed === doseInfo.total),
        isStart: iso === firstIso,
        isEnd: iso === lastIso,
        isDeliveryDay: deliveryDateSet.has(iso),
        isDispatchStart: dispatchStartSet.has(iso),
        isDressingDay: dressingDateSet.has(iso),
      });
    }

    months.push({
      year: y,
      monthIndex: m - 1,
      title: `${MONTHS_ES[m - 1]} ${y}`,
      weekdays: DAYS_SHORT_ES,
      cells,
    });

    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }

  return months;
}

/**
 * Formats a clean, ZERO-PHI copyable summary of the IV Therapy Timeline & refill schedule.
 */
export function formatTimelineSummary(tl) {
  const sup = tl.totalRemainingSupplies;
  const lines = [
    `IV THERAPY TIMELINE — ${tl.drugName}${tl.doseDisplay ? ` ${tl.doseDisplay}` : ''} (SIN PHI)`,
    `Frecuencia: ${tl.frequencyLabel}`,
    `Inicio: ${formatIsoDateEs(tl.startDate)} (${tl.startTime}) | Última dosis: ${formatIsoDateEs(tl.endDate)} (${tl.lastDoseTime})`,
    `Progreso: ${tl.dosesCompleted}/${tl.totalDoses} dosis completadas (${tl.percentComplete}%) · Restantes: ${tl.dosesRemaining} dosis (${tl.remainingSpanDays} día(s))`,
    '',
    `PLAN DE DESPACHOS (Ciclo: ${tl.effectiveCycleDays} día(s)${tl.budDays ? ` · Tope BUD ${tl.budDays}d` : ''}):`,
    ...tl.dispatches.map(
      (d) =>
        `- Despacho #${d.dispatchNumber}: Entrega sugerida ${formatIsoDateEs(d.recommendedDeliveryDate)} | Cubre ${formatIsoDateEs(d.startDate)} al ${formatIsoDateEs(d.endDate)} (${d.doseCount} dosis, #${d.firstDoseNumber}–#${d.lastDoseNumber}) · ${d.supplies.vials} vial(es)`
    ),
    '',
    'SUPLIDOS TOTALES RESTANTES:',
    `- ${sup.deliveryUnits} ${sup.deliveryUnitLabel} | ${sup.vials} vial(es)`,
    `- ${sup.nsFlushes} jeringas NS 0.9% (pre/post)${sup.heparinFlushes ? ` | ${sup.heparinFlushes} jeringas Heparin Lock (confirmar catéter)` : ''}`,
    `- ${sup.tubingSets} sets de administración (${sup.tubingNote})`,
    `- ${sup.alcoholPads} alcohol pads | ${sup.disinfectingCaps} tapones desinfectantes`,
    `- ${sup.dressingKits} kit(s) de curación semanal${sup.huberNeedles ? ` | ${sup.huberNeedles} aguja(s) Huber` : ''}${sup.caddBatteries ? ` | ${sup.caddBatteries} baterías CADD` : ''}`,
    '',
    'Planificación local sin PHI. Confirmar fechas, BUD USP <797> y suplidos con protocolo institucional y RPh.',
  ];
  return lines.join('\n');
}
