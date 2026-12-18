import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createOffClient, hashFieldsSignature } from '../src/infrastructure/openfoodfacts/off-client.js';
import { createDiscoveryOrchestrator } from '../src/features/discovery/services/discovery-orchestrator.js';
import { analyzeProvenance } from '../src/features/provenance/services/provenance-engine.js';
import { renderReportInto } from '../src/shared/components/report-view.js';

const salNutellaFixture = JSON.parse(
  fs.readFileSync(new URL('./fixtures/off/search-a-licious-nutella-biscuits.json', import.meta.url), 'utf8')
);

function makeMemoryStore() {
  const map = new Map();
  return {
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async set(k, v) { map.set(k, structuredClone(v)); }
  };
}

function mockResp(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() { return body; }
  };
}

function makeMiniUiDom() {
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.style = {};
      this.disabled = false;
      this.type = '';
      this.href = '';
      this.target = '';
      this.rel = '';
      this.title = '';
      this.childNodes = [];
      this._classes = new Set();
      this._listeners = {};
      this.classList = {
        add: (...c) => c.forEach((x) => this._classes.add(x)),
        remove: (...c) => c.forEach((x) => this._classes.delete(x)),
        contains: (x) => this._classes.has(x)
      };
    }
    set innerHTML(v) { if (v === '') this.childNodes = []; }
    appendChild(ch) { this.childNodes.push(ch); return ch; }
    append(...chs) { for (const ch of chs) this.childNodes.push(ch); }
    addEventListener(ev, fn) { this._listeners[ev] = fn; }
    collectText() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const ch of this.childNodes) {
        if (ch && typeof ch.collectText === 'function') parts.push(ch.collectText());
      }
      return parts.join('\n');
    }
  }
  return {
    El,
    document: { createElement: (tag) => new El(tag) }
  };
}

describe('Tier 2 Exact Barcode Ingredient Extraction, Enrichment & Cache Tests (1–10)', () => {
  it('1. V3 response with structured ingredients uses off_structured and emits structured_ingredients_used', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, {
        status: 'success',
        code: '8000500390306',
        product: {
          code: '8000500390306',
          product_name: 'Nutella Biscuits',
          brands: 'Nutella',
          ingredients: [
            { id: 'en:sugar', text: 'sugar', percent_estimate: 30 },
            { id: 'en:wheat-flour', text: 'wheat flour', percent_estimate: 32.5 }
          ],
          ingredients_text: 'Sugar, wheat flour'
        }
      })
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');
    assert.equal(t2.status, 'found');
    assert.equal(t2.sameBarcodeEnrichment.attempted, false);

    const report = analyzeProvenance({ barcode: t2.barcodeQueried }, t2.product, {
      market: 'EU',
      tier2Meta: { endpoint: t2.endpoint, cached: t2.cached, sameBarcodeEnrichment: t2.sameBarcodeEnrichment }
    });

    assert.equal(report.certainty.identityConfidence, 'exact_barcode_record');
    assert.equal(report.certainty.ingredientsReliability, 'crowdsourced_barcode');
    assert.equal(report.certainty.parseSource, 'off_structured');
    assert.equal(report.tier2Diagnostics.structuredIngredientsPresent, true);
    assert.equal(report.tier2Diagnostics.selectedIngredientSource, 'off_structured');
    assert.equal(report.tier2Diagnostics.declarationStatus, 'ingredient_declaration_available');
    assert.equal(report.tier2Diagnostics.outcome, 'structured_ingredients_used');
    assert.equal(report.ingredientProfile.tree.length, 2);
  });

  it('2. V3 response with only raw ingredient text uses off_raw_text and emits raw_text_fallback_used', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, {
        status: 'success',
        code: '8000500390306',
        product: {
          code: '8000500390306',
          product_name: 'Nutella Biscuits',
          brands: 'Nutella',
          ingredients: [],
          ingredients_text: 'Pâte à tartiner aux noisettes et au cacao (Nutella) (40%), farine de blé, sucre.'
        }
      })
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');
    const report = analyzeProvenance({ barcode: t2.barcodeQueried }, t2.product, {
      market: 'EU',
      tier2Meta: { endpoint: t2.endpoint, cached: t2.cached, sameBarcodeEnrichment: t2.sameBarcodeEnrichment }
    });

    assert.equal(report.certainty.parseSource, 'off_raw_text');
    assert.equal(report.tier2Diagnostics.structuredIngredientsPresent, false);
    assert.equal(report.tier2Diagnostics.rawIngredientTextPresent, true);
    assert.equal(report.tier2Diagnostics.selectedIngredientSource, 'off_raw_text');
    assert.equal(report.tier2Diagnostics.outcome, 'raw_text_fallback_used');
    assert.equal(report.ingredientProfile.tree.length, 3);
  });

  it('3. V3 response with English ingredient text only falls back to ingredients_text_en', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, {
        status: 'success',
        code: '8000500390306',
        product: {
          code: '8000500390306',
          product_name: 'Nutella Biscuits',
          brands: 'Nutella',
          ingredients_text: '',
          ingredients_text_en: 'Wheat flour, palm oil, sugar.'
        }
      })
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');
    const report = analyzeProvenance({ barcode: t2.barcodeQueried }, t2.product, {
      market: 'EU',
      tier2Meta: { endpoint: t2.endpoint, cached: t2.cached, sameBarcodeEnrichment: t2.sameBarcodeEnrichment }
    });

    assert.equal(report.certainty.parseSource, 'off_raw_text');
    assert.equal(report.tier2Diagnostics.selectedIngredientSource, 'off_raw_text_en');
    assert.equal(report.tier2Diagnostics.outcome, 'raw_text_fallback_used');
    assert.equal(report.ingredientProfile.tree.length, 3);
  });

  it('4. V3 response with no ingredients triggers same-barcode Search-a-licious enrichment and parses Nutella Biscuits 8000500390306', async () => {
    const requestedUrls = [];
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        requestedUrls.push(url);
        if (url.includes('/api/v3/product/8000500390306')) {
          return mockResp(200, {
            status: 'success',
            code: '8000500390306',
            product: {
              code: '8000500390306',
              product_name: 'Nutella Biscuits',
              brands: 'Nutella',
              categories_tags: ['en:biscuits', 'en:chocolate-biscuits'],
              quantity: '193 g',
              ingredients: [],
              ingredients_text: '',
              ingredients_text_en: ''
            }
          });
        }
        return mockResp(200, salNutellaFixture);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');

    assert.equal(t2.status, 'found');
    assert.equal(t2.sameBarcodeEnrichment.attempted, true);
    assert.equal(t2.sameBarcodeEnrichment.used, true);
    assert.equal(t2.sameBarcodeEnrichment.matchedSameBarcode, true);
    assert.equal(t2.sameBarcodeEnrichment.matchedBarcode, '8000500390306');
    assert.ok(requestedUrls.some((u) => u.includes('search.openfoodfacts.org/search')));

    const report = analyzeProvenance({ barcode: t2.barcodeQueried }, t2.product, {
      market: 'EU',
      tier2Meta: { endpoint: t2.endpoint, cached: t2.cached, sameBarcodeEnrichment: t2.sameBarcodeEnrichment }
    });

    assert.equal(report.certainty.identityConfidence, 'exact_barcode_record');
    assert.equal(report.certainty.ingredientsReliability, 'crowdsourced_barcode');
    assert.equal(report.tier2Diagnostics.outcome, 'same_barcode_enrichment_used');
    assert.equal(report.tier2Diagnostics.declarationStatus, 'ingredient_declaration_available');
    assert.equal(report.ingredientProfile.tree.length, 3);
    assert.ok(report.ingredientProfile.rawIngredientsText.includes('farine de blé'));
  });

  it('5. enrichment returning a different barcode is strictly rejected', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          return mockResp(200, {
            status: 'success',
            code: '8000500390306',
            product: {
              code: '8000500390306',
              product_name: 'Nutella Biscuits',
              brands: 'Nutella',
              ingredients_text: ''
            }
          });
        }
        return mockResp(200, {
          count: 1,
          hits: [{
            code: '8000500310427', // DIFFERENT barcode!
            product_name: 'Nutella Biscuits',
            brands: ['xx:nutella'],
            ingredients_text: 'Sugar, palm oil, wheat flour.'
          }]
        });
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');
    assert.equal(t2.sameBarcodeEnrichment.attempted, true);
    assert.equal(t2.sameBarcodeEnrichment.used, false);
    assert.equal(t2.sameBarcodeEnrichment.matchedSameBarcode, false);
    assert.equal(t2.sameBarcodeEnrichment.rejectedReason, 'different_barcode_returned');
    assert.equal(t2.product.ingredients_text, '');
  });

  it('6. enrichment returning conflicting product metadata is rejected', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          return mockResp(200, {
            status: 'success',
            code: '8000500390306',
            product: {
              code: '8000500390306',
              product_name: 'Nutella Biscuits',
              brands: 'Nutella',
              categories_tags: ['en:biscuits'],
              ingredients_text: ''
            }
          });
        }
        return mockResp(200, {
          count: 1,
          hits: [{
            code: '8000500390306',
            product_name: 'Nutella Hazelnut Spread With Cocoa',
            brands: ['xx:nutella'],
            categories: ['en:spreads', 'en:hazelnut-spreads'],
            ingredients_text: 'Sugar, palm oil, hazelnuts 13%, cocoa.'
          }]
        });
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');
    assert.equal(t2.sameBarcodeEnrichment.attempted, true);
    assert.equal(t2.sameBarcodeEnrichment.used, false);
    assert.equal(t2.sameBarcodeEnrichment.matchedSameBarcode, true);
    assert.equal(t2.sameBarcodeEnrichment.identityConsistent, false);
    assert.equal(t2.sameBarcodeEnrichment.rejectedReason, 'conflicting_product_metadata');
    assert.equal(t2.product.ingredients_text, '');
  });

  it('7. both v3 and enrichment missing ingredients produces ingredient_declaration_unavailable and clear UI message', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          return mockResp(200, {
            status: 'success',
            code: '8000500400807',
            product: {
              code: '8000500400807',
              product_name: 'Nutella Biscuits',
              brands: 'Nutella',
              ingredients_text: ''
            }
          });
        }
        return mockResp(200, salNutellaFixture); // 8000500400807 in fixture also has empty ingredients_text
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500400807');
    const report = analyzeProvenance({ barcode: t2.barcodeQueried }, t2.product, {
      market: 'EU',
      tier2Meta: { endpoint: t2.endpoint, cached: t2.cached, sameBarcodeEnrichment: t2.sameBarcodeEnrichment }
    });

    assert.equal(report.certainty.identityConfidence, 'exact_barcode_record');
    assert.equal(report.certainty.ingredientsReliability, 'unavailable');
    assert.equal(report.tier2Diagnostics.declarationStatus, 'ingredient_declaration_unavailable');
    assert.equal(report.tier2Diagnostics.outcome, 'ingredient_declaration_unavailable');

    const prevDoc = globalThis.document;
    const dom = makeMiniUiDom();
    globalThis.document = dom.document;
    try {
      const container = new dom.El('div');
      renderReportInto(container, report);
      const text = container.collectText();
      assert.ok(text.includes('Ingredient declaration unavailable in Open Food Facts.'));
      assert.ok(!text.includes('No ingredients parsed'));
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('8. structured tree with unmapped ingredients still displays ingredients as unclassified, not unavailable', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, {
        status: 'success',
        code: '8000500390306',
        product: {
          code: '8000500390306',
          product_name: 'Artisanal Biscuit',
          brands: 'TestBrand',
          ingredients: [
            { id: 'en:exotic-ancient-grain-xyz', text: 'Exotic ancient grain xyz', percent: 70 },
            { id: 'en:rare-botanical-extract-abc', text: 'Rare botanical extract abc', percent: 30 }
          ]
        }
      })
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');
    const report = analyzeProvenance({ barcode: t2.barcodeQueried }, t2.product, {
      market: 'EU',
      tier2Meta: { endpoint: t2.endpoint, cached: t2.cached, sameBarcodeEnrichment: t2.sameBarcodeEnrichment }
    });

    assert.equal(report.certainty.ingredientsReliability, 'crowdsourced_barcode');
    assert.equal(report.tier2Diagnostics.outcome, 'structured_ingredients_used');
    assert.equal(report.tier2Diagnostics.declarationStatus, 'ingredient_declaration_available');
    assert.equal(report.tier2Diagnostics.classifiedCount, 0);
    assert.equal(report.tier2Diagnostics.unclassifiedCount, 2);
    assert.equal(report.ingredientProfile.tree.length, 2);
    assert.equal(report.grade, null); // below classified coverage threshold, NOT unavailable
  });

  it('9. cache invalidation occurs when required OFF product fields change', async () => {
    const localStore = makeMemoryStore();
    const sessionStore = makeMemoryStore();
    let fetchCount = 0;

    const clientA = createOffClient({
      localStore,
      sessionStore,
      productFields: 'code,product_name,brands',
      fetchImpl: async () => {
        fetchCount++;
        return mockResp(200, {
          status: 'success',
          code: '8000500390306',
          product: { code: '8000500390306', product_name: 'Nutella Biscuits', brands: 'Nutella' }
        });
      }
    });

    const r1 = await clientA.getProductByBarcode('8000500390306');
    assert.equal(r1.cached, false);
    assert.equal(fetchCount, 1);

    // Same fields -> cache hit
    const r2 = await clientA.getProductByBarcode('8000500390306');
    assert.equal(r2.cached, true);
    assert.equal(fetchCount, 1);

    // Different fields (even with identical character length if contrived!) -> cache miss & fresh fetch
    assert.notEqual(
      hashFieldsSignature('code,product_name,brands'),
      hashFieldsSignature('code,ingredients_,texts')
    );
    const clientB = createOffClient({
      localStore,
      sessionStore,
      productFields: 'code,product_name,brands,ingredients,ingredients_text',
      fetchImpl: async () => {
        fetchCount++;
        return mockResp(200, {
          status: 'success',
          code: '8000500390306',
          product: {
            code: '8000500390306',
            product_name: 'Nutella Biscuits',
            brands: 'Nutella',
            ingredients_text: 'Sugar, wheat flour'
          }
        });
      }
    });

    const r3 = await clientB.getProductByBarcode('8000500390306');
    assert.equal(r3.cached, false);
    assert.equal(fetchCount, 2);
    assert.equal(r3.product.ingredients_text, 'Sugar, wheat flour');
  });

  it('10. Tier 2 never substitutes a similar product ingredient declaration when exact barcode has no ingredients', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          return mockResp(200, {
            status: 'success',
            code: '8000500390306',
            product: {
              code: '8000500390306',
              product_name: 'Nutella Biscuits',
              brands: 'Nutella',
              ingredients_text: ''
            }
          });
        }
        // Broad similar-product hit with a DIFFERENT barcode must NEVER be borrowed in Tier 2
        return mockResp(200, {
          count: 1,
          hits: [{
            code: '80177128',
            product_name: 'Nutella Hazelnut Spread With Cocoa',
            brands: ['xx:nutella'],
            ingredients_text: 'Sugar, palm oil, hazelnuts 13%, skimmed milk powder, cocoa.'
          }]
        });
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const t2 = await orchestrator.lookupTier2Barcode('8000500390306');
    const report = analyzeProvenance({ barcode: t2.barcodeQueried }, t2.product, {
      market: 'EU',
      tier2Meta: { endpoint: t2.endpoint, cached: t2.cached, sameBarcodeEnrichment: t2.sameBarcodeEnrichment }
    });

    assert.equal(t2.sameBarcodeEnrichment.used, false);
    assert.equal(report.certainty.ingredientsReliability, 'unavailable');
    assert.equal(report.ingredientProfile.tree.length, 0);
    assert.equal(report.tier2Diagnostics.outcome, 'ingredient_declaration_unavailable');
  });
});
