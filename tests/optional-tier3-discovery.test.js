import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createOffClient } from '../src/infrastructure/openfoodfacts/off-client.js';
import { createDiscoveryOrchestrator } from '../src/features/discovery/services/discovery-orchestrator.js';
import { renderReportInto } from '../src/shared/components/report-view.js';
import { renderExtendedDiscoveryInto } from '../src/shared/components/extended-discovery.js';

const v3Nested = JSON.parse(fs.readFileSync(new URL('./fixtures/off/v3-product-nested.json', import.meta.url), 'utf8'));
const legacySearch = JSON.parse(fs.readFileSync(new URL('./fixtures/off/legacy-search-keyword.json', import.meta.url), 'utf8'));

function makeMemoryStore() {
  const map = new Map();
  return {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, structuredClone(v)); }
  };
}

function mockResp(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; }
  };
}

function makeUiDomShim() {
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
    set innerHTML(val) {
      if (val === '') this.childNodes = [];
    }
    appendChild(ch) {
      this.childNodes.push(ch);
      return ch;
    }
    append(...chs) {
      for (const ch of chs) this.childNodes.push(ch);
    }
    addEventListener(ev, fn) {
      this._listeners[ev] = fn;
    }
    get allText() {
      return [this.textContent, ...this.childNodes.map((c) => c.allText || '')].filter(Boolean).join(' ');
    }
  }
  return {
    createElement: (tag) => new El(tag),
    makeRoot: () => new El('section')
  };
}

describe('Optional Tier 3 Extended Discovery (Tests A through I)', () => {
  it('Test A: Successful Tier 1 + Tier 2 runs fingerprint cross-check and does NOT auto-trigger Tier 3', async () => {
    let searchCalls = 0;
    let productCalls = 0;

    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) {
          productCalls++;
          return mockResp(200, v3Nested);
        }
        searchCalls++;
        return mockResp(200, legacySearch);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Oatly Oat Drink Barista Edition 1L',
      brand: 'Oatly',
      barcode: '7394376616501',
      url: 'https://shop.de/oatly',
      ingredients: 'Water, oats 10%, rapeseed oil, dipotassium phosphate, calcium carbonate, salt.'
    };

    const standard = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });

    assert.equal(productCalls, 1);
    assert.equal(searchCalls, 0, 'Tier 3 must NOT execute automatically when Tier 1 + Tier 2 succeed');
    assert.equal(standard.tier1Result.hasIngredients, true);
    assert.equal(standard.tier2Result.found, true);
    assert.equal(standard.ingredientFingerprint.status, 'available');
    assert.equal(standard.report.certainty.identityConfidence, 'exact_barcode_record');
    assert.equal(standard.report.certainty.ingredientsReliability, 'retailer_declared');
    assert.equal(standard.report.grade, 'A');
  });

  it('Test B: Successful Tier 1 + Tier 2 + user-initiated optional Tier 3 executes full 9-component matcher without altering standard analysis', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) return mockResp(200, v3Nested);
        return mockResp(200, legacySearch);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Oatly Oat Drink Barista Edition 1L',
      brand: 'Oatly',
      barcode: '7394376616501',
      url: 'https://shop.de/oatly',
      ingredients: 'Water, oats 10%, rapeseed oil, dipotassium phosphate, calcium carbonate, salt.'
    };

    const standard = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });
    const standardSnapshot = structuredClone(standard);

    const discovery = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU' });

    // Standard analysis remains 100% untouched
    assert.deepEqual(standard, standardSnapshot);

    // Full 9-component fuzzy matcher + exact barcode identity layer executed
    assert.equal(discovery.status, 'completed');
    assert.equal(discovery.weightsVersion, 'v0.3-experimental');
    assert.equal(discovery.acceptedCandidates.length, 1);
    assert.equal(discovery.rejectedCandidates.length, 1);

    const top = discovery.acceptedCandidates[0];
    assert.equal(top.barcode, '7394376616501');
    assert.equal(top.identityDecision, 'exact_barcode_match');
    assert.equal(top.classification, 'Exact Barcode Match');
    assert.equal(top.fuzzyClassification, 'Strong Candidate');
    assert.equal(top.ingredientsCertainty, 'unverified_estimate');
    // Verify all 9 components (including packagingSimilarity) are present on candidate scoring output
    assert.deepEqual(Object.keys(top.componentScores).sort(), [
      'baseIngredientSimilarity',
      'brandSimilarity',
      'categorySimilarity',
      'charBigram',
      'packagingSimilarity',
      'productTypeSimilarity',
      'tokenSimilarity',
      'variantSimilarity',
      'weightedJaccard'
    ]);
  });

  it('Test C: Tier 1 successful, Tier 2 unavailable -> standard uses retailer data; user can initiate Tier 3 manually', async () => {
    let searchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) return mockResp(404, {});
        searchCalls++;
        return mockResp(200, legacySearch);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Oatly Oat Drink Barista Edition 1L',
      brand: 'Oatly',
      barcode: '7394376616501',
      ingredients: 'Water, oats 10%, rapeseed oil, salt.'
    };

    const standard = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });
    assert.equal(standard.tier2Result.found, false);
    assert.equal(standard.report.certainty.ingredientsReliability, 'retailer_declared');
    assert.equal(searchCalls, 0);

    const discovery = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU' });
    assert.ok(searchCalls >= 1);
    assert.equal(discovery.acceptedCandidates.length, 1);
  });

  it('Test D: Tier 1 unavailable, Tier 2 successful -> exact barcode analysis available, optional Tier 3 accessible', async () => {
    let searchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        if (url.includes('/api/v3/product/')) return mockResp(200, v3Nested);
        searchCalls++;
        return mockResp(200, legacySearch);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Oatly Oat Drink Barista Edition 1L',
      brand: 'Oatly',
      barcode: '7394376616501',
      ingredients: ''
    };

    const standard = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });
    assert.equal(standard.report.certainty.ingredientsReliability, 'crowdsourced_barcode');
    assert.equal(searchCalls, 0);

    const discovery = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU' });
    assert.ok(searchCalls >= 1);
    assert.equal(discovery.acceptedCandidates.length, 1);
    // Retailer ingredients missing -> diagnostic fingerprint MUST report unavailable (not 0%)
    assert.equal(discovery.acceptedCandidates[0].tier1VsCandidateFingerprint.status, 'unavailable');
  });

  it('Test E: Both Tier 1 and Tier 2 unavailable -> existing fallback works and optional Tier 3 works', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, legacySearch)
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Oatly Oat Drink Barista Edition 1L',
      brand: 'Oatly',
      barcode: null,
      ingredients: ''
    };

    const fallbackStandard = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });
    assert.equal(fallbackStandard.report.certainty.ingredientsReliability, 'estimated_similar_product');
    assert.equal(fallbackStandard.report.summaryBadge, 'Est.');
    assert.equal(fallbackStandard.report.certainty.reportConfidence, 'Low (Estimated)');

    const discovery = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU' });
    assert.equal(discovery.acceptedCandidates.length, 1);
  });

  it('Test F: Tier 3 candidate with different ingredients keeps identity score independent of ingredient overlap', async () => {
    const candMatchingIng = {
      code: '7394376616501',
      product_name: 'Oat Drink Barista Edition',
      brands: 'Oatly',
      quantity: '1 L',
      categories_tags: ['en:oat-milks'],
      countries_tags: ['en:germany'],
      ingredients_text: 'Water, oats 10%, rapeseed oil, dipotassium phosphate, salt.'
    };
    const candDifferentIng = {
      ...candMatchingIng,
      ingredients_text: 'Water, oats 10%, sunflower oil, dicalcium phosphate, sugar, salt.'
    };

    const pageInfo = {
      title: 'Oatly Oat Drink Barista Edition 1L',
      brand: 'Oatly',
      url: 'https://shop.de/oatly',
      ingredients: 'Water, oats 10%, rapeseed oil, dipotassium phosphate, salt.'
    };

    const makeRun = async (cand) => {
      const offClient = createOffClient({
        localStore: makeMemoryStore(),
        sessionStore: makeMemoryStore(),
        fetchImpl: async () => mockResp(200, { products: [cand] })
      });
      return createDiscoveryOrchestrator({ offClient }).runExtendedTier3Discovery(pageInfo, { market: 'EU' });
    };

    const rSame = await makeRun(candMatchingIng);
    const rDiff = await makeRun(candDifferentIng);

    // Product identity similarity MUST be identical regardless of ingredient differences!
    assert.equal(rSame.acceptedCandidates[0].score, rDiff.acceptedCandidates[0].score);
    assert.equal(rSame.acceptedCandidates[0].classification, rDiff.acceptedCandidates[0].classification);

    // Diagnostic fingerprint separately reflects the ingredient divergence
    assert.equal(rSame.acceptedCandidates[0].tier1VsCandidateFingerprint.ingredientJaccard, 1);
    assert.ok(rDiff.acceptedCandidates[0].tier1VsCandidateFingerprint.ingredientJaccard < 0.6);
    assert.equal(rDiff.acceptedCandidates[0].ingredientsCertainty, 'unverified_estimate');
  });

  it('Test G: Rejected Tier 3 candidates strictly withhold ingredient profiles', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, {
        products: [
          {
            code: '5411188119098',
            product_name: 'Barista Almond Drink',
            brands: 'Alpro',
            quantity: '1 L',
            categories_tags: ['en:almond-milks'],
            ingredients_text: 'Water, almond 2.5%, sugar, sea salt.'
          }
        ]
      })
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const discovery = await orchestrator.runExtendedTier3Discovery(
      { title: 'Oatly Oat Drink Barista Edition 1L', brand: 'Oatly' },
      { market: 'EU' }
    );

    assert.equal(discovery.acceptedCandidates.length, 0);
    assert.equal(discovery.rejectedCandidates.length, 1);
    assert.equal(discovery.rejectedCandidates[0].estimatedIngredients, null);
    assert.equal(discovery.rejectedCandidates[0].tier1VsCandidateFingerprint, null);
    assert.ok(discovery.rejectedCandidates[0].hardContradictions.length > 0);
  });

  it('Test H: Reuses cached Tier 3 results on repeated clicks, respects rate limiter, and runs zero passive Tier 3 calls', async () => {
    let fetchCalls = 0;
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      searchLimitPerMin: 5,
      fetchImpl: async () => {
        fetchCalls++;
        return mockResp(200, legacySearch);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = { title: 'Oatly Oat Drink Barista Edition 1L', brand: 'Oatly' };

    // Passive analysis must NEVER fire Tier 3
    await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: false, market: 'EU' });
    assert.equal(fetchCalls, 0);

    // First manual Tier 3 click runs all planned queries within maxQueries budget (no premature stop)
    const first = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU', maxQueries: 3 });
    assert.ok(fetchCalls >= 2 && fetchCalls <= 3, `Expected full planned query budget (2-3), got ${fetchCalls}`);
    assert.equal(first.fromCache, false);
    const callsAfterFirst = fetchCalls;

    // Repeated manual Tier 3 click reuses cached discovery result with zero extra fetches
    const second = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU', maxQueries: 3 });
    assert.equal(fetchCalls, callsAfterFirst);
    assert.equal(second.fromCache, true);
  });

  it('Test I: UI state preservation — rendering Extended Discovery loading/error/results does not reset standard analysis', async () => {
    const dom = makeUiDomShim();
    const prevDoc = globalThis.document;
    globalThis.document = dom;

    try {
      const offClient = createOffClient({
        localStore: makeMemoryStore(),
        sessionStore: makeMemoryStore(),
        fetchImpl: async (url) => (url.includes('/api/v3/product/') ? mockResp(200, v3Nested) : mockResp(200, legacySearch))
      });
      const orchestrator = createDiscoveryOrchestrator({ offClient });
      const pageInfo = {
        title: 'Oatly Oat Drink Barista Edition 1L',
        brand: 'Oatly',
        barcode: '7394376616501',
        url: 'https://shop.de/oatly',
        ingredients: 'Water, oats 10%, rapeseed oil, dipotassium phosphate, calcium carbonate, salt.'
      };

      const standard = await orchestrator.runStandardAnalysis(pageInfo, { allowTier3: true, market: 'EU' });
      const reportContainer = dom.makeRoot();
      const extendedContainer = dom.makeRoot();

      renderReportInto(reportContainer, standard.report);
      const standardTextBefore = reportContainer.allText;

      // 1. Loading state in Extended Discovery
      renderExtendedDiscoveryInto(extendedContainer, { canExplore: true, loading: true, error: null, discovery: null });
      assert.ok(extendedContainer.allText.includes('Searching Open Food Facts (Tier 3)'));
      assert.equal(reportContainer.allText, standardTextBefore, 'Standard analysis DOM must remain unchanged while Tier 3 loads');

      // 2. Error state in Extended Discovery
      renderExtendedDiscoveryInto(extendedContainer, { canExplore: true, loading: false, error: 'Temporary error', discovery: null });
      assert.ok(extendedContainer.allText.includes('Temporary error'));
      assert.equal(reportContainer.allText, standardTextBefore);

      // 3. Completed Tier 3 discovery results
      const discovery = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU' });
      renderExtendedDiscoveryInto(extendedContainer, { canExplore: true, loading: false, error: null, discovery });
      assert.ok(extendedContainer.allText.includes('Find Similar Products in Open Food Facts'));
      assert.ok(extendedContainer.allText.includes('Exact Barcode Match'));
      assert.ok(extendedContainer.allText.includes('Unverified estimate from a similar Open Food Facts product'));
      assert.ok(extendedContainer.allText.includes('Rejected Candidates (1 — ingredients withheld)'));
      assert.equal(reportContainer.allText, standardTextBefore, 'Standard analysis DOM must remain completely intact after Tier 3 completes');
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
