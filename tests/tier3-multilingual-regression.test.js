import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildSearchQueries,
  deduplicateCandidates,
  evaluateProductTypeCompatibility,
  normalizeProductEntity,
  rankTier3Candidates
} from '../src/features/discovery/services/fuzzy-matcher.js';
import { createOffClient, normalizeOffSearchHit } from '../src/infrastructure/openfoodfacts/off-client.js';
import { createDiscoveryOrchestrator } from '../src/features/discovery/services/discovery-orchestrator.js';
import { renderExtendedDiscoveryInto } from '../src/shared/components/extended-discovery.js';

const nutellaFixtures = JSON.parse(
  fs.readFileSync(new URL('./fixtures/off/nutella-discovery-fixtures.json', import.meta.url), 'utf8')
);
const recordedSalResponse = JSON.parse(
  fs.readFileSync(new URL('./fixtures/off/search-a-licious-nutella-biscuits.json', import.meta.url), 'utf8')
);

const {
  nutellaBiscuits193g,
  nutellaBiscuits166g,
  nutellaBiscuits304g,
  nutellaBReadyWafer,
  nutellaSpreadCocoa,
  nutellaSpreadParentOnly,
  otherBrandChocolateBiscuits
} = nutellaFixtures.products;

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

/**
 * Deterministic simulated OFF search endpoint backed by the fixture catalog.
 * Matches OFF's real full-text behavior: returns records whose title/brands/categories
 * match the search query tokens (so bad mixed-language queries return 0 results).
 */
function createMockOffSearchFetch(catalog, overrides = null) {
  const recordedUrls = [];
  const fetchImpl = async (url) => {
    recordedUrls.push(url);
    const parsed = new URL(url);
    const terms = (parsed.searchParams.get('q') || parsed.searchParams.get('search_terms') || '').toLowerCase().trim();

    if (overrides && typeof overrides[terms] !== 'undefined') {
      return mockResp(200, { hits: overrides[terms], products: overrides[terms] });
    }

    // Handle Search-a-licious structured Lucene query: brands:"xx:<brand>" categories:"en:<cat>"
    const structuredMatch = terms.match(/brands:"xx:([^"]+)"\s+categories:"en:([^"]+)"/i);
    if (structuredMatch) {
      const [, brandSlug, catSlug] = structuredMatch;
      const matched = catalog.filter((prod) => {
        const bText = [prod.brands, ...(prod.brands_tags || [])].filter(Boolean).join(' ').toLowerCase();
        const cText = [...(prod.categories_tags || []), ...(prod.categories || [])].join(' ').toLowerCase();
        return bText.includes(brandSlug.replace(/-/g, ' ')) && cText.includes(catSlug);
      });
      return mockResp(200, { hits: matched, products: matched });
    }

    const queryTokens = terms.split(/\s+/).filter(Boolean);
    const matched = catalog.filter((prod) => {
      const haystack = [
        prod.product_name,
        prod.product_name_en,
        prod.brands,
        prod.quantity,
        ...(prod.categories_tags || []),
        ...(prod.categories || [])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return queryTokens.length > 0 && queryTokens.every((t) => haystack.includes(t));
    });

    return mockResp(200, { hits: matched, products: matched });
  };

  return { fetchImpl, recordedUrls };
}

describe('Multilingual Phrase-First Normalization & Canonical Representation', () => {
  it('extracts structured canonical representation for Romanian Auchan Nutella biscuits while retaining original title & tokens', () => {
    const ent = normalizeProductEntity({
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    });

    assert.equal(ent.originalTitle, 'Biscuiti cu ciocolata Nutella, 193 g');
    assert.equal(ent.language, 'ro');
    assert.equal(ent.brand.value, 'nutella');
    assert.equal(ent.productType.value, 'biscuits');
    assert.equal(ent.productFamily.value, 'baked_goods');
    assert.deepEqual(ent.descriptors.value, ['chocolate']);
    assert.equal(ent.quantity.value, 193);
    assert.equal(ent.quantity.unit, 'g');
    assert.ok(ent.originalTokens.includes('biscuiti'));
    assert.ok(ent.originalTokens.includes('ciocolata'));
    assert.ok(ent.tokens.includes('biscuits'));
    assert.ok(ent.tokens.includes('chocolate'));
    assert.ok(ent.normalizationTrace.length > 0);
  });

  it('normalizes accented and unaccented Romanian phrases without misinterpreting individual words', () => {
    const accented = normalizeProductEntity({ title: 'Biscuiți cu ciocolată Nutella, 193 g' });
    const unaccented = normalizeProductEntity({ title: 'Biscuiti cu ciocolata Nutella, 193 g' });
    assert.equal(accented.productType.value, 'biscuits');
    assert.equal(unaccented.productType.value, 'biscuits');
    assert.deepEqual(accented.descriptors.value, ['chocolate']);
    assert.deepEqual(unaccented.descriptors.value, ['chocolate']);

    const spread = normalizeProductEntity({ title: 'Cremă tartinabilă cu alune de pădure și cacao Nutella' });
    assert.equal(spread.language, 'ro');
    assert.equal(spread.productType.value, 'nut_spread');
    assert.equal(spread.productFamily.value, 'spreads');
    assert.deepEqual(spread.baseIngredient.value, ['hazelnut']);
    assert.deepEqual(spread.descriptors.value, ['chocolate']);
    // Must not leave raw "padure" noise from "alune de padure"
    assert.ok(!spread.tokens.includes('padure'));

    const plantDrink = normalizeProductEntity({ title: 'Băutură vegetală de ovăz 1L' });
    assert.equal(plantDrink.productType.value, 'plant_drink');

    const oatMilk = normalizeProductEntity({ title: 'Lapte de ovăz Bio 1L' });
    assert.equal(oatMilk.productType.value, 'plant_drink');
    assert.deepEqual(oatMilk.baseIngredient.value, ['oat']);
  });

  it('normalizes chocolate biscuits consistently across RO, EN, FR, DE, IT, and ES', () => {
    const titles = [
      ['ro', 'Biscuiti cu ciocolata Nutella, 193 g'],
      ['en', 'Nutella Chocolate Biscuits'],
      ['fr', 'Biscuits au chocolat Nutella'],
      ['de', 'Nutella Schokoladenkekse'],
      ['it', 'Biscotti al cioccolato Nutella'],
      ['es', 'Galletas de chocolate Nutella']
    ];

    for (const [expectedLang, title] of titles) {
      const ent = normalizeProductEntity({ title, brand: 'Nutella' });
      assert.equal(ent.language, expectedLang, `Expected lang ${expectedLang} for "${title}"`);
      assert.equal(ent.productType.value, 'biscuits', `Expected biscuits for "${title}"`);
      assert.equal(ent.productFamily.value, 'baked_goods', `Expected baked_goods for "${title}"`);
      assert.ok(ent.descriptors.value.includes('chocolate'), `Expected chocolate descriptor for "${title}"`);
    }
  });
});

describe('Multilingual Query Generation (Tested Independently of Ranking)', () => {
  it('generates complementary canonical, original-language, and quantity queries for Romanian Nutella biscuits', () => {
    const ent = normalizeProductEntity({
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    });
    const queries = buildSearchQueries(ent, { maxQueries: 6 });
    const texts = queries.map((q) => q.query);

    assert.ok(texts.includes('nutella biscuits'), `Expected brand+type query in ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('nutella chocolate biscuits'), `Expected brand+descriptor+type query in ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('Biscuiti cu ciocolata Nutella'), `Expected original-language query in ${JSON.stringify(texts)}`);
    assert.ok(texts.includes('chocolate biscuits nutella'), `Expected descriptor+type+brand query in ${JSON.stringify(texts)}`);
    assert.ok(
      queries.some((q) => q.type === 'search_a_licious_structured' && q.brandTag === 'nutella' && q.categoryTag === 'biscuits'),
      `Expected structured brand+category query in ${JSON.stringify(queries)}`
    );
    assert.ok(texts.includes('nutella biscuits 193 g'), `Expected optional quantity query in ${JSON.stringify(texts)}`);

    // No mixed Romanian-English broken query like "nutella biscuiti chocolate"
    assert.ok(!texts.some((t) => /biscuiti.*chocolate|chocolate.*biscuiti/i.test(t)));
    // No duplicated words within any query (e.g. "chocolate chocolate")
    for (const q of queries.filter((x) => x.type === 'search_a_licious')) {
      const parts = q.query.toLowerCase().split(/\s+/);
      assert.equal(parts.length, new Set(parts).size, `Duplicate tokens found in query "${q.query}"`);
    }
  });

  it('works identically when brand is omitted (manual product name search)', () => {
    const ent = normalizeProductEntity({ title: 'Biscuiti cu ciocolata Nutella, 193 g' });
    const queries = buildSearchQueries(ent, { maxQueries: 4 });
    const texts = queries.map((q) => q.query);

    assert.ok(texts.includes('nutella biscuits'));
    assert.ok(texts.includes('nutella chocolate biscuits'));
    assert.ok(texts.includes('Biscuiti cu ciocolata Nutella'));
    // Must never emit a bare single-flavor query like "chocolate"
    assert.ok(!texts.includes('chocolate'));
  });

  it('deduplicates equivalent queries and supports configurable options', () => {
    const ent = normalizeProductEntity({ title: 'Nutella Chocolate Biscuits', brand: 'Nutella' });
    const queries = buildSearchQueries(ent, { maxQueries: 5, includeQuantityQuery: false });
    const lowerSet = new Set(queries.map((q) => q.query.toLowerCase()));
    assert.equal(queries.length, lowerSet.size, 'Queries must be deduplicated');

    const withV2 = buildSearchQueries(ent, { maxQueries: 7, includeStructuredV2: true });
    assert.ok(withV2.some((q) => q.type === 'v2_structured' && q.brandTag === 'nutella' && q.categoryTag === 'biscuits'));
  });
});

describe('Product-Type & Product-Family Compatibility Model', () => {
  it('marks mutually exclusive product families as hard-incompatible', () => {
    for (const [a, b] of [
      ['biscuits', 'spread'],
      ['biscuits', 'nut_spread'],
      ['biscuits', 'chocolate_spread'],
      ['biscuits', 'chocolate_bar'],
      ['biscuits', 'ice_cream'],
      ['biscuits', 'cereal'],
      ['plant_drink', 'dairy_milk'],
      ['butter', 'nut_spread'],
      ['pasta', 'sauce']
    ]) {
      const compat = evaluateProductTypeCompatibility(a, b);
      assert.equal(compat.status, 'incompatible', `${a} vs ${b} must be incompatible`);
      assert.equal(compat.hardContradiction, true);
    }
  });

  it('allows compatible subtypes without false hard contradictions', () => {
    for (const [a, b] of [
      ['spread', 'nut_spread'],
      ['spread', 'chocolate_spread'],
      ['nut_spread', 'chocolate_spread']
    ]) {
      const compat = evaluateProductTypeCompatibility(a, b);
      assert.equal(compat.status, 'compatible_subtype', `${a} vs ${b} should be compatible subtypes`);
      assert.equal(compat.hardContradiction, false);
      assert.ok(compat.similarity >= 0.75);
    }
  });

  it('treats missing product type as unknown rather than a contradiction', () => {
    const compat = evaluateProductTypeCompatibility(null, 'biscuits');
    assert.equal(compat.status, 'unknown');
    assert.equal(compat.similarity, null);
    assert.equal(compat.hardContradiction, false);
  });

  it('penalizes related-but-distinct subtypes (biscuits vs wafers) without false hard rejection', () => {
    const compat = evaluateProductTypeCompatibility('biscuits', 'wafers');
    assert.equal(compat.status, 'related_distinct');
    assert.equal(compat.hardContradiction, false);
    assert.equal(compat.blocksStrong, true);
    assert.equal(compat.blocksPossible, true);

    const res = rankTier3Candidates(
      { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella' },
      [nutellaBReadyWafer, nutellaBiscuits193g]
    );
    assert.equal(res.bestMatch.barcode, '8000500400807');
    const waferRow = res.rankedCandidates.find((r) => r.barcode === '8000500227848');
    assert.notEqual(waferRow.classification, 'Strong Candidate');
    assert.notEqual(waferRow.classification, 'Possible Candidate');
  });
});

describe('Required Nutella Regression Tests (Tests A through E)', () => {
  it('Test A: Romanian biscuits — ranks Nutella Biscuits above Spread, rejects Spread, and retains Romanian title', () => {
    const retailer = {
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    };
    const res = rankTier3Candidates(retailer, [nutellaSpreadCocoa, nutellaSpreadParentOnly, nutellaBiscuits193g, otherBrandChocolateBiscuits]);

    assert.equal(res.queryEntity.originalTitle, 'Biscuiti cu ciocolata Nutella, 193 g');
    assert.equal(res.bestMatch?.barcode, '8000500400807');

    const biscuitsRank = res.rankedCandidates.findIndex((c) => c.barcode === '8000500400807');
    const spreadRank = res.rankedCandidates.findIndex((c) => c.barcode === '80177128');
    assert.ok(biscuitsRank >= 0 && biscuitsRank < spreadRank, 'Nutella Biscuits must rank above Nutella Spread');

    const spreadRow = res.rankedCandidates[spreadRank];
    assert.equal(spreadRow.classification, 'Rejected Candidate');
    assert.notEqual(spreadRow.classification, 'Strong Candidate');
    assert.notEqual(spreadRow.classification, 'Possible Candidate');
    assert.ok(spreadRow.hardContradictions.some((r) => r.includes('incompatible_product_family')));

    // Also verify OFF record titled simply "Nutella" with spread categories_tags is rejected!
    const parentOnlySpread = res.rankedCandidates.find((c) => c.barcode === '3017620422003');
    assert.equal(parentOnlySpread.classification, 'Rejected Candidate');

    // Different brand biscuits must also be rejected!
    const milkaRow = res.rankedCandidates.find((c) => c.barcode === '7622210449283');
    assert.equal(milkaRow.classification, 'Rejected Candidate');
  });

  it('Test B: Romanian spread — ranks Nutella Spread above Nutella Biscuits and rejects Biscuits', () => {
    const retailer = {
      title: 'Crema tartinabila cu alune de padure si cacao Nutella',
      brand: 'Nutella',
      url: 'https://www.auchan.ro/crema-tartinabila-nutella/p'
    };
    const res = rankTier3Candidates(retailer, [nutellaBiscuits193g, nutellaSpreadCocoa]);

    assert.equal(res.bestMatch?.barcode, '80177128');
    const spreadRank = res.rankedCandidates.findIndex((c) => c.barcode === '80177128');
    const biscuitsRank = res.rankedCandidates.findIndex((c) => c.barcode === '8000500400807');
    assert.ok(spreadRank < biscuitsRank);

    const biscuitsRow = res.rankedCandidates[biscuitsRank];
    assert.equal(biscuitsRow.classification, 'Rejected Candidate');
    assert.notEqual(biscuitsRow.classification, 'Strong Candidate');
    assert.notEqual(biscuitsRow.classification, 'Possible Candidate');
  });

  it('Test C: English biscuits — Nutella Biscuits ranks above Spread', () => {
    const res = rankTier3Candidates(
      { title: 'Nutella Chocolate Biscuits', brand: 'Nutella' },
      [nutellaSpreadCocoa, nutellaBiscuits193g]
    );
    assert.equal(res.bestMatch?.barcode, '8000500400807');
    const spreadRow = res.rankedCandidates.find((c) => c.barcode === '80177128');
    assert.equal(spreadRow.classification, 'Rejected Candidate');
  });

  it('Test D: French biscuits — recognizes identical product identity across languages', () => {
    const res = rankTier3Candidates(
      { title: 'Biscuits au chocolat Nutella', brand: 'Nutella', url: 'https://carrefour.fr/nutella-biscuits' },
      [nutellaSpreadCocoa, nutellaBiscuits193g]
    );
    assert.equal(res.queryEntity.language, 'fr');
    assert.equal(res.queryEntity.productType.value, 'biscuits');
    assert.equal(res.queryEntity.productFamily.value, 'baked_goods');
    assert.equal(res.bestMatch?.barcode, '8000500400807');
    const spreadRow = res.rankedCandidates.find((c) => c.barcode === '80177128');
    assert.equal(spreadRow.classification, 'Rejected Candidate');
  });

  it('Test E: Incomplete product information — does not invent type, does not falsely contradict, returns uncertain result', () => {
    const res = rankTier3Candidates(
      { title: 'Nutella chocolate product', brand: 'Nutella' },
      [nutellaSpreadCocoa, nutellaBiscuits193g]
    );

    assert.equal(res.queryEntity.productType.state, 'unknown');
    assert.equal(res.queryEntity.productType.value, null);
    for (const c of res.rankedCandidates) {
      assert.equal(c.hardContradictions.length, 0, `Must not hard-contradict on unknown product type (${c.barcode})`);
      assert.notEqual(c.classification, 'Strong Candidate', 'Insufficient evidence must not produce Strong Candidate');
    }
  });

  it('prevents unnamed OFF stub records (empty product_name) from outranking named Nutella Biscuits', () => {
    const unnamedStub = {
      code: '0062020182296',
      product_name: '',
      brands: 'Nutella',
      categories_tags: ['en:biscuits', 'en:chocolate-biscuits']
    };
    const res = rankTier3Candidates(
      { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella' },
      [unnamedStub, nutellaBiscuits193g]
    );
    assert.equal(res.bestMatch?.barcode, '8000500400807');
    const stubRow = res.rankedCandidates.find((c) => c.barcode === '0062020182296');
    assert.ok(stubRow.score < res.bestMatch.score);
    assert.notEqual(stubRow.classification, 'Strong Candidate');
    assert.notEqual(stubRow.classification, 'Possible Candidate');
  });
});

describe('Parent Company vs Consumer-Facing Brand Resolution', () => {
  it('matches consumer brand against multi-brand OFF records ("Nutella, Ferrero" and "Ferrero Technical Services Srl, Nutella biscuits")', () => {
    const res = rankTier3Candidates(
      { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella' },
      [nutellaBiscuits304g, nutellaBiscuits166g, nutellaBiscuits193g]
    );
    for (const c of res.rankedCandidates) {
      assert.ok(c.componentScores.brandSimilarity >= 0.85, `Expected high brand similarity for ${c.barcode}`);
      assert.equal(c.hardContradictions.length, 0);
    }
    // Between identical titles ("Nutella biscuits"), exact 193 g pack size ranks ahead of 166 g
    const resSameTitle = rankTier3Candidates(
      { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella' },
      [nutellaBiscuits166g, nutellaBiscuits193g]
    );
    assert.equal(resSameTitle.bestMatch?.barcode, '8000500400807');
  });

  it('matches parent company brand ("Ferrero") against consumer brand ("Nutella") without conflating sibling brands', () => {
    const resParent = rankTier3Candidates(
      { title: 'Crema tartinabila cu alune de padure si cacao Nutella', brand: 'Nutella' },
      [nutellaSpreadParentOnly]
    );
    assert.equal(resParent.bestMatch?.barcode, '3017620422003');
    assert.ok(resParent.bestMatch.componentScores.brandSimilarity >= 0.9);

    // Sibling sub-brands under Ferrero (Nutella vs Kinder) must NOT match!
    const resSibling = rankTier3Candidates(
      { title: 'Nutella Biscuits 193g', brand: 'Nutella' },
      [{
        code: '8000500999999',
        product_name: 'Kinder Cards Biscuits',
        brands: 'Kinder',
        quantity: '128 g',
        categories_tags: ['en:biscuits']
      }]
    );
    assert.equal(resSibling.bestMatch, null);
    assert.ok(resSibling.rankedCandidates[0].hardContradictions.some((r) => r.includes('incompatible_brand')));
  });
});

describe('Candidate Retrieval Pipeline & Premature Search Termination Prevention', () => {
  it('retrieves Nutella Biscuits dynamically from deterministic OFF search and preserves query provenance', async () => {
    const catalog = [nutellaSpreadCocoa, nutellaBiscuits193g, nutellaBiscuits304g, otherBrandChocolateBiscuits];
    const { fetchImpl, recordedUrls } = createMockOffSearchFetch(catalog);

    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient });

    const pageInfo = {
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    };

    const retrieval = await orchestrator.runTier3Waterfall(pageInfo, { maxQueries: 4 });

    assert.equal(recordedUrls.length, 4, 'Should execute all 4 planned queries without premature stop');
    // Both Nutella Biscuits records must be dynamically retrieved and rank ahead of the rejected spread
    const retrieved193 = retrieval.tier3Result.rankedCandidates.find((c) => c.barcode === '8000500400807');
    const retrieved304 = retrieval.tier3Result.rankedCandidates.find((c) => c.barcode === '8000500310427');
    assert.ok(retrieved193, 'Expected 8000500400807 to be retrieved dynamically');
    assert.ok(retrieved304, 'Expected 8000500310427 to be retrieved dynamically');
    assert.notEqual(retrieved193.classification, 'Rejected Candidate');
    assert.ok(
      retrieved193.retrievedByQueries.includes('nutella biscuits'),
      `Expected query provenance to record "nutella biscuits", got ${JSON.stringify(retrieved193.retrievedByQueries)}`
    );
  });

  it('does NOT terminate prematurely when Query 1 returns a Possible/Strong candidate and Query 3 retrieves a better match', async () => {
    // Query 1 ("nutella biscuits") returns 166g variant (Possible Candidate >= 78 — would have triggered old early stop!);
    // Query 3 ("Biscuiti cu ciocolata Nutella") returns the exact 193g / higher-scoring match!
    const { fetchImpl, recordedUrls } = createMockOffSearchFetch([], {
      'nutella biscuits': [nutellaBiscuits166g],
      'nutella chocolate biscuits': [],
      'biscuiti cu ciocolata nutella': [nutellaBiscuits193g, nutellaBiscuits304g],
      'chocolate biscuits nutella': [nutellaSpreadCocoa]
    });

    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient });

    const pageInfo = {
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    };

    const waterfall = await orchestrator.runTier3Waterfall(pageInfo, { maxQueries: 4 });
    assert.equal(recordedUrls.length, 4, 'Must execute all planned queries rather than stopping after Query 1');
    assert.notEqual(waterfall.tier3Result.bestMatch?.barcode, '8000500310397', 'Better candidate retrieved on Query 3 must outrank Query 1 candidate');
    assert.ok(waterfall.tier3Result.bestMatch.retrievedByQueries.includes('Biscuiti cu ciocolata Nutella'));
    // Spread retrieved on Query 4 must be rejected
    const spreadRow = waterfall.tier3Result.rankedCandidates.find((c) => c.barcode === '80177128');
    assert.equal(spreadRow.classification, 'Rejected Candidate');
  });

  it('deduplicateCandidates merges query provenance across multiple queries without mutating input objects', () => {
    const a = { code: '8000500400807', product_name: 'nutella biscuits', _retrievedByQuery: 'nutella biscuits' };
    const b = { code: '8000500400807', product_name: 'nutella biscuits', brands: 'Nutella', categories_tags: ['en:biscuits'], _retrievedByQuery: 'nutella chocolate biscuits' };
    const deduped = deduplicateCandidates([a, b]);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].brands, 'Nutella');
    assert.deepEqual(deduped[0]._retrievedByQueries, ['nutella biscuits', 'nutella chocolate biscuits']);
  });
});

describe('OFF Search-a-licious Adapter Integration, Structured Diagnostics & Cache Bypass (Tests C, D, F)', () => {
  it('Test C: constructs Search-a-licious request URLs and parses real recorded Search-a-licious response schema', async () => {
    let requestedUrl = '';
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        requestedUrl = url;
        return mockResp(200, recordedSalResponse);
      }
    });

    const res = await client.searchSearchALicious('nutella biscuits', { pageSize: 25 });
    assert.ok(requestedUrl.startsWith('https://search.openfoodfacts.org/search?'));
    const parsedUrl = new URL(requestedUrl);
    assert.equal(parsedUrl.searchParams.get('q'), 'nutella biscuits');
    assert.equal(parsedUrl.searchParams.get('page_size'), '25');
    assert.equal(res.status, 'ok');
    assert.equal(res.httpStatus, 200);
    assert.equal(res.adapter, 'search_a_licious');
    assert.equal(res.products.length, 3);

    const target = res.products.find((p) => p.code === '8000500400807');
    assert.ok(target, 'Recorded Search-a-licious response must expose barcode 8000500400807');
    assert.equal(target.brands, 'nutella');
    assert.deepEqual(target.brands_tags, ['nutella']);
    assert.ok(target.categories_tags.includes('en:biscuits'));
    assert.equal(target.quantity, '193 g');

    // Direct helper test on multi-brand tagged Search-a-licious hit
    const normalizedMulti = normalizeOffSearchHit(recordedSalResponse.hits[2]);
    assert.equal(normalizedMulti.brands, 'nutella, Ferrero, Nutella biscuits');
    assert.ok(normalizedMulti.categories_tags.includes('en:biscuits'));
  });

  it('Test D: emits complete structured diagnostics (input, entity, queries, OFF responses, ranking) when retrieving 8000500400807', async () => {
    const { fetchImpl } = createMockOffSearchFetch(
      [nutellaSpreadCocoa, nutellaBiscuits193g, nutellaBiscuits304g]
    );
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      breadcrumbs: ['Ciocolata, biscuiti si dulciuri'],
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    };

    const discovery = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU', maxQueries: 5 });
    const diag = discovery.diagnostics;

    assert.ok(diag, 'Diagnostics payload must be populated');
    assert.equal(diag.retailerInput.originalTitle, 'Biscuiti cu ciocolata Nutella, 193 g');
    assert.equal(diag.retailerInput.detectedLanguage, 'ro');
    assert.deepEqual(diag.retailerInput.breadcrumbs, ['Ciocolata, biscuiti si dulciuri']);
    assert.equal(diag.normalizedEntity.productType.value, 'biscuits');
    assert.equal(diag.normalizedEntity.productFamily.value, 'baked_goods');
    assert.equal(diag.plannedQueries.length, 5);
    assert.ok(diag.plannedQueries.every((q) => q.executed), 'All 5 planned queries must execute');
    assert.equal(diag.offResponses.length, 5);
    assert.ok(
      diag.offResponses.some((r) => r.returnedBarcodes.includes('8000500400807')),
      'Diagnostics must show barcode 8000500400807 in OFF responses'
    );
    assert.ok(diag.candidateRanking.some((c) => c.barcode === '8000500400807' && c.finalClassification !== 'Rejected Candidate'));
    assert.equal(diag.cacheStatus.sessionCacheHit, false);
    assert.equal(diag.cacheStatus.liveNetworkFetches, 5);
  });

  it('Test F: freshSearch bypasses both session discovery cache and persistent OFF search cache', async () => {
    const localStore = makeMemoryStore();
    const sessionStore = makeMemoryStore();
    let phase = 'stale_cached_spread';
    let networkCalls = 0;

    const offClient = createOffClient({
      localStore,
      sessionStore,
      searchLimitPerMin: 20,
      fetchImpl: async () => {
        networkCalls++;
        if (phase === 'stale_cached_spread') {
          return mockResp(200, { hits: [nutellaSpreadCocoa] });
        }
        return mockResp(200, recordedSalResponse);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const pageInfo = {
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    };

    // 1. Initial run populates both persistent OFF cache and session discovery cache with spread-only response
    const first = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU', maxQueries: 2 });
    assert.equal(first.acceptedCandidates.length, 0);
    assert.equal(first.rejectedCandidates.length, 1);
    assert.equal(first.rejectedCandidates[0].barcode, '80177128');
    const callsAfterFirst = networkCalls;
    assert.equal(callsAfterFirst, 2);

    // 2. Flip backend to return Nutella Biscuits; normal click hits session cache (0 calls)
    phase = 'fresh_biscuits';
    const cachedSecond = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU', maxQueries: 2 });
    assert.equal(networkCalls, callsAfterFirst);
    assert.equal(cachedSecond.fromCache, true);
    assert.equal(cachedSecond.diagnostics.cacheStatus.sessionCacheHit, true);

    // 3. Fresh search bypasses BOTH session cache AND persistent OFF cache, retrieving 8000500400807 live!
    const fresh = await orchestrator.runExtendedTier3Discovery(pageInfo, { market: 'EU', maxQueries: 2, freshSearch: true });
    assert.equal(networkCalls, callsAfterFirst + 2);
    assert.equal(fresh.fromCache, false);
    assert.equal(fresh.diagnostics.cacheStatus.freshSearch, true);
    assert.ok(fresh.acceptedCandidates.some((c) => c.barcode === '8000500400807'));
  });

  it('renders collapsible Tier 3 diagnostics panel in extended-discovery UI without cluttering default view', async () => {
    const prevDoc = globalThis.document;
    class El {
      constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.className = '';
        this.textContent = '';
        this.style = {};
        this.childNodes = [];
        this._classes = new Set();
        this.classList = {
          add: (...c) => c.forEach((x) => this._classes.add(x)),
          remove: (...c) => c.forEach((x) => this._classes.delete(x)),
          contains: (x) => this._classes.has(x)
        };
      }
      set innerHTML(v) { if (v === '') this.childNodes = []; }
      appendChild(ch) { this.childNodes.push(ch); return ch; }
      append(...chs) { for (const ch of chs) this.childNodes.push(ch); }
      addEventListener() {}
      get allText() { return [this.textContent, ...this.childNodes.map((c) => c.allText || '')].filter(Boolean).join(' '); }
    }
    globalThis.document = { createElement: (tag) => new El(tag) };

    try {
      const { fetchImpl } = createMockOffSearchFetch([nutellaSpreadCocoa, nutellaBiscuits193g]);
      const offClient = createOffClient({ localStore: makeMemoryStore(), sessionStore: makeMemoryStore(), fetchImpl });
      const orchestrator = createDiscoveryOrchestrator({ offClient });
      const discovery = await orchestrator.runExtendedTier3Discovery(
        { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella', url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p' },
        { market: 'EU', maxQueries: 4 }
      );
      const root = new El('section');
      renderExtendedDiscoveryInto(
        root,
        { canExplore: true, loading: false, error: null, discovery },
        { onExplore: () => {}, onFreshSearch: () => {} }
      );
      const text = root.allText;
      assert.ok(text.includes('Inspect Tier 3 Search & Matching Diagnostics'));
      assert.ok(text.includes('Biscuiti cu ciocolata Nutella, 193 g'));
      assert.ok(text.includes('biscuits'));
      assert.ok(text.includes('baked_goods'));
      assert.ok(text.includes('Fresh Search (bypass cache)'));
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
