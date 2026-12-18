import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeProvenance } from '../src/features/provenance/services/provenance-engine.js';

const v3Nested = JSON.parse(fs.readFileSync(new URL('./fixtures/off/v3-product-nested.json', import.meta.url), 'utf8'));

describe('Unified Multi-Dimension Report Engine (v2)', () => {
  it('returns Limited Data instead of punitive low grade when ingredients are unavailable, with non-accusatory US hormone wording', () => {
    const report = analyzeProvenance(
      {
        url: 'https://www.walmart.com/ip/ribeye-beef-steak/12345',
        title: 'Choice Angus Beef Ribeye Steak',
        brand: 'Generic Ranch',
        rawSnippet: 'Distributed by Walmart Inc., Bentonville, AR.'
      },
      null,
      { market: 'US' }
    );

    assert.equal(report.certainty.identityConfidence, 'direct_listing');
    assert.equal(report.certainty.ingredientsReliability, 'unavailable');
    assert.equal(report.summaryBadge, 'Limited Data');
    assert.equal(report.grade, null);
    assert.equal(report.provenanceProfile.originClarity, 'Vague Distributor Only');
    assert.equal(report.provenanceProfile.hormoneStatus.level, 'not_disclosed_us_context');
    assert.ok(report.provenanceProfile.hormoneStatus.detail.includes('Missing disclosure does not confirm hormone use'));
    assert.ok(!/contains hormones|full of hormones|injects hormones/i.test(JSON.stringify(report)));
  });

  it('uses OFF structured ingredients for Tier 2 barcode matches and runs diagnostic fingerprint cross-check when Tier 1 also has ingredients', () => {
    const report = analyzeProvenance(
      {
        url: 'https://shop.rewe.de/p/oatly-barista',
        title: 'Oatly Haferdrink Barista',
        brand: 'Oatly',
        barcode: '7394376616501',
        ingredients: 'Wasser, Hafer 10%, Rapsöl, Dikaliumphosphat, Calciumcarbonat, Salz.'
      },
      v3Nested.product,
      { market: 'EU' }
    );

    assert.equal(report.certainty.identityConfidence, 'exact_barcode_record');
    assert.equal(report.certainty.ingredientsReliability, 'retailer_declared');
    assert.equal(report.ingredientFingerprint.status, 'available');
    assert.ok(report.ingredientFingerprint.ingredientJaccard > 0.5);
    assert.equal(report.grade, 'A');
  });

  it('caps Tier 3 reports at Low (Estimated), sets unverified_estimate, and withholds A-E grade', () => {
    const fakeTier3 = {
      weightsVersion: 'v0.2-experimental',
      bestMatch: {
        candidate: v3Nested.product,
        barcode: '7394376616501',
        productName: 'Oat Drink Barista Edition',
        score: 86,
        classification: 'Strong Candidate',
        granularity: 'exact_sku_candidate',
        evidenceCoverage: 0.85,
        ambiguousMatch: false,
        sourceUrl: 'https://world.openfoodfacts.org/product/7394376616501',
        softNotes: []
      }
    };

    const report = analyzeProvenance(
      { title: 'Oatly Barista Oat Drink', brand: 'Oatly' },
      null,
      { market: 'EU', tier3Result: fakeTier3 }
    );

    assert.equal(report.certainty.identityConfidence, 'fuzzy_strong');
    assert.equal(report.certainty.ingredientsReliability, 'estimated_similar_product');
    assert.equal(report.certainty.ingredientsCertainty, 'unverified_estimate');
    assert.equal(report.certainty.reportConfidence, 'Low (Estimated)');
    assert.equal(report.summaryBadge, 'Est.');
    assert.equal(report.grade, null);
    assert.equal(report.ingredientProfile.score, null);
    assert.ok(report.ingredientProfile.estimatedScore !== null);
  });

  it('reflects jurisdiction differences accurately (E171 prohibited in EU vs permitted with conditions in US)', () => {
    const page = {
      title: 'Frosted Candy',
      ingredients: 'Sugar, water, titanium dioxide (E171), citric acid.'
    };
    const euReport = analyzeProvenance(page, null, { market: 'EU' });
    const usReport = analyzeProvenance(page, null, { market: 'US' });

    assert.equal(euReport.ingredientProfile.counts.prohibited, 1);
    assert.equal(usReport.ingredientProfile.counts.prohibited, 0);
    assert.equal(usReport.ingredientProfile.counts.permittedWithConditions, 1);
    assert.ok(euReport.notices.regulatory.some((n) => n.includes('Prohibited (EU)')));
  });
});
