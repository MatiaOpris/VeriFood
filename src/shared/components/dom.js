/**
 * Safe DOM creation helpers (textContent / createElement only — prevents DOM XSS).
 * Guards DOM methods gracefully so minimal Node test shims continue working cleanly.
 */

export function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

export function safeSetAttr(el, name, value) {
  if (el && typeof el.setAttribute === 'function' && value !== undefined && value !== null) {
    el.setAttribute(name, String(value));
  }
}

export function badgeClass(summaryBadge) {
  if (summaryBadge === 'Est.') return 'vf-grade-Est';
  if (summaryBadge === 'Limited Data') return 'vf-grade-Limited';
  if (['A', 'B', 'C', 'D', 'E'].includes(summaryBadge)) return `vf-grade-${summaryBadge}`;
  return 'vf-grade-Limited';
}

export function regChipClass(severity) {
  if (severity === 'high') return 'vf-chip-red';
  if (severity === 'medium') return 'vf-chip-amber';
  if (severity === 'low') return 'vf-chip-green';
  return 'vf-chip-neutral';
}

// Preserved alias for compatibility
export const regPillClass = regChipClass;

export function hormoneChipClass(level) {
  if (level === 'organic_prohibited' || level === 'label_claim' || level === 'regional_law') {
    return 'vf-chip-green';
  }
  if (level === 'not_disclosed_us_context') return 'vf-chip-amber';
  return 'vf-chip-neutral';
}

// Preserved alias for compatibility
export const hormonePillClass = hormoneChipClass;

export function originClarityChipClass(clarity) {
  if (clarity === 'Disclosed') return 'vf-chip-green';
  if (clarity === 'Manufacturing Only' || clarity === 'Vague Distributor Only') return 'vf-chip-amber';
  return 'vf-chip-neutral';
}

/**
 * Formats an internal fingerprint canonical key (e.g. `e340_potassium_phosphates` or `raw:oats`)
 * into a concise, human-readable ingredient label for the diagnostic comparison view.
 */
export function formatComparisonIngredient(key) {
  if (!key) return '';
  let label = String(key).trim();
  if (label.startsWith('raw:')) {
    label = label.slice(4);
  } else {
    label = label.replace(/_/g, ' ');
    label = label.replace(/^e(\d+[a-z]?)\s+/i, (_, num) => `E${num.toUpperCase()} `);
  }
  if (!label) return String(key);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
