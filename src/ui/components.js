/**
 * @module ui/components
 * Safe DOM element builders, clinical provenance badges, toasts, modals, and clipboard helpers.
 * All dynamic text is inserted via textContent (preventing XSS from external API payloads).
 */

import { UNCONFIRMED_TEXT } from '../data/drug-library.js';

/**
 * Creates a DOM element safely with optional attributes, className, and children.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'open' || k === 'hidden') el[k] = Boolean(v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return el;
}

/**
 * Renders a verified data value or explicit "Dato no confirmado..." notice.
 */
export function verifiedValue(val, fallback = UNCONFIRMED_TEXT) {
  if (val === null || val === undefined || val === '') {
    return h('span', { className: 'unconfirmed' }, fallback);
  }
  return document.createTextNode(String(val));
}

/**
 * Renders visual provenance badge differentiating:
 * - Official Verified (green/teal)
 * - Internal Approved Protocol (blue)
 * - Pending Verification / Auto-extracted (amber)
 * - Hazardous / Alert (red)
 */
export function provenanceBadge(status) {
  switch (status) {
    case 'OFFICIAL_VERIFIED':
    case 'OFFICIAL_MANUFACTURER':
    case 'ALLOWED_CONCENTRATION_RANGE':
      return h('span', { className: 'badge badge-verified' }, '✓ Oficial Verificado');
    case 'INTERNAL_VALIDATED_PROTOCOL':
      return h('span', { className: 'badge badge-protocol' }, '★ Protocolo Interno Aprobado');
    case 'REFERENCED_PRACTICE':
      return h('span', { className: 'badge badge-protocol' }, '◈ Práctica Referenciada');
    case 'AUTO_EXTRACTED_SPL':
      return h('span', { className: 'badge badge-pending' }, '⚠ SPL en Vivo · Confirmar');
    case 'DIRECTORY_ONLY':
    case 'USER_CUSTOM_VOLUME':
      return h('span', { className: 'badge badge-pending' }, '⚠ Pendiente de Verificación');
    case 'HAZARDOUS':
      return h('span', { className: 'badge badge-danger' }, '☣ NIOSH Peligroso · USP <800>');
    default:
      return h('span', { className: 'badge badge-neutral' }, String(status || 'Referencia'));
  }
}

/**
 * Displays a brief accessible toast message at bottom of screen.
 */
let toastTimer = null;
export function showToast(message) {
  let el = document.getElementById('app-toast');
  if (!el) {
    el = h('div', { id: 'app-toast', className: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

/**
 * Copies text to clipboard with fallback and toast feedback.
 */
export async function copyToClipboard(text, successMsg = 'Copiado al portapapeles') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = h('textarea', { value: text });
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(successMsg);
    return true;
  } catch {
    showToast('No se pudo copiar automáticamente. Selecciona y copia el texto.');
    return false;
  }
}

/**
 * Opens an accessible One UI Bottom Sheet / Modal Dialog.
 */
export function openModal({ title, subtitle = '', body, actions = [] }) {
  closeModal();
  const closeBtn = h('button', { className: 'btn btn-icon', 'aria-label': 'Cerrar', onClick: closeModal }, '✕');
  const header = h(
    'div',
    { className: 'card-header' },
    h('div', {}, h('h2', {}, title), subtitle ? h('p', { className: 'text-muted', style: 'margin:4px 0 0' }, subtitle) : null),
    closeBtn
  );
  const footer = actions.length
    ? h('div', { className: 'row-flex', style: 'margin-top:16px;justify-content:flex-end' }, ...actions)
    : null;

  const sheet = h('div', { className: 'modal-sheet', role: 'dialog', 'aria-modal': 'true' }, header, body, footer);
  const backdrop = h(
    'div',
    {
      id: 'app-modal-backdrop',
      className: 'modal-backdrop',
      onClick: (e) => {
        if (e.target === backdrop) closeModal();
      },
    },
    sheet
  );
  document.body.appendChild(backdrop);
  return { close: closeModal };
}

export function closeModal() {
  document.getElementById('app-modal-backdrop')?.remove();
}

/**
 * Formats an ISO timestamp into readable local date/time.
 */
export function formatLocalDate(iso) {
  if (!iso) return 'No disponible';
  try {
    return new Date(iso).toLocaleDateString('es-ES', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    });
  } catch {
    return iso;
  }
}
