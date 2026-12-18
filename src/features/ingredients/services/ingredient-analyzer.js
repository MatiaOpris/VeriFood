/**
 * VeriFood v2 — 6-Stage Non-Destructive Recursive Ingredient Parser,
 * Shared Tree Classifier/Aggregator, and Diagnostic Fingerprint Comparator.
 */

import {
  deriveIngredientDisplay,
  lookupIngredient,
  lookupIngredientById,
  normalizeENumber,
  normalizeLookupKey
} from '../data/ingredient-db.js';

const HEADER_PREFIX_RE = /^\s*(?:ingredients?|ingr[eé]dients?|zutaten|ingredienti|ingredientes|ingrediente)\s*[:\-]\s*/i;

const ADVISORY_SPLIT_RE = /\b(may\s+contain(?:\s+traces\s+of)?|peut\s+contenir(?:\s+des\s+traces\s+de)?|kann\s+spuren\s+von|puede\s+contener(?:\s+trazas\s+de)?|pu[oò]\s+contenere(?:\s+tracce\s+di)?|poate\s+con[tț]ine(?:\s+urme\s+de)?|produced\s+in\s+a\s+facility|manufactured\s+in\s+a\s+facility|contains\s*:|allergens?\s*:|allerg[eè]nes?\s*:)/i;

const THRESHOLD_MARKER_RE = /^(?:contains\s+)?(?:2%\s+or\s+less\s+of|less\s+than\s+2%\s+of|contains\s+less\s+than\s+2%\s+of)\s*[:\-]?\s*/i;

const FUNCTIONAL_ROLE_WORDS = new Set([
  'preservative', 'preservatives', 'conservateur', 'conservateurs', 'konservierungsstoff', 'conservante', 'conservant',
  'color', 'colour', 'colors', 'colours', 'colorant', 'colorants', 'farbstoff', 'colorante', 'coloranti',
  'emulsifier', 'emulsifiers', 'emulsifiant', 'emulgator', 'emulsionante', 'emulgatori', 'emulsifianti',
  'antioxidant', 'antioxidants', 'antioxydant', 'antioxidationsmittel', 'antiossidante',
  'stabilizer', 'stabiliser', 'stabilizers', 'stabilisant', 'stabilisator', 'stabilizzante',
  'thickener', 'thickeners', 'epaississant', 'verdickungsmittel', 'addensante', 'agent de ingrosare',
  'acidity regulator', 'correcteur d acidite', 'sauerungsmittel', 'saueregulator', 'regolatore di acidita', 'corector de aciditate',
  'raising agent', 'poudre a lever', 'backtriebmittel', 'agente lievitante', 'agent de afanare',
  'sweetener', 'sweeteners', 'edulcorant', 'sussungsmittel', 'edulcorante', 'indulcitor',
  'flavor enhancer', 'flavour enhancer', 'exhausteur de gout', 'geschmacksverstarker', 'potentiatore di sapidita', 'potentator de aroma',
  'gelling agent', 'gelifiant', 'geliermittel', 'gelificante',
  'vitamin', 'vitamins', 'vitamine', 'vitamina'
]);

const QUALIFIER_WORDS_RE = /^(?:organic|bio|biologique|ecologic|eu|non[- ]?eu|france|italy|germany|usa|uk|spain|romania|sweden|fair\s*trade|from\s+concentrate|pasteurized|raw|roasted|salted|unsalted|whole|skimmed|powdered|dehydrated)$/i;

const DECIMAL_SENTINEL = '__VERIFOOD_DEC__';

function protectDecimalCommas(str) {
  return str.replace(/(\d),(\d)/g, `$1${DECIMAL_SENTINEL}$2`);
}

function restoreDecimalCommas(str) {
  return str.replace(new RegExp(DECIMAL_SENTINEL, 'g'), '.');
}

/**
 * Stage 1: Isolate leading header and trailing allergen / trace / footnote clauses.
 */
function isolateAdvisories(rawText) {
  let working = String(rawText || '').trim();
  const advisories = {
    allergenSummary: null,
    mayContainTraces: null,
    footnoteClauses: []
  };

  working = working.replace(HEADER_PREFIX_RE, '');

  // Extract footnote lines starting with * or † at the end
  const footnoteMatch = working.match(/(?:^|[.\n])\s*([*†‡]\s*[^\n]+)$/);
  if (footnoteMatch) {
    advisories.footnoteClauses.push(footnoteMatch[1].trim());
    working = working.slice(0, footnoteMatch.index).trim();
  }

  // Split out trailing "Contains:" / "May contain traces of..." advisories
  const advMatch = working.match(ADVISORY_SPLIT_RE);
  if (advMatch && advMatch.index > 0) {
    const tail = working.slice(advMatch.index).trim();
    working = working.slice(0, advMatch.index).replace(/[.,;\s]+$/, '').trim();

    if (/^(?:may\s+contain|peut\s+contenir|kann\s+spuren|puede\s+contener|pu[oò]\s+contenere|poate\s+con[tț]ine|produced\s+in|manufactured\s+in)/i.test(tail)) {
      advisories.mayContainTraces = tail;
    } else {
      advisories.allergenSummary = tail;
    }
  }

  return { body: working, advisories };
}

/**
 * Stage 3: Balanced-depth splitter that never silently discards unbalanced text.
 */
function splitTopLevelBalanced(str, warnings) {
  const segments = [];
  let current = '';
  let depthParen = 0;
  let depthBracket = 0;
  let unbalanced = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];

    if (ch === '(') {
      depthParen++;
      current += ch;
    } else if (ch === ')') {
      if (depthParen > 0) {
        depthParen--;
      } else {
        unbalanced = true;
      }
      current += ch;
    } else if (ch === '[') {
      depthBracket++;
      current += ch;
    } else if (ch === ']') {
      if (depthBracket > 0) {
        depthBracket--;
      } else {
        unbalanced = true;
      }
      current += ch;
    } else if (depthParen === 0 && depthBracket === 0 && (ch === ',' || ch === ';' || ch === '•' || ch === '·')) {
      const trimmed = current.trim();
      if (trimmed) segments.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }

  if (depthParen !== 0 || depthBracket !== 0) {
    unbalanced = true;
  }

  const tail = current.trim();
  if (tail) segments.push(tail);

  if (unbalanced) {
    warnings.push('unbalanced_parentheses');
  }

  return { segments, unbalanced };
}

function extractInlinePercentage(text) {
  // Matches "(10.5%)" or "10.5%" at start or end
  const m = text.match(/(?:\(\s*(\d+(?:\.\d+)?)\s*%\s*\)|\b(\d+(?:\.\d+)?)\s*%)/);
  if (!m) {
    return { cleaned: text.trim(), percentage: { value: null, source: 'unknown', raw: null } };
  }
  const numStr = m[1] || m[2];
  const val = Number(numStr);
  const cleaned = text.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
  if (!Number.isFinite(val) || val < 0 || val > 100) {
    return { cleaned, percentage: { value: null, source: 'unknown', raw: m[0].trim() } };
  }
  return {
    cleaned,
    percentage: { value: val, source: 'manufacturer_declared', raw: `${val}%` }
  };
}

function splitOuterParenthesis(text) {
  // Finds the first balanced (...) or [...] block if it has meaningful prefix text
  const openIdx = text.search(/[(\[]/);
  if (openIdx <= 0) return null;
  const openChar = text[openIdx];
  const closeChar = openChar === '(' ? ')' : ']';

  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === openChar) depth++;
    else if (text[i] === closeChar) {
      depth--;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }

  if (closeIdx === -1) return null;

  const prefix = text.slice(0, openIdx).trim();
  const inside = text.slice(openIdx + 1, closeIdx).trim();
  const suffix = text.slice(closeIdx + 1).trim();
  return { prefix, inside, suffix };
}

function parseSegmentNode(rawSegment, positionIndex, source, sourceRecordId, belowThreshold, warnings) {
  const restored = restoreDecimalCommas(rawSegment).replace(/\.+$/, '').trim();
  if (!restored) return null;

  const nodeWarnings = [];
  const attributes = {};
  if (belowThreshold) attributes.belowThreshold = belowThreshold;

  // Check if segment has parenthesized content
  const paren = splitOuterParenthesis(restored);
  if (paren && paren.inside) {
    const insidePctOnly = /^\d+(?:\.\d+)?\s*%$/.test(paren.inside);
    if (!insidePctOnly) {
      const { cleaned: prefixClean, percentage } = extractInlinePercentage(paren.prefix);
      const prefixKey = normalizeLookupKey(prefixClean);
      const innerSplit = splitTopLevelBalanced(paren.inside, nodeWarnings);

      // Case 1: Functional role or alias e.g. "Preservative (E250)" or "Vitamin C (Ascorbic Acid)"
      const isFunctionalPrefix = FUNCTIONAL_ROLE_WORDS.has(prefixKey);
      const singleInner = innerSplit.segments.length === 1;
      const innerDbMatch = singleInner ? lookupIngredient(innerSplit.segments[0]) : null;
      const prefixDbMatch = lookupIngredient(prefixClean);

      if (singleInner && QUALIFIER_WORDS_RE.test(paren.inside.trim())) {
        // Case 2: Qualifier note e.g. "Milk (France)" or "Oats (Organic)"
        attributes.qualifier = paren.inside.trim();
        const combinedName = [prefixClean, paren.suffix].filter(Boolean).join(' ').trim();
        const match = lookupIngredient(combinedName);
        return {
          source,
          sourceRecordId,
          sourceTaxonomyId: null,
          canonicalIngredientId: match ? match.id : null,
          rawName: restored,
          normalizedName: normalizeLookupKey(combinedName),
          language: null,
          positionIndex,
          percentage,
          functionalClass: match ? match.functionalClass : null,
          additiveCode: match?.eNumbers?.[0] || normalizeENumber(combinedName),
          attributes,
          isCompound: false,
          children: [],
          normalizationStatus: match ? 'mapped' : 'unclassified',
          warnings: nodeWarnings
        };
      }

      if (singleInner && (isFunctionalPrefix || (innerDbMatch && (!prefixDbMatch || innerDbMatch.id === prefixDbMatch.id)))) {
        // Functional role / chemical alias -> single resolved node, never double-counted
        const resolved = innerDbMatch || prefixDbMatch;
        const innerText = innerSplit.segments[0];
        const eCode = normalizeENumber(innerText) || resolved?.eNumbers?.[0] || null;
        if (isFunctionalPrefix) attributes.declaredFunctionalRole = prefixClean;

        return {
          source,
          sourceRecordId,
          sourceTaxonomyId: null,
          canonicalIngredientId: resolved ? resolved.id : null,
          rawName: restored,
          normalizedName: normalizeLookupKey(resolved ? resolved.displayName : innerText),
          language: null,
          positionIndex,
          percentage,
          functionalClass: resolved ? resolved.functionalClass : (isFunctionalPrefix ? prefixKey.replace(/\s+/g, '_') : null),
          additiveCode: eCode,
          attributes,
          isCompound: false,
          children: [],
          normalizationStatus: resolved ? 'mapped' : 'unclassified',
          warnings: nodeWarnings
        };
      }

      // Case 3: Compound ingredient with recursive children
      const children = innerSplit.segments
        .map((childSeg, idx) =>
          parseSegmentNode(childSeg, idx + 1, source, sourceRecordId, belowThreshold, warnings)
        )
        .filter(Boolean);

      // If prefix is a functional role like "Emulsifiers (E322, E471)", tag children with functional role
      if (isFunctionalPrefix) {
        for (const ch of children) {
          ch.attributes.declaredFunctionalRole = prefixClean;
        }
      }

      const parentMatch = isFunctionalPrefix ? null : prefixDbMatch;
      return {
        source,
        sourceRecordId,
        sourceTaxonomyId: null,
        canonicalIngredientId: parentMatch ? parentMatch.id : null,
        rawName: prefixClean || restored,
        normalizedName: normalizeLookupKey(prefixClean || restored),
        language: null,
        positionIndex,
        percentage,
        functionalClass: parentMatch ? parentMatch.functionalClass : (isFunctionalPrefix ? prefixKey.replace(/\s+/g, '_') : 'compound'),
        additiveCode: parentMatch?.eNumbers?.[0] || null,
        attributes,
        isCompound: true,
        children,
        normalizationStatus: parentMatch ? 'mapped' : (children.length > 0 ? 'compound_container' : 'unclassified'),
        warnings: nodeWarnings
      };
    }
  }

  // Standard flat ingredient
  const { cleaned, percentage } = extractInlinePercentage(restored);
  const directE = normalizeENumber(cleaned);
  const match = lookupIngredient(cleaned, directE);

  return {
    source,
    sourceRecordId,
    sourceTaxonomyId: null,
    canonicalIngredientId: match ? match.id : null,
    rawName: restored,
    normalizedName: normalizeLookupKey(cleaned),
    language: null,
    positionIndex,
    percentage,
    functionalClass: match ? match.functionalClass : (directE ? 'additive' : null),
    additiveCode: directE || match?.eNumbers?.[0] || null,
    attributes,
    isCompound: false,
    children: [],
    normalizationStatus: match ? 'mapped' : (cleaned ? 'unclassified' : 'fallback_raw'),
    warnings: nodeWarnings
  };
}

/**
 * 6-Stage Non-Destructive Recursive Ingredient Parser.
 * Produces the shared internal ingredient tree contract.
 */
export function parseRawIngredientsToTree(rawText, options = {}) {
  const source = options.source || 'retailer_raw_text';
  const sourceRecordId = options.sourceRecordId || null;
  const warnings = [];

  if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
    return {
      source,
      tree: [],
      advisories: { allergenSummary: null, mayContainTraces: null, footnoteClauses: [] },
      warnings: [],
      rawText: ''
    };
  }

  // Stage 1: Header & advisory isolation
  const { body, advisories } = isolateAdvisories(rawText);
  if (!body) {
    return { source, tree: [], advisories, warnings, rawText };
  }

  // Stage 2: Decimal comma protection
  const protectedStr = protectDecimalCommas(body);

  // Stage 3: Balanced-depth top-level splitting
  const { segments } = splitTopLevelBalanced(protectedStr, warnings);

  // Stages 4 & 5: Parse each segment preserving order & US "<2%" threshold context
  const tree = [];
  let activeThreshold = null;
  let pos = 1;

  for (const seg of segments) {
    let working = seg;
    const threshMatch = working.match(THRESHOLD_MARKER_RE);
    if (threshMatch) {
      activeThreshold = '2%';
      working = working.slice(threshMatch[0].length).trim();
      if (!working) continue;
    }

    const node = parseSegmentNode(working, pos, source, sourceRecordId, activeThreshold, warnings);
    if (node) {
      tree.push(node);
      pos++;
    }
  }

  // Non-destructive safety guarantee: if splitting produced nothing from non-empty body, retain raw fallback
  if (tree.length === 0 && body.trim()) {
    warnings.push('raw_fallback_retained');
    tree.push({
      source,
      sourceRecordId,
      sourceTaxonomyId: null,
      canonicalIngredientId: null,
      rawName: body.trim(),
      normalizedName: normalizeLookupKey(body),
      language: null,
      positionIndex: 1,
      percentage: { value: null, source: 'unknown', raw: null },
      functionalClass: null,
      additiveCode: null,
      attributes: {},
      isCompound: false,
      children: [],
      normalizationStatus: 'fallback_raw',
      warnings: ['Preserved raw text after parser fallback.']
    });
  }

  return {
    source,
    tree,
    advisories,
    warnings: [...new Set(warnings)],
    rawText
  };
}

/**
 * Collects evaluable nodes from the shared tree WITHOUT parent-child double counting:
 * - Non-compound leaf nodes are always included.
 * - Compound parents are included ONLY if they have an independent canonicalIngredientId
 *   that is not already duplicated among their direct children.
 */
function collectAggregateNodes(tree, depth = 0, topLevelPos = null, out = []) {
  for (const node of tree) {
    const pos = depth === 0 ? node.positionIndex : topLevelPos;
    const hasChildren = Array.isArray(node.children) && node.children.length > 0;

    if (!hasChildren) {
      out.push({ node, topLevelPos: pos, depth });
    } else {
      const childIds = new Set(node.children.map((c) => c.canonicalIngredientId).filter(Boolean));
      if (node.canonicalIngredientId && !childIds.has(node.canonicalIngredientId)) {
        out.push({ node, topLevelPos: pos, depth });
      }
      collectAggregateNodes(node.children, depth + 1, pos, out);
    }
  }
  return out;
}

function enrichTreeWithDisplay(tree, market) {
  return tree.map((node) => {
    const entry = node.canonicalIngredientId ? lookupIngredientById(node.canonicalIngredientId) : null;
    const display = deriveIngredientDisplay(entry, market);
    return {
      ...node,
      display,
      children: Array.isArray(node.children) ? enrichTreeWithDisplay(node.children, market) : []
    };
  });
}

/**
 * Evaluates a shared internal ingredient tree for a target jurisdiction (`EU`, `US`, `UK`, or `unknown`).
 * Prevents parent-child double counting and deduplicates canonical IDs for aggregate metrics.
 */
export function analyzeIngredientTree(tree = [], options = {}) {
  const market = ['EU', 'US', 'UK'].includes(options.market) ? options.market : 'unknown';
  const enrichedTree = enrichTreeWithDisplay(tree, market);
  const aggregateItems = collectAggregateNodes(enrichedTree);

  const uniqueByCanonical = new Map();
  const unclassifiedNodes = [];
  let addedSugarInTop3 = false;

  for (const { node, topLevelPos } of aggregateItems) {
    if (node.canonicalIngredientId === 'added_sugar' && topLevelPos !== null && topLevelPos <= 3) {
      addedSugarInTop3 = true;
    }

    if (node.canonicalIngredientId) {
      if (!uniqueByCanonical.has(node.canonicalIngredientId)) {
        uniqueByCanonical.set(node.canonicalIngredientId, node);
      }
    } else {
      unclassifiedNodes.push(node);
    }
  }

  const prohibited = [];
  const revokedOrPhaseout = [];
  const permittedWithConditions = [];
  const permittedStandard = [];
  const statusUnverified = [];
  const dietaryNotes = [];
  const processingNotes = [];

  for (const node of uniqueByCanonical.values()) {
    const status = node.display.regulatoryStatus;
    if (status === 'prohibited') prohibited.push(node);
    else if (status === 'authorization_revoked_or_phaseout') revokedOrPhaseout.push(node);
    else if (status === 'permitted_with_conditions') permittedWithConditions.push(node);
    else if (status === 'permitted') permittedStandard.push(node);
    else statusUnverified.push(node);

    if (node.display.informationalProfile.includes('dietary_consideration')) {
      dietaryNotes.push(node);
    }
    if (node.display.informationalProfile.includes('processing_consideration')) {
      processingNotes.push(node);
    }
  }

  const totalEvaluated = aggregateItems.length;
  const classifiedCount = aggregateItems.filter((x) => Boolean(x.node.canonicalIngredientId)).length;
  const unclassifiedCount = unclassifiedNodes.length;
  const classifiedCoverage = totalEvaluated > 0 ? Math.round((classifiedCount / totalEvaluated) * 100) / 100 : 0;

  return {
    market,
    tree: enrichedTree,
    counts: {
      totalEvaluated,
      uniqueClassified: uniqueByCanonical.size,
      classifiedCount,
      unclassifiedCount,
      classifiedCoverage,
      prohibited: prohibited.length,
      revokedOrPhaseout: revokedOrPhaseout.length,
      permittedWithConditions: permittedWithConditions.length,
      permittedStandard: permittedStandard.length,
      statusUnverified: statusUnverified.length
    },
    groups: {
      prohibited,
      revokedOrPhaseout,
      permittedWithConditions,
      permittedStandard,
      statusUnverified,
      unclassified: unclassifiedNodes,
      dietaryNotes,
      processingNotes
    },
    addedSugarInTop3
  };
}

/**
 * Diagnostic Ingredient Fingerprint Comparison.
 * Consumes two shared internal ingredient trees, strictly preserving chemically distinct compounds.
 * Returns { status: 'unavailable' } whenever either tree is empty/missing.
 */
export function compareIngredientFingerprints(retailerTree, candidateTree) {
  if (!Array.isArray(retailerTree) || retailerTree.length === 0 || !Array.isArray(candidateTree) || candidateTree.length === 0) {
    return {
      status: 'unavailable',
      ingredientJaccard: null,
      ingredientCoverage: null,
      orderConsistency: null,
      matchingIngredients: [],
      missingInCandidate: [],
      additionalInCandidate: []
    };
  }

  const rNodes = collectAggregateNodes(retailerTree);
  const cNodes = collectAggregateNodes(candidateTree);

  const toKey = (n) => n.canonicalIngredientId || `raw:${n.normalizedName}`;
  const rSet = new Set(rNodes.map(({ node }) => toKey(node)).filter((k) => k !== 'raw:'));
  const cSet = new Set(cNodes.map(({ node }) => toKey(node)).filter((k) => k !== 'raw:'));

  const matching = [...rSet].filter((k) => cSet.has(k));
  const missingInCandidate = [...rSet].filter((k) => !cSet.has(k));
  const additionalInCandidate = [...cSet].filter((k) => !rSet.has(k));
  const unionSize = new Set([...rSet, ...cSet]).size;

  const ingredientJaccard = unionSize > 0 ? Math.round((matching.length / unionSize) * 1000) / 1000 : 0;

  const totalNodes = rNodes.length + cNodes.length;
  const canonicalizedNodes =
    rNodes.filter(({ node }) => Boolean(node.canonicalIngredientId)).length +
    cNodes.filter(({ node }) => Boolean(node.canonicalIngredientId)).length;
  const ingredientCoverage = totalNodes > 0 ? Math.round((canonicalizedNodes / totalNodes) * 1000) / 1000 : 0;

  // Compare top-3 top-level ingredient canonical keys
  const top3R = retailerTree.slice(0, 3).map((n) => toKey(n));
  const top3C = candidateTree.slice(0, 3).map((n) => toKey(n));
  const top3Overlap = top3R.filter((k, idx) => top3C[idx] === k).length;
  const orderConsistency = top3R.length > 0 ? Math.round((top3Overlap / Math.min(top3R.length, top3C.length || 1)) * 100) / 100 : null;

  return {
    status: 'available',
    ingredientJaccard,
    ingredientCoverage,
    orderConsistency,
    matchingIngredients: matching,
    missingInCandidate,
    additionalInCandidate
  };
}
