/**
 * Shared Unicode & token normalization utilities.
 */

export function normalizeUnicode(text) {
  return String(text || '')
    .replace(/ß/g, 'ss')
    .replace(/[œŒ]/g, 'oe')
    .replace(/[æÆ]/g, 'ae')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeLookupKey(text) {
  return normalizeUnicode(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeENumber(text) {
  const m = String(text || '').trim().match(/^(?:e|ins)[\s\-]?(\d{3,4}[a-z]{0,2})$/i);
  if (!m) return null;
  return `E${m[1].toLowerCase()}`;
}
