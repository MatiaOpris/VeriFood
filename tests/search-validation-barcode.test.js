import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  VALIDATION_MESSAGES,
  validateBarcodeSearchInput,
  validateProductNameSearchInput,
  validateSearchInput
} from '../src/features/discovery/services/search-input-validator.js';
import {
  buildSearchQueries,
  evaluateBarcodeIdentityConsistency,
  normalizeProductEntity
} from '../src/features/discovery/services/fuzzy-matcher.js';
import { createOffClient } from '../src/infrastructure/openfoodfacts/off-client.js';
import { createDiscoveryOrchestrator } from '../src/features/discovery/services/discovery-orchestrator.js';
import { MiniDocument, el } from './helpers/mini-dom.js';

const validatorSrc = fs.readFileSync(
  new URL('../src/features/discovery/extractors/ingredient-validator.js', import.meta.url),
  'utf8'
);
const extractorSrc = fs.readFileSync(
  new URL('../src/features/discovery/extractors/page-extractor.js', import.meta.url),
  'utf8'
);
const recordedSal = JSON.parse(
  fs.readFileSync(new URL('./fixtures/off/search-a-licious-nutella-biscuits.json', import.meta.url), 'utf8')
);

function loadPageExtractor() {
  const ctx = {
    globalThis: {},
    setTimeout,
    clearTimeout,
    URL,
    console
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(validatorSrc, ctx);
  vm.runInNewContext(extractorSrc, ctx);
  return ctx.VeriFoodExtractor;
}

function makeMemoryStore() {
  const map = new Map();
  return {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, structuredClone(v)); }
  };
}

function mockResp(status, body = {}, headersObj = {}) {
  const lower = Object.fromEntries(Object.entries(headersObj).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => lower[String(n).toLowerCase()] ?? null },
    async json() { return body; }
  };
}

describe('Search Input Validation — Tier 2 Barcode & Tier 3 Product Name (Tests 1–10)', () => {
  it('1. accepts valid 8-digit GTIN-8 barcode in Tier 2', () => {
    const res = validateSearchInput('barcode', '80135463');
    assert.equal(res.valid, true);
    assert.equal(res.normalizedValue, '80135463');
    assert.equal(res.gtinFormat, 'GTIN-8');
  });

  it('2. accepts valid 12-digit GTIN-12 (UPC-A) barcode in Tier 2 (including spaces/hyphens)', () => {
    const res = validateBarcodeSearchInput('767707-001708');
    assert.equal(res.valid, true);
    assert.equal(res.normalizedValue, '767707001708');
    assert.equal(res.gtinFormat, 'GTIN-12');
  });

  it('3. accepts valid 13-digit GTIN-13 (EAN-13) barcode in Tier 2', () => {
    const res = validateSearchInput('barcode', '8000 5003 90306');
    assert.equal(res.valid, true);
    assert.equal(res.normalizedValue, '8000500390306');
    assert.equal(res.gtinFormat, 'GTIN-13');
  });

  it('4. accepts valid 14-digit GTIN-14 barcode in Tier 2', () => {
    const res = validateSearchInput('barcode', '08000500390306');
    assert.equal(res.valid, true);
    assert.equal(res.normalizedValue, '08000500390306');
    assert.equal(res.gtinFormat, 'GTIN-14');
  });

  it('5. rejects invalid check digit in Tier 2', () => {
    const res = validateSearchInput('barcode', '8000500390309');
    assert.equal(res.valid, false);
    assert.equal(res.code, 'invalid_check_digit');
  });

  it('6. rejects product name entered in Tier 2 with exact actionable message and Tier 3 switch suggestion', () => {
    const res = validateSearchInput('barcode', 'Nutella Biscuits 193 g');
    assert.equal(res.valid, false);
    assert.equal(res.code, 'looks_like_product_name');
    assert.equal(res.message, VALIDATION_MESSAGES.BARCODE_PRODUCT_NAME);
    assert.equal(res.suggestedMode, 'name');
    assert.equal(res.suggestedValue, 'Nutella Biscuits 193 g');
  });

  it('7. rejects valid barcode entered in Tier 3 with exact actionable message and Tier 2 transfer', () => {
    const res = validateSearchInput('name', '8000500390306');
    assert.equal(res.valid, false);
    assert.equal(res.code, 'looks_like_barcode');
    assert.equal(res.message, VALIDATION_MESSAGES.NAME_LOOKS_LIKE_BARCODE);
    assert.equal(res.suggestedMode, 'barcode');
    assert.equal(res.suggestedValue, '8000500390306');
    assert.equal(res.gtinFormat, 'GTIN-13');

    // Invalid numeric-only input in Tier 3 is also rejected with clear guidance
    const badNum = validateProductNameSearchInput('1234567890123');
    assert.equal(badNum.valid, false);
    assert.equal(badNum.code, 'numeric_only');
  });

  it('8. accepts legitimate product names containing numbers in Tier 3', () => {
    for (const validName of ['Coca-Cola Zero 500 ml', '7Days Croissant', 'Kinder Bueno 2-pack']) {
      const res = validateSearchInput('name', validName);
      assert.equal(res.valid, true, `Expected "${validName}" to pass Tier 3 validation`);
      assert.equal(res.normalizedValue, validName);
    }
  });

  it('9. rejects empty input in both Tier 2 and Tier 3', () => {
    assert.equal(validateSearchInput('barcode', '').valid, false);
    assert.equal(validateSearchInput('barcode', '').code, 'empty');
    assert.equal(validateSearchInput('name', '').valid, false);
    assert.equal(validateSearchInput('name', '').code, 'empty');
  });

  it('10. rejects whitespace-only input in both Tier 2 and Tier 3', () => {
    assert.equal(validateSearchInput('barcode', '   \t\n ').valid, false);
    assert.equal(validateSearchInput('barcode', '   \t\n ').code, 'empty');
    assert.equal(validateSearchInput('name', '   \t\n ').valid, false);
    assert.equal(validateSearchInput('name', '   \t\n ').code, 'empty');
  });
});

describe('Retailer-Page Barcode Extraction & Disambiguation (Tests 11–16)', () => {
  const extractor = loadPageExtractor();

  function makeDoc(headNodes = [], bodyNodes = []) {
    const doc = new MiniDocument('ro');
    if (headNodes.length > 0) doc.head.append(...headNodes);
    if (bodyNodes.length > 0) doc.body.append(...bodyNodes);
    return doc;
  }

  it('11. extracts and validates GTIN from Schema.org JSON-LD', () => {
    const doc = makeDoc(
      [
        el('script', { type: 'application/ld+json' }, JSON.stringify({
          '@context': 'https://schema.org/',
          '@type': 'Product',
          name: 'Nutella Biscuits 193 g',
          brand: { '@type': 'Brand', name: 'Nutella' },
          gtin13: '8000500390306'
        }))
      ],
      [el('h1', {}, 'Nutella Biscuits 193 g')]
    );
    const res = extractor.extractProductFromDocument(doc, 'https://shop.ro/p');
    assert.equal(res.barcode, '8000500390306');
    assert.equal(res.barcodeExtraction.status, 'valid');
    assert.equal(res.barcodeExtraction.identifierType, 'GTIN-13');
    assert.equal(res.barcodeExtraction.source, 'json_ld');
    assert.equal(res.barcodeExtraction.sourceField, 'gtin13');
  });

  it('12. extracts validated GTIN from retailer-specific embedded product metadata (VTEX __STATE__)', () => {
    const doc = makeDoc(
      [
        el(
          'template',
          { 'data-varname': '__STATE__' },
          JSON.stringify({
            'Product:nutella.items.0': {
              name: 'Biscuiti cu ciocolata Nutella, 193 g',
              ean: '8000500390306',
              selected: true
            }
          })
        )
      ],
      [el('h1', {}, 'Biscuiti cu ciocolata Nutella, 193 g')]
    );
    const res = extractor.extractProductFromDocument(doc, 'https://www.auchan.ro/p');
    assert.equal(res.barcode, '8000500390306');
    assert.equal(res.barcodeExtraction.status, 'valid');
    assert.equal(res.barcodeExtraction.source, 'embedded_state');
    assert.equal(res.barcodeExtraction.sourceField, 'ean');
  });

  it('13. rejects invalid GTIN check digits and variable-weight prefixes during extraction', () => {
    const doc = makeDoc(
      [
        el('script', { type: 'application/ld+json' }, JSON.stringify({
          '@context': 'https://schema.org/',
          '@type': 'Product',
          name: 'Bad GTIN Item',
          gtin13: '8000500390309',
          gtin12: '2400001000005'
        }))
      ],
      [el('h1', {}, 'Bad GTIN Item')]
    );
    const res = extractor.extractProductFromDocument(doc, 'https://shop.eu/p');
    assert.equal(res.barcode, null);
    assert.equal(res.barcodeExtraction.status, 'invalid_only');
    assert.ok(res.barcodeExtraction.rejectedCandidates.length >= 1);
    assert.equal(res.barcodeExtraction.rejectedCandidates[0].validationReason, 'invalid_check_digit');
  });

  it('14. ignores unrelated numeric values (prices, phone numbers, order IDs, SKUs, model numbers)', () => {
    const doc = makeDoc(
      [
        el('script', { type: 'application/ld+json' }, JSON.stringify({
          '@context': 'https://schema.org/',
          '@type': 'Product',
          name: 'Organic Pasta 500 g',
          sku: '8000500390306',
          mpn: '12345678',
          offers: { '@type': 'Offer', price: '16.99' }
        }))
      ],
      [
        el('h1', {}, 'Organic Pasta 500 g'),
        el('p', {}, 'Call support: +40 21 555 0199. Order ID: 987654321012. Price: 16.99 RON. Model: 8000500390306.')
      ]
    );
    const res = extractor.extractProductFromDocument(doc, 'https://shop.ro/pasta');
    assert.equal(res.barcode, null, 'SKU, MPN, phone, price, and unlabeled numbers must NOT be extracted as GTIN');
    assert.equal(res.barcodeExtraction.status, 'not_found');
  });

  it('15. handles multiple variant barcodes — selects matched/active variant and refuses arbitrary selection when ambiguous', () => {
    // Case A: Active variant matched by title / selection
    const disambiguatedDoc = makeDoc(
      [
        el(
          'template',
          { 'data-varname': '__STATE__' },
          JSON.stringify({
            item0: { name: 'Nutella Biscuits 193 g', ean: '8000500390306', selected: true },
            item1: { name: 'Nutella Biscuits 304 g', ean: '8000500310427', selected: false }
          })
        )
      ],
      [el('h1', {}, 'Nutella Biscuits 193 g')]
    );
    const matched = extractor.extractProductFromDocument(disambiguatedDoc, 'https://shop.ro/p');
    assert.equal(matched.barcode, '8000500390306');
    assert.equal(matched.barcodeExtraction.resolutionReason, 'selected_variant');
    assert.equal(matched.barcodeExtraction.candidates.length, 2);

    // Case B: Multiple unrelated / unselected barcodes with no clear winner -> must NOT guess arbitrarily!
    const ambiguousDoc = makeDoc(
      [
        el(
          'template',
          { 'data-varname': '__STATE__' },
          JSON.stringify({
            item0: { name: 'Mystery Pack A', ean: '8000500390306' },
            item1: { name: 'Mystery Pack B', ean: '8000500310427' }
          })
        )
      ],
      [el('h1', {}, 'Assorted Snack Bundle')]
    );
    const ambig = extractor.extractProductFromDocument(ambiguousDoc, 'https://shop.ro/bundle');
    assert.equal(ambig.barcode, null);
    assert.equal(ambig.barcodeExtraction.status, 'ambiguous_multiple_variants');
    assert.equal(ambig.barcodeExtraction.candidates.length, 2);
  });

  it('16. preserves barcode source, identifierType, and product association metadata', () => {
    const doc = makeDoc(
      [],
      [
        el('h1', {}, 'Nutella Biscuits 193 g'),
        el('div', { 'data-gtin': '8000500400807', 'data-product-name': 'Nutella Biscuits 193 g' })
      ]
    );
    const res = extractor.extractProductFromDocument(doc, 'https://shop.au/p');
    assert.equal(res.barcode, '8000500400807');
    assert.equal(res.barcodeExtraction.identifierType, 'GTIN-13');
    assert.equal(res.barcodeExtraction.source, 'dom_attribute');
    assert.equal(res.barcodeExtraction.sourceField, 'data-gtin');
    assert.equal(res.barcodeExtraction.productAssociation, 'Nutella Biscuits 193 g');
  });
});

describe('Barcode-Assisted Page Identification, Consistency Checks & Fallback Integration (Tests 17–24)', () => {
  const nutellaBiscuitsOffV3 = {
    status: 'success',
    code: '8000500390306',
    product: {
      code: '8000500390306',
      product_name: 'nutella biscuits',
      brands: 'Nutella',
      brands_tags: ['nutella'],
      quantity: '193.2g',
      categories_tags: ['en:snacks', 'en:biscuits-and-cakes', 'en:biscuits', 'en:chocolate-biscuits'],
      countries_tags: ['en:romania'],
      ingredients_text: 'Hazelnut spread with cocoa 40%, wheat flour, vegetable fats, sugar, milk powder.'
    }
  };

  const nutellaSpreadOffV3 = {
    status: 'success',
    code: '80177128',
    product: {
      code: '80177128',
      product_name: 'Nutella Hazelnut Spread With Cocoa',
      brands: 'Nutella, Ferrero',
      brands_tags: ['nutella', 'ferrero'],
      quantity: '400 g',
      categories_tags: ['en:spreads', 'en:sweet-spreads', 'en:hazelnut-spreads', 'en:chocolate-spreads'],
      countries_tags: ['en:france'],
      ingredients_text: 'Sugar, palm oil, hazelnuts 13%, skimmed milk powder, fat-reduced cocoa.'
    }
  };

  it('17. valid page barcode triggers Tier 2 exact OFF lookup', async () => {
    const requestedUrls = [];
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        requestedUrls.push(url);
        return mockResp(200, nutellaBiscuitsOffV3);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const res = await orchestrator.runStandardAnalysis(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306',
        url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
      },
      { allowTier3: false, market: 'EU' }
    );

    assert.equal(requestedUrls.length, 1);
    assert.ok(requestedUrls[0].includes('/api/v3/product/8000500390306'));
    assert.equal(res.tier2Result.found, true);
    assert.equal(res.tier2Result.status, 'found');
    assert.equal(res.barcodeVerification.status, 'exact_match');
    assert.equal(res.barcodeVerification.statusMessage, 'Exact barcode record found.');
    assert.equal(res.report.certainty.identityConfidence, 'exact_barcode_record');
  });

  it('18. successful consistent exact lookup avoids unnecessary Tier 3 discovery', async () => {
    let productCalls = 0;
    let searchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          productCalls++;
          return mockResp(200, nutellaBiscuitsOffV3);
        }
        searchCalls++;
        return mockResp(200, recordedSal);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const res = await orchestrator.runStandardAnalysis(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306',
        url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
      },
      { allowTier3: true, market: 'EU' }
    );

    assert.equal(productCalls, 1);
    assert.equal(searchCalls, 0, 'Consistent exact barcode match must NOT trigger unnecessary Tier 3 search');
    assert.equal(res.tier3Diagnostics, null);
    assert.equal(res.barcodeVerification.status, 'exact_match');
  });

  it('19. missing OFF barcode record triggers Tier 3 fallback using retailer product name', async () => {
    let productCalls = 0;
    let searchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          productCalls++;
          return mockResp(404, {});
        }
        searchCalls++;
        return mockResp(200, recordedSal);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const res = await orchestrator.runStandardAnalysis(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306',
        ingredients: '',
        url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
      },
      { allowTier3: true, market: 'EU' }
    );

    assert.equal(productCalls, 1);
    assert.ok(searchCalls >= 1, 'Missing OFF barcode record must fall back to Tier 3');
    assert.equal(res.barcodeVerification.status, 'not_found');
    assert.equal(
      res.barcodeVerification.statusMessage,
      'No usable exact barcode record found. Searching for similar products instead.'
    );
    assert.equal(res.report.certainty.ingredientsCertainty, 'unverified_estimate');
  });

  it('20. incomplete OFF barcode record (no ingredients on OFF or retailer) triggers Tier 3 fallback', async () => {
    let productCalls = 0;
    let searchCalls = 0;
    const incompleteV3 = {
      status: 'success',
      code: '8000500400807',
      product: {
        code: '8000500400807',
        product_name: 'nutella biscuits',
        brands: 'Nutella',
        quantity: '193 g',
        categories_tags: ['en:biscuits'],
        ingredients_text: ''
      }
    };

    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          productCalls++;
          return mockResp(200, incompleteV3);
        }
        searchCalls++;
        return mockResp(200, recordedSal);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const res = await orchestrator.runStandardAnalysis(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500400807',
        ingredients: ''
      },
      { allowTier3: true, market: 'EU' }
    );

    assert.equal(productCalls, 1);
    assert.ok(searchCalls >= 1, 'Incomplete OFF barcode record with no ingredients must fall back to Tier 3');
    assert.equal(res.tier2Result.status, 'incomplete_record');
    assert.equal(res.barcodeVerification.status, 'incomplete_record');
  });

  it('21. conflicting barcode record produces identity discrepancy warning and does not silently substitute the wrong product', async () => {
    let searchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          // Retailer lists Nutella Biscuits, but barcode resolves to Nutella Hazelnut Spread!
          return mockResp(200, nutellaSpreadOffV3);
        }
        searchCalls++;
        return mockResp(200, recordedSal);
      }
    });

    // Direct helper verification
    const consistency = evaluateBarcodeIdentityConsistency(
      { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella' },
      nutellaSpreadOffV3.product
    );
    assert.equal(consistency.consistent, false);
    assert.equal(consistency.status, 'conflict');
    assert.equal(
      consistency.summary,
      'Product identity discrepancy: the barcode record does not appear consistent with the retailer listing.'
    );

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const res = await orchestrator.runStandardAnalysis(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '80177128',
        ingredients: ''
      },
      { allowTier3: true, market: 'EU' }
    );

    assert.equal(res.tier2Result.status, 'identity_conflict');
    assert.equal(res.tier2Result.found, false, 'Conflicting barcode record must NOT be silently adopted as primary Tier 2 match');
    assert.equal(res.barcodeVerification.status, 'identity_conflict');
    assert.equal(
      res.barcodeVerification.statusMessage,
      'Product identity discrepancy: the barcode record does not appear consistent with the retailer listing.'
    );
    assert.ok(res.report.notices.disclosure.some((n) => n.includes('Product identity discrepancy')));
    assert.ok(searchCalls >= 1, 'Should fall back to Tier 3 product-name search instead of substituting conflicting spread');
  });

  it('22. barcode is never treated as a normal Tier 3 lexical query or fuzzy scoring token', async () => {
    let fetchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => {
        fetchCalls++;
        return mockResp(200, recordedSal);
      }
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient });

    // Entering a barcode directly into Tier 3 discovery must be blocked with 0 network requests
    const blocked = await orchestrator.runExtendedTier3Discovery({ title: '8000500390306' }, { market: 'EU' });
    assert.equal(fetchCalls, 0, 'Barcode passed to Tier 3 must make zero OFF requests');
    assert.equal(blocked.discoveryStatus, 'unavailable');
    assert.equal(blocked.validationError?.code, 'looks_like_barcode');

    // Even if a retailer title embeds a raw barcode string, tokens and queries must strip the barcode digits
    const entity = normalizeProductEntity({ title: 'Biscuiti cu ciocolata Nutella 8000500390306 193 g', brand: 'Nutella' });
    assert.ok(!entity.tokens.includes('8000500390306'));
    const queries = buildSearchQueries(entity);
    assert.ok(queries.every((q) => !String(q.query || '').includes('8000500390306')));
  });

  it('23. cached exact barcode result is reused cleanly and cached separately from fuzzy searches', async () => {
    let productCalls = 0;
    let searchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          productCalls++;
          return mockResp(200, nutellaBiscuitsOffV3);
        }
        searchCalls++;
        return mockResp(200, recordedSal);
      }
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      barcode: '8000500390306'
    };

    const run1 = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });
    assert.equal(productCalls, 1);
    assert.equal(run1.tier2Result.cached, false);

    // Repeated exact lookup reuses persistent v3 barcode cache (0 extra HTTP calls)
    const run2 = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });
    assert.equal(productCalls, 1);
    assert.equal(run2.tier2Result.cached, true);
    assert.equal(searchCalls, 0);

    // Explicit Tier 3 search uses its own separate search cache namespace
    await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU', maxQueries: 2 });
    assert.equal(searchCalls, 2);
    assert.equal(productCalls, 1);
  });

  it('24. barcode lookup respects product rate limits without preventing Tier 3 product-name fallback', async () => {
    let now = 1_700_000_000_000;
    let productCalls = 0;
    let searchCalls = 0;

    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      nowFn: () => now,
      productReadLimitPerMin: 1,
      searchLimitPerMin: 5,
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          productCalls++;
          return mockResp(429, {}, { 'Retry-After': '30' });
        }
        searchCalls++;
        return mockResp(200, recordedSal);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const res = await orchestrator.runStandardAnalysis(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306',
        ingredients: ''
      },
      { allowTier3: true, market: 'EU', maxQueries: 2 }
    );

    // Product bucket hit HTTP 429, yet Tier 3 search fallback STILL executed on the separate search bucket!
    assert.equal(productCalls, 1);
    assert.equal(res.tier2Result.status, 'rate_limited');
    assert.equal(searchCalls, 2, 'Failed/rate-limited Tier 2 barcode lookup must not block Tier 3 product-name fallback');
    assert.equal(res.report.certainty.ingredientsCertainty, 'unverified_estimate');

    // Second product read within 30s cooldown is blocked by product circuit breaker (0 extra product fetches)
    const blockedProduct = await offClient.getProductByBarcode('8000500400807');
    assert.equal(productCalls, 1);
    assert.equal(blockedProduct.status, 'rate_limited');
    assert.equal(blockedProduct.errorCode, 'CIRCUIT_BREAKER_OPEN');
  });
});
