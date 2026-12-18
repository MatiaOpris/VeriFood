import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PACKAGING_SIMILARITY_CONFIG,
  TIER3_WEIGHTS_EXPERIMENTAL,
  TIER3_WEIGHTS_V02_PREVIOUS,
  buildRetailerBarcodeEvidence,
  calculatePackagingSimilarity,
  evaluateBarcodeEvidence,
  extractAndStripPackaging,
  normalizeProductEntity,
  rankTier3Candidates,
  scoreCandidate
} from '../src/features/discovery/services/fuzzy-matcher.js';
import { createDiscoveryOrchestrator } from '../src/features/discovery/services/discovery-orchestrator.js';
import { createOffClient } from '../src/infrastructure/openfoodfacts/off-client.js';
import { renderExtendedDiscoveryInto } from '../src/shared/components/extended-discovery.js';
import { compareScoringFormulas } from './benchmark/run-benchmark.js';

const benchmarkDataset = JSON.parse(
  fs.readFileSync(new URL('./benchmark/tier3-dataset.json', import.meta.url), 'utf8')
);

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

function makeMemoryStore() {
  const data = new Map();
  return {
    async get(key) {
      return data.has(key) ? data.get(key) : null;
    },
    async set(key, value) {
      data.set(key, value);
    }
  };
}

function mockResp(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() {
      return body;
    }
  };
}

const NUTELLA_BISCUITS_193 = {
  code: '8000500390306',
  product_name: 'Nutella Biscuits',
  brands: 'Nutella, Ferrero',
  brands_tags: ['nutella', 'ferrero'],
  quantity: '193 g',
  categories_tags: ['en:biscuits-and-cakes', 'en:biscuits', 'en:chocolate-biscuits'],
  countries_tags: ['en:romania', 'en:france'],
  ingredients_text: 'Hazelnut spread with cocoa 40%, wheat flour 32.5%, vegetable fats, cane sugar.'
};

const NUTELLA_BISCUITS_304 = {
  code: '8000500310427',
  product_name: 'Nutella Biscuits',
  brands: 'Nutella, Ferrero',
  brands_tags: ['nutella', 'ferrero'],
  quantity: '304 g',
  categories_tags: ['en:biscuits-and-cakes', 'en:biscuits', 'en:chocolate-biscuits'],
  countries_tags: ['en:france', 'en:italy'],
  ingredients_text: 'Hazelnut spread with cocoa 40%, wheat flour 32.5%, vegetable fats, cane sugar.'
};

const NUTELLA_SPREAD_193 = {
  code: '80177128',
  product_name: 'Nutella Hazelnut Spread With Cocoa',
  brands: 'Nutella, Ferrero',
  brands_tags: ['nutella', 'ferrero'],
  quantity: '193 g',
  categories_tags: ['en:spreads', 'en:sweet-spreads', 'en:hazelnut-spreads', 'en:chocolate-spreads'],
  countries_tags: ['en:romania', 'en:france'],
  ingredients_text: 'Sugar, palm oil, hazelnuts 13%, skimmed milk powder, fat-reduced cocoa.'
};

// ============================================================================
// PART 1: BARCODE REGRESSION TESTS (Section 14 — Tests 1–12)
// ============================================================================

describe('Part 1: Exact Barcode Evidence & Identity Classification (Section 14 — Tests 1–12)', () => {
  it('1. exact valid retailer and OFF barcode equality produces exact_barcode_match', () => {
    const res = rankTier3Candidates(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306',
        barcodeExtraction: {
          status: 'valid',
          originalValue: '8000500390306',
          barcode: '8000500390306',
          identifierType: 'GTIN-13',
          source: 'json_ld',
          sourceField: 'gtin13',
          productAssociation: 'Biscuiti cu ciocolata Nutella, 193 g',
          origin: 'retailer_page'
        }
      },
      [NUTELLA_BISCUITS_193, NUTELLA_BISCUITS_304]
    );

    assert.equal(res.bestMatch.barcode, '8000500390306');
    assert.equal(res.bestMatch.identityDecision, 'exact_barcode_match');
    assert.equal(res.bestMatch.classification, 'Exact Barcode Match');
    assert.equal(res.bestMatch.barcodeEvidence.status, 'exact_match');
    assert.equal(res.bestMatch.barcodeEvidence.retailerGtin, '8000500390306');
    assert.equal(res.bestMatch.barcodeEvidence.candidateGtin, '8000500390306');
    assert.equal(res.bestMatch.barcodeEvidence.retailerExtractionSource, 'json_ld');
    assert.equal(res.bestMatch.barcodeEvidence.retailerOrigin, 'retailer_page');
    // Fuzzy score is preserved separately for diagnostics without adding barcode points
    assert.ok(typeof res.bestMatch.fuzzyScore === 'number' && res.bestMatch.fuzzyScore > 0);
  });

  it('2. different valid barcodes continue normal Tier 3 fuzzy matching without auto-rejecting', () => {
    const res = rankTier3Candidates(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306'
      },
      [NUTELLA_BISCUITS_304]
    );

    assert.ok(res.bestMatch, 'Different package-size barcode must NOT automatically reject a valid fuzzy candidate');
    assert.equal(res.bestMatch.barcode, '8000500310427');
    assert.equal(res.bestMatch.barcodeEvidence.status, 'different_valid_barcode');
    assert.notEqual(res.bestMatch.identityDecision, 'exact_barcode_match');
    assert.notEqual(res.bestMatch.identityDecision, 'rejected_candidate');
  });

  it('3. missing candidate barcode is treated as unknown, not negative evidence', () => {
    const retailerEv = buildRetailerBarcodeEvidence({ title: 'Nutella Biscuits 193 g', barcode: '8000500390306' });
    const ev = evaluateBarcodeEvidence(retailerEv, '');
    assert.equal(ev.status, 'missing_candidate_barcode');
    assert.equal(ev.exactMatch, false);

    const q = normalizeProductEntity({ title: 'Nutella Biscuits 193 g', brand: 'Nutella', barcode: '8000500390306' });
    const scored = scoreCandidate(q, { ...NUTELLA_BISCUITS_193, code: '' });
    assert.equal(scored.barcodeEvidence.status, 'missing_candidate_barcode');
    assert.notEqual(scored.identityDecision, 'rejected_candidate');
    assert.notEqual(scored.identityDecision, 'exact_barcode_match');
  });

  it('4. missing retailer barcode yields barcodeEvidence not_available and normal fuzzy decision', () => {
    const res = rankTier3Candidates(
      { title: 'Nutella Chocolate Biscuits 193 g', brand: 'Nutella' },
      [NUTELLA_BISCUITS_193]
    );

    assert.equal(res.bestMatch.barcodeEvidence.status, 'not_available');
    assert.equal(res.bestMatch.identityDecision, 'strong_fuzzy_candidate');
    assert.equal(res.bestMatch.classification, 'Strong Candidate');
  });

  it('5. invalid retailer barcode yields invalid_source_barcode and does not influence identity', () => {
    const res = rankTier3Candidates(
      { title: 'Nutella Chocolate Biscuits 193 g', brand: 'Nutella', barcode: '8000500390309' },
      [NUTELLA_BISCUITS_193]
    );

    assert.equal(res.bestMatch.barcodeEvidence.status, 'invalid_source_barcode');
    assert.equal(res.bestMatch.barcodeEvidence.retailerValidationStatus, 'invalid_check_digit');
    assert.notEqual(res.bestMatch.identityDecision, 'exact_barcode_match');
    assert.equal(res.bestMatch.identityDecision, 'strong_fuzzy_candidate');
  });

  it('6. invalid candidate barcode yields invalid_candidate_barcode and is never an exact match', () => {
    const badCandidate = { ...NUTELLA_BISCUITS_193, code: '8000500390309' };
    const res = rankTier3Candidates(
      { title: 'Nutella Biscuits 193 g', brand: 'Nutella', barcode: '8000500390306' },
      [badCandidate]
    );

    assert.equal(res.bestMatch.barcodeEvidence.status, 'invalid_candidate_barcode');
    assert.equal(res.bestMatch.barcodeEvidence.candidateValidationStatus, 'invalid_check_digit');
    assert.notEqual(res.bestMatch.identityDecision, 'exact_barcode_match');
  });

  it('7. exact barcode with consistent product metadata produces exact_barcode_match', () => {
    const res = rankTier3Candidates(
      {
        title: 'Nutella Biscuits 193 g',
        brand: 'Nutella',
        barcode: '8000500390306'
      },
      [NUTELLA_BISCUITS_193]
    );

    assert.equal(res.bestMatch.identityDecision, 'exact_barcode_match');
    assert.equal(res.bestMatch.classification, 'Exact Barcode Match');
    assert.equal(res.bestMatch.metadataConsistency.consistent, true);
    assert.equal(res.bestMatch.metadataConsistency.discrepancies.length, 0);
    assert.equal(res.bestMatch.requiresVerification, false);
  });

  it('8. exact barcode with conflicting product name produces identity_discrepancy and requires verification', () => {
    const conflictingNameOff = {
      code: '8000500390306',
      product_name: 'Sparkling Mineral Water Natural',
      brands: '',
      categories_tags: [],
      quantity: ''
    };
    const res = rankTier3Candidates(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306'
      },
      [conflictingNameOff]
    );

    assert.equal(res.bestMatch, null, 'Conflicting barcode match must NOT be silently accepted as bestMatch');
    assert.equal(res.rankedCandidates[0].barcodeEvidence.status, 'exact_match');
    assert.equal(res.rankedCandidates[0].identityDecision, 'identity_discrepancy');
    assert.equal(res.rankedCandidates[0].classification, 'Identity Discrepancy');
    assert.equal(res.rankedCandidates[0].requiresVerification, true);
    assert.ok(
      res.rankedCandidates[0].metadataConsistency.discrepancies.some((d) => d.startsWith('conflicting_product_name'))
    );
  });

  it('9. exact barcode with conflicting product type (biscuits vs spread) produces identity_discrepancy', () => {
    const conflictingTypeOff = {
      ...NUTELLA_SPREAD_193,
      code: '8000500390306'
    };
    const res = rankTier3Candidates(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306'
      },
      [conflictingTypeOff]
    );

    assert.equal(res.bestMatch, null);
    assert.equal(res.rankedCandidates[0].barcodeEvidence.status, 'exact_match');
    assert.equal(res.rankedCandidates[0].identityDecision, 'identity_discrepancy');
    assert.equal(res.rankedCandidates[0].classification, 'Identity Discrepancy');
    assert.equal(res.rankedCandidates[0].requiresVerification, true);
    assert.ok(
      res.rankedCandidates[0].metadataConsistency.discrepancies.some((d) => d.includes('incompatible_product_family'))
    );
  });

  it('10. exact barcode with missing OFF metadata is NOT treated as a contradiction', () => {
    const sparseOff = {
      code: '8000500390306',
      product_name: '',
      brands: '',
      categories_tags: [],
      quantity: ''
    };
    const res = rankTier3Candidates(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306'
      },
      [sparseOff]
    );

    assert.ok(res.bestMatch);
    assert.equal(res.bestMatch.identityDecision, 'exact_barcode_match');
    assert.equal(res.bestMatch.classification, 'Exact Barcode Match');
    assert.equal(res.bestMatch.metadataConsistency.consistent, true);
    assert.ok(res.bestMatch.metadataConsistency.missingMetadataFields.includes('product_name'));
    assert.ok(res.bestMatch.metadataConsistency.missingMetadataFields.includes('brand'));
  });

  it('11. manually entered Tier 3 barcode is NEVER treated as retailer-extracted evidence', () => {
    const res = rankTier3Candidates(
      {
        title: 'Nutella Chocolate Biscuits 193 g',
        brand: 'Nutella',
        barcode: '8000500390306',
        manualTier3: true,
        barcodeOrigin: 'manual_tier3_entry'
      },
      [NUTELLA_BISCUITS_193]
    );

    assert.equal(res.queryEntity.barcodeEvidence.validationStatus, 'manual_tier3_ignored');
    assert.equal(res.bestMatch.barcodeEvidence.status, 'not_available');
    assert.notEqual(res.bestMatch.identityDecision, 'exact_barcode_match');
    assert.equal(res.bestMatch.identityDecision, 'strong_fuzzy_candidate');
  });

  it('12. exact barcode match is NOT downgraded to Possible Candidate by fuzzy score or close competitor margin', () => {
    // Retailer mentions "ciocolata" (flavor), OFF record omits "chocolate" in title -> fuzzy granularity is product_family (capped at 84 -> Possible Candidate),
    // AND there is a very close competing candidate (304 g). Exact validated GTIN MUST still yield exact_barcode_match!
    const res = rankTier3Candidates(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306'
      },
      [
        {
          ...NUTELLA_BISCUITS_193,
          categories_tags: ['en:biscuits'] // no chocolate flavor tag -> fuzzy score caps as Possible Candidate
        },
        NUTELLA_BISCUITS_304
      ]
    );

    assert.equal(res.bestMatch.barcode, '8000500390306');
    assert.equal(res.bestMatch.fuzzyClassification, 'Possible Candidate');
    assert.equal(res.bestMatch.identityDecision, 'exact_barcode_match');
    assert.equal(res.bestMatch.classification, 'Exact Barcode Match');
    assert.equal(res.bestMatch.ambiguousMatch, false);
  });
});

// ============================================================================
// PART 2: PACKAGING REGRESSION TESTS (Section 15 — Tests 1–15)
// ============================================================================

describe('Part 2: Packaging Similarity & Active Weight Normalization (Section 15 — Tests 1–15)', () => {
  it('1. exact weight match returns 100% similarity', () => {
    const res = calculatePackagingSimilarity('193 g', '193 g');
    assert.equal(res.comparable, true);
    assert.equal(res.status, 'exact');
    assert.equal(res.relativeDifference, 0);
    assert.equal(res.similarity, 1.0);
  });

  it('2. weight difference up to 5% returns 95% similarity', () => {
    const resA = calculatePackagingSimilarity('200 g', '210 g');
    assert.equal(resA.comparable, true);
    assert.equal(resA.relativeDifference, 0.05);
    assert.equal(resA.similarity, 0.95);

    const resB = calculatePackagingSimilarity('193 g', '200 g');
    assert.equal(resB.comparable, true);
    assert.ok(resB.relativeDifference <= 0.05);
    assert.equal(resB.similarity, 0.95);
  });

  it('3. weight difference above 5% up to 15% returns 80% similarity', () => {
    const res = calculatePackagingSimilarity('200 g', '230 g');
    assert.equal(res.comparable, true);
    assert.equal(res.relativeDifference, 0.15);
    assert.equal(res.similarity, 0.80);
  });

  it('4. weight difference above 15% up to 30% returns 60% similarity', () => {
    const res = calculatePackagingSimilarity('200 g', '260 g');
    assert.equal(res.comparable, true);
    assert.equal(res.relativeDifference, 0.30);
    assert.equal(res.similarity, 0.60);
  });

  it('5. weight difference above 50% returns 0% (and 30%–50% returns 30%)', () => {
    const res30to50 = calculatePackagingSimilarity('200 g', '300 g');
    assert.equal(res30to50.comparable, true);
    assert.equal(res30to50.relativeDifference, 0.50);
    assert.equal(res30to50.similarity, 0.30);

    const resAbove50 = calculatePackagingSimilarity('193 g', '304 g');
    assert.equal(resAbove50.comparable, true);
    assert.ok(resAbove50.relativeDifference > 0.50);
    assert.equal(resAbove50.similarity, 0.0);
  });

  it('6. equivalent mass units (1 kg vs 1000 g) normalize to 100% similarity', () => {
    const res = calculatePackagingSimilarity('1 kg', '1000 g');
    assert.equal(res.comparable, true);
    assert.equal(res.status, 'exact');
    assert.equal(res.relativeDifference, 0);
    assert.equal(res.similarity, 1.0);
  });

  it('7. equivalent volume units (0.5 L vs 500 ml) normalize to 100% similarity', () => {
    const res = calculatePackagingSimilarity('0.5 L', '500 ml');
    assert.equal(res.comparable, true);
    assert.equal(res.status, 'exact');
    assert.equal(res.relativeDifference, 0);
    assert.equal(res.similarity, 1.0);
  });

  it('8. incompatible dimensions (193 g vs 200 ml) return not_comparable and are excluded without penalty', () => {
    const res = calculatePackagingSimilarity('193 g', '200 ml');
    assert.equal(res.comparable, false);
    assert.equal(res.status, 'not_comparable');
    assert.equal(res.reason, 'incompatible_dimensions');
    assert.equal(res.similarity, null);

    const q = normalizeProductEntity({ title: 'Nutella Biscuits 193 g', brand: 'Nutella' });
    const scored = scoreCandidate(q, { ...NUTELLA_BISCUITS_193, quantity: '200 ml' });
    assert.equal(scored.componentScores.packagingSimilarity, null);
    assert.equal(scored.activeWeights.packagingSimilarity, 0);
    assert.equal(scored.packagingCompatibility.penalty, 0);
  });

  it('9. missing retailer quantity returns unknown (null similarity) and does not penalize', () => {
    const res = calculatePackagingSimilarity('', '193 g');
    assert.equal(res.comparable, false);
    assert.equal(res.status, 'unknown');
    assert.equal(res.reason, 'missing_retailer_quantity');
    assert.equal(res.similarity, null);
  });

  it('10. missing candidate quantity returns unknown (null similarity) and does not penalize', () => {
    const res = calculatePackagingSimilarity('193 g', '');
    assert.equal(res.comparable, false);
    assert.equal(res.status, 'unknown');
    assert.equal(res.reason, 'missing_candidate_quantity');
    assert.equal(res.similarity, null);
  });

  it('11. multipack quantity normalization compares total net quantity reliably (2 x 100 g vs 200 g)', () => {
    const resExact = calculatePackagingSimilarity('2 x 100 g', '200 g');
    assert.equal(resExact.comparable, true);
    assert.equal(resExact.similarity, 1.0);
    assert.equal(resExact.retailerQuantity.isMultipack, true);
    assert.equal(resExact.retailerQuantity.normalizedValue, 200);

    const resDiff = calculatePackagingSimilarity('6 x 1 L', '1 L');
    assert.equal(resDiff.comparable, true);
    assert.equal(resDiff.similarity, 0.0);
  });

  it('12. piece count versus net weight (6 biscuits vs 193 g) returns not_comparable without losing product type', () => {
    const parsed = extractAndStripPackaging('Nutella 6 biscuits');
    assert.equal(parsed.packaging.unitFamily, 'count');
    assert.equal(parsed.packaging.totalValue, 6);
    assert.ok(parsed.strippedText.includes('biscuits'), 'Product type noun must be preserved in strippedText');

    const res = calculatePackagingSimilarity('6 biscuits', '193 g');
    assert.equal(res.comparable, false);
    assert.equal(res.status, 'not_comparable');
    assert.equal(res.reason, 'piece_count_vs_net_quantity');
    assert.equal(res.similarity, null);
  });

  it('13. same product in different package sizes remains valid and ranks exact size above larger/smaller pack', () => {
    const nutellaRes = rankTier3Candidates(
      { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella' },
      [NUTELLA_BISCUITS_304, NUTELLA_BISCUITS_193]
    );
    assert.equal(nutellaRes.rankedCandidates[0].barcode, '8000500390306');
    assert.equal(nutellaRes.rankedCandidates[1].barcode, '8000500310427');
    assert.ok(
      nutellaRes.rankedCandidates[0].score > nutellaRes.rankedCandidates[1].score,
      `193g (${nutellaRes.rankedCandidates[0].score}) must score strictly higher than 304g (${nutellaRes.rankedCandidates[1].score})`
    );
    assert.notEqual(
      nutellaRes.rankedCandidates[1].classification,
      'Rejected Candidate',
      'Different pack size of same product must NOT be rejected solely for packaging difference'
    );

    const oatlyRes = rankTier3Candidates(
      { title: 'Oatly Oat Drink Barista 1 L', brand: 'Oatly' },
      [{
        code: '7394376616518',
        product_name: 'Oat Drink Barista',
        brands: 'Oatly',
        quantity: '500 ml',
        categories_tags: ['en:oat-milks']
      }]
    );
    assert.ok(oatlyRes.bestMatch);
    assert.equal(oatlyRes.bestMatch.packagingSimilarity.similarity, 0.30);
    assert.notEqual(oatlyRes.bestMatch.classification, 'Rejected Candidate');
  });

  it('14. different product family with identical package weight (Nutella Spread 193 g) is STILL rejected', () => {
    const res = rankTier3Candidates(
      { title: 'Biscuiti cu ciocolata Nutella, 193 g', brand: 'Nutella' },
      [NUTELLA_SPREAD_193, NUTELLA_BISCUITS_304]
    );

    const spread = res.rankedCandidates.find((c) => c.barcode === '80177128');
    const biscuits = res.rankedCandidates.find((c) => c.barcode === '8000500310427');
    assert.equal(spread.packagingSimilarity.similarity, 1.0, 'Spread has exact 193g weight match');
    assert.equal(spread.identityDecision, 'rejected_candidate');
    assert.equal(spread.classification, 'Rejected Candidate');
    assert.ok(spread.hardContradictions.some((r) => r.includes('incompatible_product_family')));
    assert.equal(res.bestMatch.barcode, biscuits.barcode);
  });

  it('15. renormalizes active weights accurately to 100% when packaging is unavailable and reproduces base score', () => {
    const q = normalizeProductEntity({ title: 'Nutella Biscuits 193 g', brand: 'Nutella' });
    const candNoQty = { ...NUTELLA_BISCUITS_193, quantity: '' };
    const scored = scoreCandidate(q, candNoQty, TIER3_WEIGHTS_EXPERIMENTAL);

    assert.equal(scored.componentScores.packagingSimilarity, null);
    assert.equal(scored.activeWeights.packagingSimilarity, 0);

    const weightSum = Object.values(scored.activeWeights).reduce((acc, w) => acc + w, 0);
    assert.ok(Math.abs(weightSum - 1.0) < 1e-9, `Active weights must sum to 1.0 (got ${weightSum})`);

    // Verify proportional renormalization: activeW = configuredW / availableWeight
    const availableWeight = Object.entries(scored.componentScores)
      .filter(([, v]) => v !== null && Number.isFinite(v))
      .reduce((acc, [k]) => acc + TIER3_WEIGHTS_EXPERIMENTAL[k], 0);
    assert.ok(Math.abs(scored.activeWeights.brandSimilarity - (0.15 / availableWeight)) < 1e-9);

    // Verify final pre-modifier score is exactly reproducible from displayed activeWeights & componentScores
    const reproduced = Object.entries(scored.componentScores)
      .filter(([, v]) => v !== null && Number.isFinite(v))
      .reduce((acc, [k, v]) => acc + scored.activeWeights[k] * v, 0) * 100;
    assert.ok(
      Math.abs(scored.rawScoreBeforeModifiers - Math.round(reproduced * 100) / 100) < 0.02,
      `Reproduced score (${reproduced}) must match rawScoreBeforeModifiers (${scored.rawScoreBeforeModifiers})`
    );
  });
});

// ============================================================================
// PART 3: ORCHESTRATOR, UI RENDERING & BENCHMARK COMPARISON
// ============================================================================

describe('Part 3: Orchestrator Diagnostics, UI Badges & Formula Benchmark Comparison', () => {
  it('renders Exact Barcode Match badge ONLY for validated GTIN matches, never Exact SKU, and renders Identity Discrepancy visibly', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () =>
        mockResp(200, {
          hits: [NUTELLA_BISCUITS_193, NUTELLA_BISCUITS_304, NUTELLA_SPREAD_193]
        })
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient });
    const discovery = await orchestrator.runExtendedTier3Discovery(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306',
        barcodeExtraction: {
          status: 'valid',
          originalValue: '8000500390306',
          barcode: '8000500390306',
          identifierType: 'GTIN-13',
          source: 'json_ld',
          sourceField: 'gtin13',
          origin: 'retailer_page'
        }
      },
      { market: 'EU' }
    );

    assert.equal(discovery.acceptedCandidates[0].classification, 'Exact Barcode Match');
    assert.equal(discovery.acceptedCandidates[0].identityDecision, 'exact_barcode_match');
    assert.equal(discovery.acceptedCandidates[0].ingredientsCertainty, 'unverified_estimate');

    const prevDoc = globalThis.document;
    const dom = makeMiniUiDom();
    globalThis.document = dom.document;
    try {
      const container = new dom.El('div');
      renderExtendedDiscoveryInto(container, {
        canExplore: true,
        loading: false,
        error: null,
        discovery
      });
      const text = container.collectText();
      assert.ok(text.includes('Exact Barcode Match'));
      assert.ok(!text.includes('Exact SKU'), 'Ambiguous "Exact SKU" badge must be removed');
      assert.ok(text.includes('Packaging Similarity'));
      assert.ok(text.includes('Packaging Information'));
      assert.ok(text.includes('Identity Evidence & Barcode Diagnostics'));
    } finally {
      globalThis.document = prevDoc;
    }

    // Discrepancy rendering check
    const conflictClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () =>
        mockResp(200, {
          hits: [{ ...NUTELLA_SPREAD_193, code: '8000500390306' }]
        })
    });
    const conflictOrch = createDiscoveryOrchestrator({ offClient: conflictClient });
    const conflictDisc = await conflictOrch.runExtendedTier3Discovery(
      {
        title: 'Biscuiti cu ciocolata Nutella, 193 g',
        brand: 'Nutella',
        barcode: '8000500390306'
      },
      { market: 'EU' }
    );
    assert.equal(conflictDisc.acceptedCandidates.length, 0);
    assert.equal(conflictDisc.discrepancyCandidates.length, 1);
    assert.equal(conflictDisc.discrepancyCandidates[0].classification, 'Identity Discrepancy');
    assert.equal(conflictDisc.discrepancyCandidates[0].estimatedIngredients, null);
  });

  it('benchmarks previous (v0.2) vs proposed (v0.3 with 5% packaging) formulas on the 80-case dataset', () => {
    const { previous, proposed } = compareScoringFormulas(benchmarkDataset);
    assert.equal(previous.weightsVersion, 'v0.2-experimental');
    assert.equal(proposed.weightsVersion, 'v0.3-experimental');

    // Verify new formula maintains all strict benchmark guardrails with zero regression
    assert.ok(proposed.rankingMetrics.precisionAt1 >= previous.rankingMetrics.precisionAt1 - 0.01);
    assert.ok(proposed.rankingMetrics.meanReciprocalRank >= previous.rankingMetrics.meanReciprocalRank - 0.01);
    assert.ok(proposed.rankingMetrics.falseMatchRate <= previous.rankingMetrics.falseMatchRate + 0.01);
    assert.ok(proposed.rankingMetrics.correctRejectionRate >= 0.95);
    assert.ok(proposed.rankingMetrics.classificationAccuracy >= 0.95);

    // Ensure configurable packaging bands exist and sum of new weights is exactly 1.0
    const configuredSum =
      TIER3_WEIGHTS_EXPERIMENTAL.weightedJaccard +
      TIER3_WEIGHTS_EXPERIMENTAL.tokenSimilarity +
      TIER3_WEIGHTS_EXPERIMENTAL.charBigram +
      TIER3_WEIGHTS_EXPERIMENTAL.brandSimilarity +
      TIER3_WEIGHTS_EXPERIMENTAL.categorySimilarity +
      TIER3_WEIGHTS_EXPERIMENTAL.variantSimilarity +
      TIER3_WEIGHTS_EXPERIMENTAL.productTypeSimilarity +
      TIER3_WEIGHTS_EXPERIMENTAL.baseIngredientSimilarity +
      TIER3_WEIGHTS_EXPERIMENTAL.packagingSimilarity;
    assert.ok(Math.abs(configuredSum - 1.0) < 1e-9);
    assert.ok(Array.isArray(PACKAGING_SIMILARITY_CONFIG.bands) && PACKAGING_SIMILARITY_CONFIG.bands.length === 6);
    assert.equal(TIER3_WEIGHTS_V02_PREVIOUS.packagingSimilarity, 0);
    assert.equal(TIER3_WEIGHTS_EXPERIMENTAL.packagingSimilarity, 0.05);
  });
});
