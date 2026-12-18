/**
 * VeriFood v2 — Unified Multi-Dimension Report Engine
 *
 * Combines:
 *  1. Ingredient & Additive Profile (jurisdiction-aware, separate regulatory vs. informational)
 *  2. Provenance, Origin & Hormone/Farming Disclosures (non-accusatory, factual)
 *  3. Disclosure Completeness (missing data reduces transparency, never safety)
 *
 * Implements the dual-axis certainty model (`identityConfidence` + `ingredientsReliability`)
 * and strict summary grade gating.
 */

import {
  analyzeIngredientTree,
  compareIngredientFingerprints,
  parseRawIngredientsToTree
} from '../../ingredients/services/ingredient-analyzer.js';
import { normalizeOffStructuredIngredients } from '../../ingredients/adapters/off-ingredient-normalizer.js';
import { LEGAL_DISCLAIMER } from '../../../shared/constants/legal.js';
import { detectProductMarket } from '../../../market-detector.js';

export { LEGAL_DISCLAIMER };

export const SCORING_WEIGHTS_EXPERIMENTAL = Object.freeze({
  version: 'v2.0-experimental',
  deductProhibitedOrRevoked: 25,
  capProhibitedOrRevoked: 60,
  deductPermittedWithConditions: 10,
  capPermittedWithConditions: 30,
  minClassifiedCoverageForGrade: 0.50
});

export const CERTIFICATION_RULES = [
  {
    id: 'usda-organic',
    label: 'USDA Organic',
    category: 'organic',
    region: 'US',
    patterns: [/\busda\s+organic\b/i, /\bcertified\s+organic\b/i, /\b100%\s+organic\b/i],
    summary: 'USDA organic standard prohibiting synthetic growth hormones, routine antibiotics, and most synthetic pesticides.'
  },
  {
    id: 'eu-organic',
    label: 'EU / Euro-leaf Organic',
    category: 'organic',
    region: 'EU',
    patterns: [
      /\beu\s+organic\b/i,
      /\beuro[- ]?leaf\b/i,
      /\bagriculture\s+biologique\b/i,
      /\bbio[- ]?siegel\b/i,
      /\becol[oó]gico\b/i,
      /\bbiologico\b/i,
      /\becologic\b/i,
      /\bsoil\s+association\b/i
    ],
    summary: 'EU/UK organic certification standard.'
  },
  {
    id: 'biodynamic',
    label: 'Demeter / Biodynamic',
    category: 'organic',
    region: 'Global',
    patterns: [/\bdemeter\b/i, /\bbiodynamic\b/i, /\bbiodynamique\b/i],
    summary: 'Biodynamic agricultural certification.'
  },
  {
    id: 'jas-organic',
    label: 'JAS Organic',
    category: 'organic',
    region: 'JP',
    patterns: [/\bjas\s+organic\b/i, /\borganic\s+jas\b/i],
    summary: 'Japanese Agricultural Standard for organic production.'
  },
  {
    id: 'regenerative',
    label: 'Regenerative Organic',
    category: 'farming',
    region: 'Global',
    patterns: [/\bregenerative\s+organic\b/i, /\bcertified\s+regenerative\b/i],
    summary: 'Regenerative agriculture and soil-health standard.'
  },
  {
    id: 'grass-fed',
    label: 'Grass-Fed / Pasture-Raised',
    category: 'farming',
    region: 'Global',
    patterns: [
      /\b100%\s+grass[- ]fed\b/i,
      /\bgrass[- ]fed\b/i,
      /\bpasture[- ]raised\b/i,
      /\bfree[- ]range\b/i,
      /\bplein\s+air\b/i,
      /\bfreilandhaltung\b/i,
      /\ballevato\s+al\s+pascolo\b/i
    ],
    summary: 'Indicates pasture or outdoor access claims.'
  },
  {
    id: 'humane',
    label: 'Animal Welfare Certified',
    category: 'welfare',
    region: 'Global',
    patterns: [
      /\bcertified\s+humane\b/i,
      /\banimal\s+welfare\s+approved\b/i,
      /\bgap\s+step\b/i,
      /\brspca\s+assured\b/i
    ],
    summary: 'Third-party audited livestock welfare standard.'
  },
  {
    id: 'non-gmo',
    label: 'Non-GMO',
    category: 'gmo',
    region: 'Global',
    patterns: [
      /\bnon[- ]gmo\b/i,
      /\bgmo[- ]free\b/i,
      /\bsans\s+ogm\b/i,
      /\bohne\s+gentechnik\b/i,
      /\bsenza\s+ogm\b/i,
      /\bf[aă]r[aă]\s+omg\b/i
    ],
    summary: 'Non-GMO label claim or verification.'
  },
  {
    id: 'geo-indication',
    label: 'PDO / PGI Origin Protected',
    category: 'origin',
    region: 'EU/Global',
    patterns: [
      /\bprotected\s+designation\s+of\s+origin\b/i,
      /\bprotected\s+geographical\s+indication\b/i,
      /\b(pdo|pgi|dop|igp|aop|aoc)\b/i
    ],
    summary: 'Protected geographical indication tied to regional origin and production method.'
  },
  {
    id: 'seafood',
    label: 'MSC / ASC / Wild-Caught',
    category: 'farming',
    region: 'Global',
    patterns: [/\bmsc\s+certified\b/i, /\basc\s+certified\b/i, /\bwild[- ]caught\b/i, /\bp[eê]che\s+sauvage\b/i],
    summary: 'Sustainable or wild-caught seafood certification.'
  },
  {
    id: 'ethical',
    label: 'Fairtrade / Rainforest Alliance',
    category: 'ethical',
    region: 'Global',
    patterns: [/\bfair\s*trade\b/i, /\brainforest\s+alliance\b/i, /\butz\s+certified\b/i],
    summary: 'Supply-chain traceability and farmer/worker certification.'
  }
];

export const HORMONE_CLAIM_PATTERNS = [
  /\bno\s+added\s+hormones\b/i,
  /\bhormone[- ]free\b/i,
  /\bwithout\s+(added\s+)?hormones\b/i,
  /\brbst[- ]free\b/i,
  /\brbgh[- ]free\b/i,
  /\bnot\s+treated\s+with\s+rb(st|gh)\b/i,
  /\bno\s+rb(st|gh)\b/i,
  /\bno\s+artificial\s+hormones\b/i,
  /\bsans\s+hormones\b/i,
  /\bohne\s+hormone\b/i,
  /\bsenza\s+ormoni\b/i,
  /\bsin\s+hormonas\b/i,
  /\bf[aă]r[aă]\s+hormoni\b/i
];

export const ANTIBIOTIC_CLAIM_PATTERNS = [
  /\bno\s+antibiotics\b/i,
  /\bantibiotic[- ]free\b/i,
  /\braised\s+without\s+antibiotics\b/i,
  /\bnever\s+given\s+antibiotics\b/i,
  /\bsans\s+antibiotiques\b/i,
  /\bohne\s+antibiotika\b/i,
  /\bsenza\s+antibiotici\b/i,
  /\bsin\s+antibi[oó]ticos\b/i
];

const VAGUE_ORIGIN_PATTERNS = [
  /\bdistributed\s+by\b/i,
  /\bpacked\s+in\b/i,
  /\bpackaged\s+in\b/i,
  /\bmanufactured\s+for\b/i,
  /\bimported\s+(by|for)\b/i,
  /\bdistribu[eé]\s+par\b/i,
  /\bvertrieben\s+durch\b/i
];

const EXPLICIT_ORIGIN_PATTERNS = [
  /(?:country\s+of\s+origin|product\s+of|grown\s+in|harvested\s+in|raised\s+in|origin|origine|herkunft|ursprung|pa[ií]s\s+de\s+origen|prodotto\s+in|originea)\s*[:\-]?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s,&-]{1,45})/i
];

const EU_STRICT_HORMONE_COUNTRIES = new Set([
  'france', 'germany', 'italy', 'spain', 'netherlands', 'belgium', 'austria',
  'portugal', 'greece', 'poland', 'romania', 'sweden', 'denmark', 'finland',
  'ireland', 'czechia', 'czech republic', 'hungary', 'slovakia', 'croatia',
  'bulgaria', 'slovenia', 'lithuania', 'latvia', 'estonia', 'luxembourg',
  'cyprus', 'malta', 'united kingdom', 'uk', 'switzerland', 'norway', 'european union', 'eu'
]);

const ANIMAL_PRODUCT_HINTS = /\b(beef|steak|burger|veal|milk|dairy|cheese|butter|yogurt|cream|whey|pork|bacon|ham|chicken|turkey|poultry|egg|eggs|lamb|meat|sausage)\b/i;
const PLANT_MILK_HINTS = /\b(oat|almond|soy|soya|coconut|rice|pea|cashew|hazelnut)\s+(milk|drink|beverage|yogurt|cheese|butter)\b/i;
const PORK_POULTRY_HINTS = /\b(pork|bacon|ham|chicken|turkey|poultry|duck)\b/i;

function normalizeTag(tag) {
  return String(tag || '')
    .replace(/^[a-z]{2}:/, '')
    .replace(/-/g, ' ')
    .trim();
}

function uniqueStrings(list) {
  return [...new Set(list.map((s) => String(s || '').trim()).filter(Boolean))];
}

function detectExplicitOriginFromText(text) {
  if (!text) return null;
  for (const re of EXPLICIT_ORIGIN_PATTERNS) {
    const m = text.match(re);
    if (m && m[1]) {
      const cleaned = m[1].split(/[.\n;|]/)[0].trim();
      if (cleaned.length >= 2 && cleaned.length <= 45) return cleaned;
    }
  }
  return null;
}

function isEuOrUkOrigin(origins) {
  return origins.some((o) => {
    const lower = o.toLowerCase();
    for (const c of EU_STRICT_HORMONE_COUNTRIES) {
      if (lower.includes(c)) return true;
    }
    return false;
  });
}

function isUsContext(origins, pageInfo, market) {
  if (market === 'US') return true;
  const host = (pageInfo?.url || '').toLowerCase();
  if (/\b(walmart|target|wholefoodsmarket|instacart|kroger)\.com\b/i.test(host)) return true;
  return origins.some((o) => /\b(usa|united states|u\.s\.a\.|america)\b/i.test(o));
}

function extractOffIngredientTree(offProduct) {
  if (!offProduct) return null;
  const rawMain = typeof offProduct.ingredients_text === 'string' && offProduct.ingredients_text.trim().length > 0
    ? offProduct.ingredients_text.trim()
    : '';
  const rawEn = typeof offProduct.ingredients_text_en === 'string' && offProduct.ingredients_text_en.trim().length > 0
    ? offProduct.ingredients_text_en.trim()
    : '';

  // Precedence 1: OFF structured product.ingredients[]
  const structured = normalizeOffStructuredIngredients(offProduct);
  if (structured.usable) {
    return {
      source: 'off_structured',
      ingredientFieldUsed: 'ingredients',
      tree: structured.tree,
      warnings: structured.warnings,
      advisories: { allergenSummary: null, mayContainTraces: null, footnoteClauses: [] },
      rawText: structured.rawText || rawMain || rawEn
    };
  }

  // Precedence 2 & 3: OFF ingredients_text, then ingredients_text_en
  const rawOffText = rawMain || rawEn;
  const ingredientFieldUsed = rawMain ? 'ingredients_text' : rawEn ? 'ingredients_text_en' : null;
  if (rawOffText) {
    const parsed = parseRawIngredientsToTree(rawOffText, {
      source: 'off_raw_text',
      sourceRecordId: offProduct.code ? String(offProduct.code) : null
    });
    return {
      source: 'off_raw_text',
      ingredientFieldUsed,
      tree: parsed.tree,
      warnings: [...structured.warnings, ...parsed.warnings],
      advisories: parsed.advisories,
      rawText: parsed.rawText
    };
  }

  return null;
}

function computeIngredientScore(analysis, parseWarnings = []) {
  if (!analysis || analysis.counts.totalEvaluated === 0) {
    return { score: null, hasParserIntegrityFailure: false };
  }

  const hasParserIntegrityFailure =
    parseWarnings.includes('unbalanced_parentheses') || parseWarnings.includes('raw_fallback_retained');

  const prohibAndRevoked = analysis.counts.prohibited + analysis.counts.revokedOrPhaseout;
  const condCount = analysis.counts.permittedWithConditions;

  // Deductions strictly tied to regulatory status for selected market (experimental weights)
  const deductHigh = Math.min(
    SCORING_WEIGHTS_EXPERIMENTAL.capProhibitedOrRevoked,
    prohibAndRevoked * SCORING_WEIGHTS_EXPERIMENTAL.deductProhibitedOrRevoked
  );
  const deductCond = Math.min(
    SCORING_WEIGHTS_EXPERIMENTAL.capPermittedWithConditions,
    condCount * SCORING_WEIGHTS_EXPERIMENTAL.deductPermittedWithConditions
  );

  // Unclassified items deduct 0 points (never assume unknown = bad)
  const score = Math.max(0, Math.min(100, Math.round(100 - deductHigh - deductCond)));
  return { score, hasParserIntegrityFailure };
}

function mapScoreToGrade(score) {
  if (score === null || score === undefined) return null;
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  if (score >= 40) return 'D';
  return 'E';
}

/**
 * Generates the unified VeriFood v2 multi-dimension report.
 *
 * @param {object} pageInfo - Extracted Tier 1 page metadata.
 * @param {object|null} offProduct - Tier 2 exact barcode OFF product (if matched).
 * @param {object} options - { market, tier3Result, apiNotice, staleOffline }
 */
export function analyzeProvenance(pageInfo = {}, offProduct = null, options = {}) {
  const tier3Best = options.tier3Result?.bestMatch || null;
  const activeOffProduct = offProduct || (tier3Best ? tier3Best.candidate : null);
  const isTier3Used = !offProduct && Boolean(tier3Best);

  const marketDetection = detectProductMarket({ pageInfo, offProduct: activeOffProduct });
  const hasManualMarket = ['EU', 'US', 'UK'].includes(options.market);
  const selectedMarket = hasManualMarket ? options.market : marketDetection.market;
  const marketInfo = {
    market: selectedMarket,
    source: hasManualMarket ? 'manual' : 'auto',
    confidence: hasManualMarket ? 'explicit' : marketDetection.confidence,
    detectedMarket: marketDetection.market,
    detectedConfidence: marketDetection.confidence,
    reason: hasManualMarket ? 'Manually selected by user for this product.' : marketDetection.reason,
    evidence: marketDetection.evidence,
    alternatives: marketDetection.alternatives
  };

  const title =
    offProduct?.product_name ||
    offProduct?.product_name_en ||
    pageInfo.title ||
    activeOffProduct?.product_name ||
    activeOffProduct?.product_name_en ||
    'Unknown Product';
  const brand = (offProduct?.brands) || pageInfo.brand || activeOffProduct?.brands || '';
  const barcode = offProduct?.code || pageInfo.barcode || (tier3Best ? tier3Best.barcode : null);

  // --- 1. Ingredient Extraction & Dual-Axis Certainty ---
  const tier1Ext = pageInfo.ingredientExtraction || null;
  const confirmedPageIngredients = pageInfo.ingredients || (tier1Ext?.validationStatus === 'CONFIRMED' ? tier1Ext.rawIngredients : '');
  const candidatePageIngredients =
    !confirmedPageIngredients && tier1Ext?.validationStatus === 'CANDIDATE' ? tier1Ext.rawIngredients : '';

  const retailerParsed = confirmedPageIngredients
    ? parseRawIngredientsToTree(confirmedPageIngredients, { source: 'retailer_raw_text' })
    : null;
  const retailerCandidateParsed = candidatePageIngredients
    ? parseRawIngredientsToTree(candidatePageIngredients, { source: 'retailer_candidate_text' })
    : null;
  const offParsed = extractOffIngredientTree(activeOffProduct);

  let identityConfidence = 'direct_listing';
  if (offProduct) {
    identityConfidence = 'exact_barcode_record';
  } else if (tier3Best) {
    identityConfidence =
      tier3Best.classification === 'Strong Candidate'
        ? 'fuzzy_strong'
        : tier3Best.classification === 'Possible Candidate'
          ? 'fuzzy_possible'
          : 'fuzzy_weak';
  } else if (!pageInfo.title && !confirmedPageIngredients && !candidatePageIngredients && !pageInfo.barcode) {
    identityConfidence = 'unresolved';
  }

  let ingredientsReliability = 'unavailable';
  let ingredientsCertainty = null;
  let primaryParsed = null;

  if (retailerParsed && retailerParsed.tree.length > 0) {
    ingredientsReliability = 'retailer_declared';
    primaryParsed = retailerParsed;
  } else if (offProduct && offParsed && offParsed.tree.length > 0) {
    ingredientsReliability = 'crowdsourced_barcode';
    primaryParsed = offParsed;
  } else if (retailerCandidateParsed && retailerCandidateParsed.tree.length > 0) {
    ingredientsReliability = 'retailer_candidate_unconfirmed';
    ingredientsCertainty = 'candidate_unconfirmed';
    primaryParsed = retailerCandidateParsed;
  } else if (isTier3Used && offParsed && offParsed.tree.length > 0) {
    ingredientsReliability = 'estimated_similar_product';
    ingredientsCertainty = 'unverified_estimate';
    primaryParsed = offParsed;
  }

  // Diagnostic Ingredient Fingerprint Cross-Check (when both declarations exist)
  const ingredientFingerprint = compareIngredientFingerprints(
    retailerParsed?.tree || [],
    offParsed?.tree || []
  );

  const ingredientAnalysis = primaryParsed
    ? analyzeIngredientTree(primaryParsed.tree, { market: selectedMarket })
    : null;

  const { score: rawIngredientScore, hasParserIntegrityFailure } = computeIngredientScore(
    ingredientAnalysis,
    primaryParsed?.warnings || []
  );

  const isMarketKnown = ['EU', 'US', 'UK'].includes(selectedMarket);
  const isAuthoritativeSource =
    ingredientsReliability === 'retailer_declared' || ingredientsReliability === 'crowdsourced_barcode';

  const eligibleForGrade =
    isMarketKnown &&
    isAuthoritativeSource &&
    ingredientAnalysis !== null &&
    ingredientAnalysis.counts.classifiedCoverage >= SCORING_WEIGHTS_EXPERIMENTAL.minClassifiedCoverageForGrade &&
    !hasParserIntegrityFailure;

  const grade = eligibleForGrade ? mapScoreToGrade(rawIngredientScore) : null;
  const summaryBadge = isTier3Used
    ? 'Est.'
    : grade || 'Limited Data';

  // --- 2. Provenance, Origin & Hormone/Farming Disclosures ---
  const offLabels = [
    ...(activeOffProduct?.labels_tags || []).map(normalizeTag),
    activeOffProduct?.labels || ''
  ].join(' ');

  const combinedText = [
    title,
    brand,
    pageInfo.description || '',
    pageInfo.originText || '',
    pageInfo.ingredients || '',
    activeOffProduct?.ingredients_text || '',
    offLabels,
    pageInfo.rawSnippet || ''
  ].join(' \n ');

  const certifications = [];
  for (const rule of CERTIFICATION_RULES) {
    if (rule.patterns.some((p) => p.test(combinedText))) {
      certifications.push({
        id: rule.id,
        label: rule.label,
        category: rule.category,
        region: rule.region,
        summary: rule.summary
      });
    }
  }
  const hasOrganic = certifications.some((c) => c.category === 'organic');

  const offOrigins = uniqueStrings([
    ...(activeOffProduct?.origins_tags || []).map(normalizeTag),
    ...(activeOffProduct?.origins ? activeOffProduct.origins.split(',') : [])
  ]);
  const offManufacturing = uniqueStrings([
    ...(activeOffProduct?.manufacturing_places_tags || []).map(normalizeTag),
    ...(activeOffProduct?.manufacturing_places ? activeOffProduct.manufacturing_places.split(',') : [])
  ]);
  const pageOrigin = pageInfo.countryOfOrigin || detectExplicitOriginFromText(combinedText);
  const origins = uniqueStrings([...offOrigins, ...(pageOrigin ? [pageOrigin] : [])]);
  const hasVagueOriginOnly = origins.length === 0 && VAGUE_ORIGIN_PATTERNS.some((p) => p.test(combinedText));

  const originClarity =
    origins.length > 0
      ? 'Disclosed'
      : offManufacturing.length > 0
        ? 'Manufacturing Only'
        : hasVagueOriginOnly
          ? 'Vague Distributor Only'
          : 'Not Disclosed';

  // Hormone & Antibiotic disclosures (strictly non-accusatory — never infer presence from missing disclosure!)
  const explicitHormoneFree = HORMONE_CLAIM_PATTERNS.some((p) => p.test(combinedText));
  const explicitAntibioticFree = ANTIBIOTIC_CLAIM_PATTERNS.some((p) => p.test(combinedText));
  const looksPlantAlt = PLANT_MILK_HINTS.test(title);
  const isAnimalProduct = !looksPlantAlt && ANIMAL_PRODUCT_HINTS.test(`${title} ${pageInfo.ingredients || ''}`);
  const isPorkOrPoultry = PORK_POULTRY_HINTS.test(`${title} ${pageInfo.ingredients || ''}`);
  const euOrigin = isEuOrUkOrigin(origins);
  const usContext = isUsContext(origins, pageInfo, selectedMarket);

  let hormoneStatus = {
    level: 'not_disclosed',
    label: 'Not disclosed',
    detail: 'No hormone-related claim or organic certification was found in the available listing data.'
  };

  if (hasOrganic) {
    hormoneStatus = {
      level: 'organic_prohibited',
      label: 'Prohibited under Organic Standard',
      detail: 'Certified organic standards prohibit synthetic growth hormones.'
    };
  } else if (explicitHormoneFree) {
    hormoneStatus = {
      level: 'label_claim',
      label: 'Label Claim: Hormone-Free',
      detail: 'Listing or label declares no added hormones or rBST/rBGH-free.'
    };
  } else if (!isAnimalProduct) {
    hormoneStatus = {
      level: 'not_applicable',
      label: 'Not applicable (Non-Livestock)',
      detail: 'Livestock growth hormones do not apply to plant-based or non-animal products.'
    };
  } else if (euOrigin) {
    hormoneStatus = {
      level: 'regional_law',
      label: 'Prohibited by Regional Law (EU/UK)',
      detail: 'Synthetic growth hormones in livestock production are prohibited under EU, UK, Swiss, and Norwegian law.'
    };
  } else if (usContext && isPorkOrPoultry) {
    hormoneStatus = {
      level: 'regional_law',
      label: 'Prohibited in US Pork/Poultry',
      detail: 'USDA regulations prohibit added hormones in pork and poultry. Antibiotic usage is regulated separately.'
    };
  } else if (usContext && isAnimalProduct) {
    hormoneStatus = {
      level: 'not_disclosed_us_context',
      label: 'Not disclosed on label',
      detail: 'US regulations permit synthetic hormones in conventional beef and dairy unless labeled Organic or No Added Hormones. Missing disclosure does not confirm hormone use.'
    };
  }

  const antibioticStatus = {
    level: hasOrganic || explicitAntibioticFree ? 'disclosed_free' : isAnimalProduct ? 'not_disclosed' : 'not_applicable',
    label: hasOrganic
      ? 'Prohibited under Organic Standard'
      : explicitAntibioticFree
        ? 'Label Claim: Raised Without Antibiotics'
        : isAnimalProduct
          ? 'Not disclosed'
          : 'Not applicable'
  };

  const novaGroup = activeOffProduct?.nova_group ? Number(activeOffProduct.nova_group) : null;
  const ecoscoreGrade =
    activeOffProduct?.ecoscore_grade &&
    !['unknown', 'not-applicable'].includes(String(activeOffProduct.ecoscore_grade).toLowerCase())
      ? String(activeOffProduct.ecoscore_grade).toUpperCase()
      : null;

  // --- 3. Disclosure Completeness (separate from Safety) ---
  let disclosurePoints = 0;
  if (ingredientsReliability === 'retailer_declared' || ingredientsReliability === 'crowdsourced_barcode') disclosurePoints += 2;
  if (origins.length > 0) disclosurePoints += 1;
  if (barcode) disclosurePoints += 1;
  if (certifications.length > 0 || offManufacturing.length > 0) disclosurePoints += 1;

  const disclosureCompleteness =
    disclosurePoints >= 4 ? 'High' : disclosurePoints >= 2 ? 'Medium' : 'Low';

  // Report confidence strictly capped at Low (Estimated) for Tier 3
  const reportConfidence = isTier3Used
    ? 'Low (Estimated)'
    : disclosureCompleteness;

  // --- 4. Structured Red Flags / Notices (Regulatory vs. Informational vs. Disclosure) ---
  const regulatoryNotices = [];
  const informationalNotices = [];
  const disclosureNotices = [];

  if (ingredientAnalysis) {
    for (const node of ingredientAnalysis.groups.prohibited) {
      regulatoryNotices.push(
        `${node.display.regulatoryBadge}: ${node.rawName}${node.display.citation ? ` (${node.display.citation})` : ''}.`
      );
    }
    for (const node of ingredientAnalysis.groups.revokedOrPhaseout) {
      regulatoryNotices.push(
        `${node.display.regulatoryBadge}: ${node.rawName}${node.display.citation ? ` (${node.display.citation})` : ''}.`
      );
    }
    for (const node of ingredientAnalysis.groups.permittedWithConditions) {
      if (node.display.conditions && /warning\s+label|annex\s+v|nitrosamine|allergen/i.test(node.display.conditions)) {
        regulatoryNotices.push(
          `${node.rawName}: ${node.display.conditions}`
        );
      }
    }
    if (ingredientAnalysis.addedSugarInTop3) {
      informationalNotices.push('Added sugar appears among the top 3 ingredients (dietary note).');
    }
    if (novaGroup === 4) {
      informationalNotices.push('Classified as NOVA Group 4 (ultra-processed food) in Open Food Facts.');
    }
  }

  if (originClarity === 'Vague Distributor Only') {
    disclosureNotices.push('Only distributor or packer wording was found; farm/harvest origin is not disclosed.');
  } else if (originClarity === 'Not Disclosed') {
    disclosureNotices.push('Country of origin / harvest location is not disclosed.');
  }
  if (hormoneStatus.level === 'not_disclosed_us_context') {
    disclosureNotices.push('Hormone-free status is not disclosed on this US animal-product listing.');
  }
  if (isAnimalProduct && antibioticStatus.level === 'not_disclosed') {
    disclosureNotices.push('Antibiotic usage is not disclosed.');
  }

  const barcodeVerification = options.barcodeVerification || null;
  if (barcodeVerification?.status === 'identity_conflict' && barcodeVerification.statusMessage) {
    disclosureNotices.push(barcodeVerification.statusMessage);
  }
  if (!isMarketKnown) {
    disclosureNotices.push('Regulatory market could not be determined. Select EU, UK, or US to apply market-specific ingredient rules.');
  } else if (marketInfo.source === 'auto' && marketInfo.confidence === 'inferred') {
    disclosureNotices.push(`Regulatory market (${selectedMarket}) was inferred from retailer and product information.`);
  }

  const hasParsedTree = Boolean(primaryParsed && primaryParsed.tree.length > 0);
  const enrichmentInfo = activeOffProduct?._ingredientEnrichment || options.tier2Meta?.sameBarcodeEnrichment || {
    attempted: false,
    used: false,
    matchedSameBarcode: false,
    identityConsistent: null,
    rejectedReason: null,
    endpoint: null,
    cached: false,
    matchedBarcode: null
  };

  let selectedIngredientSource = 'none';
  if (hasParsedTree) {
    if (primaryParsed.source === 'off_raw_text' && primaryParsed.ingredientFieldUsed === 'ingredients_text_en') {
      selectedIngredientSource = 'off_raw_text_en';
    } else {
      selectedIngredientSource = primaryParsed.source;
    }
  }

  let ingredientOutcome = 'ingredient_declaration_unavailable';
  if (hasParsedTree) {
    if (enrichmentInfo.used && primaryParsed.source?.startsWith('off_')) {
      ingredientOutcome = 'same_barcode_enrichment_used';
    } else if (primaryParsed.source === 'off_structured') {
      ingredientOutcome = 'structured_ingredients_used';
    } else if (primaryParsed.source === 'off_raw_text') {
      ingredientOutcome = 'raw_text_fallback_used';
    } else {
      ingredientOutcome = 'ingredient_declaration_available';
    }
  }

  const tier2Diagnostics = {
    barcode: barcode || null,
    endpoint: options.tier2Meta?.endpoint || (offProduct && barcode ? `https://world.openfoodfacts.org/api/v3/product/${barcode}` : null),
    cached: Boolean(options.tier2Meta?.cached),
    structuredIngredientsPresent: Boolean(Array.isArray(activeOffProduct?.ingredients) && activeOffProduct.ingredients.length > 0),
    rawIngredientTextPresent: Boolean(
      (typeof activeOffProduct?.ingredients_text === 'string' && activeOffProduct.ingredients_text.trim().length > 0) ||
      (typeof activeOffProduct?.ingredients_text_en === 'string' && activeOffProduct.ingredients_text_en.trim().length > 0)
    ),
    selectedIngredientSource,
    sameBarcodeEnrichment: enrichmentInfo,
    parseResult: hasParsedTree ? 'parsed' : 'unavailable',
    classifiedCount: ingredientAnalysis?.counts?.classifiedCount ?? 0,
    unclassifiedCount: ingredientAnalysis?.counts?.unclassifiedCount ?? 0,
    declarationStatus: hasParsedTree ? 'ingredient_declaration_available' : 'ingredient_declaration_unavailable',
    outcome: ingredientOutcome
  };

  return {
    market: selectedMarket,
    marketInfo,
    product: {
      title,
      brand: brand || 'Not disclosed',
      barcode,
      imageUrl: activeOffProduct?.image_front_small_url || pageInfo.imageUrl || null,
      offUrl: activeOffProduct?.url || (activeOffProduct?.code ? `https://world.openfoodfacts.org/product/${activeOffProduct.code}` : null)
    },
    barcodeVerification,
    tier2Diagnostics,
    certainty: {
      identityConfidence,
      ingredientsReliability,
      ingredientsCertainty,
      reportConfidence,
      parseSource: primaryParsed?.source || null,
      tier2Diagnostics,
      tier1Extraction: tier1Ext
        ? {
            validationStatus: tier1Ext.validationStatus,
            extractionMethod: tier1Ext.extractionMethod,
            matchedLabel: tier1Ext.matchedLabel,
            sourceElement: tier1Ext.sourceElement,
            confidence: tier1Ext.confidence,
            reasons: tier1Ext.reasons || [],
            inspectedStrategies: tier1Ext.inspectedStrategies || []
          }
        : null
    },
    summaryBadge,
    grade,
    ingredientProfile: {
      score: !isMarketKnown || isTier3Used ? null : rawIngredientScore,
      estimatedScore: isMarketKnown && isTier3Used ? rawIngredientScore : null,
      isEstimated: isTier3Used,
      eligibleForGrade,
      hasParserIntegrityFailure,
      counts: ingredientAnalysis?.counts || null,
      tree: ingredientAnalysis?.tree || [],
      advisories: primaryParsed?.advisories || { allergenSummary: null, mayContainTraces: null, footnoteClauses: [] },
      parseWarnings: primaryParsed?.warnings || [],
      rawIngredientsText: primaryParsed?.rawText || ''
    },
    provenanceProfile: {
      originClarity,
      origins: origins.length > 0 ? origins : ['Not disclosed'],
      manufacturingPlaces: offManufacturing.length > 0 ? offManufacturing : ['Not disclosed'],
      hormoneStatus,
      antibioticStatus,
      certifications,
      novaGroup,
      ecoscoreGrade
    },
    disclosureCompleteness,
    tier3Match: isTier3Used
      ? {
          productName: tier3Best.productName,
          barcode: tier3Best.barcode,
          score: tier3Best.score,
          classification: tier3Best.classification,
          granularity: tier3Best.granularity,
          evidenceCoverage: tier3Best.evidenceCoverage,
          ambiguousMatch: tier3Best.ambiguousMatch,
          sourceUrl: tier3Best.sourceUrl,
          softNotes: tier3Best.softNotes,
          weightsVersion: options.tier3Result?.weightsVersion || 'v0.2-experimental',
          collapseByDefault: tier3Best.classification === 'Weak Candidate'
        }
      : null,
    ingredientFingerprint,
    notices: {
      regulatory: regulatoryNotices,
      informational: informationalNotices,
      disclosure: disclosureNotices,
      apiNotice: options.apiNotice || null,
      staleOffline: Boolean(options.staleOffline)
    },
    legalDisclaimer: LEGAL_DISCLAIMER
  };
}
