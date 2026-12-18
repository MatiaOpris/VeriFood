/**
 * VeriFood v2 — Tier 1 Ingredient Label & Content Validator
 *
 * Classic injection-safe script (globalThis.VeriFoodIngredientValidator) also
 * directly testable in Node ESM tests.
 *
 * Core principle: Search thoroughly, accept carefully.
 * Distinguishes genuine ingredient declarations from product characteristics
 * (e.g. "Ingredient de baza"), allergen declarations, nutrition tables, and
 * marketing descriptions while preserving raw extracted text verbatim.
 */
(() => {
  function normalizeText(str) {
    return String(str || '')
      .replace(/ß/g, 'ss')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeLabel(str) {
    return normalizeText(str).replace(/[:\-–—*†•|]+$/g, '').trim();
  }

  // Exact/canonical ingredient declaration labels (RO, EN, FR, DE, ES, IT)
  const EXACT_INGREDIENT_LABELS = new Set([
    // Romanian
    'ingrediente',
    'lista ingredientelor',
    'lista de ingrediente',
    'compozitie',
    'compozitie produs',
    // English
    'ingredients',
    'ingredient list',
    'list of ingredients',
    'ingredients list',
    'composition',
    // French
    'liste des ingredients',
    // German
    'zutaten',
    'zutatenliste',
    'zusammensetzung',
    // Spanish
    'ingredientes',
    'lista de ingredientes',
    'composicion',
    // Italian
    'ingredienti',
    'lista degli ingredienti',
    'composizione'
  ]);

  // Explicit non-declaration labels that MUST NOT be treated as an ingredient list
  const EXCLUDED_LABEL_PATTERNS = [
    /\bingredient(?:ul)?\s+(?:de\s+baza|principal|activ|cheie)\b/i,
    /\b(?:main|primary|key|active|base|hero)\s+ingredients?\b/i,
    /\b(?:hauptzutat|ingredient\s+principal|ingrediente\s+principal|ingrediente\s+principale)\b/i,
    /\b(?:alergeni|allergens?|allergenes?|allergene|alergenos|allergeni|urme|traces)\b/i,
    /\b(?:valori\s+nutritionale|informatii\s+nutritionale|nutrition(?:al)?\s+(?:facts|information|values)|nahrwerte|valeurs\s+nutritionnelles|informacion\s+nutricional|valori\s+nutrizionali)\b/i,
    /\b(?:conditii\s+de\s+pastrare|storage|mod\s+de\s+utilizare|instructiuni|preparation|origine|tara\s+de\s+origine|producator|manufacturer|brand|marca|gramaj|cantitate)\b/i
  ];

  // Expandable section triggers safe to click (strict allowlist)
  const SAFE_EXPAND_LABEL_RE =
    /\b(specificatii|specifica[tț]ii|informatii\s+generale|informa[tț]ii\s+generale|detalii\s+produs|descriere|ingrediente|compozitie|compozi[tț]ie|caracteristici|specifications?|product\s+details?|general\s+information|ingredients?|composition|characteristics?|zutaten|zusammensetzung|d[eé]tails|caract[eé]ristiques|ingredienti|ingredientes)\b/i;

  // Controls we MUST NEVER click (commerce, auth, navigation, cookies)
  const UNSAFE_CLICK_RE =
    /\b(adauga|co[sș]|cart|basket|buy|cump[aă]r|checkout|comand|login|log\s*in|sign\s*in|autentific|contul|account|register|favorite|wishlist|cookie|accept|consent|agree|subscribe|newsletter|review|recenz|share|distribuie|compare|compar)\b/i;

  const NUTRITION_TOKEN_RE =
    /\b(kcal|kj|valoare\s+energetica|energy|energie|grasimi|gr[aă]simi|fat|fett|lipides|acizi\s+grasi\s+saturati|saturates?|glucide|carbohydrates?|kohlenhydrate|zaharuri|sugars?|proteine|protein|eiweiss|sare\s*\(g|salt\s*\(g|sodium|fibre|fiber|ri\s*%)\b/gi;

  const ALLERGEN_ONLY_PREFIX_RE =
    /^\s*(?:alergeni|allergens?|allerg[eè]nes?|contains|con[tț]ine|may\s+contain|poate\s+con[tț]ine|peut\s+contenir|kann\s+spuren|contient|contiene)\s*[:\-]?\s*/i;

  const PROSE_MARKETING_RE =
    /\b(discover|descoper[aă]|perfect\s+for|ideal\s+pentru|bucur[aă]-te|enjoy|delicious|delicios|our\s+secret|f[aă]cut\s+cu\s+grij[aă]|crafted\s+with|selected\s+ingredients|best\s+quality|learn\s+more|click\s+here|add\s+to\s+cart|livrare|gratuit[aă]|promotie|pret|ron|lei)\b/i;

  const ADDITIVE_OR_FOOD_SIGNAL_RE =
    /\b(emulgator|emulsifier|emulsifiant|stabilizator|stabilizer|conservant|preservative|colorant|antioxidant|corector\s+de\s+aciditate|acidity\s+regulator|agent\s+de|lecitin[aă]?|lecithin|vanilin[aă]?|vanillin|arome?|flavor|flavour|ulei|oil|huile|ol|zahar|zah[aă]r|sugar|sucre|zucker|apa|ap[aă]|water|eau|wasser|sare|salt|sel|salz|lapte|milk|lait|milch|faina|f[aă]in[aă]|flour|farine|mehl|cacao|cocoa|alune|hazelnut|ovaz|ov[aă]z|oat|hafer|avoine|soia|soy|soja|e\s?-?\d{3,4}[a-z]?)\b/gi;

  /**
   * Classifies a label string into: 'exact_ingredient' | 'excluded' | 'other'.
   */
  function classifyLabel(rawLabel) {
    const clean = normalizeLabel(rawLabel);
    if (!clean || clean.length > 80) return 'other';

    for (const re of EXCLUDED_LABEL_PATTERNS) {
      if (re.test(clean)) return 'excluded';
    }

    if (EXACT_INGREDIENT_LABELS.has(clean)) {
      return 'exact_ingredient';
    }

    // Match concise headings like "Ingrediente produs" or "Ingredients & Nutrition" only when clearly ingredient-led
    if (/^(?:ingrediente|ingredients|zutaten|ingredienti|ingredientes|compozitie|composition)(?:\s+produs|\s+list)?$/.test(clean)) {
      return 'exact_ingredient';
    }

    return 'other';
  }

  function isSafeExpandableLabel(rawLabel) {
    const clean = normalizeText(rawLabel);
    if (!clean || clean.length > 90) return false;
    if (UNSAFE_CLICK_RE.test(clean)) return false;
    return SAFE_EXPAND_LABEL_RE.test(clean);
  }

  /**
   * Counts top-level comma/semicolon segments without splitting European decimal commas (e.g. 8,7%).
   */
  function countTopLevelItems(text) {
    const protectedText = text.replace(/(\d),(\d)/g, '$1.$2');
    let depth = 0;
    let count = 1;
    for (let i = 0; i < protectedText.length; i++) {
      const ch = protectedText[i];
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
      else if (depth === 0 && (ch === ',' || ch === ';' || ch === '•' || ch === '·')) count++;
    }
    return count;
  }

  /**
   * Validates a candidate ingredient declaration text and computes evidence + status.
   * Preserves rawText untouched.
   *
   * @param {string} rawText
   * @param {{ labelType?: 'exact_ingredient'|'excluded'|'other', matchedLabel?: string|null, method?: string }} context
   */
  function validateIngredientCandidate(rawText, context = {}) {
    const preserved = typeof rawText === 'string' ? rawText.trim() : '';
    const reasons = [];

    if (!preserved || preserved.length < 3) {
      return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['empty_or_too_short'], rawIngredients: null };
    }

    if (preserved.length > 4500) {
      return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['exceeds_max_length'], rawIngredients: null };
    }

    if (context.labelType === 'excluded') {
      return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['excluded_non_ingredient_label'], rawIngredients: null };
    }

    if (/^https?:\/\//i.test(preserved) || /^[\d\s.,/%-]+$/.test(preserved)) {
      return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['url_or_numeric_only'], rawIngredients: null };
    }

    const norm = normalizeText(preserved);

    // Reject nutrition tables
    const nutritionMatches = preserved.match(NUTRITION_TOKEN_RE) || [];
    const numericUnits = preserved.match(/\b\d+(?:[.,]\d+)?\s*(?:kcal|kj|g|mg|ml)\b/gi) || [];
    if (nutritionMatches.length >= 3 && numericUnits.length >= 3) {
      return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['nutrition_table_detected'], rawIngredients: null };
    }

    // Reject standalone allergen declarations (without an exact ingredient label or when explicitly allergen-prefixed)
    if (ALLERGEN_ONLY_PREFIX_RE.test(preserved)) {
      const remainder = preserved.replace(ALLERGEN_ONLY_PREFIX_RE, '').trim();
      const remainderItems = countTopLevelItems(remainder);
      if (context.labelType !== 'exact_ingredient' || remainderItems <= 5) {
        return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['allergen_declaration_not_ingredient_list'], rawIngredients: null };
      }
    }

    // Reject characteristic phrases embedded inside value (e.g. "Ingredient de baza: Alune de padure")
    if (/^\s*(?:ingredient(?:ul)?\s+(?:de\s+baza|principal)|main\s+ingredient)\s*[:\-]/i.test(norm)) {
      return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['product_characteristic_not_declaration'], rawIngredients: null };
    }

    const itemCount = countTopLevelItems(preserved);
    const hasPercentages = /\b\d+(?:[.,]\d+)?\s*%/.test(preserved);
    const hasParentheticals = /\([^)]{2,80}\)/.test(preserved);
    const foodSignalMatches = preserved.match(ADDITIVE_OR_FOOD_SIGNAL_RE) || [];
    const hasMarketingProse = PROSE_MARKETING_RE.test(preserved);
    const wordCount = norm.split(/\s+/).filter(Boolean).length;
    const sentenceCount = (preserved.match(/[.!?](?:\s|$)/g) || []).length;

    if (itemCount >= 2) reasons.push(`comma_separated_items:${itemCount}`);
    if (hasPercentages) reasons.push('contains_percentages');
    if (hasParentheticals) reasons.push('contains_parentheticals');
    if (foodSignalMatches.length > 0) reasons.push(`food_or_additive_terms:${foodSignalMatches.length}`);

    // Reject prose-like marketing paragraphs unless clearly structured as an ingredient list
    const looksLikeMarketingProse =
      hasMarketingProse && itemCount < 3 && !hasPercentages;
    const looksLikeLongNarrative =
      wordCount > 25 && itemCount === 1 && sentenceCount >= 2 && !hasPercentages;

    if (looksLikeMarketingProse || looksLikeLongNarrative) {
      return { valid: false, status: 'REJECTED', confidence: 'none', reasons: ['marketing_prose_or_description'], rawIngredients: null };
    }

    // Case A: Associated with an exact confirmed ingredient label (e.g. "Ingrediente", "Ingredients")
    if (context.labelType === 'exact_ingredient') {
      reasons.unshift('exact_ingredient_label');

      // Strong structural evidence: 2+ items, or percentages/parentheticals, or short valid single-ingredient product (e.g. "100% peanuts", "Porumb boabe")
      if (itemCount >= 2 || hasPercentages || hasParentheticals) {
        return {
          valid: true,
          status: 'CONFIRMED',
          confidence: 'high',
          reasons,
          rawIngredients: preserved
        };
      }

      // Single-ingredient product under exact "Ingrediente" label (short, non-prose, 1-6 words)
      if (wordCount >= 1 && wordCount <= 8 && !hasMarketingProse && sentenceCount <= 1) {
        reasons.push('short_single_ingredient_declaration');
        return {
          valid: true,
          status: 'CONFIRMED',
          confidence: foodSignalMatches.length > 0 ? 'high' : 'medium',
          reasons,
          rawIngredients: preserved
        };
      }

      // Longer unstructured text under an ingredient label -> CANDIDATE (uncertain boundaries)
      reasons.push('uncertain_declaration_structure');
      return {
        valid: true,
        status: 'CANDIDATE',
        confidence: 'medium',
        reasons,
        rawIngredients: preserved
      };
    }

    // Case B: No exact label (e.g. extracted from inline description text or heuristic container)
    // Require strong ingredient-list signals to avoid false positives; cap at CANDIDATE unless explicitly prefixed
    if (itemCount >= 3 && (foodSignalMatches.length >= 2 || hasPercentages || hasParentheticals) && !hasMarketingProse) {
      reasons.push('unlabeled_or_inline_ingredient_sequence');
      return {
        valid: true,
        status: 'CANDIDATE',
        confidence: 'medium',
        reasons,
        rawIngredients: preserved
      };
    }

    return {
      valid: false,
      status: 'REJECTED',
      confidence: 'none',
      reasons: ['insufficient_ingredient_evidence'],
      rawIngredients: null
    };
  }

  globalThis.VeriFoodIngredientValidator = {
    normalizeText,
    normalizeLabel,
    classifyLabel,
    isSafeExpandableLabel,
    validateIngredientCandidate
  };
})();
