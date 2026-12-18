/**
 * VeriFood v2 — Open Food Facts Structured Ingredient Normalizer
 *
 * Recursively normalizes OFF `product.ingredients[]` into the shared internal
 * ingredient tree contract without re-parsing structured trees from raw text.
 */

import { lookupIngredient, normalizeENumber, normalizeLookupKey } from '../data/ingredient-db.js';

function cleanTaxonomyName(taxonomyId) {
  if (typeof taxonomyId !== 'string') return '';
  return taxonomyId
    .replace(/^[a-z]{2,3}:/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
}

function extractAdditiveCodeFromNode(node) {
  const candidates = [node?.id, node?.ciqual_food_code, node?.text];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const stripped = raw.replace(/^[a-z]{2,3}:/, '');
    const direct = normalizeENumber(stripped);
    if (direct) return direct;
    const m = stripped.match(/\b(e\d{3,4}[a-z]{0,2})\b/i);
    if (m) return `E${m[1].slice(1).toLowerCase()}`;
  }
  return null;
}

function extractPercentage(node, warnings) {
  const hasExplicitPercent = node?.percent !== undefined && node?.percent !== null && node?.percent !== '';
  const hasEstimate = node?.percent_estimate !== undefined && node?.percent_estimate !== null && node?.percent_estimate !== '';
  const textHasPercent = typeof node?.text === 'string' && /\d+(?:[.,]\d+)?\s*%/.test(node.text);

  if (hasExplicitPercent) {
    const val = Number(node.percent);
    if (!Number.isFinite(val) || val < 0 || val > 100) {
      warnings.push(`Malformed percent value: ${String(node.percent)}`);
      return { value: null, source: 'unknown', raw: String(node.percent) };
    }
    // Only mark manufacturer_declared when explicit provenance confirms declaration
    const source =
      node.percent_source === 'manufacturer_declared' || textHasPercent
        ? 'manufacturer_declared'
        : 'unknown';
    return { value: val, source, raw: `${val}%` };
  }

  if (hasEstimate) {
    const val = Number(node.percent_estimate);
    if (!Number.isFinite(val) || val < 0 || val > 100) {
      warnings.push(`Malformed percent_estimate value: ${String(node.percent_estimate)}`);
      return { value: null, source: 'unknown', raw: String(node.percent_estimate) };
    }
    return { value: Math.round(val * 100) / 100, source: 'off_estimated', raw: `~${Math.round(val * 10) / 10}%` };
  }

  return { value: null, source: 'unknown', raw: null };
}

function extractAttributes(node) {
  const attrs = {};
  if (typeof node?.vegan === 'string') attrs.vegan = node.vegan;
  if (typeof node?.vegetarian === 'string') attrs.vegetarian = node.vegetarian;
  if (typeof node?.from_palm_oil === 'string') attrs.fromPalmOil = node.from_palm_oil;
  if (typeof node?.processing === 'string') attrs.processing = node.processing;
  if (typeof node?.origin === 'string') attrs.origin = node.origin;
  if (typeof node?.has_sub_ingredients === 'string') attrs.hasSubIngredients = node.has_sub_ingredients;
  return attrs;
}

function normalizeNode(node, index, sourceRecordId, seenIds, globalWarnings) {
  const nodeWarnings = [];

  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    const rawStr = String(node ?? '');
    nodeWarnings.push('Unrecognized OFF ingredient node shape; preserved raw.');
    globalWarnings.push('Unrecognized OFF ingredient node shape encountered.');
    return {
      source: 'off_structured',
      sourceRecordId,
      sourceTaxonomyId: null,
      canonicalIngredientId: null,
      rawName: rawStr,
      normalizedName: normalizeLookupKey(rawStr),
      language: null,
      positionIndex: index + 1,
      percentage: { value: null, source: 'unknown', raw: null },
      functionalClass: null,
      additiveCode: null,
      attributes: {},
      isCompound: false,
      children: [],
      normalizationStatus: 'fallback_raw',
      warnings: nodeWarnings,
      rawSourceNode: node
    };
  }

  const sourceTaxonomyId = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : null;
  if (!sourceTaxonomyId) {
    nodeWarnings.push('Missing OFF taxonomy id on structured node.');
  }

  const rawName = typeof node.text === 'string' && node.text.trim()
    ? node.text.trim()
    : cleanTaxonomyName(sourceTaxonomyId || '');

  const normalizedName = normalizeLookupKey(rawName || cleanTaxonomyName(sourceTaxonomyId || ''));
  const additiveCode = extractAdditiveCodeFromNode(node);

  // Resolve VeriFood canonical ID independently from OFF taxonomy ID
  const dbMatch =
    lookupIngredient(rawName, additiveCode) ||
    (sourceTaxonomyId ? lookupIngredient(cleanTaxonomyName(sourceTaxonomyId), additiveCode) : null);

  const canonicalIngredientId = dbMatch ? dbMatch.id : null;
  const functionalClass = dbMatch ? dbMatch.functionalClass : (additiveCode ? 'additive' : null);

  const percentage = extractPercentage(node, nodeWarnings);
  const attributes = extractAttributes(node);

  if (sourceTaxonomyId) {
    if (seenIds.has(sourceTaxonomyId)) {
      nodeWarnings.push(`Repeated OFF taxonomy id in tree: ${sourceTaxonomyId}`);
    } else {
      seenIds.add(sourceTaxonomyId);
    }
  }

  const rawChildren = Array.isArray(node.ingredients) ? node.ingredients : [];
  if (node.ingredients !== undefined && !Array.isArray(node.ingredients)) {
    nodeWarnings.push('Malformed nested ingredients field (expected array).');
    globalWarnings.push('Malformed nested ingredients field in OFF response.');
  }

  const children = rawChildren.map((child, childIdx) =>
    normalizeNode(child, childIdx, sourceRecordId, seenIds, globalWarnings)
  );

  const isCompound = children.length > 0 || node.has_sub_ingredients === 'yes';
  if (node.has_sub_ingredients === 'yes' && children.length === 0) {
    nodeWarnings.push('Node indicates sub-ingredients exist, but nested ingredients[] is absent (partial tree).');
    globalWarnings.push('Partial compound ingredient tree detected in OFF structured data.');
  }

  const langMatch = sourceTaxonomyId ? sourceTaxonomyId.match(/^([a-z]{2,3}):/) : null;

  return {
    source: 'off_structured',
    sourceRecordId,
    sourceTaxonomyId,
    canonicalIngredientId,
    rawName: rawName || '[unnamed ingredient]',
    normalizedName,
    language: langMatch ? langMatch[1] : null,
    positionIndex: typeof node.rank === 'number' ? node.rank : index + 1,
    percentage,
    functionalClass,
    additiveCode: additiveCode || (dbMatch?.eNumbers?.[0] || null),
    attributes,
    isCompound,
    children,
    normalizationStatus: canonicalIngredientId ? 'mapped' : (rawName ? 'unclassified' : 'fallback_raw'),
    warnings: nodeWarnings,
    rawSourceNode: {
      id: sourceTaxonomyId,
      text: typeof node.text === 'string' ? node.text : null,
      percent: node.percent ?? null,
      percent_estimate: node.percent_estimate ?? null
    }
  };
}

/**
 * Normalizes an Open Food Facts product's structured `ingredients[]` array
 * into the shared internal ingredient tree.
 *
 * @param {object} offProduct
 * @returns {{ usable: boolean, source: string, tree: object[], warnings: string[], rawText: string }}
 */
export function normalizeOffStructuredIngredients(offProduct) {
  const warnings = [];
  const rawText = typeof offProduct?.ingredients_text === 'string'
    ? offProduct.ingredients_text
    : (typeof offProduct?.ingredients_text_en === 'string' ? offProduct.ingredients_text_en : '');

  if (!offProduct || !Array.isArray(offProduct.ingredients) || offProduct.ingredients.length === 0) {
    return {
      usable: false,
      source: 'off_structured',
      tree: [],
      warnings: ['OFF structured product.ingredients[] is absent or empty.'],
      rawText
    };
  }

  const sourceRecordId = offProduct.code ? String(offProduct.code) : null;
  const seenIds = new Set();

  const tree = offProduct.ingredients.map((node, idx) =>
    normalizeNode(node, idx, sourceRecordId, seenIds, warnings)
  );

  // Verify at least one node has meaningful text or taxonomy ID
  const validNodeCount = tree.filter((n) => n.rawName && n.rawName !== '[unnamed ingredient]').length;
  if (validNodeCount === 0) {
    warnings.push('OFF structured product.ingredients[] contained no readable ingredient names.');
    return {
      usable: false,
      source: 'off_structured',
      tree: [],
      warnings,
      rawText
    };
  }

  return {
    usable: true,
    source: 'off_structured',
    tree,
    warnings,
    rawText
  };
}
