/**
 * VeriFood v2 — Product Type Taxonomy & Family Compatibility Model
 *
 * Centralizes canonical product types, product families, Open Food Facts category-tag
 * mapping, and explicit compatibility rules between product types/families.
 *
 * Rules:
 *  - Missing product type (`unknown`) is NEVER a contradiction.
 *  - Mutually exclusive product families (e.g. biscuits vs spread) trigger hard incompatibility.
 *  - Compatible subtypes (e.g. spread <-> nut_spread <-> chocolate_spread) never trigger false
 *    hard contradictions.
 *  - Related-but-distinct shelf neighbors (e.g. biscuits vs wafers) are soft-penalized and
 *    blocked from Strong/Possible identity classifications.
 */

import { normalizeUnicode } from '../../../shared/utils/text.js';

export const PRODUCT_TYPES = Object.freeze({
  biscuits: {
    productFamily: 'baked_goods',
    compatibilityGroup: 'biscuits_cookies',
    canonicalSearchTerm: 'biscuits',
    offCategoryTag: 'biscuits'
  },
  wafers: {
    productFamily: 'baked_goods',
    compatibilityGroup: 'wafers',
    canonicalSearchTerm: 'wafers',
    offCategoryTag: 'wafers'
  },
  cakes_pastries: {
    productFamily: 'baked_goods',
    compatibilityGroup: 'cakes_pastries',
    canonicalSearchTerm: 'cake',
    offCategoryTag: 'cakes'
  },
  bread: {
    productFamily: 'baked_goods',
    compatibilityGroup: 'bread',
    canonicalSearchTerm: 'bread',
    offCategoryTag: 'breads'
  },
  chocolate_bar: {
    productFamily: 'confectionery',
    compatibilityGroup: 'chocolate_bars',
    canonicalSearchTerm: 'chocolate bar',
    offCategoryTag: 'chocolates'
  },
  chocolate_spread: {
    productFamily: 'spreads',
    compatibilityGroup: 'sweet_spreads',
    canonicalSearchTerm: 'chocolate spread',
    offCategoryTag: 'chocolate-spreads'
  },
  nut_spread: {
    productFamily: 'spreads',
    compatibilityGroup: 'sweet_spreads',
    canonicalSearchTerm: 'hazelnut spread',
    offCategoryTag: 'hazelnut-spreads'
  },
  spread: {
    productFamily: 'spreads',
    compatibilityGroup: 'sweet_spreads',
    canonicalSearchTerm: 'spread',
    offCategoryTag: 'spreads'
  },
  jam: {
    productFamily: 'spreads',
    compatibilityGroup: 'fruit_spreads',
    canonicalSearchTerm: 'jam',
    offCategoryTag: 'jams'
  },
  ice_cream: {
    productFamily: 'frozen_desserts',
    compatibilityGroup: 'ice_cream',
    canonicalSearchTerm: 'ice cream',
    offCategoryTag: 'ice-creams'
  },
  dairy_milk: {
    productFamily: 'dairy_drinks',
    compatibilityGroup: 'dairy_liquid',
    canonicalSearchTerm: 'milk',
    offCategoryTag: 'milks'
  },
  plant_drink: {
    productFamily: 'plant_based_drinks',
    compatibilityGroup: 'beverages_dairy_alt',
    canonicalSearchTerm: 'drink',
    offCategoryTag: 'plant-based-milk-alternatives'
  },
  drink: {
    productFamily: 'beverages',
    compatibilityGroup: 'generic_beverages',
    canonicalSearchTerm: 'drink',
    offCategoryTag: 'beverages'
  },
  juice: {
    productFamily: 'beverages',
    compatibilityGroup: 'fruit_beverages',
    canonicalSearchTerm: 'juice',
    offCategoryTag: 'fruit-juices'
  },
  coffee: {
    productFamily: 'hot_beverages',
    compatibilityGroup: 'coffee',
    canonicalSearchTerm: 'coffee',
    offCategoryTag: 'coffees'
  },
  cereal: {
    productFamily: 'cereals',
    compatibilityGroup: 'breakfast_grains',
    canonicalSearchTerm: 'cereal',
    offCategoryTag: 'breakfast-cereals'
  },
  savory_snack: {
    productFamily: 'snacks',
    compatibilityGroup: 'savory_snacks',
    canonicalSearchTerm: 'snacks',
    offCategoryTag: 'salty-snacks'
  },
  snacks: {
    productFamily: 'snacks',
    compatibilityGroup: 'generic_snacks',
    canonicalSearchTerm: 'snacks',
    offCategoryTag: 'snacks'
  },
  sauce: {
    productFamily: 'sauces_condiments',
    compatibilityGroup: 'condiments_sauces',
    canonicalSearchTerm: 'sauce',
    offCategoryTag: 'sauces'
  },
  yogurt: {
    productFamily: 'dairy_cultured',
    compatibilityGroup: 'fermented_dairy_or_alt',
    canonicalSearchTerm: 'yogurt',
    offCategoryTag: 'yogurts'
  },
  cheese: {
    productFamily: 'dairy_solid',
    compatibilityGroup: 'cheese',
    canonicalSearchTerm: 'cheese',
    offCategoryTag: 'cheeses'
  },
  butter: {
    productFamily: 'fats_dairy',
    compatibilityGroup: 'butter',
    canonicalSearchTerm: 'butter',
    offCategoryTag: 'butters'
  },
  oil: {
    productFamily: 'fats_oils',
    compatibilityGroup: 'fats_oils',
    canonicalSearchTerm: 'oil',
    offCategoryTag: 'vegetable-oils'
  },
  olives: {
    productFamily: 'preserved_produce',
    compatibilityGroup: 'preserved_produce',
    canonicalSearchTerm: 'olives',
    offCategoryTag: 'olives'
  },
  pasta: {
    productFamily: 'grains_pasta',
    compatibilityGroup: 'grains_pasta',
    canonicalSearchTerm: 'pasta',
    offCategoryTag: 'pastas'
  },
  flour: {
    productFamily: 'baking_staples',
    compatibilityGroup: 'baking_staples',
    canonicalSearchTerm: 'flour',
    offCategoryTag: 'flours'
  },
  meat: {
    productFamily: 'meat_poultry',
    compatibilityGroup: 'meat_poultry',
    canonicalSearchTerm: 'meat',
    offCategoryTag: 'meats'
  },
  honey: {
    productFamily: 'sweeteners',
    compatibilityGroup: 'honey',
    canonicalSearchTerm: 'honey',
    offCategoryTag: 'honeys'
  }
});

// Umbrella generic types that can match specific subtypes without hard contradiction
const UMBRELLA_SUBTYPES = Object.freeze({
  snacks: new Set(['biscuits', 'wafers', 'cakes_pastries', 'chocolate_bar', 'savory_snack']),
  drink: new Set(['plant_drink', 'dairy_milk', 'juice', 'coffee'])
});

// Related-but-distinct pairs: not a hard contradiction, but penalized and blocked from Strong/Possible
const RELATED_DISTINCT_PAIRS = [
  ['biscuits', 'wafers', 0.25, 22],
  ['biscuits', 'cakes_pastries', 0.20, 25],
  ['wafers', 'cakes_pastries', 0.20, 25],
  ['jam', 'spread', 0.30, 20]
];

export function getProductTypeMeta(type) {
  return type ? (PRODUCT_TYPES[type] || null) : null;
}

export function getProductFamily(type) {
  return getProductTypeMeta(type)?.productFamily || null;
}

export function getCanonicalSearchTerm(type) {
  return getProductTypeMeta(type)?.canonicalSearchTerm || (type ? String(type).replace(/_/g, ' ') : '');
}

/**
 * Evaluates product-type & product-family compatibility cleanly without ad-hoc scoring branches.
 */
export function evaluateProductTypeCompatibility(queryType, candType) {
  if (!queryType || !candType) {
    return {
      status: 'unknown',
      similarity: null,
      hardContradiction: false,
      penalty: 0,
      blocksStrong: false,
      blocksPossible: false,
      reason: null
    };
  }

  if (queryType === candType) {
    return {
      status: 'exact',
      similarity: 1.0,
      hardContradiction: false,
      penalty: 0,
      blocksStrong: false,
      blocksPossible: false,
      reason: null
    };
  }

  const metaQ = getProductTypeMeta(queryType);
  const metaC = getProductTypeMeta(candType);

  // Same narrow compatibility group (e.g. spread <-> nut_spread <-> chocolate_spread)
  if (metaQ && metaC && metaQ.compatibilityGroup === metaC.compatibilityGroup) {
    const isGenericSpreadPair = queryType === 'spread' || candType === 'spread';
    return {
      status: 'compatible_subtype',
      similarity: isGenericSpreadPair ? 0.85 : 0.80,
      hardContradiction: false,
      penalty: 0,
      blocksStrong: false,
      blocksPossible: false,
      reason: null
    };
  }

  // Generic umbrella (e.g. 'snacks' or 'drink') vs specific subtype
  if (
    (UMBRELLA_SUBTYPES[queryType]?.has(candType)) ||
    (UMBRELLA_SUBTYPES[candType]?.has(queryType))
  ) {
    return {
      status: 'compatible_subtype',
      similarity: 0.55,
      hardContradiction: false,
      penalty: 0,
      blocksStrong: true,
      blocksPossible: false,
      reason: `umbrella_vs_specific:${queryType}_vs_${candType}`
    };
  }

  // Related-but-distinct shelf neighbors (soft-incompatible)
  for (const [a, b, sim, pen] of RELATED_DISTINCT_PAIRS) {
    if ((queryType === a && candType === b) || (queryType === b && candType === a)) {
      return {
        status: 'related_distinct',
        similarity: sim,
        hardContradiction: false,
        penalty: pen,
        blocksStrong: true,
        blocksPossible: true,
        reason: `related_distinct_product_type:${queryType}_vs_${candType}`
      };
    }
  }

  // Mutually exclusive product families (e.g. biscuits vs nut_spread / chocolate_spread / spread)
  const famQ = metaQ?.productFamily || queryType;
  const famC = metaC?.productFamily || candType;
  const label = famQ !== famC
    ? `incompatible_product_family:${queryType}(${famQ})_vs_${candType}(${famC})`
    : `incompatible_product_type:${queryType}_vs_${candType}`;

  return {
    status: 'incompatible',
    similarity: 0.0,
    hardContradiction: true,
    penalty: 45,
    blocksStrong: true,
    blocksPossible: true,
    reason: label
  };
}

/**
 * Specificity-ranked rules for interpreting Open Food Facts `categories_tags` and breadcrumbs.
 * Higher `specificity` overrides broad umbrella tags (e.g. `en:biscuits` beats `en:biscuits-and-cakes` and `en:snacks`).
 * Umbrella compound tags like `biscuits-and-cakes` are deliberately excluded from misclassifying as cakes.
 */
const OFF_CATEGORY_TAG_RULES = [
  // Specificity 3: leaf / highly specific product categories
  { specificity: 3, type: 'nut_spread', re: /\b(?:hazelnut|nut|peanut|almond|pistachio|cashew)[\s-]*(?:and[\s-]*)?(?:cocoa[\s-]*)?spreads?\b|\bcocoa[\s-]+and[\s-]+hazelnuts?[\s-]+spreads?\b|\bpeanut[\s-]+butters?\b|\bnut[\s-]+butters?\b/i },
  { specificity: 3, type: 'chocolate_spread', re: /\b(?:chocolate|cocoa)[\s-]+spreads?\b|\bpates?[\s-]+a[\s-]+tartiner[\s-]+(?:au[\s-]+chocolat|aux[\s-]+noisettes)\b/i },
  { specificity: 3, type: 'spread', re: /\bpates?[\s-]+a[\s-]+tartiner\b|\bsweet[\s-]+spreads?\b|\bcrem[ea][\s-]+(?:spalmabil[ei]|tartinabil[ae])\b/i },
  { specificity: 3, type: 'biscuits', re: /^(?:chocolate[\s-]+)?(?:biscuits?|cookies?|frollini|biscotti|galletas?|kekse?|koekjes?(?:[\s-]+met[\s-]+chocolade)?|biscuits?[\s-]+cookies?[\s-]+shelf[\s-]+stable)$/i },
  { specificity: 3, type: 'wafers', re: /\b(?:wafers?|gaufrettes?|waffeln?|napolitane|barquillos?)\b/i },
  { specificity: 3, type: 'cakes_pastries', re: /^(?:cakes?|pastries|pastry|muffins?|brownies?|croissants?|brioches?|gateaux|kuchen|torte|merendine|bizcochos?)$/i },
  { specificity: 3, type: 'chocolate_bar', re: /\b(?:chocolate[\s-]+bars?|dark[\s-]+chocolates?|milk[\s-]+chocolates?|barres?[\s-]+chocolatees?|tablettes?[\s-]+de[\s-]+chocolat)\b/i },
  { specificity: 3, type: 'ice_cream', re: /\b(?:ice[\s-]+creams?|gelato|sorbets?|glaces?|speiseeis|inghetata)\b/i },
  { specificity: 3, type: 'plant_drink', re: /\b(?:oat|almond|soy|soya|coconut|rice|hazelnut|pea)[\s-]+(?:milks?|drinks?|beverages?)\b|\bplant[\s-]+based[\s-]+milk[\s-]+alternatives?\b/i },
  { specificity: 3, type: 'dairy_milk', re: /^(?:whole[\s-]+milks?|skimmed[\s-]+milks?|semi[\s-]+skimmed[\s-]+milks?|dairy[\s-]+milks?|cow[\s-]+milks?|fresh[\s-]+milks?|uht[\s-]+milks?|milks?)$/i },
  { specificity: 3, type: 'yogurt', re: /\b(?:yogurts?|yoghurts?|yaourts?|joghurts?|iaurt)\b/i },
  { specificity: 3, type: 'cheese', re: /\b(?:cheeses?|fromages?|kase|quesos?|formaggi|branza)\b/i },
  { specificity: 3, type: 'butter', re: /^(?:salted[\s-]+|unsalted[\s-]+)?(?:butters?|beurres?|mantequillas?|burro)$/i },
  { specificity: 3, type: 'oil', re: /\b(?:olive[\s-]+oils?|vegetable[\s-]+oils?|sunflower[\s-]+oils?|rapeseed[\s-]+oils?|cooking[\s-]+oils?)\b/i },
  { specificity: 3, type: 'olives', re: /^(?:green[\s-]+|black[\s-]+)?olives?$/i },
  { specificity: 3, type: 'pasta', re: /\b(?:pastas?|spaghetti|penne|fusilli|macaroni|noodles?)\b/i },
  { specificity: 3, type: 'sauce', re: /\b(?:sauces?|pestos?|ketchups?|mustards?|mayonnaises?|condiments?|dressings?)\b/i },
  { specificity: 3, type: 'bread', re: /\b(?:breads?|pains?|brots?|panes?)\b/i },
  { specificity: 3, type: 'flour', re: /\b(?:flours?|farines?|mehl|harinas?)\b/i },
  { specificity: 3, type: 'cereal', re: /\b(?:breakfast[\s-]+cereals?|cereals?|mueslis?|granolas?|oatmeals?)\b/i },
  { specificity: 3, type: 'juice', re: /\b(?:fruit[\s-]+juices?|juices?|jus|safte?|zumos?)\b/i },
  { specificity: 3, type: 'jam', re: /\b(?:jams?|confitures?|marmalades?|marmeladen?|mermeladas?|dulceata)\b/i },
  { specificity: 3, type: 'coffee', re: /\b(?:coffees?|espressos?|cafes?|kaffee)\b/i },
  { specificity: 3, type: 'meat', re: /\b(?:meats?|beef|pork|chicken|turkey|poultry|steaks?|sausages?)\b/i },
  { specificity: 3, type: 'savory_snack', re: /\b(?:chips|crisps|salty[\s-]+snacks?|savory[\s-]+snacks?|crackers?|pretzels?|popcorn|tortilla[\s-]+chips)\b/i },
  { specificity: 3, type: 'honey', re: /\b(?:honeys?|miels?|honig|miere)\b/i },

  // Specificity 2: mid-level category tags
  { specificity: 2, type: 'spread', re: /^spreads?$/i },
  { specificity: 2, type: 'biscuits', re: /\bbiscuits?\b(?!.*\bcakes?\b)/i },
  { specificity: 2, type: 'chocolate_bar', re: /^chocolates?$/i },

  // Specificity 1: broad umbrella tags (used only when no specific tag exists)
  { specificity: 1, type: 'snacks', re: /^(?:sweet[\s-]+)?snacks?$/i },
  { specificity: 1, type: 'drink', re: /^(?:beverages?|drinks?)$/i }
];

/**
 * Extracts ranked product-type evidence from OFF `categories_tags` and/or breadcrumbs.
 * Never relies exclusively on a single category tag; aggregates all matching tags by specificity.
 */
export function inferProductTypeFromCategories(tags = []) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return { type: null, specificity: 0, matchedTags: [], allDetectedTypes: [] };
  }

  const hits = [];
  for (const rawTag of tags) {
    const cleaned = normalizeUnicode(String(rawTag || '').replace(/^[a-z]{2,3}:/i, '').replace(/[-_]+/g, ' ')).trim();
    if (!cleaned) continue;

    for (const rule of OFF_CATEGORY_TAG_RULES) {
      if (rule.re.test(cleaned)) {
        hits.push({
          type: rule.type,
          specificity: rule.specificity,
          tag: String(rawTag),
          cleaned
        });
        break;
      }
    }
  }

  if (hits.length === 0) {
    return { type: null, specificity: 0, matchedTags: [], allDetectedTypes: [] };
  }

  // Prefer highest specificity; on ties, prefer types supported by more tags, then later (more specific) OFF tags
  const typeStats = new Map();
  hits.forEach((h, idx) => {
    const prev = typeStats.get(h.type) || { type: h.type, maxSpec: 0, count: 0, lastIdx: -1, tags: [] };
    prev.maxSpec = Math.max(prev.maxSpec, h.specificity);
    prev.count += 1;
    prev.lastIdx = idx;
    prev.tags.push(h.tag);
    typeStats.set(h.type, prev);
  });

  // Prefer specific subtypes over generic 'spread' / 'snacks' / 'drink' at equal specificity
  const specificityTieRank = (t) => {
    if (t === 'nut_spread' || t === 'chocolate_spread') return 2;
    if (t === 'spread' || t === 'snacks' || t === 'drink') return 0;
    return 1;
  };

  const ranked = [...typeStats.values()].sort((a, b) => {
    if (b.maxSpec !== a.maxSpec) return b.maxSpec - a.maxSpec;
    const rankDiff = specificityTieRank(b.type) - specificityTieRank(a.type);
    if (rankDiff !== 0) return rankDiff;
    if (b.count !== a.count) return b.count - a.count;
    return b.lastIdx - a.lastIdx;
  });

  const best = ranked[0];
  return {
    type: best.type,
    specificity: best.maxSpec,
    matchedTags: best.tags,
    allDetectedTypes: ranked.map((r) => r.type)
  };
}
