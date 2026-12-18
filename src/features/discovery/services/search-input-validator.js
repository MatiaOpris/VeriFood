/**
 * VeriFood v2 — Centralized Search Input Validation (Tier 2 Barcode & Tier 3 Product Name)
 *
 * Single shared validation layer consumed by popup UI, service worker, and discovery orchestrator.
 * Reuses GS1 check-digit and variable-weight guards from off-client.js.
 *
 * Guarantees:
 *  - Prevents barcode strings from accidentally running Tier 3 fuzzy product-name discovery.
 *  - Prevents product names or invalid GTINs from issuing useless Tier 2 OFF barcode requests.
 *  - Accepts legitimate product names containing numbers (e.g. "Coca-Cola Zero 500 ml",
 *    "7Days Croissant", "Kinder Bueno 2-pack").
 */

import {
  isValidGs1CheckDigit,
  isVariableWeightBarcode,
  normalizeBarcode
} from '../../../infrastructure/openfoodfacts/off-client.js';

export const BARCODE_FORMAT_BY_LENGTH = Object.freeze({
  8: 'GTIN-8',
  12: 'GTIN-12',
  13: 'GTIN-13',
  14: 'GTIN-14'
});

export const VALIDATION_MESSAGES = Object.freeze({
  BARCODE_EMPTY: 'Please enter a valid product barcode (8, 12, 13, or 14 digits).',
  BARCODE_PRODUCT_NAME: 'Please enter a valid product barcode. To search by product name, select Tier 3.',
  BARCODE_INVALID_CHARS: 'Please enter a valid product barcode using digits only (spaces and hyphens are permitted).',
  BARCODE_INVALID_LENGTH: 'Unsupported barcode length. Enter an 8, 12, 13, or 14-digit GTIN/EAN/UPC barcode.',
  BARCODE_INVALID_CHECK_DIGIT: 'Invalid barcode check digit. Please check the digits and try again.',
  BARCODE_VARIABLE_WEIGHT: 'In-store variable-weight barcodes (prefix 20–29) cannot be matched globally in Open Food Facts. Switch to Tier 3 to search by product name.',
  NAME_EMPTY: 'Please enter a product name to search.',
  NAME_LOOKS_LIKE_BARCODE: 'This looks like a product barcode. Switch to Barcode Search (Tier 2) to find the exact product record.',
  NAME_NUMERIC_ONLY: 'Please enter a product name rather than numbers only. To look up a barcode, switch to Barcode Search (Tier 2).',
  NAME_TOO_SHORT: 'Please enter a meaningful product name (at least 2 characters).'
});

/**
 * Classifies whether a string is a numeric/formatted barcode candidate and validates
 * its GTIN length, check digit, and variable-weight prefix.
 */
export function inspectBarcodeInput(rawInput) {
  const raw = String(rawInput ?? '');
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      trimmed: '',
      stripped: '',
      hasLetters: false,
      isFormattedNumericOnly: false,
      gtinFormat: null,
      validGtin: false,
      checkDigitValid: false,
      variableWeight: false,
      normalized: null,
      variants: []
    };
  }

  const hasLetters = /[a-zA-Z\u00C0-\u024F\u0400-\u04FF]/.test(trimmed);
  const stripped = trimmed.replace(/[\s\-]+/g, '');
  const isFormattedNumericOnly = /^\d+$/.test(stripped) && /^[\d\s\-]+$/.test(trimmed);
  const gtinFormat = isFormattedNumericOnly ? (BARCODE_FORMAT_BY_LENGTH[stripped.length] || null) : null;
  const checkDigitValid = Boolean(gtinFormat && isValidGs1CheckDigit(stripped));
  const variableWeight = Boolean(isFormattedNumericOnly && isVariableWeightBarcode(stripped));
  const norm = isFormattedNumericOnly ? normalizeBarcode(stripped) : { valid: false, normalized: null, variants: [] };

  return {
    trimmed,
    stripped,
    hasLetters,
    isFormattedNumericOnly,
    gtinFormat,
    validGtin: Boolean(norm.valid),
    checkDigitValid,
    variableWeight,
    normalized: norm.valid ? stripped : null,
    canonicalEan13: norm.normalized || null,
    variants: norm.variants || []
  };
}

/**
 * Validates Tier 2 manual barcode search input.
 */
export function validateBarcodeSearchInput(rawInput) {
  const info = inspectBarcodeInput(rawInput);

  if (!info.trimmed) {
    return {
      valid: false,
      mode: 'barcode',
      code: 'empty',
      message: VALIDATION_MESSAGES.BARCODE_EMPTY,
      normalizedValue: null,
      gtinFormat: null,
      suggestedMode: null,
      suggestedValue: null,
      switchLabel: null
    };
  }

  if (info.hasLetters) {
    return {
      valid: false,
      mode: 'barcode',
      code: 'looks_like_product_name',
      message: VALIDATION_MESSAGES.BARCODE_PRODUCT_NAME,
      normalizedValue: null,
      gtinFormat: null,
      suggestedMode: 'name',
      suggestedValue: info.trimmed,
      switchLabel: 'Switch to Product Name (Tier 3)'
    };
  }

  if (!info.isFormattedNumericOnly) {
    return {
      valid: false,
      mode: 'barcode',
      code: 'invalid_characters',
      message: VALIDATION_MESSAGES.BARCODE_INVALID_CHARS,
      normalizedValue: null,
      gtinFormat: null,
      suggestedMode: null,
      suggestedValue: null,
      switchLabel: null
    };
  }

  if (!info.gtinFormat) {
    return {
      valid: false,
      mode: 'barcode',
      code: 'invalid_length',
      message: VALIDATION_MESSAGES.BARCODE_INVALID_LENGTH,
      normalizedValue: null,
      gtinFormat: null,
      suggestedMode: null,
      suggestedValue: null,
      switchLabel: null
    };
  }

  if (!info.checkDigitValid) {
    return {
      valid: false,
      mode: 'barcode',
      code: 'invalid_check_digit',
      message: VALIDATION_MESSAGES.BARCODE_INVALID_CHECK_DIGIT,
      normalizedValue: null,
      gtinFormat: info.gtinFormat,
      suggestedMode: null,
      suggestedValue: null,
      switchLabel: null
    };
  }

  if (info.variableWeight) {
    return {
      valid: false,
      mode: 'barcode',
      code: 'variable_weight_prefix',
      message: VALIDATION_MESSAGES.BARCODE_VARIABLE_WEIGHT,
      normalizedValue: null,
      gtinFormat: info.gtinFormat,
      suggestedMode: 'name',
      suggestedValue: '',
      switchLabel: 'Switch to Product Name (Tier 3)'
    };
  }

  return {
    valid: true,
    mode: 'barcode',
    code: 'ok',
    message: null,
    normalizedValue: info.stripped,
    canonicalEan13: info.canonicalEan13,
    gtinFormat: info.gtinFormat,
    variants: info.variants,
    suggestedMode: null,
    suggestedValue: null,
    switchLabel: null
  };
}

/**
 * Validates Tier 3 manual product-name search input.
 * Rejects empty/whitespace and barcode-like/numeric-only input while permitting
 * legitimate product names containing numbers (e.g., "Coca-Cola Zero 500 ml",
 * "7Days Croissant", "Kinder Bueno 2-pack").
 */
export function validateProductNameSearchInput(rawInput) {
  const info = inspectBarcodeInput(rawInput);

  if (!info.trimmed) {
    return {
      valid: false,
      mode: 'name',
      code: 'empty',
      message: VALIDATION_MESSAGES.NAME_EMPTY,
      normalizedValue: null,
      suggestedMode: null,
      suggestedValue: null,
      switchLabel: null
    };
  }

  // Numeric-only (with optional spaces/hyphens) is never a product name
  if (info.isFormattedNumericOnly) {
    if (info.validGtin || (info.gtinFormat && info.checkDigitValid)) {
      return {
        valid: false,
        mode: 'name',
        code: 'looks_like_barcode',
        message: VALIDATION_MESSAGES.NAME_LOOKS_LIKE_BARCODE,
        normalizedValue: null,
        detectedBarcode: info.stripped,
        gtinFormat: info.gtinFormat,
        suggestedMode: 'barcode',
        suggestedValue: info.stripped,
        switchLabel: 'Switch to Barcode Search (Tier 2)'
      };
    }

    return {
      valid: false,
      mode: 'name',
      code: 'numeric_only',
      message: VALIDATION_MESSAGES.NAME_NUMERIC_ONLY,
      normalizedValue: null,
      detectedBarcode: info.gtinFormat ? info.stripped : null,
      gtinFormat: info.gtinFormat,
      suggestedMode: info.gtinFormat ? 'barcode' : null,
      suggestedValue: info.gtinFormat ? info.stripped : null,
      switchLabel: info.gtinFormat ? 'Switch to Barcode Search (Tier 2)' : null
    };
  }

  // Require at least 2 non-whitespace characters and at least one letter (reject punctuation-only)
  if (info.trimmed.length < 2 || !info.hasLetters) {
    return {
      valid: false,
      mode: 'name',
      code: 'too_short_or_no_letters',
      message: VALIDATION_MESSAGES.NAME_TOO_SHORT,
      normalizedValue: null,
      suggestedMode: null,
      suggestedValue: null,
      switchLabel: null
    };
  }

  return {
    valid: true,
    mode: 'name',
    code: 'ok',
    message: null,
    normalizedValue: info.trimmed.replace(/\s+/g, ' '),
    suggestedMode: null,
    suggestedValue: null,
    switchLabel: null
  };
}

/**
 * Unified validation entry point for both search modes ('barcode' | 'name').
 */
export function validateSearchInput(mode, rawInput) {
  return mode === 'name'
    ? validateProductNameSearchInput(rawInput)
    : validateBarcodeSearchInput(rawInput);
}
