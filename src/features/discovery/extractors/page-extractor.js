/**
 * VeriFood v2 — Tier 1 Multi-Strategy First-Party Product & Ingredient Extractor
 *
 * Injection-safe classic script (globalThis.VeriFoodExtractor) compatible with
 * chrome.scripting.executeScript and Node test environments.
 *
 * Strategies executed in priority order (never stopping on empty/invalid hits):
 *  1. Structured Data (JSON-LD Product, __NEXT_DATA__, VTEX __STATE__, embedded JSON)
 *  2. Full DOM Structural Label-to-Value Association (data-attrs, tables, <dl>, generic flex/key-value traversal)
 *  3. Safe Expansion of Collapsed Product-Info Accordions/Tabs + Bounded Dynamic Wait (async mode)
 *  4. Inline Labeled Declaration Fallback (validated to reject prose, nutrition, allergens, characteristics)
 *
 * Distinguishes CONFIRMED, CANDIDATE, NOT_FOUND, and NOT_PRESENT cleanly.
 * Never triggers purchase, add-to-cart, login, or unrelated interactive elements.
 */
(() => {
  const BARCODE_LABEL_RE =
    /(?:ean|upc|gtin|barcode|code[- ]barres|codice\s+a\s+barre|strichcode|cod\s+de\s+bare)\s*[:#\-]?\s*(\d{8,14})/i;

  const INLINE_LABELED_BLOCK_RE =
    /(?:^|[\n.;])\s*(ingrediente|lista\s+ingredientelor|lista\s+de\s+ingrediente|compozi[tț]ie|ingredients?|ingredient\s+list|list\s+of\s+ingredients|composition|ingr[eé]dients?|zutaten|zutatenliste|ingredienti|ingredientes)\s*[:\-]\s*([^\n]{4,2200})/gi;

  const TRAILING_SECTION_CUTOFF_RE =
    /\s+(?:valori\s+nutri[tț]ionale|informa[tț]ii\s+nutri[tț]ionale|condi[tț]ii\s+de\s+p[aă]strare|mod\s+de\s+p[aă]strare|mod\s+de\s+utilizare|informa[tț]ii\s+conformitate|nume\s+produc[aă]tor|nutrition(?:al)?\s+(?:facts|information|values)|storage\s+(?:instructions|conditions)|directions|how\s+to\s+use|n[aä]hrwerte|valeurs\s+nutritionnelles)\b/i;

  const FOOD_SIGNALS_RE =
    /\b(nutrition\s+facts|ingredients|allergen|alergeni|calories|kcal|serving\s+size|organic|bio|gluten|dairy|beef|chicken|milk|lapte|cheese|yogurt|fruit|vegetable|legume|fructe|snack|grocery|supermarket|net\s+wt|gramaj|valori\s+nutri|informa[tț]ii\s+nutri|valeurs\s+nutritionnelles|n[aä]hrwerte|informaci[oó]n\s+nutricional|ingredienti|ingr[eé]dients|ingrediente|zutaten|oat\s+drink|almond\s+milk|cacao|alune|zahar|zah[aă]r|ulei)\b/i;

  const PRODUCT_SPEC_SECTION_RE =
    /\b(specifica[tț]ii|informa[tț]ii\s+generale|caracteristici|detalii\s+produs|descriere|specifications?|product\s+details?|general\s+information|nutrition|valori\s+nutri)\b/i;

  const METHOD_PRIORITY = {
    dom_data_attr: 7,
    dom_table: 6,
    dom_dl: 6,
    dom_kv_traversal: 6,
    dom_expanded_section: 6,
    json_ld: 5,
    embedded_state: 5,
    dom_inline_block: 3
  };

  function getValidator() {
    if (globalThis.VeriFoodIngredientValidator) return globalThis.VeriFoodIngredientValidator;
    // Minimal inline fallback if validator script wasn't loaded separately
    return {
      normalizeText: (s) => String(s || '').toLowerCase().trim(),
      normalizeLabel: (s) => String(s || '').toLowerCase().replace(/[:\-]+$/, '').trim(),
      classifyLabel: (s) => (/^(ingrediente|ingredients|zutaten|ingredienti|ingredientes|compozitie|composition)$/i.test(String(s || '').trim().replace(/[:\-]+$/, '')) ? 'exact_ingredient' : 'other'),
      isSafeExpandableLabel: (s) => /\b(specificatii|specifications|ingredients|ingrediente|detalii|details)\b/i.test(String(s || '')),
      validateIngredientCandidate: (raw, ctx) => ({
        valid: Boolean(raw && raw.trim().length >= 4 && ctx?.labelType !== 'excluded'),
        status: ctx?.labelType === 'exact_ingredient' ? 'CONFIRMED' : 'CANDIDATE',
        confidence: ctx?.labelType === 'exact_ingredient' ? 'high' : 'medium',
        reasons: [],
        rawIngredients: raw ? raw.trim() : null
      })
    };
  }

  function flattenJsonLd(node, out = []) {
    if (!node) return out;
    if (Array.isArray(node)) {
      for (const item of node) flattenJsonLd(item, out);
      return out;
    }
    if (typeof node === 'object') {
      out.push(node);
      if (node['@graph']) flattenJsonLd(node['@graph'], out);
    }
    return out;
  }

  function isProductType(typeVal) {
    if (!typeVal) return false;
    if (Array.isArray(typeVal)) return typeVal.some((t) => String(t).toLowerCase().includes('product'));
    return String(typeVal).toLowerCase().includes('product');
  }

  const BARCODE_SOURCE_PRIORITY = {
    json_ld: 5,
    embedded_state: 4,
    dom_attribute: 4,
    meta_tag: 3,
    dom_labeled_text: 2
  };

  const BARCODE_FORMAT_MAP = {
    8: 'GTIN-8',
    12: 'GTIN-12',
    13: 'GTIN-13',
    14: 'GTIN-14'
  };

  const EXPLICIT_BARCODE_PROP_RE = /^(?:gtin(?:8|12|13|14)?|ean(?:13|8)?|upc(?:a)?|barcode|cod\s+de\s+bare)$/i;

  function isValidGs1CheckDigit(digits) {
    if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(digits)) return false;
    const nums = digits.split('').map(Number);
    const check = nums.pop();
    let sum = 0;
    for (let i = nums.length - 1, pos = 0; i >= 0; i--, pos++) {
      sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
    }
    return ((10 - (sum % 10)) % 10) === check;
  }

  function isVariableWeightBarcode(digits) {
    if (digits.length === 13 && /^2[0-9]/.test(digits)) return true;
    if (digits.length === 12 && /^2/.test(digits)) return true;
    return false;
  }

  function validateExtractedBarcode(rawVal) {
    if (rawVal === null || rawVal === undefined) {
      return { valid: false, reason: 'empty', digits: null, identifierType: null };
    }
    const rawStr = String(rawVal).trim();
    if (!rawStr) return { valid: false, reason: 'empty', digits: null, identifierType: null };
    // Reject values containing letters, currency symbols, decimal points, or phone prefixes
    if (!/^[\d\s\-]+$/.test(rawStr)) {
      return { valid: false, reason: 'invalid_characters', digits: null, identifierType: null };
    }
    const digits = rawStr.replace(/[\s\-]+/g, '');
    const identifierType = BARCODE_FORMAT_MAP[digits.length] || null;
    if (!identifierType) {
      return { valid: false, reason: 'invalid_length', digits, identifierType: null };
    }
    if (!isValidGs1CheckDigit(digits)) {
      return { valid: false, reason: 'invalid_check_digit', digits, identifierType };
    }
    if (isVariableWeightBarcode(digits)) {
      return { valid: false, reason: 'variable_weight_prefix', digits, identifierType };
    }
    return { valid: true, reason: null, digits, identifierType };
  }

  function recordBarcodeCandidate(metaOut, rawValue, ctx = {}) {
    const rawStr = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
    if (!rawStr) return;

    const check = validateExtractedBarcode(rawStr);
    const entry = {
      barcode: check.valid ? check.digits : null,
      rawValue: rawStr.slice(0, 40),
      identifierType: check.identifierType,
      source: ctx.source || 'unknown',
      sourceField: ctx.sourceField || null,
      productAssociation: ctx.productAssociation ? String(ctx.productAssociation).trim().slice(0, 180) : null,
      isSelectedVariant: Boolean(ctx.isSelectedVariant),
      isTopLevelProduct: Boolean(ctx.isTopLevelProduct),
      validationStatus: check.valid ? 'valid' : 'invalid',
      validationReason: check.reason,
      priority: BARCODE_SOURCE_PRIORITY[ctx.source] || 1
    };

    if (check.valid) {
      metaOut.barcodeCandidates.push(entry);
    } else {
      metaOut.rejectedBarcodeCandidates.push(entry);
    }
  }

  function associationScore(assocText, pageTitle) {
    if (!assocText || !pageTitle) return 0;
    const norm = (s) =>
      String(s)
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const a = norm(assocText);
    const b = norm(pageTitle);
    if (!a || !b) return 0;
    if (a === b) return 1.0;
    if (a.includes(b) || b.includes(a)) return 0.9;
    const setA = new Set(a.split(' ').filter((w) => w.length >= 2));
    const setB = new Set(b.split(' ').filter((w) => w.length >= 2));
    if (setA.size === 0 || setB.size === 0) return 0;
    let overlap = 0;
    for (const w of setA) if (setB.has(w)) overlap++;
    return (2 * overlap) / (setA.size + setB.size);
  }

  function resolveBarcodeExtraction(meta) {
    // Deduplicate valid candidates by normalized barcode, retaining highest-priority / richest entry
    const byCode = new Map();
    for (const cand of meta.barcodeCandidates || []) {
      const existing = byCode.get(cand.barcode);
      if (!existing) {
        byCode.set(cand.barcode, cand);
        continue;
      }
      const better =
        cand.priority > existing.priority ||
        (cand.priority === existing.priority && cand.isSelectedVariant && !existing.isSelectedVariant) ||
        (cand.priority === existing.priority && Boolean(cand.productAssociation) && !existing.productAssociation);
      if (better) byCode.set(cand.barcode, cand);
    }

    const uniqueValid = [...byCode.values()];
    const rejected = (meta.rejectedBarcodeCandidates || []).slice(0, 10);

    if (uniqueValid.length === 0) {
      return {
        status: rejected.length > 0 ? 'invalid_only' : 'not_found',
        originalValue: rejected.length > 0 ? rejected[0].rawValue : null,
        barcode: null,
        identifierType: null,
        source: rejected.length > 0 ? rejected[0].source : null,
        sourceField: rejected.length > 0 ? rejected[0].sourceField : null,
        productAssociation: rejected.length > 0 ? (rejected[0].productAssociation || null) : null,
        origin: 'retailer_page',
        validationStatus: rejected.length > 0 ? 'invalid' : 'none',
        resolutionReason: rejected.length > 0 ? rejected[0].validationReason : 'no_barcode_found',
        candidates: [],
        rejectedCandidates: rejected
      };
    }

    let selected = null;
    let resolutionReason = 'single_valid_barcode';

    if (uniqueValid.length === 1) {
      selected = uniqueValid[0];
    } else {
      // 1. Explicitly marked selected/default variant
      const markedSelected = uniqueValid.filter((c) => c.isSelectedVariant);
      if (markedSelected.length === 1) {
        selected = markedSelected[0];
        resolutionReason = 'selected_variant';
      }

      // 2. Match productAssociation against active page title
      if (!selected && meta.title) {
        const scored = uniqueValid
          .map((c) => ({ c, score: associationScore(c.productAssociation, meta.title) }))
          .sort((a, b) => b.score - a.score);
        if (scored[0].score >= 0.65 && (scored[0].score - scored[1].score) >= 0.12) {
          selected = scored[0].c;
          resolutionReason = 'matched_page_title';
        }
      }

      // 3. Single unambiguous top-level JSON-LD Product barcode
      if (!selected) {
        const topJsonLd = uniqueValid.filter((c) => c.source === 'json_ld' && c.isTopLevelProduct);
        if (topJsonLd.length === 1) {
          selected = topJsonLd[0];
          resolutionReason = 'primary_json_ld_product';
        }
      }
    }

    if (!selected) {
      return {
        status: 'ambiguous_multiple_variants',
        originalValue: null,
        barcode: null,
        identifierType: null,
        source: null,
        sourceField: null,
        productAssociation: null,
        origin: 'retailer_page',
        validationStatus: 'ambiguous',
        resolutionReason: 'multiple_unrelated_or_unselected_barcodes',
        candidates: uniqueValid,
        rejectedCandidates: rejected
      };
    }

    return {
      status: 'valid',
      originalValue: selected.rawValue || selected.barcode,
      barcode: selected.barcode,
      identifierType: selected.identifierType,
      source: selected.source,
      sourceField: selected.sourceField,
      productAssociation: selected.productAssociation || meta.title || null,
      origin: 'retailer_page',
      validationStatus: 'valid',
      resolutionReason,
      candidates: uniqueValid,
      rejectedCandidates: rejected
    };
  }

  function describeElement(el) {
    if (!el || !el.tagName) return null;
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const specName = el.getAttribute?.('data-specification-name');
    const attrPart = specName ? `[data-specification-name="${specName}"]` : '';
    const clsRaw = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    const clsPart = clsRaw.length ? `.${clsRaw.join('.')}` : '';
    return `${tag}${id}${clsPart}${attrPart}`.slice(0, 120);
  }

  function cleanValueText(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function pickText(doc, selectors) {
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      if (el && el.textContent) {
        const txt = el.textContent.trim();
        if (txt) return txt;
      }
    }
    return '';
  }

  function pickMeta(doc, names) {
    for (const name of names) {
      const el = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
      const content = el?.getAttribute('content')?.trim();
      if (content) return content;
    }
    return '';
  }

  function recordCandidate(candidates, rawValue, meta) {
    const validator = getValidator();
    const cleaned = cleanValueText(rawValue);
    if (!cleaned) return;
    const labelType = meta.labelType || (meta.matchedLabel ? validator.classifyLabel(meta.matchedLabel) : 'other');
    const validation = validator.validateIngredientCandidate(cleaned, {
      labelType,
      matchedLabel: meta.matchedLabel || null,
      method: meta.extractionMethod
    });

    if (validation.valid) {
      candidates.push({
        rawIngredients: validation.rawIngredients,
        source: 'retailer_page',
        extractionMethod: meta.extractionMethod,
        matchedLabel: meta.matchedLabel || null,
        sourceElement: meta.sourceElement || null,
        confidence: validation.confidence,
        validationStatus: validation.status,
        reasons: validation.reasons
      });
    }
  }

  /**
   * Deeply searches bounded JSON objects (__NEXT_DATA__, VTEX __STATE__, embedded product JSON)
   * for both direct ingredient keys AND key-value specification arrays ({ name: "Ingrediente", values: [...] }).
   */
  function scanEmbeddedJson(root, candidates, metaOut, sourceElement, maxNodes = 2500) {
    if (!root || typeof root !== 'object') return;
    const validator = getValidator();
    const stack = [root];
    let visited = 0;

    while (stack.length > 0 && visited < maxNodes) {
      const curr = stack.pop();
      visited++;
      if (!curr || typeof curr !== 'object') continue;

      if (Array.isArray(curr)) {
        for (let i = 0; i < Math.min(curr.length, 80); i++) {
          if (curr[i] && typeof curr[i] === 'object') stack.push(curr[i]);
        }
        continue;
      }

      // Pattern A: Key-value specification object (VTEX / GraphQL / SPA specs):
      // e.g. { name: "Ingrediente", values: ["Zahar, ..."] } or { name: "Ingrediente", value: "..." }
      const specName = curr.name || curr.label || curr.originalName || curr.key;
      if (typeof specName === 'string' && specName.trim().length <= 80) {
        const labelType = validator.classifyLabel(specName);
        if (labelType === 'exact_ingredient') {
          let valStr = '';
          if (typeof curr.value === 'string') valStr = curr.value;
          else if (typeof curr.text === 'string') valStr = curr.text;
          else if (Array.isArray(curr.values)) {
            valStr = curr.values.filter((x) => typeof x === 'string').join(', ');
          } else if (curr.values && typeof curr.values === 'object' && Array.isArray(curr.values.json)) {
            valStr = curr.values.json.filter((x) => typeof x === 'string').join(', ');
          }
          if (valStr) {
            recordCandidate(candidates, valStr, {
              extractionMethod: 'embedded_state',
              matchedLabel: specName.trim(),
              labelType: 'exact_ingredient',
              sourceElement
            });
          }
        }
      }

      // Capture local product/variant name & selection state from enclosing JSON node
      const nodeAssoc =
        (typeof curr.productName === 'string' && curr.productName.trim()) ||
        (typeof curr.completeName === 'string' && curr.completeName.trim()) ||
        (typeof curr.name === 'string' && curr.name.trim()) ||
        (typeof curr.title === 'string' && curr.title.trim()) ||
        null;
      const nodeSelected = Boolean(curr.selected === true || curr.isSelected === true || curr.isDefault === true);

      // Pattern B: Direct named properties
      for (const [k, v] of Object.entries(curr)) {
        const lk = k.toLowerCase();
        if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) {
          const strVal = String(v).trim();
          if (
            typeof v === 'string' &&
            (lk === 'ingredients' ||
              lk === 'ingredientstext' ||
              lk === 'ingredients_text' ||
              lk === 'ingredientlist' ||
              lk === 'ingrediente')
          ) {
            recordCandidate(candidates, strVal, {
              extractionMethod: 'embedded_state',
              matchedLabel: k,
              labelType: 'exact_ingredient',
              sourceElement
            });
          } else if (
            lk === 'gtin' ||
            lk === 'gtin14' ||
            lk === 'gtin13' ||
            lk === 'gtin12' ||
            lk === 'gtin8' ||
            lk === 'upc' ||
            lk === 'ean' ||
            lk === 'barcode'
          ) {
            recordBarcodeCandidate(metaOut, strVal, {
              source: 'embedded_state',
              sourceField: k,
              productAssociation: nodeAssoc,
              isSelectedVariant: nodeSelected
            });
          } else if (!metaOut.countryOfOrigin && typeof v === 'string' && (lk === 'countryoforigin' || lk === 'origin')) {
            if (strVal.length <= 80) metaOut.countryOfOrigin = strVal;
          } else if (!metaOut.brand && typeof v === 'string' && lk === 'brandname') {
            if (strVal.length <= 80) metaOut.brand = strVal;
          } else if (!metaOut.quantity && typeof v === 'string' && (lk === 'netcontent' || lk === 'size' || lk === 'packageweight')) {
            if (strVal.length <= 40) metaOut.quantity = strVal;
          }
        } else if (v && typeof v === 'object') {
          stack.push(v);
        }
      }
    }
  }

  function extractFromEmbeddedScripts(doc, candidates, metaOut) {
    // 1. JSON script/template elements (__NEXT_DATA__, VTEX <template data-varname="__STATE__">, application/json)
    const jsonContainers = doc.querySelectorAll(
      'script#__NEXT_DATA__, script[type="application/json"], template[data-varname="__STATE__"], template[data-type="json"]'
    );
    for (const el of jsonContainers) {
      const raw = el.tagName === 'TEMPLATE' ? (el.content?.textContent || el.innerHTML || el.textContent || '') : (el.textContent || '');
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 1_500_000) continue;
      // Extract JSON inside <script> child of <template> if wrapped
      const jsonText = trimmed.startsWith('<script')
        ? trimmed.replace(/^<script[^>]*>/i, '').replace(/<\/script>\s*$/i, '').trim()
        : trimmed;
      try {
        const parsed = JSON.parse(jsonText);
        scanEmbeddedJson(parsed, candidates, metaOut, describeElement(el));
      } catch {
        // Ignore non-JSON script templates
      }
    }

    // 2. Bounded scan of inline scripts containing hydration assignments (e.g. window.__STATE__ = {...})
    const inlineScripts = doc.querySelectorAll('script:not([src]):not([type="application/ld+json"])');
    for (const script of inlineScripts) {
      const txt = script.textContent || '';
      if (txt.length < 30 || txt.length > 1_200_000) continue;
      if (!/(?:__STATE__|__INITIAL_STATE__|__PRELOADED_STATE__|ingrediente|ingredients|zutaten)/i.test(txt)) continue;

      // Try safe JSON extraction from assignment `window.__STATE__ = {...}`
      const assignMatch = txt.match(/(?:__STATE__|__INITIAL_STATE__|__PRELOADED_STATE__|__PRODUCT_DATA__)\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
      if (assignMatch) {
        try {
          const parsed = JSON.parse(assignMatch[1]);
          scanEmbeddedJson(parsed, candidates, metaOut, describeElement(script));
          continue;
        } catch {
          // Fall through to targeted JSON-field regex
        }
      }

      // Targeted pattern for VTEX/GraphQL spec entry inside script string:
      // {"name":"Ingrediente",...,"values":["Zahar, ..."]}
      const specPairRe = /"(?:name|originalName)"\s*:\s*"(Ingrediente|Ingredients|Zutaten|Ingr[eé]dients|Ingredienti|Ingredientes|Compozi[tț]ie)"[^}]{0,160}"values?"\s*:\s*(?:\[\s*"([^"\\]{6,2000}(?:\\.[^"\\]*)*)"|"([^"\\]{6,2000}(?:\\.[^"\\]*)*)")/gi;
      let m;
      while ((m = specPairRe.exec(txt)) !== null) {
        const rawVal = (m[2] || m[3] || '').replace(/\\"/g, '"').replace(/\\n/g, ' ');
        recordCandidate(candidates, rawVal, {
          extractionMethod: 'embedded_state',
          matchedLabel: m[1],
          labelType: 'exact_ingredient',
          sourceElement: describeElement(script)
        });
      }
    }
  }

  /**
   * Strategy 2: Full DOM structural label-to-value extraction.
   */
  function extractFromDomStructures(doc, candidates, methodOverride = null) {
    const validator = getValidator();

    // 2a. Explicit data-specification-name / itemprop="ingredients"
    const specValueEls = doc.querySelectorAll('[data-specification-name], [itemprop="ingredients"]');
    for (const el of specValueEls) {
      if (el.hasAttribute('data-specification-name')) {
        const label = el.getAttribute('data-specification-name') || '';
        const labelType = validator.classifyLabel(label);
        if (labelType !== 'exact_ingredient') continue;

        const valAttr = el.getAttribute('data-specification-value');
        const valText = valAttr || (el.textContent || '');
        // Skip the label element itself if its text is literally just the label
        if (validator.normalizeLabel(valText) === validator.normalizeLabel(label)) continue;

        recordCandidate(candidates, valText, {
          extractionMethod: methodOverride || 'dom_data_attr',
          matchedLabel: label.trim(),
          labelType: 'exact_ingredient',
          sourceElement: describeElement(el)
        });
      } else if (el.getAttribute('itemprop') === 'ingredients') {
        recordCandidate(candidates, el.getAttribute('content') || el.textContent || '', {
          extractionMethod: methodOverride || 'dom_data_attr',
          matchedLabel: 'itemprop=ingredients',
          labelType: 'exact_ingredient',
          sourceElement: describeElement(el)
        });
      }
    }

    // 2b. Specification Tables (<tr> with <th>/<td> label -> value)
    const rows = doc.querySelectorAll('tr');
    for (const tr of rows) {
      const cells = tr.querySelectorAll('th, td');
      if (cells.length < 2) continue;
      const labelText = cleanValueText(cells[0].textContent);
      const labelType = validator.classifyLabel(labelText);
      if (labelType !== 'exact_ingredient') continue;
      const valueText = cleanValueText(cells[1].textContent);
      recordCandidate(candidates, valueText, {
        extractionMethod: methodOverride || 'dom_table',
        matchedLabel: labelText,
        labelType: 'exact_ingredient',
        sourceElement: describeElement(cells[1])
      });
    }

    // 2c. Definition Lists (<dt> -> <dd>)
    const dts = doc.querySelectorAll('dt');
    for (const dt of dts) {
      const labelText = cleanValueText(dt.textContent);
      if (validator.classifyLabel(labelText) !== 'exact_ingredient') continue;
      const dd = dt.nextElementSibling;
      if (dd && dd.tagName.toLowerCase() === 'dd') {
        recordCandidate(candidates, dd.textContent || '', {
          extractionMethod: methodOverride || 'dom_dl',
          matchedLabel: labelText,
          labelType: 'exact_ingredient',
          sourceElement: describeElement(dd)
        });
      }
    }

    // 2d. Retailer-independent Label-to-Value Traversal (flex rows, nested cards, headings, accordions)
    const labelCandidates = doc.querySelectorAll('span, div, p, strong, b, label, h2, h3, h4, h5, h6, li, button');
    let scanned = 0;
    for (const el of labelCandidates) {
      if (++scanned > 4000) break;
      // Avoid large containers — focus on elements whose own text is a concise label
      if (el.children && el.children.length > 2) continue;
      const labelText = cleanValueText(el.textContent);
      if (!labelText || labelText.length > 60) continue;

      const labelType = validator.classifyLabel(labelText);
      if (labelType !== 'exact_ingredient') continue;

      // Skip if this is an unexpanded button trigger (handled in Strategy 3)
      if (el.getAttribute?.('aria-expanded') === 'false') continue;

      const assoc = findAssociatedValueElement(doc, el, labelText, validator);
      if (assoc && assoc.text) {
        recordCandidate(candidates, assoc.text, {
          extractionMethod: methodOverride || 'dom_kv_traversal',
          matchedLabel: labelText,
          labelType: 'exact_ingredient',
          sourceElement: describeElement(assoc.element)
        });
      }
    }
  }

  function findAssociatedValueElement(doc, labelEl, labelText, validator) {
    const normLabel = validator.normalizeLabel(labelText);

    // 1. aria-controls panel
    const controlsId = labelEl.getAttribute?.('aria-controls');
    if (controlsId) {
      const panel = doc.getElementById(controlsId);
      const panelText = cleanValueText(panel?.textContent || '');
      if (panelText && validator.normalizeLabel(panelText) !== normLabel) {
        return { element: panel, text: panelText };
      }
    }

    // 2. Direct nextElementSibling (skipping empty decorative nodes)
    let sib = labelEl.nextElementSibling;
    while (sib && !cleanValueText(sib.textContent)) {
      sib = sib.nextElementSibling;
    }
    if (sib) {
      const sibText = cleanValueText(sib.textContent);
      if (sibText && validator.normalizeLabel(sibText) !== normLabel) {
        return { element: sib, text: sibText };
      }
    }

    // 3. Inline parent container: e.g. <p><strong>Ingrediente:</strong> Zahar, ...</p>
    const parent = labelEl.parentElement;
    if (parent) {
      const parentText = cleanValueText(parent.textContent);
      if (parentText.length > labelText.length + 3 && parentText.length <= 2500) {
        const stripped = parentText.slice(parentText.toLowerCase().indexOf(labelText.toLowerCase()) + labelText.length).replace(/^[\s:\-–—]+/, '').trim();
        if (stripped && validator.normalizeLabel(stripped) !== normLabel) {
          return { element: parent, text: stripped };
        }
      }
    }

    // 4. Ancestor-column sibling traversal (up to 2 wrapper levels — handles React/VTEX 2-col rows)
    let curr = parent;
    for (let depth = 0; depth < 2 && curr; depth++) {
      const currText = cleanValueText(curr.textContent);
      if (validator.normalizeLabel(currText) !== normLabel) break;

      let colSib = curr.nextElementSibling;
      while (colSib && !cleanValueText(colSib.textContent)) {
        colSib = colSib.nextElementSibling;
      }
      if (colSib) {
        const colText = cleanValueText(colSib.textContent);
        if (colText && validator.normalizeLabel(colText) !== normLabel) {
          return { element: colSib, text: colText };
        }
      }
      curr = curr.parentElement;
    }

    return null;
  }

  /**
   * Strategy 4: Explicit inline labeled ingredient block extraction from descriptions/text.
   */
  function extractInlineLabeledBlocks(text, candidates, sourceElement) {
    if (!text) return;
    INLINE_LABELED_BLOCK_RE.lastIndex = 0;
    let m;
    while ((m = INLINE_LABELED_BLOCK_RE.exec(text)) !== null) {
      const matchedLabel = m[1].trim();
      let block = (m[2] || '').trim();
      // Cut off cleanly before trailing unrelated section headings
      const cutoff = block.search(TRAILING_SECTION_CUTOFF_RE);
      if (cutoff > 10) {
        block = block.slice(0, cutoff).trim();
      }
      recordCandidate(candidates, block, {
        extractionMethod: 'dom_inline_block',
        matchedLabel,
        labelType: 'exact_ingredient',
        sourceElement
      });
    }
  }

  function findSafeExpandableTriggers(doc) {
    const validator = getValidator();
    const triggers = [];
    const seen = new Set();

    const selectors = [
      'button[aria-expanded="false"]',
      '[role="button"][aria-expanded="false"]',
      '[role="tab"][aria-selected="false"]',
      'details:not([open]) > summary'
    ];

    for (const sel of selectors) {
      const els = doc.querySelectorAll(sel);
      for (const el of els) {
        if (seen.has(el)) continue;
        // Never touch links, inputs, submit buttons, or form controls
        const tag = el.tagName.toLowerCase();
        if (tag === 'a' || tag === 'input' || el.getAttribute?.('type') === 'submit') continue;
        if (el.closest?.('form[action*="cart" i], form[action*="login" i], nav, header, footer')) continue;

        const label = cleanValueText(el.textContent || el.getAttribute?.('aria-label') || '');
        if (!validator.isSafeExpandableLabel(label)) continue;

        seen.add(el);
        triggers.push({ el, label });
      }
    }

    // Prioritize "Specificatii" / "Ingrediente" / "Informatii Generale" first
    triggers.sort((a, b) => {
      const score = (lbl) => {
        if (/ingredi|compozi|zutaten/i.test(lbl)) return 3;
        if (/specifica|informa[tț]ii\s+generale|caracteristici|details/i.test(lbl)) return 2;
        return 1;
      };
      return score(b.label) - score(a.label);
    });

    return triggers;
  }

  function waitForDomUpdate(doc, timeoutMs = 400) {
    return new Promise((resolve) => {
      if (typeof MutationObserver === 'undefined' || !doc.body) {
        setTimeout(resolve, Math.min(timeoutMs, 100));
        return;
      }
      let settled = false;
      let idleTimer = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        clearTimeout(idleTimer);
        observer.disconnect();
        resolve();
      };
      const observer = new MutationObserver(() => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(finish, 80);
      });
      observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
      const hardTimer = setTimeout(finish, timeoutMs);
    });
  }

  function selectBestCandidate(candidates) {
    if (!candidates.length) return null;
    const statusRank = { CONFIRMED: 2, CANDIDATE: 1 };
    const confRank = { high: 3, medium: 2, low: 1, none: 0 };

    const sorted = [...candidates].sort((a, b) => {
      const sr = (statusRank[b.validationStatus] || 0) - (statusRank[a.validationStatus] || 0);
      if (sr !== 0) return sr;
      const cr = (confRank[b.confidence] || 0) - (confRank[a.confidence] || 0);
      if (cr !== 0) return cr;
      const mp = (METHOD_PRIORITY[b.extractionMethod] || 0) - (METHOD_PRIORITY[a.extractionMethod] || 0);
      if (mp !== 0) return mp;
      return (b.rawIngredients?.length || 0) - (a.rawIngredients?.length || 0);
    });

    return sorted[0];
  }

  function extractBreadcrumbs(doc) {
    const crumbs = [];
    const navEls = doc.querySelectorAll(
      'nav[aria-label*="breadcrumb" i] a, [class*="breadcrumb" i] a, [itemtype*="BreadcrumbList"] [itemprop="name"]'
    );
    for (const el of navEls) {
      const t = (el.textContent || '').trim();
      if (t && t.length <= 60 && !crumbs.includes(t)) crumbs.push(t);
      if (crumbs.length >= 6) break;
    }
    return crumbs;
  }

  function inferPageMarket(url, doc) {
    const u = String(url || '').toLowerCase();
    const tldRules = [
      [/\.de(?:\/|$)/, 'EU', 'germany'],
      [/\.fr(?:\/|$)/, 'EU', 'france'],
      [/\.es(?:\/|$)/, 'EU', 'spain'],
      [/\.it(?:\/|$)/, 'EU', 'italy'],
      [/\.ro(?:\/|$)/, 'EU', 'romania'],
      [/\.nl(?:\/|$)/, 'EU', 'netherlands'],
      [/\.co\.uk(?:\/|$)/, 'UK', 'united kingdom'],
      [/(?:walmart|target|wholefoodsmarket|kroger|instacart|amazon)\.com/, 'US', 'united states']
    ];
    for (const [re, region, country] of tldRules) {
      if (re.test(u)) return { marketRegion: region, country, confidence: 'inferred' };
    }
    const htmlLang = (doc?.documentElement?.getAttribute('lang') || '').toLowerCase();
    if (htmlLang === 'en-us') return { marketRegion: 'US', country: 'united states', confidence: 'inferred' };
    if (htmlLang === 'en-gb') return { marketRegion: 'UK', country: 'united kingdom', confidence: 'inferred' };
    if (/^(fr|de|es|it|ro|nl|pl)/.test(htmlLang)) return { marketRegion: 'EU', country: null, confidence: 'inferred' };
    return { marketRegion: 'EU', country: null, confidence: 'unknown' };
  }

  function collectStaticPass(doc, url) {
    const validator = getValidator();
    const candidates = [];
    const inspectedStrategies = [];
    const meta = {
      title: '',
      brand: '',
      barcode: null,
      barcodeCandidates: [],
      rejectedBarcodeCandidates: [],
      description: '',
      countryOfOrigin: '',
      imageUrl: '',
      quantity: '',
      currency: '',
      eligibleRegions: [],
      hasStructuredProduct: false
    };

    // Strategy 1a: Schema.org JSON-LD
    inspectedStrategies.push('json_ld');
    const ldScripts = doc.querySelectorAll('script[type="application/ld+json"]');
    for (const script of ldScripts) {
      try {
        const parsed = JSON.parse(script.textContent || '');
        const nodes = flattenJsonLd(parsed);
        const productNodes = nodes.filter((n) => isProductType(n['@type']));
        const product = productNodes[0];
        if (product) {
          meta.hasStructuredProduct = true;
          meta.title = meta.title || (typeof product.name === 'string' ? product.name.trim() : '');
          meta.description = meta.description || (typeof product.description === 'string' ? product.description.trim() : '');

          if (!meta.brand && product.brand) {
            meta.brand = typeof product.brand === 'string'
              ? product.brand.trim()
              : (product.brand.name || '').trim();
          }

          const collectJsonLdBarcodes = (node, { isTopLevel = false } = {}) => {
            if (!node || typeof node !== 'object') return;
            const assoc = typeof node.name === 'string' ? node.name.trim() : meta.title;
            for (const field of ['gtin13', 'gtin12', 'gtin14', 'gtin8', 'gtin']) {
              if (node[field] !== undefined && node[field] !== null) {
                recordBarcodeCandidate(meta, node[field], {
                  source: 'json_ld',
                  sourceField: field,
                  productAssociation: assoc,
                  isTopLevelProduct: isTopLevel
                });
              }
            }
          };

          // Collect barcodes from primary product node and any variant nodes
          const isMultiProductGroup = productNodes.length > 1 || Array.isArray(product.hasVariant);
          for (const pNode of productNodes) {
            collectJsonLdBarcodes(pNode, { isTopLevel: !isMultiProductGroup });
            if (Array.isArray(pNode.hasVariant)) {
              for (const variant of pNode.hasVariant) {
                collectJsonLdBarcodes(variant, { isTopLevel: false });
              }
            }
          }

          if (!meta.countryOfOrigin && product.countryOfOrigin) {
            meta.countryOfOrigin = typeof product.countryOfOrigin === 'string'
              ? product.countryOfOrigin.trim()
              : (product.countryOfOrigin.name || '').trim();
          }

          if (typeof product.ingredients === 'string') {
            recordCandidate(candidates, product.ingredients, {
              extractionMethod: 'json_ld',
              matchedLabel: 'ingredients',
              labelType: 'exact_ingredient',
              sourceElement: 'script[type="application/ld+json"]'
            });
          } else if (typeof product.ingredientList === 'string') {
            recordCandidate(candidates, product.ingredientList, {
              extractionMethod: 'json_ld',
              matchedLabel: 'ingredientList',
              labelType: 'exact_ingredient',
              sourceElement: 'script[type="application/ld+json"]'
            });
          }

          if (Array.isArray(product.additionalProperty)) {
            for (const prop of product.additionalProperty) {
              const pname = String(prop?.name || '').trim();
              const pval = prop?.value !== undefined && prop?.value !== null ? String(prop.value).trim() : '';
              if (!pval) continue;
              if (validator.classifyLabel(pname) === 'exact_ingredient') {
                recordCandidate(candidates, pval, {
                  extractionMethod: 'json_ld',
                  matchedLabel: pname,
                  labelType: 'exact_ingredient',
                  sourceElement: 'script[type="application/ld+json"]'
                });
              }
              if (EXPLICIT_BARCODE_PROP_RE.test(pname)) {
                recordBarcodeCandidate(meta, pval, {
                  source: 'json_ld',
                  sourceField: `additionalProperty:${pname}`,
                  productAssociation: meta.title,
                  isTopLevelProduct: !isMultiProductGroup
                });
              }
              if (!meta.countryOfOrigin && /(?:origin|herkunft|origine|tara\s+de\s+origine)/i.test(pname)) {
                meta.countryOfOrigin = pval;
              }
              if (!meta.quantity && /(?:weight|volume|size|gramaj|cantitate)/i.test(pname)) {
                meta.quantity = pval;
              }
            }
          }

          // Check description ONLY for explicit labeled ingredient block (never blindly assume description = ingredients)
          if (meta.description) {
            extractInlineLabeledBlocks(meta.description, candidates, 'json_ld.description');
          }

          if (!meta.imageUrl && product.image) {
            meta.imageUrl = Array.isArray(product.image)
              ? String(product.image[0] || '')
              : typeof product.image === 'object'
                ? String(product.image.url || '')
                : String(product.image || '');
          }

          // Collect JSON-LD offers currency & eligibleRegion (sales market, not origin)
          const offers = Array.isArray(product.offers) ? product.offers : (product.offers ? [product.offers] : []);
          for (const offer of offers) {
            if (!offer || typeof offer !== 'object') continue;
            if (!meta.currency && typeof offer.priceCurrency === 'string') {
              meta.currency = offer.priceCurrency.trim().toUpperCase();
            }
            const reg = offer.eligibleRegion || offer.areaServed;
            if (typeof reg === 'string' && reg.trim()) {
              meta.eligibleRegions.push(reg.trim());
            } else if (reg && typeof reg === 'object') {
              const rName = reg.addressCountry || reg.name;
              if (typeof rName === 'string' && rName.trim()) meta.eligibleRegions.push(rName.trim());
            }
          }
        }
      } catch {
        // Ignore malformed JSON-LD
      }
    }

    // Strategy 1b: Embedded product JSON & hydration state
    inspectedStrategies.push('embedded_state');
    extractFromEmbeddedScripts(doc, candidates, meta);

    // Meta & DOM metadata fallbacks
    meta.title = meta.title || pickMeta(doc, ['og:title', 'twitter:title']) || pickText(doc, ['h1', '#productTitle']);
    meta.brand = meta.brand || pickMeta(doc, ['product:brand', 'og:brand']) || pickText(doc, ['#bylineInfo', '[itemprop="brand"]']);
    meta.description = meta.description || pickMeta(doc, ['og:description', 'description']);
    meta.imageUrl = meta.imageUrl || pickMeta(doc, ['og:image']);

    for (const metaField of ['product:gtin13', 'product:gtin12', 'product:gtin14', 'product:gtin8', 'product:gtin', 'product:ean', 'product:upc', 'product:retailer_item_id']) {
      const mVal = pickMeta(doc, [metaField]);
      if (mVal) {
        recordBarcodeCandidate(meta, mVal, {
          source: 'meta_tag',
          sourceField: metaField,
          productAssociation: meta.title
        });
      }
    }

    // Explicit DOM barcode attributes ([itemprop="gtin*"], [data-gtin/ean/upc/barcode])
    const domBarcodeEls = doc.querySelectorAll(
      '[itemprop="gtin13"], [itemprop="gtin12"], [itemprop="gtin14"], [itemprop="gtin8"], [itemprop="gtin"], [data-gtin], [data-ean], [data-upc], [data-barcode]'
    );
    for (const el of domBarcodeEls) {
      const prop = el.getAttribute?.('itemprop');
      const attrVal =
        el.getAttribute?.('content') ||
        el.getAttribute?.('data-gtin') ||
        el.getAttribute?.('data-ean') ||
        el.getAttribute?.('data-upc') ||
        el.getAttribute?.('data-barcode') ||
        cleanValueText(el.textContent || '');
      const fieldName = prop ||
        (el.hasAttribute?.('data-gtin') ? 'data-gtin' :
          el.hasAttribute?.('data-ean') ? 'data-ean' :
            el.hasAttribute?.('data-upc') ? 'data-upc' : 'data-barcode');
      if (attrVal) {
        recordBarcodeCandidate(meta, attrVal, {
          source: 'dom_attribute',
          sourceField: fieldName,
          productAssociation: el.getAttribute?.('data-product-name') || meta.title,
          isSelectedVariant: el.getAttribute?.('data-selected') === 'true' || el.getAttribute?.('aria-selected') === 'true'
        });
      }
    }

    // Strategy 2: Full DOM structural label-to-value extraction
    inspectedStrategies.push('dom_structured_kv');
    extractFromDomStructures(doc, candidates);

    // Strategy 4: Explicit inline labeled blocks in visible DOM text
    inspectedStrategies.push('dom_inline_block');
    const bodyText = (doc.body?.innerText || doc.body?.textContent || '').trim();
    const normalizedSnippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 14000);
    extractInlineLabeledBlocks(bodyText.slice(0, 20000), candidates, 'document.body');

    const labelBarcodeMatch = normalizedSnippet.match(BARCODE_LABEL_RE);
    if (labelBarcodeMatch) {
      recordBarcodeCandidate(meta, labelBarcodeMatch[1], {
        source: 'dom_labeled_text',
        sourceField: 'labeled_text',
        productAssociation: meta.title
      });
    }

    meta.barcodeExtraction = resolveBarcodeExtraction(meta);
    meta.barcode = meta.barcodeExtraction.barcode;

    return { meta, candidates, inspectedStrategies, rawSnippet: normalizedSnippet };
  }

  function finalizeResult(doc, url, pass, expandedAny, remainingUnexpanded) {
    const best = selectBestCandidate(pass.candidates);
    const hasSpecContext =
      pass.meta.hasStructuredProduct ||
      PRODUCT_SPEC_SECTION_RE.test(pass.rawSnippet) ||
      expandedAny;

    let ingredientExtraction;
    if (best) {
      ingredientExtraction = {
        ...best,
        inspectedStrategies: [...new Set(pass.inspectedStrategies)],
        unexpandedInfoSections: remainingUnexpanded
      };
    } else {
      // Careful NOT_FOUND vs NOT_PRESENT distinction (Section 5):
      // Only mark NOT_PRESENT if all strategies completed, zero unexpanded product-info sections remain,
      // and product specification/detail context was actually inspected.
      const exhaustiveInspection =
        remainingUnexpanded === 0 &&
        hasSpecContext &&
        pass.inspectedStrategies.includes('dom_structured_kv') &&
        pass.inspectedStrategies.includes('embedded_state');

      ingredientExtraction = {
        rawIngredients: null,
        source: 'retailer_page',
        extractionMethod: null,
        matchedLabel: null,
        sourceElement: null,
        confidence: 'none',
        validationStatus: exhaustiveInspection ? 'NOT_PRESENT' : 'NOT_FOUND',
        reasons: [
          remainingUnexpanded > 0
            ? `unexpanded_info_sections_remaining:${remainingUnexpanded}`
            : exhaustiveInspection
              ? 'no_declaration_after_exhaustive_inspection'
              : 'page_context_incomplete_or_unverified'
        ],
        inspectedStrategies: [...new Set(pass.inspectedStrategies)],
        unexpandedInfoSections: remainingUnexpanded
      };
    }

    const breadcrumbs = extractBreadcrumbs(doc);
    const market = inferPageMarket(url, doc);
    const marketHints = {
      htmlLang: doc?.documentElement?.getAttribute('lang') || '',
      ogLocale: pickMeta(doc, ['og:locale']) || '',
      storefrontCountry: pickMeta(doc, ['country', 'geo.country', 'og:country-name']) || '',
      currency: pass.meta.currency || pickMeta(doc, ['product:price:currency', 'og:price:currency']) || '',
      eligibleRegions: [...new Set(pass.meta.eligibleRegions || [])]
    };
    const confirmedText = ingredientExtraction.validationStatus === 'CONFIRMED'
      ? ingredientExtraction.rawIngredients
      : '';
    const isFoodPage =
      (pass.meta.hasStructuredProduct || Boolean(pass.meta.barcode) || Boolean(confirmedText)) &&
      FOOD_SIGNALS_RE.test(`${pass.meta.title} ${confirmedText} ${pass.rawSnippet.slice(0, 4000)}`);

    return {
      url,
      title: pass.meta.title.slice(0, 220),
      brand: pass.meta.brand.slice(0, 100),
      barcode: pass.meta.barcode,
      barcodeExtraction: pass.meta.barcodeExtraction || resolveBarcodeExtraction(pass.meta),
      quantity: pass.meta.quantity.slice(0, 60),
      description: pass.meta.description.slice(0, 1000),
      countryOfOrigin: pass.meta.countryOfOrigin,
      // Keep backwards-compatible `ingredients` populated strictly for CONFIRMED extractions;
      // uncertain CANDIDATE extractions are carried in `ingredientExtraction` without pretending to be confirmed.
      ingredients: confirmedText,
      ingredientExtraction,
      imageUrl: pass.meta.imageUrl,
      breadcrumbs,
      market,
      marketHints,
      rawSnippet: pass.rawSnippet,
      isFoodPage
    };
  }

  /**
   * Synchronous Tier 1 extraction (Strategies 1, 2, 4).
   * If collapsed product-info accordions exist and no CONFIRMED declaration was found,
   * reports NOT_FOUND (not NOT_PRESENT) with unexpandedInfoSections > 0.
   */
  function extractProductFromDocument(doc, url = '') {
    const pass = collectStaticPass(doc, url);
    const remainingUnexpanded = findSafeExpandableTriggers(doc).length;
    return finalizeResult(doc, url, pass, false, remainingUnexpanded);
  }

  /**
   * Asynchronous Tier 1 extraction (Strategies 1–4):
   * Safely expands collapsed product-information accordions/tabs when needed and waits
   * with bounded MutationObserver observation before finalizing NOT_FOUND vs NOT_PRESENT.
   */
  async function extractProductFromDocumentAsync(doc, url = '', options = {}) {
    const maxExpand = options.maxExpand ?? 3;
    const waitMs = options.waitMs ?? 350;

    const pass = collectStaticPass(doc, url);
    let best = selectBestCandidate(pass.candidates);
    let expandedAny = false;

    if (!best || best.validationStatus !== 'CONFIRMED') {
      const triggers = findSafeExpandableTriggers(doc);
      if (triggers.length > 0) {
        pass.inspectedStrategies.push('dom_expanded_section');
        const toExpand = triggers.slice(0, maxExpand);

        for (const { el } of toExpand) {
          try {
            if (typeof el.click === 'function') {
              el.click();
              expandedAny = true;
              await waitForDomUpdate(doc, waitMs);

              // Re-run Strategy 2 & 4 on newly populated DOM
              extractFromDomStructures(doc, pass.candidates, 'dom_expanded_section');
              const updatedBody = (doc.body?.innerText || doc.body?.textContent || '').trim();
              pass.rawSnippet = updatedBody.replace(/\s+/g, ' ').trim().slice(0, 14000);
              extractInlineLabeledBlocks(updatedBody.slice(0, 20000), pass.candidates, 'document.body.expanded');

              best = selectBestCandidate(pass.candidates);
              if (best && best.validationStatus === 'CONFIRMED') {
                break;
              }
            }
          } catch {
            // Never fail extraction if an interactive control throws
          }
        }
      } else if (!best && options.waitForDynamicMs) {
        // Optional bounded wait for dynamically rendered specs when no accordions exist
        pass.inspectedStrategies.push('dom_dynamic_wait');
        await waitForDomUpdate(doc, Math.min(options.waitForDynamicMs, 500));
        extractFromDomStructures(doc, pass.candidates);
        const updatedBody = (doc.body?.innerText || doc.body?.textContent || '').trim();
        pass.rawSnippet = updatedBody.replace(/\s+/g, ' ').trim().slice(0, 14000);
        extractInlineLabeledBlocks(updatedBody.slice(0, 20000), pass.candidates, 'document.body.dynamic');
      }
    }

    const remainingUnexpanded = findSafeExpandableTriggers(doc).length;
    return finalizeResult(doc, url, pass, expandedAny, remainingUnexpanded);
  }

  globalThis.VeriFoodExtractor = {
    extractProductFromDocument,
    extractProductFromDocumentAsync,
    findSafeExpandableTriggers
  };
})();
