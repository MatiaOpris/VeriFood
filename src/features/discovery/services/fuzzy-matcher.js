/**
 * VeriFood v2 — Tier 3 Cross-Database Fuzzy Discovery Engine (v0.2-experimental)
 *
 * Multilingual, attribute-aware entity resolution exclusively for Open Food Facts.
 * All weights, penalties, coverage minimums, and cutoffs are experimental until
 * calibrated against the labelled benchmark dataset.
 *
 * Similarity scores (0–100) are heuristic rankings, NOT probabilities.
 */

import { normalizeUnicode } from '../../../shared/utils/text.js';
import {
  GENERIC_WEIGHT_WORDS,
  STOP_WORDS,
  detectLanguage,
  normalizeMultilingualText
} from './multilingual-normalizer.js';
import {
  PRODUCT_TYPES,
  evaluateProductTypeCompatibility,
  getCanonicalSearchTerm,
  getProductFamily,
  getProductTypeMeta,
  inferProductTypeFromCategories
} from './product-taxonomy.js';
import { BARCODE_FORMAT_BY_LENGTH, inspectBarcodeInput } from './search-input-validator.js';
import { normalizeBarcode } from '../../../infrastructure/openfoodfacts/off-client.js';

export { normalizeUnicode, detectLanguage, normalizeMultilingualText, evaluateProductTypeCompatibility };

export const TIER3_WEIGHTS_V02_PREVIOUS = Object.freeze({
  version: 'v0.2-experimental',
  weightedJaccard: 0.19,
  tokenSimilarity: 0.14,
  charBigram: 0.08,
  brandSimilarity: 0.15,
  categorySimilarity: 0.10,
  variantSimilarity: 0.12,
  productTypeSimilarity: 0.14,
  baseIngredientSimilarity: 0.08,
  packagingSimilarity: 0.00
});

export const TIER3_WEIGHTS_EXPERIMENTAL = Object.freeze({
  version: 'v0.3-experimental',
  weightedJaccard: 0.18,
  tokenSimilarity: 0.13,
  charBigram: 0.07,
  brandSimilarity: 0.15,
  categorySimilarity: 0.10,
  variantSimilarity: 0.12,
  productTypeSimilarity: 0.14,
  baseIngredientSimilarity: 0.06,
  packagingSimilarity: 0.05
});

export const PACKAGING_SIMILARITY_CONFIG = Object.freeze({
  exactTolerance: 0.0001,
  bands: Object.freeze([
    { maxRelativeDiff: 0.0, similarity: 1.0 },
    { maxRelativeDiff: 0.05, similarity: 0.95 },
    { maxRelativeDiff: 0.15, similarity: 0.80 },
    { maxRelativeDiff: 0.30, similarity: 0.60 },
    { maxRelativeDiff: 0.50, similarity: 0.30 },
    { maxRelativeDiff: Infinity, similarity: 0.0 }
  ])
});

export const IDENTITY_DECISION_LABELS = Object.freeze({
  exact_barcode_match: 'Exact Barcode Match',
  strong_fuzzy_candidate: 'Strong Candidate',
  possible_fuzzy_candidate: 'Possible Candidate',
  weak_candidate: 'Weak Candidate',
  rejected_candidate: 'Rejected Candidate',
  identity_discrepancy: 'Identity Discrepancy'
});

export const TIER3_THRESHOLDS_EXPERIMENTAL = Object.freeze({
  brandPenaltyThreshold: 0.45,
  brandHardRejectThreshold: 0.42,
  brandMismatchPenalty: 25,
  incompatibleUnitPenalty: 8,
  explicitCrossMarketPenalty: 5,
  baristaSoftMismatchPenalty: 10,
  minCoverageReject: 0.45,
  minCoveragePossible: 0.50,
  minCoverageStrong: 0.65,
  minStructCoverageStrong: 0.25,
  strongMinScore: 85,
  possibleMinScore: 70,
  weakMinScore: 50,
  familyMaxScore: 84,
  strongAmbiguityMargin: 6,
  lowScoreAmbiguityMargin: 4
});

const PLANT_BASES = new Set(['oat', 'almond', 'soy', 'coconut', 'rice', 'pea', 'hazelnut', 'cashew']);
const ANIMAL_BASES = new Set(['cow_milk', 'beef', 'pork', 'chicken', 'turkey']);
const GRAIN_BASES = new Set(['wheat', 'corn', 'oat', 'rice']);
const ALL_BASES = new Set([...PLANT_BASES, ...ANIMAL_BASES, ...GRAIN_BASES]);

const EXPLICIT_FLAVORS = new Set(['vanilla', 'chocolate', 'strawberry', 'caramel', 'mango', 'berry', 'unflavored']);
const FORMULATION_KEYS = ['barista', 'original', 'greek', 'extra_virgin', 'light', 'skimmed', 'semi_skimmed', 'whole'];
const VARIANT_KEYS = ['sugar_free', 'sweetened', 'organic', 'gluten_free', 'lactose_free', 'salted', 'unsalted', 'high_protein', 'decaf', 'caffeinated'];

const CANONICAL_PRODUCT_TYPE_TOKENS = new Set([
  ...Object.keys(PRODUCT_TYPES),
  'biscuit', 'wafer', 'cake', 'pastry', 'milk', 'spreads'
]);

// Parent company -> consumer-facing brand relationships (parent <-> child only, never sibling <-> sibling)
const PARENT_BRAND_GROUPS = Object.freeze({
  ferrero: ['nutella', 'kinder', 'ferrero rocher', 'raffaello', 'tic tac', 'duplo', 'hanuta'],
  danone: ['alpro', 'activia', 'actimel', 'evian', 'volvic', 'aptamil', 'silk'],
  mondelez: ['oreo', 'milka', 'lu', 'toblerone', 'belvita', 'philadelphia', 'cadbury', 'tuc'],
  nestle: ['kitkat', 'nesquik', 'nescafe', 'maggi', 'smarties', 'lion', 'fitness'],
  pepsico: ['lays', 'doritos', 'quaker', 'tropicana', 'cheetos'],
  unilever: ['hellmanns', 'knorr', 'magnum', 'ben jerrys', 'lipton'],
  barilla: ['mulino bianco', 'wasa', 'harrys'],
  lactalis: ['president', 'galbani', 'parmalat'],
  kraft: ['heinz', 'kraft heinz', 'philadelphia'],
  mars: ['snickers', 'twix', 'bounty', 'maltesers']
});

const PACKAGING_MULTI_RE = /\b(\d{1,3})\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(kg|g|gr|mg|ml|cl|dl|l|oz|fl\s*oz|lb|lbs)\b/gi;
const PACKAGING_PACK_RE = /\b(?:pack\s+of\s+(\d{1,3})|(\d{1,3})\s*-?\s*pack|lot\s+de\s+(\d{1,3})|(\d{1,3})er\s*pack|(\d{1,3})\s*(?:ct|count|pcs|pieces?|buc|bucati|stueck|stuck))\b/gi;
const PACKAGING_PIECE_NOUN_RE = /\b(\d{1,3})\s+(biscuits?|cookies?|wafers?|bars?|sachets?|capsules?|slices?|tablets?|pods?|rolls?|bags?|pouches?|bottles?|cans?)\b/i;
const PACKAGING_SINGLE_RE = /\b(\d+(?:[.,]\d+)?)\s*(kg|g|gr|mg|ml|cl|dl|l|fl\s*oz|oz|lb|lbs|pt|qt|gal)\b/gi;

function normalizeUnit(val, rawUnit) {
  const u = rawUnit.replace(/\s+/g, '').toLowerCase();
  if (u === 'kg') return { value: val * 1000, family: 'mass', displayUnit: 'kg', normalizedUnit: 'g' };
  if (u === 'g' || u === 'gr') return { value: val, family: 'mass', displayUnit: 'g', normalizedUnit: 'g' };
  if (u === 'mg') return { value: val / 1000, family: 'mass', displayUnit: 'mg', normalizedUnit: 'g' };
  if (u === 'oz') return { value: val * 28.3495, family: 'mass', displayUnit: 'oz', normalizedUnit: 'g' };
  if (u === 'lb' || u === 'lbs') return { value: val * 453.592, family: 'mass', displayUnit: 'lb', normalizedUnit: 'g' };
  if (u === 'l') return { value: val * 1000, family: 'volume', displayUnit: 'l', normalizedUnit: 'ml' };
  if (u === 'dl') return { value: val * 100, family: 'volume', displayUnit: 'dl', normalizedUnit: 'ml' };
  if (u === 'cl') return { value: val * 10, family: 'volume', displayUnit: 'cl', normalizedUnit: 'ml' };
  if (u === 'ml') return { value: val, family: 'volume', displayUnit: 'ml', normalizedUnit: 'ml' };
  if (u === 'floz') return { value: val * 29.5735, family: 'volume', displayUnit: 'fl oz', normalizedUnit: 'ml' };
  if (u === 'pt') return { value: val * 473.176, family: 'volume', displayUnit: 'pt', normalizedUnit: 'ml' };
  if (u === 'qt') return { value: val * 946.353, family: 'volume', displayUnit: 'qt', normalizedUnit: 'ml' };
  if (u === 'gal') return { value: val * 3785.41, family: 'volume', displayUnit: 'gal', normalizedUnit: 'ml' };
  return { value: val, family: 'unknown', displayUnit: u, normalizedUnit: u };
}

function formatNormalizedQuantityLabel({ totalValue, unitValue, packCount, isMultipack, normalizedUnit }) {
  if (totalValue === null || totalValue === undefined) return null;
  const fmtNum = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
  const unit = normalizedUnit || '';
  if (isMultipack && packCount > 1 && unitValue !== null && unitValue !== undefined) {
    return `${fmtNum(totalValue)} ${unit} (${packCount} × ${fmtNum(unitValue)} ${unit})`.trim();
  }
  return `${fmtNum(totalValue)} ${unit}`.trim();
}

/**
 * Strips packaging quantities, weights, volumes, and multipack strings while retaining
 * structured normalized measurements AND a clean original-language title without quantities.
 */
export function extractAndStripPackaging(rawText) {
  const original = String(rawText || '').trim();
  let working = normalizeUnicode(original);
  let originalClean = original;
  let packCount = 1;
  let pieceCount = null;
  let fromMultipackExpr = false;
  let unitValue = null;
  let unitFamily = null; // 'mass' | 'volume' | 'count'
  let normalizedUnit = null;
  let displayValue = null;
  let displayUnit = null;
  const rawMatches = [];

  working = working.replace(PACKAGING_MULTI_RE, (m, cnt, val, unit) => {
    rawMatches.push(m.trim());
    packCount = Number(cnt) || 1;
    fromMultipackExpr = packCount > 1;
    const rawNum = Number(val.replace(',', '.'));
    const norm = normalizeUnit(rawNum, unit);
    unitValue = norm.value;
    unitFamily = norm.family;
    normalizedUnit = norm.normalizedUnit;
    displayValue = rawNum;
    displayUnit = norm.displayUnit;
    return ' ';
  });
  originalClean = originalClean.replace(PACKAGING_MULTI_RE, ' ');

  working = working.replace(PACKAGING_PACK_RE, (m, a, b, c, d, e) => {
    rawMatches.push(m.trim());
    const n = Number(a || b || c || d || e);
    if (n > 0) {
      pieceCount = n;
      if (!fromMultipackExpr && n > 1) packCount = n;
    }
    return ' ';
  });
  originalClean = originalClean.replace(PACKAGING_PACK_RE, ' ');

  working = working.replace(PACKAGING_SINGLE_RE, (m, val, unit) => {
    rawMatches.push(m.trim());
    const rawNum = Number(val.replace(',', '.'));
    const norm = normalizeUnit(rawNum, unit);
    if (unitValue === null) {
      unitValue = norm.value;
      unitFamily = norm.family;
      normalizedUnit = norm.normalizedUnit;
      displayValue = rawNum;
      displayUnit = norm.displayUnit;
    }
    return ' ';
  });
  originalClean = originalClean.replace(PACKAGING_SINGLE_RE, ' ');

  // Detect piece counts attached to food nouns (e.g. "6 biscuits", "12 cookies") WITHOUT stripping the product-type noun
  const pieceNounMatch = working.match(PACKAGING_PIECE_NOUN_RE);
  if (pieceNounMatch && pieceCount === null) {
    const n = Number(pieceNounMatch[1]);
    if (n > 0) {
      pieceCount = n;
      if (unitValue === null) {
        rawMatches.push(pieceNounMatch[0].trim());
      }
    }
  }

  let packaging;
  if (unitValue !== null) {
    const roundedUnit = Math.round(unitValue * 100) / 100;
    const totalVal = fromMultipackExpr
      ? Math.round(unitValue * packCount * 100) / 100
      : roundedUnit;
    packaging = {
      state: 'known',
      packCount: fromMultipackExpr ? packCount : (pieceCount || 1),
      pieceCount,
      isMultipack: fromMultipackExpr,
      unitValue: roundedUnit,
      totalValue: totalVal,
      unitFamily,
      normalizedUnit,
      displayValue,
      displayUnit,
      normalizedLabel: formatNormalizedQuantityLabel({
        totalValue: totalVal,
        unitValue: roundedUnit,
        packCount,
        isMultipack: fromMultipackExpr,
        normalizedUnit
      }),
      raw: rawMatches.join(' ')
    };
  } else if (pieceCount !== null && pieceCount > 0) {
    packaging = {
      state: 'known',
      packCount: pieceCount,
      pieceCount,
      isMultipack: false,
      unitValue: pieceCount,
      totalValue: pieceCount,
      unitFamily: 'count',
      normalizedUnit: 'pieces',
      displayValue: pieceCount,
      displayUnit: 'pieces',
      normalizedLabel: `${pieceCount} pieces`,
      raw: rawMatches.join(' ')
    };
  } else {
    packaging = {
      state: 'unknown',
      packCount: null,
      pieceCount: null,
      isMultipack: false,
      unitValue: null,
      totalValue: null,
      unitFamily: null,
      normalizedUnit: null,
      displayValue: null,
      displayUnit: null,
      normalizedLabel: null,
      raw: null
    };
  }

  const strippedOriginal = originalClean
    .replace(/[,;|/\-–—]+\s*$/g, '')
    .replace(/^\s*[,;|/\-–—]+/g, '')
    .replace(/\s*,\s*,/g, ',')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    strippedText: working.replace(/\s+/g, ' ').trim(),
    strippedOriginal,
    packaging
  };
}

function toPackagingSummary(pkg) {
  if (!pkg || pkg.state !== 'known') return null;
  return {
    raw: pkg.raw || null,
    normalizedValue: pkg.totalValue ?? pkg.unitValue ?? null,
    unitValue: pkg.unitValue ?? null,
    normalizedUnit: pkg.normalizedUnit || pkg.displayUnit || null,
    unitFamily: pkg.unitFamily || null,
    packCount: pkg.packCount ?? 1,
    isMultipack: Boolean(pkg.isMultipack),
    normalizedLabel: pkg.normalizedLabel || null
  };
}

/**
 * Calculates explicit packaging similarity between retailer and candidate packaging representations.
 *
 * Rules:
 *  - Compares total net weight (mass in g), total net volume (volume in ml), or piece counts (count).
 *  - Uses relativeDifference = abs(retailerQuantity - candidateQuantity) / retailerQuantity.
 *  - Never compares incompatible dimensions (e.g., g vs ml, pieces vs g); returns `not_comparable`
 *    with `similarity: null` so active score weights are renormalized instead of assigning 0%.
 *  - Missing retailer or candidate quantity returns `unknown` with `similarity: null`.
 */
export function calculatePackagingSimilarity(retailerPkgInput, candidatePkgInput, config = PACKAGING_SIMILARITY_CONFIG) {
  const rPkg = typeof retailerPkgInput === 'string'
    ? extractAndStripPackaging(retailerPkgInput).packaging
    : (retailerPkgInput || { state: 'unknown' });
  const cPkg = typeof candidatePkgInput === 'string'
    ? extractAndStripPackaging(candidatePkgInput).packaging
    : (candidatePkgInput || { state: 'unknown' });

  const retailerQuantity = toPackagingSummary(rPkg);
  const candidateQuantity = toPackagingSummary(cPkg);

  if (rPkg.state !== 'known' && cPkg.state !== 'known') {
    return {
      comparable: false,
      status: 'unknown',
      reason: 'missing_both_quantities',
      similarity: null,
      relativeDifference: null,
      retailerQuantity,
      candidateQuantity,
      note: null
    };
  }
  if (rPkg.state !== 'known') {
    return {
      comparable: false,
      status: 'unknown',
      reason: 'missing_retailer_quantity',
      similarity: null,
      relativeDifference: null,
      retailerQuantity,
      candidateQuantity,
      note: null
    };
  }
  if (cPkg.state !== 'known') {
    return {
      comparable: false,
      status: 'unknown',
      reason: 'missing_candidate_quantity',
      similarity: null,
      relativeDifference: null,
      retailerQuantity,
      candidateQuantity,
      note: null
    };
  }

  if (rPkg.unitFamily !== cPkg.unitFamily) {
    const isCountMismatch = rPkg.unitFamily === 'count' || cPkg.unitFamily === 'count';
    return {
      comparable: false,
      status: 'not_comparable',
      reason: isCountMismatch ? 'piece_count_vs_net_quantity' : 'incompatible_dimensions',
      similarity: null,
      relativeDifference: null,
      retailerQuantity,
      candidateQuantity,
      note: isCountMismatch
        ? `Packaging not directly comparable (${rPkg.normalizedLabel || rPkg.raw} vs. ${cPkg.normalizedLabel || cPkg.raw})`
        : `Incompatible unit type (${rPkg.unitFamily} vs. ${cPkg.unitFamily})`
    };
  }

  const rVal = rPkg.totalValue ?? rPkg.unitValue;
  const cVal = cPkg.totalValue ?? cPkg.unitValue;
  if (!Number.isFinite(rVal) || !Number.isFinite(cVal) || rVal <= 0 || cVal <= 0) {
    return {
      comparable: false,
      status: 'unknown',
      reason: 'missing_numeric_quantity',
      similarity: null,
      relativeDifference: null,
      retailerQuantity,
      candidateQuantity,
      note: null
    };
  }

  const relativeDifference = Math.abs(rVal - cVal) / rVal;
  const tolerance = config?.exactTolerance ?? 0.0001;
  const bands = Array.isArray(config?.bands) && config.bands.length > 0
    ? config.bands
    : PACKAGING_SIMILARITY_CONFIG.bands;

  let similarity = 0;
  if (relativeDifference <= tolerance) {
    similarity = 1.0;
  } else {
    for (const band of bands) {
      if (relativeDifference <= band.maxRelativeDiff) {
        similarity = band.similarity;
        break;
      }
    }
  }

  const roundedRelDiff = Math.round(relativeDifference * 10000) / 10000;
  const status = similarity >= 1.0 ? 'exact' : similarity >= 0.6 ? 'similar' : 'different';
  const note = status === 'exact'
    ? null
    : `Different pack size (${rPkg.raw || rPkg.normalizedLabel} vs. ${cPkg.raw || cPkg.normalizedLabel}, Δ${Math.round(relativeDifference * 100)}%)`;

  return {
    comparable: true,
    status,
    reason: null,
    similarity,
    relativeDifference: roundedRelDiff,
    retailerQuantity,
    candidateQuantity,
    note
  };
}

function classifyInspectedBarcodeReason(inspected) {
  if (!inspected || !inspected.trimmed) return 'missing';
  if (inspected.validGtin) return 'valid';
  if (inspected.hasLetters || !inspected.isFormattedNumericOnly) return 'invalid_characters';
  if (!inspected.gtinFormat) return 'unsupported_length';
  if (!inspected.checkDigitValid) return 'invalid_check_digit';
  if (inspected.variableWeight) return 'variable_weight_prefix';
  return 'invalid_barcode';
}

/**
 * Builds a structured, provenance-preserving barcode evidence record from retailer input
 * (page extraction result or listing fields). Manually entered Tier 3 queries are never
 * treated as retailer-extracted barcode evidence.
 */
export function buildRetailerBarcodeEvidence(input = {}) {
  const extraction = input.barcodeExtraction || null;
  const explicitOrigin = input.barcodeOrigin || extraction?.origin || null;

  if (input.manualTier3 === true || explicitOrigin === 'manual_tier3_entry' || explicitOrigin === 'manual_tier3_query') {
    return {
      originalValue: input.barcode ? String(input.barcode).trim() : null,
      normalizedGtin: null,
      equivalentGtins: [],
      identifierType: null,
      valid: false,
      validationStatus: 'manual_tier3_ignored',
      extractionSource: 'manual_tier3_input',
      sourceField: null,
      productAssociation: null,
      origin: 'manual_tier3_entry'
    };
  }

  if (extraction?.status === 'ambiguous_multiple_variants') {
    return {
      originalValue: null,
      normalizedGtin: null,
      equivalentGtins: [],
      identifierType: null,
      valid: false,
      validationStatus: 'ambiguous_multiple_variants',
      extractionSource: extraction.source || 'retailer_page',
      sourceField: extraction.sourceField || null,
      productAssociation: extraction.productAssociation || null,
      origin: explicitOrigin || 'retailer_page'
    };
  }

  const rawValue = input.barcode ?? extraction?.barcode ?? extraction?.originalValue ?? null;
  const rawStr = rawValue !== null && rawValue !== undefined ? String(rawValue).trim() : '';

  if (!rawStr) {
    const rejectedFirst = extraction?.rejectedCandidates?.[0] || null;
    if (extraction?.status === 'invalid_only' && rejectedFirst) {
      return {
        originalValue: rejectedFirst.rawValue || null,
        normalizedGtin: null,
        equivalentGtins: [],
        identifierType: null,
        valid: false,
        validationStatus: rejectedFirst.validationReason || 'invalid_barcode',
        extractionSource: rejectedFirst.source || extraction.source || null,
        sourceField: rejectedFirst.sourceField || extraction.sourceField || null,
        productAssociation: rejectedFirst.productAssociation || extraction.productAssociation || null,
        origin: explicitOrigin || 'retailer_page'
      };
    }
    return {
      originalValue: null,
      normalizedGtin: null,
      equivalentGtins: [],
      identifierType: null,
      valid: false,
      validationStatus: 'missing',
      extractionSource: extraction?.source || null,
      sourceField: extraction?.sourceField || null,
      productAssociation: extraction?.productAssociation || null,
      origin: 'none'
    };
  }

  const inspected = inspectBarcodeInput(rawStr);
  const norm = inspected.validGtin ? normalizeBarcode(inspected.stripped) : null;
  const valid = Boolean(inspected.validGtin && norm?.valid);
  const digits = valid ? inspected.stripped : null;

  return {
    originalValue: extraction?.originalValue || rawStr,
    normalizedGtin: valid ? norm.normalized : null,
    equivalentGtins: valid ? [...new Set([digits, norm.normalized, ...norm.variants])] : [],
    identifierType: valid ? (extraction?.identifierType || BARCODE_FORMAT_BY_LENGTH[digits.length] || null) : null,
    valid,
    validationStatus: classifyInspectedBarcodeReason(inspected),
    extractionSource: extraction?.source || (explicitOrigin === 'manual_entry' ? 'manual_entry' : 'retailer_input'),
    sourceField: extraction?.sourceField || null,
    productAssociation: extraction?.productAssociation || input.title || null,
    origin: explicitOrigin || 'retailer_page'
  };
}

/**
 * Compares validated retailer GTIN evidence directly against an OFF candidate's barcode.
 * Returns one of the explicit barcodeEvidence states:
 *   - 'exact_match'
 *   - 'different_valid_barcode'
 *   - 'missing_candidate_barcode'
 *   - 'invalid_source_barcode'
 *   - 'invalid_candidate_barcode'
 *   - 'not_available'
 */
export function evaluateBarcodeEvidence(retailerBarcodeEvidence, rawCandidateBarcode) {
  const rEv = retailerBarcodeEvidence || null;
  const candRaw = rawCandidateBarcode !== null && rawCandidateBarcode !== undefined
    ? String(rawCandidateBarcode).trim()
    : '';

  const candInspected = candRaw ? inspectBarcodeInput(candRaw) : null;
  const candNorm = candInspected?.validGtin ? normalizeBarcode(candInspected.stripped) : null;
  const candValid = Boolean(candInspected?.validGtin && candNorm?.valid);
  const candEquivalent = candValid
    ? [...new Set([candInspected.stripped, candNorm.normalized, ...candNorm.variants])]
    : [];

  const baseResult = {
    retailerGtin: rEv?.normalizedGtin || null,
    retailerOriginalValue: rEv?.originalValue || null,
    retailerIdentifierType: rEv?.identifierType || null,
    retailerValidationStatus: rEv?.validationStatus || 'missing',
    retailerExtractionSource: rEv?.extractionSource || null,
    retailerSourceField: rEv?.sourceField || null,
    retailerProductAssociation: rEv?.productAssociation || null,
    retailerOrigin: rEv?.origin || 'none',
    candidateGtin: candValid ? candNorm.normalized : null,
    candidateOriginalValue: candRaw || null,
    candidateIdentifierType: candValid ? (BARCODE_FORMAT_BY_LENGTH[candInspected.stripped.length] || null) : null,
    candidateValidationStatus: !candRaw ? 'missing' : classifyInspectedBarcodeReason(candInspected)
  };

  if (
    !rEv ||
    rEv.origin === 'none' ||
    rEv.validationStatus === 'missing' ||
    rEv.validationStatus === 'manual_tier3_ignored' ||
    rEv.validationStatus === 'ambiguous_multiple_variants'
  ) {
    return {
      ...baseResult,
      status: 'not_available',
      exactMatch: false,
      reason: rEv?.validationStatus || 'missing_retailer_barcode'
    };
  }

  if (!rEv.valid) {
    return {
      ...baseResult,
      status: 'invalid_source_barcode',
      exactMatch: false,
      reason: rEv.validationStatus || 'invalid_source_barcode'
    };
  }

  if (!candRaw) {
    return {
      ...baseResult,
      status: 'missing_candidate_barcode',
      exactMatch: false,
      reason: 'candidate_barcode_missing'
    };
  }

  if (!candValid) {
    return {
      ...baseResult,
      status: 'invalid_candidate_barcode',
      exactMatch: false,
      reason: classifyInspectedBarcodeReason(candInspected)
    };
  }

  const rSet = new Set(rEv.equivalentGtins?.length ? rEv.equivalentGtins : [rEv.normalizedGtin]);
  const isEqual = candEquivalent.some((v) => rSet.has(v));

  if (isEqual) {
    return {
      ...baseResult,
      status: 'exact_match',
      exactMatch: true,
      reason: 'validated_gtin_equality'
    };
  }

  return {
    ...baseResult,
    status: 'different_valid_barcode',
    exactMatch: false,
    reason: 'gtin_mismatch'
  };
}

function inferMarketFromInput(input) {
  if (input.explicitMarket) {
    return { value: normalizeUnicode(input.explicitMarket).trim(), state: 'known', confidence: 'explicit' };
  }
  if (Array.isArray(input.countriesTags) && input.countriesTags.length > 0) {
    const cleaned = input.countriesTags
      .map((t) => normalizeUnicode(String(t).replace(/^[a-z]{2}:/, '').replace(/-/g, ' ')).trim())
      .filter(Boolean);
    if (cleaned.length > 0) {
      return { value: cleaned, state: 'known', confidence: 'explicit' };
    }
  }
  const url = String(input.url || '').toLowerCase();
  const tldMap = [
    [/\.de(?:\/|$)/, 'germany'],
    [/\.fr(?:\/|$)/, 'france'],
    [/\.co\.uk(?:\/|$)/, 'united kingdom'],
    [/\.es(?:\/|$)/, 'spain'],
    [/\.it(?:\/|$)/, 'italy'],
    [/\.ro(?:\/|$)/, 'romania'],
    [/(?:walmart|target|wholefoodsmarket|kroger|instacart)\.com/, 'united states']
  ];
  for (const [re, country] of tldMap) {
    if (re.test(url)) {
      return { value: [country], state: 'known', confidence: 'inferred' };
    }
  }
  return { value: null, state: 'unknown', confidence: 'unknown' };
}

function parseBrandAliases(rawBrand, brandsTags = []) {
  const aliases = [];
  const pushAlias = (raw) => {
    const norm = normalizeUnicode(String(raw || '').replace(/^[a-z]{2,3}:/i, '').replace(/[-_]+/g, ' '))
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (norm && !aliases.includes(norm)) aliases.push(norm);
  };

  if (Array.isArray(rawBrand)) {
    for (const part of rawBrand) pushAlias(part);
  } else if (rawBrand) {
    for (const part of String(rawBrand).split(',')) {
      pushAlias(part);
    }
  }
  if (Array.isArray(brandsTags)) {
    for (const tag of brandsTags) {
      pushAlias(tag);
    }
  }
  return aliases;
}

function detectTitleProductType(titleNorm, titleSet, detectedBases) {
  const hasPlantBase = [...detectedBases].some((b) => PLANT_BASES.has(b));

  // 1. Explicit phrase-level types (highest priority — prevents single-word mistranslation)
  if (titleNorm.phraseTypes.length > 0) {
    let best = titleNorm.phraseTypes[0];
    // Refine generic 'spread' if title also gives hazelnut/chocolate signal
    if (best === 'spread') {
      if (detectedBases.has('hazelnut') || titleSet.has('hazelnut') || titleSet.has('peanut')) best = 'nut_spread';
      else if (titleSet.has('chocolate')) best = 'chocolate_spread';
    }
    return { type: best, source: `phrase:${titleNorm.matchedPhrases.find((p) => p.id)?.id || best}` };
  }

  // 2. Explicit token-level types (ordered from specific to generic)
  const orderedTokenTypes = [
    'biscuits',
    'wafers',
    'cakes_pastries',
    'chocolate_bar',
    'nut_spread',
    'chocolate_spread',
    'spread',
    'ice_cream',
    'yogurt',
    'cheese',
    'butter',
    'pasta',
    'sauce',
    'bread',
    'flour',
    'cereal',
    'juice',
    'jam',
    'coffee',
    'savory_snack',
    'honey'
  ];

  for (const t of orderedTokenTypes) {
    if (titleSet.has(t)) {
      if (t === 'spread') {
        if (detectedBases.has('hazelnut') || titleSet.has('hazelnut') || titleSet.has('peanut')) {
          return { type: 'nut_spread', source: 'title_token:spread+nut' };
        }
        if (titleSet.has('chocolate')) {
          return { type: 'chocolate_spread', source: 'title_token:spread+chocolate' };
        }
      }
      return { type: t, source: `title_token:${t}` };
    }
  }

  if (titleSet.has('oil') && !titleSet.has('olives')) {
    return { type: 'oil', source: 'title_token:oil' };
  }
  if (titleSet.has('olives')) {
    return { type: 'olives', source: 'title_token:olives' };
  }
  if (titleSet.has('plant_drink')) {
    return { type: 'plant_drink', source: 'title_token:plant_drink' };
  }
  if (
    hasPlantBase &&
    (titleSet.has('drink') || titleSet.has('milk') || titleSet.has('lait') || titleSet.has('milch') ||
      titleSet.has('lapte') || titleSet.has('leche') || titleSet.has('latte'))
  ) {
    return { type: 'plant_drink', source: 'title_context:plant_base+drink_or_milk' };
  }
  if (titleSet.has('dairy_milk') || (detectedBases.has('cow_milk') && !titleSet.has('cheese') && !titleSet.has('butter'))) {
    return { type: 'dairy_milk', source: 'title_context:dairy_milk' };
  }
  if (['beef', 'pork', 'chicken', 'turkey'].some((m) => detectedBases.has(m))) {
    return { type: 'meat', source: 'title_context:meat_base' };
  }
  if (titleSet.has('drink')) {
    return { type: hasPlantBase ? 'plant_drink' : 'drink', source: 'title_token:drink' };
  }
  if (titleSet.has('snacks')) {
    return { type: 'snacks', source: 'title_token:snacks' };
  }

  return { type: null, source: null };
}

/**
 * Extracts canonical representation and structured product attributes from a retailer listing
 * OR an Open Food Facts candidate record.
 */
export function normalizeProductEntity(input = {}) {
  const rawTitle = String(input.title || input.product_name || input.product_name_en || '').trim();
  const rawGenericName = String(input.generic_name || '').trim();
  const rawBrand = String(input.brand || input.brands || '').trim();
  const rawQuantity = String(input.quantity || input.packaging || '').trim();
  const rawCategoryTags = [
    ...(Array.isArray(input.categories_tags) ? input.categories_tags : []),
    ...(Array.isArray(input.breadcrumbs) ? input.breadcrumbs : [])
  ];
  const rawLabelTags = Array.isArray(input.labels_tags) ? input.labels_tags : [];

  const { strippedText: titleNoPkg, strippedOriginal: strippedOriginalTitle, packaging: titlePkg } = extractAndStripPackaging(rawTitle);
  const { packaging: explicitPkg } = extractAndStripPackaging(rawQuantity);
  const packaging = explicitPkg.state === 'known' ? explicitPkg : titlePkg;

  const langInfo = detectLanguage(rawTitle, input.url || '');
  const titleNorm = normalizeMultilingualText(titleNoPkg);
  const genericNorm = rawGenericName ? normalizeMultilingualText(rawGenericName) : null;

  const extraTagText = [...rawLabelTags, ...rawCategoryTags]
    .map((t) => String(t).replace(/^[a-z]{2,3}:/i, '').replace(/[-_]+/g, ' '))
    .join(' ');
  const tagNorm = normalizeMultilingualText(extraTagText);

  // Strip raw 8-14 digit barcode strings from lexical tokens (barcodes are supporting metadata, never lexical terms)
  const isRawBarcodeToken = (tok) => /^\d{8,14}$/.test(tok);
  const titleTokens = titleNorm.canonicalTokens.filter((t) => !isRawBarcodeToken(t));
  const tagTokens = tagNorm.canonicalTokens.filter((t) => !isRawBarcodeToken(t));
  const allTokens = [...new Set([...titleTokens, ...(genericNorm?.canonicalTokens || []).filter((t) => !isRawBarcodeToken(t)), ...tagTokens])];
  const titleSet = new Set(titleTokens);
  const allSet = new Set(allTokens);

  // Brands (preserve all comma-separated brands and OFF brands_tags for parent vs consumer matching)
  const brandAliases = parseBrandAliases(rawBrand, input.brands_tags || []);
  const primaryBrandNorm = brandAliases[0] || '';
  const brand = primaryBrandNorm
    ? { value: primaryBrandNorm, aliases: brandAliases, state: 'known' }
    : { value: null, aliases: [], state: 'unknown' };

  const brandTokenSet = new Set();
  for (const alias of brandAliases) {
    for (const part of alias.split(/\s+/)) {
      if (part) brandTokenSet.add(part);
    }
  }

  // Base ingredients (context-resolved; ambiguous "milk" stays unknown unless dairy or plant base resolves it)
  const detectedBases = new Set(titleNorm.phraseBases);
  for (const t of titleTokens) {
    if (ALL_BASES.has(t)) detectedBases.add(t);
  }
  if (detectedBases.size === 0 && genericNorm) {
    for (const t of genericNorm.canonicalTokens) {
      if (ALL_BASES.has(t)) detectedBases.add(t);
    }
  }
  if (detectedBases.size === 0) {
    for (const t of tagTokens) {
      if (ALL_BASES.has(t)) detectedBases.add(t);
    }
  }

  const baseIngredient = detectedBases.size > 0
    ? { value: [...detectedBases].sort(), state: 'known' }
    : { value: null, state: 'unknown' };

  // Product type: combine title evidence (primary), generic_name (secondary), and specificity-ranked OFF categories_tags
  const titleTypeResult = detectTitleProductType(titleNorm, titleSet, detectedBases);
  const genericTypeResult = !titleTypeResult.type && genericNorm
    ? detectTitleProductType(genericNorm, new Set(genericNorm.canonicalTokens), detectedBases)
    : { type: null, source: null };
  const categoryTypeResult = inferProductTypeFromCategories(rawCategoryTags);

  let detectedType = titleTypeResult.type;
  let detectedTypeSource = titleTypeResult.source;

  if (!detectedType && genericTypeResult.type) {
    detectedType = genericTypeResult.type;
    detectedTypeSource = `generic_name:${genericTypeResult.source}`;
  }
  if (!detectedType && categoryTypeResult.type) {
    detectedType = categoryTypeResult.type;
    detectedTypeSource = `categories_tags:${categoryTypeResult.matchedTags[0] || categoryTypeResult.type}`;
  } else if (detectedType === 'spread' && (categoryTypeResult.type === 'nut_spread' || categoryTypeResult.type === 'chocolate_spread')) {
    detectedType = categoryTypeResult.type;
    detectedTypeSource = `${detectedTypeSource}+categories_tags:${categoryTypeResult.type}`;
  } else if (detectedType === 'snacks' && categoryTypeResult.type && categoryTypeResult.specificity >= 2 && categoryTypeResult.type !== 'snacks') {
    detectedType = categoryTypeResult.type;
    detectedTypeSource = `categories_tags:${categoryTypeResult.type}`;
  }

  const productType = detectedType
    ? { value: detectedType, state: 'known', source: detectedTypeSource }
    : { value: null, state: 'unknown', source: null };

  const familyName = detectedType ? getProductFamily(detectedType) : null;
  const productFamily = familyName
    ? { value: familyName, state: 'known' }
    : { value: null, state: 'unknown' };

  // Category concepts
  const catSet = new Set();
  const typeMeta = getProductTypeMeta(detectedType);
  if (typeMeta) {
    catSet.add(typeMeta.compatibilityGroup);
    catSet.add(typeMeta.productFamily);
  }
  for (const rawCat of rawCategoryTags) {
    const c = normalizeUnicode(String(rawCat).replace(/^[a-z]{2,3}:/i, '').replace(/[-_]+/g, ' ')).trim();
    if (c) catSet.add(c);
  }
  const category = catSet.size > 0
    ? { value: [...catSet], state: 'known' }
    : { value: null, state: 'unknown' };

  // Formulations
  const formulations = [];
  for (const f of FORMULATION_KEYS) {
    if (allSet.has(f) || titleNorm.phraseFormulations.includes(f)) formulations.push(f);
  }

  // Important variants
  const variants = [];
  for (const v of VARIANT_KEYS) {
    if (allSet.has(v) || titleNorm.phraseVariants.includes(v)) variants.push(v);
  }
  if (/\bcaffeinated\b/i.test(rawTitle) && !allSet.has('decaf')) {
    if (!variants.includes('caffeinated')) variants.push('caffeinated');
  }

  // Flavors (title first; specific category tags fallback only if title has no explicit flavor)
  const flavors = [];
  for (const fl of EXPLICIT_FLAVORS) {
    if (titleSet.has(fl) || titleNorm.phraseDescriptors.includes(fl)) {
      if (!flavors.includes(fl)) flavors.push(fl);
    }
  }
  if (flavors.length === 0 && rawCategoryTags.length > 0) {
    const specificTagFlavorSet = new Set(
      rawCategoryTags
        .filter((t) => !/cocoa-and-its-products|confectioneries/i.test(String(t)))
        .flatMap((t) => normalizeMultilingualText(String(t).replace(/^[a-z]{2,3}:/i, '').replace(/[-_]+/g, ' ')).canonicalTokens)
    );
    for (const fl of EXPLICIT_FLAVORS) {
      if (fl !== 'unflavored' && specificTagFlavorSet.has(fl)) {
        flavors.push(fl);
      }
    }
  }

  // Descriptors (distinguishing flavors + non-base descriptors for query generation & inspection)
  const descriptors = [...new Set([
    ...flavors.filter((f) => f !== 'unflavored'),
    ...titleNorm.phraseDescriptors.filter((d) => d !== 'unflavored')
  ])];

  // Subject tokens: distinctive tokens in title not consumed by product type, base, flavor, variant, or generic words
  const descriptorAndVariantSet = new Set([...descriptors, ...formulations, ...variants, ...detectedBases]);
  const subjectTokens = [];
  for (const tok of titleTokens) {
    if (
      STOP_WORDS.has(tok) ||
      GENERIC_WEIGHT_WORDS.has(tok) ||
      CANONICAL_PRODUCT_TYPE_TOKENS.has(tok) ||
      descriptorAndVariantSet.has(tok) ||
      /^\d+$/.test(tok)
    ) {
      continue;
    }
    if (!subjectTokens.includes(tok)) subjectTokens.push(tok);
  }

  const market = inferMarketFromInput(input);
  const barcodeEvidence = buildRetailerBarcodeEvidence(input);
  const quantity = packaging.state === 'known'
    ? { value: packaging.displayValue ?? packaging.unitValue, unit: packaging.displayUnit || packaging.unitFamily, raw: packaging.raw }
    : null;

  return {
    rawTitle,
    originalTitle: rawTitle,
    strippedOriginalTitle,
    language: langInfo.language,
    languageSource: langInfo.source,
    originalTokens: titleNorm.originalTokens,
    canonicalTitle: titleTokens.join(' '),
    tokens: titleTokens,
    subjectTokens,
    brandTokenSet,
    brand,
    productType,
    productFamily,
    category,
    baseIngredient,
    descriptors: descriptors.length > 0 ? { value: descriptors, state: 'known' } : { value: [], state: 'unknown' },
    formulation: formulations.length > 0 ? { value: formulations, state: 'known' } : { value: [], state: 'unknown' },
    variants: variants.length > 0 ? { value: variants, state: 'known' } : { value: [], state: 'unknown' },
    flavor: flavors.length > 0 ? { value: flavors, state: 'known' } : { value: [], state: 'unknown' },
    packaging,
    quantity,
    market,
    barcodeEvidence,
    matchedPhrases: titleNorm.matchedPhrases,
    normalizationTrace: titleNorm.normalizationTrace
  };
}

function dedupePhraseWords(parts) {
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    for (const w of String(part || '').trim().split(/\s+/)) {
      if (!w) continue;
      const key = normalizeUnicode(w);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(w);
    }
  }
  return out.join(' ').trim();
}

function normalizeQueryKey(queryStr) {
  return normalizeUnicode(queryStr).replace(/[^a-z0-9]+/g, ' ').trim();
}

function buildCanonicalTypeQueryPhrase(entity) {
  if (entity.productType.state !== 'known') return '';
  const type = entity.productType.value;
  const base = entity.baseIngredient.state === 'known' ? entity.baseIngredient.value[0] : '';

  if (type === 'plant_drink') {
    return base ? `${base} drink` : 'plant drink';
  }
  if (type === 'dairy_milk') {
    return 'milk';
  }
  if (type === 'nut_spread') {
    return base ? `${base} spread` : 'hazelnut spread';
  }
  if (type === 'meat') {
    return base || 'meat';
  }
  return getCanonicalSearchTerm(type);
}

/**
 * Generates complementary, deduplicated multilingual search queries from a canonical product entity.
 *
 * Strategy:
 *  1. Brand/subject + canonical product type (high-recall canonical anchor, e.g. "nutella biscuits")
 *  2. Brand/subject + distinguishing descriptors + canonical product type (e.g. "nutella chocolate biscuits")
 *  3. Original-language query with packaging stripped (e.g. "Biscuiti cu ciocolata Nutella")
 *  4. Reordered descriptor + product type + brand/subject OR broader canonical fallback
 *  5. Structured brand + category Search-a-licious Lucene query (e.g. brands:"xx:nutella" categories:"en:biscuits")
 *  6. Optional quantity-refined query (lowest priority, never dominates core queries)
 *  Optional: OFF API v2 structured taxonomy query when explicitly enabled via `includeStructuredV2: true`.
 */
export function buildSearchQueries(entity, options = {}) {
  const maxQueries = Math.max(1, options.maxQueries ?? 5);
  const includeQuantityQuery = options.includeQuantityQuery !== false;
  const includeStructuredSearch = options.includeStructuredSearch !== false;
  const includeStructuredV2 = Boolean(options.includeStructuredV2);

  const queries = [];
  const seenExact = new Set();

  const addKeywordQuery = (rawQuery, strategy, extra = {}) => {
    const cleaned = String(rawQuery || '').replace(/\s+/g, ' ').trim();
    const key = normalizeQueryKey(cleaned);
    if (!key || key.length < 2) return false;
    const words = key.split(' ');
    // Reject single generic/flavor-only queries like "chocolate" or "product"
    if (words.length === 1 && (GENERIC_WEIGHT_WORDS.has(words[0]) || EXPLICIT_FLAVORS.has(words[0]))) {
      return false;
    }
    if (seenExact.has(key)) return false;
    seenExact.add(key);
    queries.push({
      type: 'search_a_licious',
      strategy,
      query: cleaned,
      ...extra
    });
    return true;
  };

  const brand = entity.brand?.state === 'known' ? entity.brand.value : '';
  const subjectFallback = (entity.subjectTokens || []).slice(0, 2).join(' ');
  const primarySubject = brand || subjectFallback;

  const canonicalTypePhrase = buildCanonicalTypeQueryPhrase(entity);
  const genericTypeFallback =
    entity.productType?.value === 'nut_spread' || entity.productType?.value === 'chocolate_spread'
      ? 'spread'
      : '';

  const descriptorCandidates = [
    ...(entity.descriptors?.value || []),
    ...(entity.formulation?.value || []).filter((f) => f !== 'original').map((f) => f.replace(/_/g, ' ')),
    ...(entity.variants?.value || [])
      .filter((v) => v === 'organic' || v === 'sugar_free' || v === 'salted' || v === 'unsalted' || v === 'decaf')
      .map((v) => v.replace(/_/g, ' '))
  ];
  const typeWords = new Set(normalizeQueryKey(canonicalTypePhrase).split(' ').filter(Boolean));
  const descriptors = [];
  for (const d of descriptorCandidates) {
    const dk = normalizeQueryKey(d);
    if (!dk || typeWords.has(dk) || descriptors.includes(d)) continue;
    descriptors.push(d);
    if (descriptors.length >= 2) break;
  }

  const originalCleaned = String(entity.strippedOriginalTitle || entity.rawTitle || '')
    .replace(/\b\d{8,14}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 12)
    .join(' ');

  // 1. Brand/subject + canonical product type (omits descriptors/quantities so concise OFF titles match!)
  if (primarySubject && canonicalTypePhrase) {
    addKeywordQuery(
      dedupePhraseWords([primarySubject, canonicalTypePhrase]),
      'brand_product_type'
    );
  }

  // 2. Brand/subject + descriptors + canonical product type (or brand + core non-generic tokens if type unknown)
  if (primarySubject && canonicalTypePhrase && descriptors.length > 0) {
    addKeywordQuery(
      dedupePhraseWords([primarySubject, ...descriptors, canonicalTypePhrase]),
      'brand_descriptor_type'
    );
  } else if (primarySubject && !canonicalTypePhrase) {
    const coreNonGeneric = (entity.tokens || [])
      .filter((t) => !entity.brandTokenSet?.has(t) && !GENERIC_WEIGHT_WORDS.has(t))
      .map((t) => t.replace(/_/g, ' '))
      .slice(0, 4);
    if (coreNonGeneric.length > 0) {
      addKeywordQuery(
        dedupePhraseWords([primarySubject, ...coreNonGeneric]),
        'brand_core_canonical'
      );
    }
  } else if (!primarySubject && canonicalTypePhrase) {
    addKeywordQuery(
      dedupePhraseWords([...descriptors, canonicalTypePhrase]),
      'descriptor_product_type'
    );
  }

  // 3. Always retain an original-language query (when non-redundant)
  if (originalCleaned) {
    const origKey = normalizeQueryKey(originalCleaned);
    if (seenExact.has(origKey)) {
      const existing = queries.find((q) => normalizeQueryKey(q.query) === origKey);
      if (existing) existing.includesOriginalLanguage = true;
    } else {
      addKeywordQuery(originalCleaned, 'original_language', {
        language: entity.language || 'unknown',
        includesOriginalLanguage: true
      });
    }
  }

  // 4. Complementary reordered / broader query (descriptor + product type + subject, or generic spread fallback)
  if (primarySubject && genericTypeFallback) {
    addKeywordQuery(
      dedupePhraseWords([primarySubject, genericTypeFallback]),
      'brand_generic_type'
    );
  }
  if (primarySubject && canonicalTypePhrase && descriptors.length > 0) {
    addKeywordQuery(
      dedupePhraseWords([...descriptors, canonicalTypePhrase, primarySubject]),
      'descriptor_type_brand'
    );
  } else if (!canonicalTypePhrase && primarySubject) {
    addKeywordQuery(primarySubject, 'subject_fallback');
  } else if (canonicalTypePhrase && descriptors.length > 0 && !primarySubject) {
    addKeywordQuery(
      dedupePhraseWords([canonicalTypePhrase, ...descriptors]),
      'type_descriptor_fallback'
    );
  }

  // 5. Structured brand + category query using verified Search-a-licious Lucene syntax
  if (includeStructuredSearch && primarySubject && entity.productType?.state === 'known') {
    const meta = getProductTypeMeta(entity.productType.value);
    if (meta?.offCategoryTag) {
      const brandSlug = normalizeQueryKey(primarySubject).replace(/\s+/g, '-');
      if (brandSlug) {
        const salStructured = `brands:"xx:${brandSlug}" categories:"en:${meta.offCategoryTag}"`;
        queries.push({
          type: 'search_a_licious_structured',
          strategy: 'structured_brand_category',
          query: salStructured,
          brandTag: brandSlug,
          categoryTag: meta.offCategoryTag
        });
      }
    }
  }

  // 6. Optional packaging-qualified query (low priority, never ahead of core identity queries)
  if (
    includeQuantityQuery &&
    primarySubject &&
    canonicalTypePhrase &&
    entity.packaging?.state === 'known' &&
    entity.packaging.displayValue &&
    entity.packaging.displayUnit
  ) {
    const qtyStr = `${entity.packaging.displayValue} ${entity.packaging.displayUnit}`;
    addKeywordQuery(
      dedupePhraseWords([primarySubject, canonicalTypePhrase, qtyStr]),
      'brand_type_quantity'
    );
  }

  // Fallback if everything above was empty
  if (queries.length === 0 && entity.canonicalTitle) {
    addKeywordQuery(entity.canonicalTitle, 'canonical_fallback');
  }

  // Optional legacy API v2 structured taxonomy query (opt-in because anonymous /api/v2/search returns HTTP 503)
  if (includeStructuredV2 && brand && entity.productType?.state === 'known') {
    const meta = getProductTypeMeta(entity.productType.value);
    if (meta?.offCategoryTag) {
      const brandSlug = brand.replace(/\s+/g, '-');
      queries.push({
        type: 'v2_structured',
        strategy: 'v2_structured_taxonomy',
        brandTag: brandSlug,
        categoryTag: meta.offCategoryTag
      });
    }
  }

  return queries.slice(0, maxQueries);
}

/**
 * Deduplicates OFF candidates by normalized barcode, retaining the most complete/recent record
 * while preserving the union of all search queries that retrieved each candidate.
 * Never filters out candidates lacking ingredients_text before identity scoring.
 */
export function deduplicateCandidates(candidates = []) {
  const byCode = new Map();
  const querySourcesByCode = new Map();

  for (const c of candidates) {
    if (!c || !c.code) continue;
    const key = String(c.code).replace(/\D/g, '');
    if (!key) continue;

    // Track query provenance without mutating caller input
    const incomingQueries = Array.isArray(c._retrievedByQueries)
      ? c._retrievedByQueries
      : c._retrievedByQuery
        ? [c._retrievedByQuery]
        : [];
    const existingSources = querySourcesByCode.get(key) || [];
    for (const qLabel of incomingQueries) {
      if (qLabel && !existingSources.includes(qLabel)) existingSources.push(qLabel);
    }
    querySourcesByCode.set(key, existingSources);

    const existing = byCode.get(key);
    if (!existing) {
      byCode.set(key, c);
      continue;
    }

    const scoreCompleteness = (p) =>
      (p.product_name ? 1 : 0) +
      (p.brands ? 1 : 0) +
      (Array.isArray(p.ingredients) && p.ingredients.length ? 2 : 0) +
      (p.ingredients_text ? 1 : 0) +
      (Array.isArray(p.categories_tags) && p.categories_tags.length ? 1 : 0);

    const existingScore = scoreCompleteness(existing);
    const newScore = scoreCompleteness(c);
    if (newScore > existingScore || (newScore === existingScore && (c.last_modified_t || 0) > (existing.last_modified_t || 0))) {
      byCode.set(key, c);
    }
  }

  const results = [];
  for (const [key, cand] of byCode.entries()) {
    const sources = querySourcesByCode.get(key) || [];
    results.push(sources.length > 0 ? { ...cand, _retrievedByQueries: sources } : cand);
  }
  return results;
}

function charBigrams(str) {
  const compact = normalizeUnicode(str).replace(/[^a-z0-9]/g, '');
  if (compact.length < 2) return [];
  const res = [];
  for (let i = 0; i < compact.length - 1; i++) {
    res.push(compact.slice(i, i + 2));
  }
  return res;
}

function multisetDice(listA, listB) {
  if (!listA.length || !listB.length) return null;
  const countsA = new Map();
  for (const x of listA) countsA.set(x, (countsA.get(x) || 0) + 1);
  let overlap = 0;
  for (const x of listB) {
    const c = countsA.get(x) || 0;
    if (c > 0) {
      overlap++;
      countsA.set(x, c - 1);
    }
  }
  return (2 * overlap) / (listA.length + listB.length);
}

function computeWeightedJaccard(q, c) {
  if (!q.tokens.length || !c.tokens.length) return null;
  const setQ = new Set(q.tokens);
  const setC = new Set(c.tokens);
  const union = new Set([...setQ, ...setC]);

  const tokenWeight = (t) => {
    if (GENERIC_WEIGHT_WORDS.has(t)) return 0.3;
    // Product identity tokens carry highest lexical weight
    if (CANONICAL_PRODUCT_TYPE_TOKENS.has(t)) return 1.8;
    // Down-weight brand tokens inside lexical overlap to reduce collinearity with Brand component
    if (q.brandTokenSet.has(t) || c.brandTokenSet.has(t)) return 0.5;
    if (ALL_BASES.has(t) || EXPLICIT_FLAVORS.has(t) || t === 'barista' || t === 'sugar_free') return 1.5;
    return 1.0;
  };

  let num = 0;
  let den = 0;
  for (const t of union) {
    const w = tokenWeight(t);
    den += w;
    if (setQ.has(t) && setC.has(t)) num += w;
  }
  return den > 0 ? num / den : null;
}

function computeTokenSimilarity(q, c) {
  if (!q.tokens.length || !c.tokens.length) return null;
  const setQ = new Set(q.tokens);
  const setC = new Set(c.tokens);
  let inter = 0;
  for (const t of setQ) if (setC.has(t)) inter++;
  const dice = (2 * inter) / (setQ.size + setC.size);
  const minOverlap = inter / Math.min(setQ.size, setC.size);
  return 0.5 * dice + 0.5 * minOverlap;
}

function stripBrandSuffix(b) {
  return b.replace(/(?:\s+|(?<=[a-z]{3}))(?:brand|foods|food|company|corp|inc|ltd|gmbh|ab|sas|srl|sa|technical\s+services)$/i, '').trim() || b;
}

function checkParentChildBrandRelation(brandA, brandB, tokensA, tokensB) {
  const isParentOf = (parent, child) => {
    const children = PARENT_BRAND_GROUPS[parent];
    if (!children) return false;
    return children.some((ch) => ch === child || child.startsWith(`${ch} `) || child.includes(ch));
  };

  if (isParentOf(brandA, brandB)) {
    // A is parent (e.g. ferrero), B is consumer brand (e.g. nutella)
    const childConfirmedInTitleA = tokensA.some((t) => brandB.split(' ').includes(t));
    return childConfirmedInTitleA ? 0.95 : 0.75;
  }
  if (isParentOf(brandB, brandA)) {
    // B is parent (e.g. ferrero), A is consumer brand (e.g. nutella)
    const childConfirmedInTitleB = tokensB.some((t) => brandA.split(' ').includes(t));
    return childConfirmedInTitleB ? 0.95 : 0.75;
  }
  return null;
}

function computeBrandSimilarity(q, c) {
  if (q.brand.state !== 'known' || c.brand.state !== 'known') return null;

  const aliasesQ = (q.brand.aliases?.length ? q.brand.aliases : [q.brand.value]).map(stripBrandSuffix);
  const aliasesC = (c.brand.aliases?.length ? c.brand.aliases : [c.brand.value]).map(stripBrandSuffix);

  let best = 0;
  for (const bQ of aliasesQ) {
    for (const bC of aliasesC) {
      if (!bQ || !bC) continue;
      if (bQ === bC) return 1.0;

      // Whole-word containment (e.g. "nutella" vs "nutella biscuits")
      const wordsQ = bQ.split(/\s+/);
      const wordsC = bC.split(/\s+/);
      if (
        (wordsQ.length === 1 && wordsC.includes(bQ)) ||
        (wordsC.length === 1 && wordsQ.includes(bC))
      ) {
        best = Math.max(best, 0.92);
        continue;
      }

      if (bQ.includes(bC) || bC.includes(bQ)) {
        best = Math.max(best, 0.85);
        continue;
      }

      const parentRel = checkParentChildBrandRelation(bQ, bC, q.tokens, c.tokens);
      if (parentRel !== null) {
        best = Math.max(best, parentRel);
        continue;
      }

      const dice = multisetDice(charBigrams(bQ), charBigrams(bC)) ?? 0;
      best = Math.max(best, dice);
    }
  }
  return best;
}

function computeCategorySimilarity(q, c, typeCompat) {
  if (q.category.state !== 'known' || c.category.state !== 'known') return null;
  if (typeCompat?.status === 'incompatible') return 0.0;

  const setQ = new Set(q.category.value);
  const setC = new Set(c.category.value);
  for (const x of setQ) {
    if (setC.has(x)) return 1.0;
  }
  // Check shared meaningful category words
  const wordsQ = new Set(q.category.value.join(' ').split(/\s+/).filter((w) => w.length > 3));
  const wordsC = new Set(c.category.value.join(' ').split(/\s+/).filter((w) => w.length > 3));
  let shared = 0;
  for (const w of wordsQ) if (wordsC.has(w)) shared++;
  if (shared > 0) return 0.6;
  return 0.0;
}

function computeVariantSimilarity(q, c) {
  const vQ = new Set([...q.formulation.value, ...q.variants.value, ...q.flavor.value]);
  const vC = new Set([...c.formulation.value, ...c.variants.value, ...c.flavor.value]);
  if (vQ.size === 0 && vC.size === 0) return null;
  if (vQ.size === 0 || vC.size === 0) return 0.25; // asymmetric omission penalty
  let inter = 0;
  for (const v of vQ) if (vC.has(v)) inter++;
  const union = new Set([...vQ, ...vC]).size;
  return union > 0 ? inter / union : 0;
}

function computeBaseIngredientSimilarity(q, c) {
  if (q.baseIngredient.state !== 'known' || c.baseIngredient.state !== 'known') return null;
  const setQ = new Set(q.baseIngredient.value);
  const setC = new Set(c.baseIngredient.value);
  let inter = 0;
  for (const b of setQ) if (setC.has(b)) inter++;
  const union = new Set([...setQ, ...setC]).size;
  return union > 0 ? inter / union : 0;
}

/**
 * Evaluates hard contradictions (override numerical score -> Rejected Candidate).
 * Missing attributes (`unknown`) NEVER trigger a contradiction.
 */
function detectHardContradictions(q, c, brandSim, typeCompat) {
  const reasons = [];

  // 1. Disjoint known base ingredients (e.g. oat vs almond, beef vs pork)
  if (q.baseIngredient.state === 'known' && c.baseIngredient.state === 'known') {
    const overlap = q.baseIngredient.value.some((b) => c.baseIngredient.value.includes(b));
    if (!overlap) {
      reasons.push(`incompatible_base_ingredient:${q.baseIngredient.value.join('+')}_vs_${c.baseIngredient.value.join('+')}`);
    }
  }

  // 2. Incompatible product types / mutually exclusive product families (e.g. biscuits vs spread)
  if (typeCompat?.hardContradiction && typeCompat.reason) {
    reasons.push(typeCompat.reason);
  }

  // 3. Mutually exclusive explicit polar variants (NOT barista vs light/skimmed, NOT espresso vs decaf!)
  const vQ = new Set(q.variants.value);
  const vC = new Set(c.variants.value);
  const polarPairs = [
    ['sugar_free', 'sweetened'],
    ['salted', 'unsalted'],
    ['decaf', 'caffeinated']
  ];
  for (const [a, b] of polarPairs) {
    if ((vQ.has(a) && vC.has(b)) || (vQ.has(b) && vC.has(a))) {
      reasons.push(`contradictory_variant:${a}_vs_${b}`);
    }
  }

  // Explicit mutually exclusive flavors when both specify flavors
  if (q.flavor.state === 'known' && c.flavor.state === 'known') {
    const sharedFlavor = q.flavor.value.some((f) => c.flavor.value.includes(f));
    if (!sharedFlavor) {
      reasons.push(`contradictory_flavor:${q.flavor.value.join('+')}_vs_${c.flavor.value.join('+')}`);
    }
  }

  // 4. Unrelated distinct known brands
  if (brandSim !== null && brandSim < TIER3_THRESHOLDS_EXPERIMENTAL.brandHardRejectThreshold) {
    reasons.push(`incompatible_brand:${q.brand.value}_vs_${c.brand.value}`);
  }

  return reasons;
}

function evaluatePackagingCompatibility(qPkg, cPkg, pkgSimInput = null) {
  const pkgSim = pkgSimInput || calculatePackagingSimilarity(qPkg, cPkg);
  if (pkgSim.status === 'unknown') {
    return { ...pkgSim, status: 'unknown', penalty: 0, blocksStrong: false, note: null };
  }
  if (pkgSim.status === 'not_comparable') {
    // Incompatible dimensions or count-vs-weight are excluded from active scoring weights
    // rather than penalized with an arbitrary score deduction.
    return {
      ...pkgSim,
      status: pkgSim.reason === 'incompatible_dimensions' ? 'incompatible_unit_dimension' : 'not_comparable',
      penalty: 0,
      blocksStrong: false,
      note: pkgSim.note
    };
  }
  if (pkgSim.status === 'exact' || (pkgSim.relativeDifference !== null && pkgSim.relativeDifference <= 0.1)) {
    return { ...pkgSim, status: 'compatible', penalty: 0, blocksStrong: false, note: pkgSim.note };
  }
  return {
    ...pkgSim,
    status: 'different_pack_size',
    penalty: 0,
    blocksStrong: false,
    note: pkgSim.note
  };
}

function evaluateMarketCompatibility(qMarket, cMarket) {
  if (qMarket.state !== 'known' || cMarket.state !== 'known') {
    return { status: 'unknown', penalty: 0, blocksStrong: false, note: null };
  }
  const qList = Array.isArray(qMarket.value) ? qMarket.value : [qMarket.value];
  const cList = Array.isArray(cMarket.value) ? cMarket.value : [cMarket.value];
  const aligned = qList.some((m) => cList.includes(m));
  if (aligned) {
    return { status: 'aligned', penalty: 0, blocksStrong: false, note: null };
  }
  if (qMarket.confidence === 'explicit') {
    return {
      status: 'cross_market_explicit',
      penalty: TIER3_THRESHOLDS_EXPERIMENTAL.explicitCrossMarketPenalty,
      blocksStrong: true,
      note: `Candidate registered in different market (${cList.slice(0, 2).join(', ')}); regional formula may differ.`
    };
  }
  return {
    status: 'cross_market_inferred',
    penalty: 0,
    blocksStrong: false,
    note: `Inferred page market differs from OFF countries (${cList.slice(0, 2).join(', ')}); regional formula may differ.`
  };
}

/**
 * Evaluates product metadata consistency for an exact barcode match.
 * Distinguishes genuine material contradictions (conflicting product name, brand, product type/family,
 * base ingredient, variant, flavor, or incompatible physical dimension) from missing metadata.
 */
export function evaluateExactBarcodeMetadataConsistency(
  queryEntity,
  candEntity,
  { hardContradictions = [], typeCompat = null, pkgSim = null, componentScores = {} } = {}
) {
  const discrepancies = [];
  const warnings = [];
  const missingMetadataFields = [];

  if (!candEntity.tokens.length) missingMetadataFields.push('product_name');
  if (candEntity.brand.state !== 'known') missingMetadataFields.push('brand');
  if (candEntity.productType.state !== 'known') missingMetadataFields.push('product_type');
  if (candEntity.packaging.state !== 'known') missingMetadataFields.push('quantity');

  for (const reason of hardContradictions) {
    if (!discrepancies.includes(reason)) discrepancies.push(reason);
  }

  if (typeCompat?.status === 'related_distinct') {
    const r = typeCompat.reason || `related_distinct_product_type:${queryEntity.productType.value}_vs_${candEntity.productType.value}`;
    if (!discrepancies.includes(r)) discrepancies.push(r);
  }

  if (pkgSim?.status === 'not_comparable' && pkgSim.reason === 'incompatible_dimensions') {
    discrepancies.push(`incompatible_packaging_unit:${pkgSim.note || 'dimension_mismatch'}`);
  } else if (pkgSim?.comparable && pkgSim.status !== 'exact' && pkgSim.note) {
    warnings.push(pkgSim.note);
  }

  // Conflicting product name check ONLY when both sides provide meaningful product titles
  // (missing product_name or sparse brand-only titles are missing metadata, never contradictions).
  const typeConfirmed = typeCompat?.status === 'exact' || typeCompat?.status === 'compatible_subtype';
  if (queryEntity.tokens.length > 0 && candEntity.tokens.length > 0 && !typeConfirmed) {
    const tokenSim = componentScores.tokenSimilarity ?? computeTokenSimilarity(queryEntity, candEntity) ?? 0;
    const bigramSim = componentScores.charBigram ?? multisetDice(charBigrams(queryEntity.canonicalTitle), charBigrams(candEntity.canonicalTitle)) ?? 0;

    if (tokenSim === 0 && bigramSim < 0.25) {
      discrepancies.push(`conflicting_product_name:${queryEntity.canonicalTitle}_vs_${candEntity.canonicalTitle}`);
    } else {
      const stripBrandAndGeneric = (ent) =>
        ent.tokens.filter(
          (t) => !ent.brandTokenSet?.has(t) && !GENERIC_WEIGHT_WORDS.has(t) && !STOP_WORDS.has(t)
        );
      const qNonBrand = stripBrandAndGeneric(queryEntity);
      const cNonBrand = stripBrandAndGeneric(candEntity);
      if (qNonBrand.length > 0 && cNonBrand.length > 0) {
        const cNonBrandSet = new Set(cNonBrand);
        const sharedNonBrand = qNonBrand.filter((t) => cNonBrandSet.has(t)).length;
        const nonBrandBigram = multisetDice(charBigrams(qNonBrand.join(' ')), charBigrams(cNonBrand.join(' '))) ?? 0;
        if (sharedNonBrand === 0 && nonBrandBigram < 0.25) {
          discrepancies.push(`conflicting_product_name:${qNonBrand.join('_')}_vs_${cNonBrand.join('_')}`);
        }
      }
    }
  }

  if (missingMetadataFields.length > 0 && discrepancies.length === 0) {
    warnings.push(`Open Food Facts record has incomplete metadata (${missingMetadataFields.join(', ')}); barcode equality still verified.`);
  }

  return {
    status: discrepancies.length > 0 ? 'conflict' : 'consistent',
    consistent: discrepancies.length === 0,
    discrepancies,
    warnings,
    missingMetadataFields
  };
}

function decisionFromFuzzyClassification(classification) {
  if (classification === 'Strong Candidate') return 'strong_fuzzy_candidate';
  if (classification === 'Possible Candidate') return 'possible_fuzzy_candidate';
  if (classification === 'Weak Candidate') return 'weak_candidate';
  return 'rejected_candidate';
}

/**
 * Scores a single OFF candidate against a normalized retailer query entity following the
 * explicit processing order:
 *  1-4. Validate & compare retailer vs candidate GTINs (separate barcodeEvidence path)
 *  5-6. Check metadata consistency for exact barcode matches
 *  7-8. Compute 9-component fuzzy similarity (including packagingSimilarity) with active weight renormalization
 *  9-10. Produce explicit identityDecision separate from fuzzy similarity score.
 */
export function scoreCandidate(
  queryEntity,
  rawOffCandidate,
  weights = TIER3_WEIGHTS_EXPERIMENTAL,
  options = {}
) {
  const candEntity = normalizeProductEntity({
    title: rawOffCandidate.product_name || rawOffCandidate.product_name_en || '',
    generic_name: rawOffCandidate.generic_name || '',
    brand: rawOffCandidate.brands || '',
    brands_tags: rawOffCandidate.brands_tags || [],
    quantity: rawOffCandidate.quantity || '',
    labels_tags: rawOffCandidate.labels_tags || [],
    categories_tags: rawOffCandidate.categories_tags || [],
    countriesTags: rawOffCandidate.countries_tags || []
  });

  // Steps 3-4: Separate barcode identity-evidence comparison
  const barcodeEvidence = evaluateBarcodeEvidence(queryEntity.barcodeEvidence, rawOffCandidate.code);

  const typeCompat = evaluateProductTypeCompatibility(
    queryEntity.productType.value,
    candEntity.productType.value
  );

  // Explicit packaging similarity (excluded & renormalized when unknown or not comparable)
  const pkgSim = calculatePackagingSimilarity(
    queryEntity.packaging,
    candEntity.packaging,
    options.packagingConfig || PACKAGING_SIMILARITY_CONFIG
  );

  const brandSim = computeBrandSimilarity(queryEntity, candEntity);
  const componentScores = {
    weightedJaccard: computeWeightedJaccard(queryEntity, candEntity),
    tokenSimilarity: computeTokenSimilarity(queryEntity, candEntity),
    charBigram: multisetDice(charBigrams(queryEntity.canonicalTitle), charBigrams(candEntity.canonicalTitle)),
    brandSimilarity: brandSim,
    categorySimilarity: computeCategorySimilarity(queryEntity, candEntity, typeCompat),
    variantSimilarity: computeVariantSimilarity(queryEntity, candEntity),
    productTypeSimilarity: typeCompat.similarity,
    baseIngredientSimilarity: computeBaseIngredientSimilarity(queryEntity, candEntity),
    packagingSimilarity: pkgSim.similarity
  };

  let availableWeight = 0;
  let weightedSum = 0;
  let structuredCoverage = 0;

  // Packaging is supporting evidence, never primary structured identity coverage
  const structKeys = new Set([
    'brandSimilarity',
    'categorySimilarity',
    'variantSimilarity',
    'productTypeSimilarity',
    'baseIngredientSimilarity'
  ]);

  const configuredWeights = {};
  const activeWeights = {};

  for (const key of Object.keys(componentScores)) {
    const w = Number(weights[key] ?? 0);
    configuredWeights[key] = w;
    const val = componentScores[key];
    if (val !== null && Number.isFinite(val) && w > 0) {
      availableWeight += w;
      weightedSum += w * val;
      if (structKeys.has(key)) structuredCoverage += w;
    }
  }

  for (const key of Object.keys(componentScores)) {
    const w = configuredWeights[key];
    const val = componentScores[key];
    activeWeights[key] =
      val !== null && Number.isFinite(val) && w > 0 && availableWeight > 0
        ? w / availableWeight
        : 0;
  }

  const rawScoreBeforeModifiers = availableWeight > 0 ? (weightedSum / availableWeight) * 100 : 0;
  let rawScore = rawScoreBeforeModifiers;

  // Hard contradictions check
  const hardContradictions = detectHardContradictions(queryEntity, candEntity, brandSim, typeCompat);

  // Soft modifiers (tracked explicitly so displayed score is reproducible)
  const softNotes = [];
  const scoreModifiers = [];
  let blocksStrong = false;
  let blocksPossible = false;

  // Product-type & family compatibility penalties
  if (typeCompat.status === 'incompatible') {
    rawScore -= typeCompat.penalty;
    scoreModifiers.push({ reason: 'incompatible_product_family', delta: -typeCompat.penalty });
    blocksStrong = true;
    blocksPossible = true;
  } else if (typeCompat.status === 'related_distinct') {
    rawScore -= typeCompat.penalty;
    scoreModifiers.push({ reason: 'related_distinct_product_type', delta: -typeCompat.penalty });
    blocksStrong = true;
    blocksPossible = true;
    softNotes.push(`Related but distinct product type (${queryEntity.productType.value} vs. ${candEntity.productType.value})`);
  } else if (typeCompat.status === 'compatible_subtype' && typeCompat.blocksStrong) {
    blocksStrong = true;
    softNotes.push(`Generic category match (${queryEntity.productType.value} vs. ${candEntity.productType.value})`);
  }

  // Uncertain product type when retailer listing gives no product type and uses generic terms (e.g. "Nutella chocolate product")
  const queryHasGenericPlaceholder = queryEntity.tokens.some((t) => GENERIC_WEIGHT_WORDS.has(t));
  if (queryEntity.productType.state === 'unknown' && queryHasGenericPlaceholder) {
    blocksStrong = true;
    softNotes.push('Retailer listing lacks an explicit product type; identity remains uncertain.');
  }

  // Unnamed OFF stub records (empty product_name) must never outrank named products via denominator omission
  if (candEntity.tokens.length === 0) {
    const before = rawScore;
    rawScore = Math.min(rawScore - 35, 55);
    scoreModifiers.push({ reason: 'missing_candidate_product_name', delta: Math.round(rawScore - before) });
    blocksStrong = true;
    blocksPossible = true;
    softNotes.push('Candidate record has no product name in Open Food Facts.');
  }

  // Brand mismatch penalty (between hard reject and match)
  if (
    brandSim !== null &&
    brandSim < TIER3_THRESHOLDS_EXPERIMENTAL.brandPenaltyThreshold
  ) {
    rawScore -= TIER3_THRESHOLDS_EXPERIMENTAL.brandMismatchPenalty;
    scoreModifiers.push({ reason: 'brand_mismatch', delta: -TIER3_THRESHOLDS_EXPERIMENTAL.brandMismatchPenalty });
    blocksStrong = true;
    softNotes.push('Different known brands');
  }

  // Soft incompatibility: barista vs light/skimmed (NOT automatic hard contradiction)
  const qForm = new Set(queryEntity.formulation.value);
  const cForm = new Set(candEntity.formulation.value);
  const baristaSoftMismatch =
    (qForm.has('barista') && (cForm.has('light') || cForm.has('skimmed'))) ||
    (cForm.has('barista') && (qForm.has('light') || qForm.has('skimmed')));
  if (baristaSoftMismatch) {
    rawScore -= TIER3_THRESHOLDS_EXPERIMENTAL.baristaSoftMismatchPenalty;
    scoreModifiers.push({ reason: 'barista_soft_mismatch', delta: -TIER3_THRESHOLDS_EXPERIMENTAL.baristaSoftMismatchPenalty });
    blocksStrong = true;
    softNotes.push('Soft formulation mismatch (barista vs. light/skimmed)');
  }

  // Product family vs specific variant granularity (strictly lexical/variant, NOT barcode identity!)
  const qQual = new Set([...queryEntity.formulation.value, ...queryEntity.variants.value, ...queryEntity.flavor.value]);
  const cQual = new Set([...candEntity.formulation.value, ...candEntity.variants.value, ...candEntity.flavor.value]);
  const asymmetricQualifier =
    [...qQual].some((x) => !cQual.has(x)) || [...cQual].some((x) => !qQual.has(x));

  const granularity =
    brandSim >= 0.8 && !asymmetricQualifier && !baristaSoftMismatch && typeCompat.status !== 'related_distinct'
      ? 'exact_sku_candidate'
      : 'product_family_candidate';

  if (granularity === 'product_family_candidate') {
    blocksStrong = true;
    if (rawScore > TIER3_THRESHOLDS_EXPERIMENTAL.familyMaxScore) {
      const capDelta = TIER3_THRESHOLDS_EXPERIMENTAL.familyMaxScore - rawScore;
      rawScore = TIER3_THRESHOLDS_EXPERIMENTAL.familyMaxScore;
      scoreModifiers.push({ reason: 'product_family_cap', delta: Math.round(capDelta) });
    }
  }

  // Packaging & market modifiers (incompatible packaging dimensions are excluded & renormalized, never penalized)
  const pkgCompat = evaluatePackagingCompatibility(queryEntity.packaging, candEntity.packaging, pkgSim);
  if (pkgCompat.note) softNotes.push(pkgCompat.note);

  const marketCompat = evaluateMarketCompatibility(queryEntity.market, candEntity.market);
  if (marketCompat.penalty) {
    rawScore -= marketCompat.penalty;
    scoreModifiers.push({ reason: 'cross_market_explicit', delta: -marketCompat.penalty });
  }
  if (marketCompat.blocksStrong) blocksStrong = true;
  if (marketCompat.note) softNotes.push(marketCompat.note);

  const finalScore = Math.max(0, Math.min(100, Math.round(rawScore)));
  const evidenceCoverage = Math.round(availableWeight * 1000) / 1000;
  const structCovRounded = Math.round(structuredCoverage * 1000) / 1000;

  // Preliminary fuzzy classification (always computed as supplementary diagnostic evidence)
  let fuzzyClassification = 'Rejected Candidate';
  let fuzzyRejectionReason = null;

  if (hardContradictions.length > 0) {
    fuzzyClassification = 'Rejected Candidate';
    fuzzyRejectionReason = hardContradictions[0];
  } else if (evidenceCoverage < TIER3_THRESHOLDS_EXPERIMENTAL.minCoverageReject) {
    fuzzyClassification = 'Rejected Candidate';
    fuzzyRejectionReason = 'insufficient_evidence_coverage';
  } else if (finalScore < TIER3_THRESHOLDS_EXPERIMENTAL.weakMinScore) {
    fuzzyClassification = 'Rejected Candidate';
    fuzzyRejectionReason = 'below_score_threshold';
  } else if (
    finalScore >= TIER3_THRESHOLDS_EXPERIMENTAL.strongMinScore &&
    !blocksStrong &&
    !blocksPossible &&
    evidenceCoverage >= TIER3_THRESHOLDS_EXPERIMENTAL.minCoverageStrong &&
    structCovRounded >= TIER3_THRESHOLDS_EXPERIMENTAL.minStructCoverageStrong
  ) {
    fuzzyClassification = 'Strong Candidate';
  } else if (
    finalScore >= TIER3_THRESHOLDS_EXPERIMENTAL.possibleMinScore &&
    !blocksPossible &&
    evidenceCoverage >= TIER3_THRESHOLDS_EXPERIMENTAL.minCoveragePossible
  ) {
    fuzzyClassification = 'Possible Candidate';
  } else {
    fuzzyClassification = 'Weak Candidate';
  }

  // Explicit Identity Decision Layer (Steps 5-6 & 10):
  // Exact validated GTIN equality + consistent metadata produces `exact_barcode_match`
  // independent of fuzzy similarity score; conflicting metadata produces `identity_discrepancy`.
  let identityDecision = decisionFromFuzzyClassification(fuzzyClassification);
  let classification = IDENTITY_DECISION_LABELS[identityDecision];
  let rejectionReason = fuzzyRejectionReason;
  let requiresVerification = false;
  let metadataConsistency = null;

  if (barcodeEvidence.status === 'exact_match') {
    metadataConsistency = evaluateExactBarcodeMetadataConsistency(queryEntity, candEntity, {
      hardContradictions,
      typeCompat,
      pkgSim,
      componentScores
    });

    if (metadataConsistency.consistent) {
      identityDecision = 'exact_barcode_match';
      classification = IDENTITY_DECISION_LABELS.exact_barcode_match;
      rejectionReason = null;
      requiresVerification = false;
      for (const w of metadataConsistency.warnings) {
        if (!softNotes.includes(w)) softNotes.push(w);
      }
    } else {
      identityDecision = 'identity_discrepancy';
      classification = IDENTITY_DECISION_LABELS.identity_discrepancy;
      rejectionReason = metadataConsistency.discrepancies[0] || 'identity_discrepancy';
      requiresVerification = true;
      softNotes.push(
        `Barcode matches (${barcodeEvidence.candidateGtin}) but product metadata conflicts: ${metadataConsistency.discrepancies.join(', ')}. Verification required.`
      );
    }
  }

  return {
    candidate: rawOffCandidate,
    barcode: String(rawOffCandidate.code || ''),
    productName: rawOffCandidate.product_name || rawOffCandidate.product_name_en || 'Unknown',
    brand: rawOffCandidate.brands || '',
    sourceUrl: rawOffCandidate.url || (rawOffCandidate.code ? `https://world.openfoodfacts.org/product/${rawOffCandidate.code}` : null),
    hasIngredients: Boolean(
      (Array.isArray(rawOffCandidate.ingredients) && rawOffCandidate.ingredients.length > 0) ||
      (typeof rawOffCandidate.ingredients_text === 'string' && rawOffCandidate.ingredients_text.trim().length > 0)
    ),
    retrievedByQueries: Array.isArray(rawOffCandidate._retrievedByQueries) ? [...rawOffCandidate._retrievedByQueries] : [],
    score: finalScore,
    fuzzyScore: finalScore,
    rawScoreBeforeModifiers: Math.round(rawScoreBeforeModifiers * 100) / 100,
    scoreModifiers,
    identityDecision,
    classification,
    fuzzyClassification,
    requiresVerification,
    barcodeEvidence,
    metadataConsistency,
    rejectionReason,
    hardContradictions,
    evidenceCoverage,
    structuredCoverage: structCovRounded,
    granularity,
    productType: candEntity.productType.value,
    productFamily: candEntity.productFamily.value,
    productTypeCompatibility: typeCompat,
    packagingSimilarity: pkgSim,
    packagingCompatibility: pkgCompat,
    marketCompatibility: marketCompat,
    softNotes,
    componentScores,
    configuredWeights,
    activeWeights,
    ambiguousMatch: false,
    marginToSecond: null
  };
}

function formulationSignature(scored) {
  const ent = normalizeProductEntity({
    title: scored.productName,
    brand: scored.brand,
    brands_tags: scored.candidate?.brands_tags || [],
    labels_tags: scored.candidate?.labels_tags || [],
    categories_tags: scored.candidate?.categories_tags || []
  });
  return [
    ent.brand.value || '',
    (ent.baseIngredient.value || []).join('+'),
    ent.productType.value || '',
    ent.formulation.value.join('+'),
    ent.variants.value.join('+'),
    ent.flavor.value.join('+')
  ].join('|');
}

function candidateSortTier(scored) {
  if (scored.identityDecision === 'exact_barcode_match') return 0;
  if (
    scored.identityDecision !== 'rejected_candidate' &&
    scored.identityDecision !== 'identity_discrepancy'
  ) {
    return 1;
  }
  if (scored.identityDecision === 'identity_discrepancy') return 2;
  return 3;
}

/**
 * Ranks a deduplicated pool of OFF candidates, applying exact barcode identity precedence
 * and Top-1 vs Top-2 margin ambiguity rules for fuzzy candidates.
 * Product identity matching is evaluated strictly independently of ingredient availability.
 */
export function rankTier3Candidates(
  retailerInput,
  rawCandidates = [],
  weights = TIER3_WEIGHTS_EXPERIMENTAL,
  options = {}
) {
  const queryEntity = normalizeProductEntity(retailerInput);
  const deduped = deduplicateCandidates(rawCandidates);

  const scoredAll = deduped.map((c) => scoreCandidate(queryEntity, c, weights, options));
  scoredAll.sort((a, b) => {
    const tierDiff = candidateSortTier(a) - candidateSortTier(b);
    if (tierDiff !== 0) return tierDiff;
    if (b.score !== a.score) return b.score - a.score;
    // Tie-breaker: prefer exact product type match, then higher packaging similarity
    const aTypeExact = a.productTypeCompatibility?.status === 'exact' ? 1 : 0;
    const bTypeExact = b.productTypeCompatibility?.status === 'exact' ? 1 : 0;
    if (bTypeExact !== aTypeExact) return bTypeExact - aTypeExact;
    const aPkgSim = a.packagingSimilarity?.comparable ? (a.packagingSimilarity.similarity ?? -1) : -1;
    const bPkgSim = b.packagingSimilarity?.comparable ? (b.packagingSimilarity.similarity ?? -1) : -1;
    return bPkgSim - aPkgSim;
  });

  const fuzzyAccepted = scoredAll.filter(
    (s) =>
      s.identityDecision !== 'rejected_candidate' &&
      s.identityDecision !== 'identity_discrepancy' &&
      s.identityDecision !== 'exact_barcode_match'
  );

  // Margin ambiguity rules apply ONLY to fuzzy candidates — NEVER downgrade a verified exact_barcode_match!
  if (fuzzyAccepted.length >= 2 && scoredAll[0]?.identityDecision !== 'exact_barcode_match') {
    const top1 = fuzzyAccepted[0];
    const sig1 = formulationSignature(top1);
    const competitor = fuzzyAccepted.slice(1).find((s) => formulationSignature(s) !== sig1);

    if (competitor) {
      const margin = top1.score - competitor.score;
      top1.marginToSecond = margin;

      if (top1.classification === 'Strong Candidate' && margin < TIER3_THRESHOLDS_EXPERIMENTAL.strongAmbiguityMargin) {
        top1.classification = 'Possible Candidate';
        top1.fuzzyClassification = 'Possible Candidate';
        top1.identityDecision = 'possible_fuzzy_candidate';
        top1.ambiguousMatch = true;
        top1.softNotes.push(`Ambiguous top-1 vs top-2 margin (Δ=${margin})`);
        for (const lower of fuzzyAccepted.slice(1)) {
          if (lower.classification === 'Strong Candidate' && lower.score <= top1.score) {
            lower.classification = 'Possible Candidate';
            lower.fuzzyClassification = 'Possible Candidate';
            lower.identityDecision = 'possible_fuzzy_candidate';
            lower.ambiguousMatch = true;
          }
        }
      } else if (top1.score < 75 && margin < TIER3_THRESHOLDS_EXPERIMENTAL.lowScoreAmbiguityMargin) {
        top1.classification = top1.score >= 60 ? 'Weak Candidate' : 'Rejected Candidate';
        top1.fuzzyClassification = top1.classification;
        top1.identityDecision = decisionFromFuzzyClassification(top1.classification);
        top1.ambiguousMatch = true;
        if (top1.classification === 'Rejected Candidate') {
          top1.rejectionReason = 'ambiguous_competing_candidates';
        }
        top1.softNotes.push(`Ambiguous competing candidates (Δ=${margin})`);
      }
    }
  }

  const best =
    scoredAll.length > 0 &&
    scoredAll[0].identityDecision !== 'rejected_candidate' &&
    scoredAll[0].identityDecision !== 'identity_discrepancy'
      ? scoredAll[0]
      : null;

  return {
    weightsVersion: weights.version || 'v0.3-experimental',
    queryEntity,
    bestMatch: best,
    rankedCandidates: scoredAll
  };
}

/**
 * Verifies whether an exact Tier 2 Open Food Facts barcode record is reasonably consistent
 * with the retailer page listing (product name, brand, product type/family, base ingredient,
 * polar variant, flavor, and packaging dimension/size).
 *
 * Never silently substitutes a conflicting product; surfaces explicit discrepancies.
 */
export function evaluateBarcodeIdentityConsistency(pageInfo = {}, offProduct = null) {
  if (!offProduct || typeof offProduct !== 'object') {
    return {
      status: 'not_applicable',
      consistent: false,
      discrepancies: ['missing_off_record'],
      warnings: [],
      summary: null
    };
  }

  const rawTitle = String(pageInfo?.title || '').trim();
  if (!rawTitle) {
    // Manual barcode lookup with no retailer listing context -> nothing to conflict with
    return {
      status: 'not_applicable',
      consistent: true,
      discrepancies: [],
      warnings: [],
      summary: null
    };
  }

  const queryEntity = normalizeProductEntity({
    title: rawTitle,
    brand: pageInfo.brand || '',
    quantity: pageInfo.quantity || '',
    breadcrumbs: pageInfo.breadcrumbs || [],
    url: pageInfo.url || '',
    barcode: pageInfo.barcode || null,
    barcodeExtraction: pageInfo.barcodeExtraction || null,
    barcodeOrigin: pageInfo.barcodeOrigin || null
  });

  const candEntity = normalizeProductEntity({
    title: offProduct.product_name || offProduct.product_name_en || '',
    generic_name: offProduct.generic_name || '',
    brand: offProduct.brands || '',
    brands_tags: offProduct.brands_tags || [],
    quantity: offProduct.quantity || '',
    labels_tags: offProduct.labels_tags || [],
    categories_tags: offProduct.categories_tags || [],
    countriesTags: offProduct.countries_tags || []
  });

  const scored = scoreCandidate(queryEntity, offProduct);
  const consistency = evaluateExactBarcodeMetadataConsistency(queryEntity, candEntity, {
    hardContradictions: scored.hardContradictions,
    typeCompat: scored.productTypeCompatibility,
    pkgSim: scored.packagingSimilarity,
    componentScores: scored.componentScores
  });

  if (!consistency.consistent) {
    return {
      status: 'conflict',
      consistent: false,
      discrepancies: consistency.discrepancies,
      warnings: consistency.warnings,
      missingMetadataFields: consistency.missingMetadataFields,
      similarityScore: scored.score,
      offProductSummary: {
        barcode: scored.barcode,
        productName: scored.productName,
        brand: scored.brand,
        productType: scored.productType,
        productFamily: scored.productFamily
      },
      summary: 'Product identity discrepancy: the barcode record does not appear consistent with the retailer listing.'
    };
  }

  return {
    status: 'consistent',
    consistent: true,
    discrepancies: [],
    warnings: consistency.warnings,
    missingMetadataFields: consistency.missingMetadataFields,
    similarityScore: scored.score,
    offProductSummary: {
      barcode: scored.barcode,
      productName: scored.productName,
      brand: scored.brand,
      productType: scored.productType,
      productFamily: scored.productFamily
    },
    summary: 'Exact barcode record found.'
  };
}
