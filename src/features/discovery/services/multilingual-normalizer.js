/**
 * VeriFood v2 — Multilingual Product Normalization Layer
 *
 * Phrase-first, non-destructive multilingual normalization supporting Romanian, English,
 * French, German, Italian, and Spanish (extensible via data dictionaries).
 *
 * Key guarantees:
 *  - Diacritics & unaccented equivalents handled consistently (NFKD + ligature folding).
 *  - Complete multi-word expressions are recognized BEFORE individual word tokenization.
 *  - Original product title and original tokens are always preserved alongside canonical tokens.
 *  - Full provenance trace (`normalizationTrace`) records every phrase/token normalization.
 *  - Deterministic, frontend-only, zero runtime external API or LLM calls.
 */

import { normalizeUnicode } from '../../../shared/utils/text.js';

export const STOP_WORDS = new Set([
  // EN
  'the', 'and', 'with', 'for', 'from', 'of', 'in', 'on', 'a', 'an', 'to', 'or',
  // FR
  'de', 'du', 'des', 'la', 'le', 'les', 'et', 'avec', 'aux', 'au', 'en', 'd', 'l',
  // DE
  'und', 'mit', 'fur', 'aus', 'der', 'die', 'das', 'dem', 'den', 'im', 'am',
  // ES / IT
  'con', 'sin', 'del', 'di', 'da', 'per', 'al', 'alla', 'alle', 'el', 'los', 'las', 'un', 'una', 'y', 'e',
  // RO
  'cu', 'din', 'si', 'pe', 'pentru', 'in', 'la', 'de', 'fara',
  // Packaging & retail noise
  'pack', 'bottle', 'carton', 'box', 'can', 'jar', 'bag', 'pouch', 'edition', 'style', 'brand', 'new', 'fresh'
]);

export const GENERIC_WEIGHT_WORDS = new Set([
  'drink', 'beverage', 'food', 'product', 'item', 'goods', 'mix', 'blend',
  'natural', 'pure', 'real', 'premium', 'classic', 'original', 'special', 'quality', 'delicious', 'tasty'
]);

/**
 * Extensible phrase-based normalization dictionary.
 * Matched against diacritic-folded text BEFORE single-word tokenization.
 * Ordered from most specific (longest) expressions to shorter expressions.
 */
export const MULTILINGUAL_PHRASE_LEXICON = [
  // --- Sugar / dietary / formulation phrases ---
  {
    id: 'sugar_free',
    canonicalConcept: 'sugar free',
    replacement: 'sugar_free',
    variants: ['sugar_free'],
    pattern: /\b(?:no\s+added\s+sugar|zero\s+sugar|sugar\s+free|ohne\s+zucker(?:zusatz)?|sans\s+sucres?\s*(?:ajoutes?)?|sin\s+azucar(?:es)?\s*(?:anadidos?)?|senza\s+zuccher[io]?\s*(?:aggiunti)?|fara\s+zahar(?:\s+adaugat)?)\b/g
  },
  {
    id: 'gluten_free',
    canonicalConcept: 'gluten free',
    replacement: 'gluten_free',
    variants: ['gluten_free'],
    pattern: /\b(?:gluten\s+free|sans\s+gluten|glutenfrei|sin\s+gluten|senza\s+glutine|fara\s+gluten)\b/g
  },
  {
    id: 'lactose_free',
    canonicalConcept: 'lactose free',
    replacement: 'lactose_free',
    variants: ['lactose_free'],
    pattern: /\b(?:lactose\s+free|sans\s+lactose|laktosefrei|sin\s+lactosa|senza\s+lattosio|fara\s+lactoza)\b/g
  },
  {
    id: 'semi_skimmed',
    canonicalConcept: 'semi skimmed',
    replacement: 'semi_skimmed',
    formulations: ['semi_skimmed'],
    pattern: /\b(?:semi\s+skimmed|half\s+fat|demi\s+ecreme|fettarm|semidegresat)\b/g
  },
  {
    id: 'skimmed',
    canonicalConcept: 'skimmed',
    replacement: 'skimmed',
    formulations: ['skimmed'],
    pattern: /\b(?:fat\s+free|0%\s*fat|skimmed|skim|ecreme|entrahmte|magermilch|desnatada|degresat)\b/g
  },
  {
    id: 'high_protein',
    canonicalConcept: 'high protein',
    replacement: 'high_protein',
    variants: ['high_protein'],
    pattern: /\b(?:high\s+protein|riche\s+en\s+proteines|bogat\s+in\s+proteine)\b/g
  },
  {
    id: 'extra_virgin',
    canonicalConcept: 'extra virgin',
    replacement: 'extra_virgin',
    formulations: ['extra_virgin'],
    pattern: /\b(?:extra\s+virgin|vierge\s+extra|virgen\s+extra|extravergine|extra\s+vergine|extravirgin)\b/g
  },
  {
    id: 'unflavored',
    canonicalConcept: 'unflavored',
    replacement: 'unflavored',
    descriptors: ['unflavored'],
    pattern: /\b(?:unflavored|unflavoured|plain|nature|natur|simplu)\b/g
  },
  {
    id: 'sweetened',
    canonicalConcept: 'sweetened',
    replacement: 'sweetened',
    variants: ['sweetened'],
    pattern: /\b(?:with\s+sugar|sweetened|gesusst|sucre|azucarado|indulcit|cu\s+zahar)\b/g
  },

  // --- Biscuits & cookies multi-word expressions (must precede generic chocolate phrases) ---
  {
    id: 'ro_chocolate_biscuits',
    lang: 'ro',
    canonicalConcept: 'chocolate biscuits',
    replacement: 'chocolate biscuits',
    productType: 'biscuits',
    descriptors: ['chocolate'],
    pattern: /\bbiscuiti\s+(?:cu\s+)?(?:crema\s+de\s+)?(?:ciocolata|cacao)\b/g
  },
  {
    id: 'en_chocolate_biscuits',
    lang: 'en',
    canonicalConcept: 'chocolate biscuits',
    replacement: 'chocolate biscuits',
    productType: 'biscuits',
    descriptors: ['chocolate'],
    pattern: /\bchocolate\s+(?:chip\s+)?(?:biscuits?|cookies?)\b/g
  },
  {
    id: 'fr_chocolate_biscuits',
    lang: 'fr',
    canonicalConcept: 'chocolate biscuits',
    replacement: 'chocolate biscuits',
    productType: 'biscuits',
    descriptors: ['chocolate'],
    pattern: /\b(?:biscuits?|cookies?)\s+(?:au|avec|fourres?\s+au)\s+chocolat\b/g
  },
  {
    id: 'de_chocolate_biscuits',
    lang: 'de',
    canonicalConcept: 'chocolate biscuits',
    replacement: 'chocolate biscuits',
    productType: 'biscuits',
    descriptors: ['chocolate'],
    pattern: /\b(?:schokoladenkekse?|schokokekse?|kekse?\s+mit\s+schokolade)\b/g
  },
  {
    id: 'it_chocolate_biscuits',
    lang: 'it',
    canonicalConcept: 'chocolate biscuits',
    replacement: 'chocolate biscuits',
    productType: 'biscuits',
    descriptors: ['chocolate'],
    pattern: /\b(?:biscotti|frollini)\s+(?:al|con)\s+cioccolato\b/g
  },
  {
    id: 'es_chocolate_biscuits',
    lang: 'es',
    canonicalConcept: 'chocolate biscuits',
    replacement: 'chocolate biscuits',
    productType: 'biscuits',
    descriptors: ['chocolate'],
    pattern: /\bgalletas?\s+(?:de|con)\s+chocolate\b/g
  },

  // --- Spreads multi-word expressions (must precede butter/cream/hazelnut individual words) ---
  {
    id: 'ro_hazelnut_spread',
    lang: 'ro',
    canonicalConcept: 'hazelnut spread',
    replacement: 'hazelnut spread',
    productType: 'nut_spread',
    bases: ['hazelnut'],
    pattern: /\bcrem[ae]\s+(?:tartinabil[ae]\s+)?(?:cu|de)\s+alune(?:\s+de\s+padure)?\b/g
  },
  {
    id: 'ro_chocolate_spread',
    lang: 'ro',
    canonicalConcept: 'chocolate spread',
    replacement: 'chocolate spread',
    productType: 'chocolate_spread',
    descriptors: ['chocolate'],
    pattern: /\bcrem[ae]\s+(?:tartinabil[ae]\s+)?(?:cu|de)\s+(?:ciocolata|cacao)\b/g
  },
  {
    id: 'ro_spread',
    lang: 'ro',
    canonicalConcept: 'spread',
    replacement: 'spread',
    productType: 'spread',
    pattern: /\bcrem[ae]\s+tartinabil[ae]\b/g
  },
  {
    id: 'ro_peanut_butter',
    lang: 'ro',
    canonicalConcept: 'nut spread',
    replacement: 'peanut nut_spread',
    productType: 'nut_spread',
    pattern: /\bunt\s+de\s+(?:arahide|migdale|alune|caju)\b/g
  },
  {
    id: 'en_hazelnut_spread',
    lang: 'en',
    canonicalConcept: 'hazelnut spread',
    replacement: 'hazelnut spread',
    productType: 'nut_spread',
    bases: ['hazelnut'],
    pattern: /\bhazelnut\s+(?:and\s+(?:cocoa|chocolate)\s+)?spread\b/g
  },
  {
    id: 'en_chocolate_spread',
    lang: 'en',
    canonicalConcept: 'chocolate spread',
    replacement: 'chocolate spread',
    productType: 'chocolate_spread',
    descriptors: ['chocolate'],
    pattern: /\b(?:chocolate|cocoa)\s+(?:and\s+hazelnut\s+)?spread\b/g
  },
  {
    id: 'en_nut_butter_spread',
    lang: 'en',
    canonicalConcept: 'nut spread',
    replacement: 'nut_spread',
    productType: 'nut_spread',
    pattern: /\b(?:peanut|almond|cashew|hazelnut|pistachio)\s+butter\b|\bnut\s+spread\b/g
  },
  {
    id: 'fr_spread',
    lang: 'fr',
    canonicalConcept: 'spread',
    replacement: 'spread',
    productType: 'spread',
    pattern: /\b(?:pate|creme)\s+a\s+tartiner\b/g
  },
  {
    id: 'fr_nut_butter',
    lang: 'fr',
    canonicalConcept: 'nut spread',
    replacement: 'nut_spread',
    productType: 'nut_spread',
    pattern: /\bbeurre\s+de?\s+(?:cacahuete|noisette|amande)s?\b/g
  },
  {
    id: 'de_spread',
    lang: 'de',
    canonicalConcept: 'spread',
    replacement: 'spread',
    productType: 'spread',
    pattern: /\b(?:nuss\s+nougat\s+creme|schokoladenaufstrich|schokoaufstrich|haselnusscreme|haselnussaufstrich|brotaufstrich)\b/g
  },
  {
    id: 'de_nut_butter',
    lang: 'de',
    canonicalConcept: 'nut spread',
    replacement: 'nut_spread',
    productType: 'nut_spread',
    pattern: /\b(?:erdnussbutter|mandelmus|haselnussmus|cashewmus)\b/g
  },
  {
    id: 'it_hazelnut_spread',
    lang: 'it',
    canonicalConcept: 'hazelnut spread',
    replacement: 'hazelnut spread',
    productType: 'nut_spread',
    bases: ['hazelnut'],
    pattern: /\bcrema\s+(?:spalmabile\s+)?(?:alle|di)\s+nocciole\b/g
  },
  {
    id: 'it_spread',
    lang: 'it',
    canonicalConcept: 'spread',
    replacement: 'spread',
    productType: 'spread',
    pattern: /\bcrema\s+spalmabile\b/g
  },
  {
    id: 'es_hazelnut_spread',
    lang: 'es',
    canonicalConcept: 'hazelnut spread',
    replacement: 'hazelnut spread',
    productType: 'nut_spread',
    bases: ['hazelnut'],
    pattern: /\bcrema\s+(?:untable\s+)?de\s+(?:avellanas?|cacao\s+y\s+avellanas?)\b/g
  },
  {
    id: 'es_spread',
    lang: 'es',
    canonicalConcept: 'spread',
    replacement: 'spread',
    productType: 'spread',
    pattern: /\b(?:crema\s+untable|crema\s+de\s+cacao|crema\s+de\s+chocolate|mantequilla\s+de\s+cacahuete)\b/g
  },

  // --- Hazelnut multi-word expression (must precede generic "alune") ---
  {
    id: 'ro_hazelnut',
    lang: 'ro',
    canonicalConcept: 'hazelnut',
    replacement: 'hazelnut',
    bases: ['hazelnut'],
    pattern: /\balune\s+de\s+padure\b/g
  },

  // --- Plant-based drinks & milks (must precede dairy milk!) ---
  {
    id: 'ro_plant_drink',
    lang: 'ro',
    canonicalConcept: 'plant-based drink',
    replacement: 'plant_drink',
    productType: 'plant_drink',
    pattern: /\bbautura\s+vegetala\b/g
  },
  {
    id: 'ro_oat_milk',
    lang: 'ro',
    canonicalConcept: 'oat milk',
    replacement: 'oat plant_drink',
    productType: 'plant_drink',
    bases: ['oat'],
    pattern: /\b(?:lapte|bautura)\s+(?:de|din)\s+ovaz\b/g
  },
  {
    id: 'ro_almond_milk',
    lang: 'ro',
    canonicalConcept: 'almond milk',
    replacement: 'almond plant_drink',
    productType: 'plant_drink',
    bases: ['almond'],
    pattern: /\b(?:lapte|bautura)\s+(?:de|din)\s+migdale\b/g
  },
  {
    id: 'ro_soy_milk',
    lang: 'ro',
    canonicalConcept: 'soy milk',
    replacement: 'soy plant_drink',
    productType: 'plant_drink',
    bases: ['soy'],
    pattern: /\b(?:lapte|bautura)\s+(?:de|din)\s+soia\b/g
  },
  {
    id: 'ro_coconut_milk',
    lang: 'ro',
    canonicalConcept: 'coconut milk',
    replacement: 'coconut plant_drink',
    productType: 'plant_drink',
    bases: ['coconut'],
    pattern: /\b(?:lapte|bautura)\s+(?:de|din)\s+cocos\b/g
  },
  {
    id: 'ro_rice_milk',
    lang: 'ro',
    canonicalConcept: 'rice milk',
    replacement: 'rice plant_drink',
    productType: 'plant_drink',
    bases: ['rice'],
    pattern: /\b(?:lapte|bautura)\s+(?:de|din)\s+orez\b/g
  },
  {
    id: 'en_plant_drink',
    lang: 'en',
    canonicalConcept: 'plant-based drink',
    replacement: 'plant_drink',
    productType: 'plant_drink',
    pattern: /\b(?:plant\s+based\s+(?:drink|milk|beverage)|non\s+dairy\s+milk)\b/g
  },
  {
    id: 'en_oat_milk',
    lang: 'en',
    canonicalConcept: 'oat milk',
    replacement: 'oat plant_drink',
    productType: 'plant_drink',
    bases: ['oat'],
    pattern: /\boat\s+(?:milk|drink|beverage)\b/g
  },
  {
    id: 'en_almond_milk',
    lang: 'en',
    canonicalConcept: 'almond milk',
    replacement: 'almond plant_drink',
    productType: 'plant_drink',
    bases: ['almond'],
    pattern: /\balmond\s+(?:milk|drink|beverage)\b/g
  },
  {
    id: 'en_soy_milk',
    lang: 'en',
    canonicalConcept: 'soy milk',
    replacement: 'soy plant_drink',
    productType: 'plant_drink',
    bases: ['soy'],
    pattern: /\bsoya?\s+(?:milk|drink|beverage)\b/g
  },
  {
    id: 'en_coconut_milk',
    lang: 'en',
    canonicalConcept: 'coconut milk',
    replacement: 'coconut plant_drink',
    productType: 'plant_drink',
    bases: ['coconut'],
    pattern: /\bcoconut\s+(?:milk|drink|beverage)\b/g
  },
  {
    id: 'en_rice_milk',
    lang: 'en',
    canonicalConcept: 'rice milk',
    replacement: 'rice plant_drink',
    productType: 'plant_drink',
    bases: ['rice'],
    pattern: /\brice\s+(?:milk|drink|beverage)\b/g
  },
  {
    id: 'fr_plant_drink',
    lang: 'fr',
    canonicalConcept: 'plant-based drink',
    replacement: 'plant_drink',
    productType: 'plant_drink',
    pattern: /\bboisson\s+vegetale\b/g
  },
  {
    id: 'fr_named_plant_milk',
    lang: 'fr',
    canonicalConcept: 'plant-based drink',
    replacement: '$1 plant_drink',
    productType: 'plant_drink',
    pattern: /\b(?:lait|boisson)\s+(?:d\s+|de\s+|a\s+l\s+)?(avoine|amande|amandes|soja|coco|riz)\b/g
  },
  {
    id: 'it_plant_drink',
    lang: 'it',
    canonicalConcept: 'plant-based drink',
    replacement: 'plant_drink',
    productType: 'plant_drink',
    pattern: /\bbevanda\s+vegetale\b/g
  },
  {
    id: 'it_named_plant_milk',
    lang: 'it',
    canonicalConcept: 'plant-based drink',
    replacement: '$1 plant_drink',
    productType: 'plant_drink',
    pattern: /\b(?:latte|bevanda)\s+(?:di|alla|alle)\s+(avena|mandorla|mandorle|soia|cocco|riso)\b/g
  },
  {
    id: 'es_plant_drink',
    lang: 'es',
    canonicalConcept: 'plant-based drink',
    replacement: 'plant_drink',
    productType: 'plant_drink',
    pattern: /\bbebida\s+vegetal\b/g
  },
  {
    id: 'es_named_plant_milk',
    lang: 'es',
    canonicalConcept: 'plant-based drink',
    replacement: '$1 plant_drink',
    productType: 'plant_drink',
    pattern: /\b(?:leche|bebida)\s+de\s+(avena|almendra|almendras|soja|coco|arroz)\b/g
  },
  {
    id: 'de_plant_drink',
    lang: 'de',
    canonicalConcept: 'plant-based drink',
    replacement: 'plant_drink',
    productType: 'plant_drink',
    pattern: /\bpflanzendrink\b/g
  },

  // --- Dairy milk phrases ---
  {
    id: 'dairy_milk_phrase',
    canonicalConcept: 'dairy milk',
    replacement: 'cow_milk dairy_milk',
    productType: 'dairy_milk',
    bases: ['cow_milk'],
    pattern: /\b(?:cow\s+milk|lait\s+de\s+vache|vollmilch|whole\s+milk|fresh\s+milk|dairy\s+milk|latte\s+intero|leche\s+entera|lapte\s+de\s+vaca|lapte\s+integral|lapte\s+proaspat)\b/g
  },

  // --- Ice cream ---
  {
    id: 'ice_cream_phrase',
    canonicalConcept: 'ice cream',
    replacement: 'ice_cream',
    productType: 'ice_cream',
    pattern: /\b(?:ice\s+cream|creme\s+glacee|speiseeis|eiscreme|helado|gelato|inghetata)\b/g
  },

  // --- Chocolate bars ---
  {
    id: 'chocolate_bar_phrase',
    canonicalConcept: 'chocolate bar',
    replacement: 'chocolate chocolate_bar',
    productType: 'chocolate_bar',
    descriptors: ['chocolate'],
    pattern: /\b(?:chocolate\s+bar|tablette\s+de\s+chocolat|barre\s+chocolatee|schokoladentafel|tafel\s+schokolade|schokoriegel|tavoletta\s+di\s+cioccolato|tableta\s+de\s+chocolate|tableta\s+de\s+ciocolata|baton\s+de\s+ciocolata)\b/g
  },

  // --- Olive oil (must precede olives) ---
  {
    id: 'olive_oil_phrase',
    canonicalConcept: 'olive oil',
    replacement: 'olive oil',
    productType: 'oil',
    pattern: /\b(?:olive\s+oil|huile\s+d\s+olive|olivenol|olio\s+(?:extra\s+vergine\s+)?di\s+oliva|aceite\s+de\s+oliva|ulei\s+de\s+masline)\b/g
  }
];

/**
 * Single-word multilingual synonym map -> canonical token(s).
 * Applied AFTER phrase-based normalization.
 */
export const SYNONYM_TO_CANONICAL = new Map([
  // Base ingredients
  ['oat', 'oat'], ['oats', 'oat'], ['hafer', 'oat'], ['avoine', 'oat'], ['avena', 'oat'], ['ovaz', 'oat'],
  ['almond', 'almond'], ['almonds', 'almond'], ['mandel', 'almond'], ['mandeln', 'almond'], ['amande', 'almond'], ['amandes', 'almond'], ['almendra', 'almond'], ['almendras', 'almond'], ['mandorla', 'almond'], ['mandorle', 'almond'], ['migdale', 'almond'],
  ['soy', 'soy'], ['soya', 'soy'], ['soja', 'soy'], ['soia', 'soy'],
  ['coconut', 'coconut'], ['kokos', 'coconut'], ['coco', 'coconut'], ['cocco', 'coconut'], ['cocos', 'coconut'],
  ['rice', 'rice'], ['reis', 'rice'], ['riz', 'rice'], ['arroz', 'rice'], ['riso', 'rice'], ['orez', 'rice'],
  ['pea', 'pea'], ['peas', 'pea'], ['erbse', 'pea'], ['pois', 'pea'], ['mazare', 'pea'],
  ['hazelnut', 'hazelnut'], ['hazelnuts', 'hazelnut'], ['haselnuss', 'hazelnut'], ['haselnusse', 'hazelnut'], ['noisette', 'hazelnut'], ['noisettes', 'hazelnut'], ['nocciola', 'hazelnut'], ['nocciole', 'hazelnut'], ['avellana', 'hazelnut'], ['avellanas', 'hazelnut'],
  ['cashew', 'cashew'], ['cajou', 'cashew'], ['anacardo', 'cashew'], ['caju', 'cashew'],
  ['beef', 'beef'], ['boeuf', 'beef'], ['rind', 'beef'], ['rindfleisch', 'beef'], ['vacuno', 'beef'], ['manzo', 'beef'], ['vita', 'beef'],
  ['pork', 'pork'], ['porc', 'pork'], ['schwein', 'pork'], ['cerdo', 'pork'], ['maiale', 'pork'],
  ['chicken', 'chicken'], ['poulet', 'chicken'], ['hahn', 'chicken'], ['hahnchen', 'chicken'], ['pollo', 'chicken'], ['pui', 'chicken'],
  ['turkey', 'turkey'], ['dinde', 'turkey'], ['pute', 'turkey'], ['pavo', 'turkey'], ['tacchino', 'turkey'], ['curcan', 'turkey'],
  ['wheat', 'wheat'], ['ble', 'wheat'], ['weizen', 'wheat'], ['trigo', 'wheat'], ['frumento', 'wheat'], ['grau', 'wheat'],
  ['corn', 'corn'], ['maize', 'corn'], ['mais', 'corn'], ['porumb', 'corn'],

  // Compound German drinks & bakery
  ['haferdrink', 'oat plant_drink'], ['mandeldrink', 'almond plant_drink'], ['sojadrink', 'soy plant_drink'], ['kokosdrink', 'coconut plant_drink'], ['reisdrink', 'rice plant_drink'],
  ['hafermilch', 'oat plant_drink'], ['mandelmilch', 'almond plant_drink'], ['sojamilch', 'soy plant_drink'],
  ['weizenbrot', 'wheat bread'], ['dinkelbrot', 'wheat bread'], ['weizenmehl', 'wheat flour'],
  ['butterkekse', 'biscuits'], ['haferkekse', 'oat biscuits'],

  // Product types
  ['biscuit', 'biscuits'], ['biscuits', 'biscuits'], ['biscuite', 'biscuits'], ['biscuiti', 'biscuits'],
  ['cookie', 'biscuits'], ['cookies', 'biscuits'], ['fursecuri', 'biscuits'],
  ['keks', 'biscuits'], ['kekse', 'biscuits'], ['biscotto', 'biscuits'], ['biscotti', 'biscuits'], ['frollini', 'biscuits'],
  ['galleta', 'biscuits'], ['galletas', 'biscuits'], ['koek', 'biscuits'], ['koekjes', 'biscuits'], ['shortbread', 'biscuits'],

  ['wafer', 'wafers'], ['wafers', 'wafers'], ['napolitana', 'wafers'], ['napolitane', 'wafers'],
  ['gaufrette', 'wafers'], ['gaufrettes', 'wafers'], ['waffel', 'wafers'], ['waffeln', 'wafers'], ['barquillos', 'wafers'],

  ['cake', 'cakes_pastries'], ['cakes', 'cakes_pastries'], ['pastry', 'cakes_pastries'], ['pastries', 'cakes_pastries'],
  ['muffin', 'cakes_pastries'], ['muffins', 'cakes_pastries'], ['brownie', 'cakes_pastries'], ['brownies', 'cakes_pastries'],
  ['croissant', 'cakes_pastries'], ['brioche', 'cakes_pastries'], ['gateau', 'cakes_pastries'], ['gateaux', 'cakes_pastries'],
  ['kuchen', 'cakes_pastries'], ['torte', 'cakes_pastries'], ['torta', 'cakes_pastries'], ['merendine', 'cakes_pastries'],
  ['bizcocho', 'cakes_pastries'], ['magdalenas', 'cakes_pastries'], ['prajitura', 'cakes_pastries'], ['prajituri', 'cakes_pastries'],
  ['chec', 'cakes_pastries'], ['cozonac', 'cakes_pastries'], ['patiserie', 'cakes_pastries'],

  ['spread', 'spread'], ['spreads', 'spread'], ['tartiner', 'spread'], ['aufstrich', 'spread'], ['spalmabile', 'spread'], ['tartinabila', 'spread'], ['untable', 'spread'],

  ['drink', 'drink'], ['beverage', 'drink'], ['boisson', 'drink'], ['getrank', 'drink'], ['bebida', 'drink'], ['bevanda', 'drink'], ['bautura', 'drink'],
  ['yogurt', 'yogurt'], ['yoghurt', 'yogurt'], ['yaourt', 'yogurt'], ['joghurt', 'yogurt'], ['yogur', 'yogurt'], ['iaurt', 'yogurt'],
  ['cheese', 'cheese'], ['fromage', 'cheese'], ['kase', 'cheese'], ['queso', 'cheese'], ['formaggio', 'cheese'], ['branza', 'cheese'], ['cascaval', 'cheese'],
  ['butter', 'butter'], ['beurre', 'butter'], ['mantequilla', 'butter'], ['burro', 'butter'], ['unt', 'butter'],
  ['pasta', 'pasta'], ['spaghetti', 'pasta'], ['penne', 'pasta'], ['fusilli', 'pasta'], ['macaroni', 'pasta'], ['pates', 'pasta'], ['nudeln', 'pasta'], ['paste', 'pasta'],
  ['pesto', 'sauce'], ['sauce', 'sauce'], ['salsa', 'sauce'], ['sugo', 'sauce'], ['sos', 'sauce'], ['ketchup', 'sauce'], ['mustard', 'sauce'], ['mayonnaise', 'sauce'],
  ['bread', 'bread'], ['pain', 'bread'], ['brot', 'bread'], ['pan', 'bread'], ['pane', 'bread'], ['paine', 'bread'],
  ['oil', 'oil'], ['huile', 'oil'], ['ol', 'oil'], ['aceite', 'oil'], ['olio', 'oil'], ['ulei', 'oil'],
  ['olives', 'olives'], ['olive', 'olive'], ['masline', 'olives'], ['aceitunas', 'olives'],
  ['juice', 'juice'], ['jus', 'juice'], ['saft', 'juice'], ['zumo', 'juice'], ['succo', 'juice'], ['suc', 'juice'],
  ['jam', 'jam'], ['confiture', 'jam'], ['marmelade', 'jam'], ['mermelada', 'jam'], ['confettura', 'jam'], ['dulceata', 'jam'], ['gem', 'jam'],
  ['cereal', 'cereal'], ['cereals', 'cereal'], ['cereales', 'cereal'], ['cereale', 'cereal'], ['muesli', 'cereal'], ['granola', 'cereal'],
  ['flour', 'flour'], ['farine', 'flour'], ['mehl', 'flour'], ['harina', 'flour'], ['farina', 'flour'], ['faina', 'flour'],
  ['coffee', 'coffee'], ['cafe', 'coffee'], ['kaffee', 'coffee'], ['caffe', 'coffee'], ['cafea', 'coffee'],
  ['chips', 'savory_snack'], ['crisps', 'savory_snack'], ['crackers', 'savory_snack'], ['pretzels', 'savory_snack'], ['popcorn', 'savory_snack'], ['covrigei', 'savory_snack'], ['sticksuri', 'savory_snack'],
  ['snack', 'snacks'], ['snacks', 'snacks'], ['gustare', 'snacks'],
  ['honey', 'honey'], ['miel', 'honey'], ['honig', 'honey'], ['miere', 'honey'],

  // Formulations & variants
  ['barista', 'barista'],
  ['bio', 'organic'], ['biologique', 'organic'], ['oko', 'organic'], ['ecologico', 'organic'], ['biologico', 'organic'], ['ecologic', 'organic'], ['organic', 'organic'],
  ['unsweetened', 'sugar_free'], ['ungesusst', 'sugar_free'],
  ['salted', 'salted'], ['sale', 'salted'], ['gesalzen', 'salted'], ['salado', 'salted'], ['salato', 'salted'], ['sarat', 'salted'],
  ['unsalted', 'unsalted'], ['doux', 'unsalted'], ['ungesalzen', 'unsalted'], ['nesarat', 'unsalted'],
  ['vanilla', 'vanilla'], ['vanille', 'vanilla'], ['vainilla', 'vanilla'], ['vaniglia', 'vanilla'], ['vanilie', 'vanilla'],
  ['chocolate', 'chocolate'], ['chocolat', 'chocolate'], ['chocolade', 'chocolate'], ['schokolade', 'chocolate'], ['schoko', 'chocolate'], ['cioccolato', 'chocolate'], ['ciocolata', 'chocolate'], ['cocoa', 'chocolate'], ['cacao', 'chocolate'],
  ['strawberry', 'strawberry'], ['fraise', 'strawberry'], ['erdbeere', 'strawberry'], ['fresa', 'strawberry'], ['fragola', 'strawberry'], ['capsuni', 'strawberry'],
  ['caramel', 'caramel'], ['karamell', 'caramel'],
  ['mango', 'mango'],
  ['decaf', 'decaf'], ['decaffeinated', 'decaf'], ['decafeine', 'decaf'], ['entkoffeiniert', 'decaf'], ['descafeinado', 'decaf'], ['decofeinizat', 'decaf']
]);

// Language cues for lightweight deterministic detection
const LANG_CUES = {
  ro: /\b(?:biscuiti|biscuite|ciocolata|crema\s+tartinabila|tartinabila|alune\s+de\s+padure|bautura|ovaz|migdale|lapte|fara\s+zahar|napolitane|iaurt|branza|cascaval|paine|ulei|dulceata|inghetata|cu|din|si|fara)\b/g,
  fr: /\b(?:pate\s+a\s+tartiner|boisson|avoine|amande|noisettes?|chocolat|sans\s+sucres?|yaourt|fromage|beurre|confiture|gaufrettes?|avec|aux|au|du|des)\b/g,
  de: /\b(?:haferdrink|mandeldrink|sojadrink|schokoladenkekse?|schokokekse?|kekse?|aufstrich|vollmilch|ohne\s+zucker|gesalzen|weizenmehl|weizenbrot|dinkelbrot|haselnuss|mit|und|fur)\b/g,
  it: /\b(?:biscotti|frollini|cioccolato|spalmabile|bevanda|mandorla|nocciole|senza\s+zuccher|olio|formaggio|burro|latte\s+intero|alla|delle)\b/g,
  es: /\b(?:galletas?|bebida|avena|almendras?|avellanas?|sin\s+azucar|azucarado|leche|queso|mantequilla|aceitunas|untable|helado|con|sin)\b/g,
  en: /\b(?:biscuits?|cookies?|chocolate|hazelnut|spread|oat|almond|drink|milk|butter|cheese|yogurt|unsweetened|salted|organic|with|and|for)\b/g
};

const TLD_TO_LANG = [
  [/\.ro(?:\/|$)/, 'ro'],
  [/\.fr(?:\/|$)/, 'fr'],
  [/\.de(?:\/|$)/, 'de'],
  [/\.it(?:\/|$)/, 'it'],
  [/\.es(?:\/|$)/, 'es'],
  [/\.co\.uk(?:\/|$)|(?:walmart|target|wholefoodsmarket|kroger|instacart)\.com/, 'en']
];

/**
 * Deterministic lightweight language detector (diacritics + lexical cues + URL TLD fallback).
 */
export function detectLanguage(rawText = '', url = '') {
  const str = String(rawText || '');
  const folded = normalizeUnicode(str).replace(/[^a-z0-9]+/g, ' ').trim();
  const scores = { ro: 0, fr: 0, de: 0, it: 0, es: 0, en: 0 };

  // Strong diacritic signals
  if (/[ăâîșțşţ]/i.test(str)) scores.ro += 3;
  if (/[ßäöü]/i.test(str)) scores.de += 2.5;
  if (/[ñ]/i.test(str)) scores.es += 3;
  if (/[çœ]/i.test(str)) scores.fr += 2;
  if (/[éèêëàù]/i.test(str)) scores.fr += 1;

  for (const [lang, re] of Object.entries(LANG_CUES)) {
    re.lastIndex = 0;
    const matches = folded.match(re);
    if (matches) scores[lang] += matches.length * 1.5;
  }

  let bestLang = 'unknown';
  let bestScore = 0;
  for (const [lang, sc] of Object.entries(scores)) {
    if (sc > bestScore) {
      bestScore = sc;
      bestLang = lang;
    }
  }

  if (bestScore >= 1.5) {
    return { language: bestLang, source: 'text_cues' };
  }

  const lowerUrl = String(url || '').toLowerCase();
  for (const [re, lang] of TLD_TO_LANG) {
    if (re.test(lowerUrl)) {
      return { language: lang, source: 'url_tld' };
    }
  }

  return { language: bestScore > 0 ? bestLang : 'unknown', source: bestScore > 0 ? 'text_cues' : 'unknown' };
}

/**
 * Runs phrase-first multilingual normalization on cleaned text.
 * Preserves original tokens alongside canonical tokens and returns a full provenance trace.
 */
export function normalizeMultilingualText(rawText) {
  const folded = normalizeUnicode(rawText).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!folded) {
    return {
      originalTokens: [],
      canonicalTokens: [],
      matchedPhrases: [],
      normalizationTrace: [],
      phraseTypes: [],
      phraseDescriptors: [],
      phraseBases: [],
      phraseVariants: [],
      phraseFormulations: []
    };
  }

  const originalTokens = folded.split(/\s+/).filter(Boolean);
  let working = ` ${folded} `;

  const matchedPhrases = [];
  const normalizationTrace = [];
  const phraseTypes = [];
  const phraseDescriptors = [];
  const phraseBases = [];
  const phraseVariants = [];
  const phraseFormulations = [];

  // Stage 1: Phrase-based normalization (before individual tokenization)
  for (const entry of MULTILINGUAL_PHRASE_LEXICON) {
    entry.pattern.lastIndex = 0;
    working = working.replace(entry.pattern, (...args) => {
      const fullMatch = args[0];
      const cap1 = typeof args[1] === 'string' ? args[1] : null;
      const rep = entry.replacement.includes('$1') && cap1
        ? entry.replacement.replace('$1', cap1)
        : entry.replacement;

      matchedPhrases.push({
        id: entry.id,
        original: fullMatch.trim(),
        canonicalConcept: entry.canonicalConcept,
        lang: entry.lang || null
      });
      normalizationTrace.push({
        stage: 'phrase',
        id: entry.id,
        original: fullMatch.trim(),
        canonical: entry.canonicalConcept,
        productType: entry.productType || null
      });

      if (entry.productType && !phraseTypes.includes(entry.productType)) {
        phraseTypes.push(entry.productType);
      }
      if (entry.descriptors) {
        for (const d of entry.descriptors) {
          if (!phraseDescriptors.includes(d)) phraseDescriptors.push(d);
        }
      }
      if (entry.bases) {
        for (const b of entry.bases) {
          if (!phraseBases.includes(b)) phraseBases.push(b);
        }
      }
      if (entry.variants) {
        for (const v of entry.variants) {
          if (!phraseVariants.includes(v)) phraseVariants.push(v);
        }
      }
      if (entry.formulations) {
        for (const f of entry.formulations) {
          if (!phraseFormulations.includes(f)) phraseFormulations.push(f);
        }
      }

      return ` ${rep} `;
    });
  }

  // Stage 2: Token-level synonym mapping on remaining tokens
  const postPhraseTokens = working.trim().split(/\s+/).filter(Boolean);
  const canonicalTokens = [];
  for (const tok of postPhraseTokens) {
    if (STOP_WORDS.has(tok)) continue;
    const mapped = SYNONYM_TO_CANONICAL.get(tok);
    if (mapped) {
      if (mapped !== tok) {
        normalizationTrace.push({
          stage: 'token',
          original: tok,
          canonical: mapped
        });
      }
      for (const part of mapped.split(/\s+/)) {
        if (!STOP_WORDS.has(part)) canonicalTokens.push(part);
      }
    } else {
      canonicalTokens.push(tok);
    }
  }

  return {
    originalTokens,
    canonicalTokens,
    matchedPhrases,
    normalizationTrace,
    phraseTypes,
    phraseDescriptors,
    phraseBases,
    phraseVariants,
    phraseFormulations
  };
}
