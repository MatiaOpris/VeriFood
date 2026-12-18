import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  extractAndStripPackaging,
  normalizeProductEntity,
  rankTier3Candidates
} from '../src/features/discovery/services/fuzzy-matcher.js';
import { evaluateBenchmarkDataset } from './benchmark/run-benchmark.js';

const benchmarkDataset = JSON.parse(
  fs.readFileSync(new URL('./benchmark/tier3-dataset.json', import.meta.url), 'utf8')
);

describe('Tier 3 v0.2 Multilingual Normalization & Attribute Extraction', () => {
  it('strips packaging quantities while retaining normalized measurements', () => {
    const { strippedText, packaging } = extractAndStripPackaging('Oatly Haferdrink Barista 6 x 1L');
    assert.equal(packaging.state, 'known');
    assert.equal(packaging.packCount, 6);
    assert.equal(packaging.unitValue, 1000);
    assert.equal(packaging.unitFamily, 'volume');
    assert.ok(!strippedText.includes('1l'));
  });

  it('maps multilingual synonyms into canonical concepts and leaves ambiguous milk base unknown', () => {
    const de = normalizeProductEntity({ title: 'Oatly Haferdrink Barista 1L', brand: 'Oatly' });
    const ro = normalizeProductEntity({ title: 'Oatly Băutură de Ovăz Barista 1L', brand: 'Oatly' });
    assert.deepEqual(de.baseIngredient.value, ['oat']);
    assert.deepEqual(ro.baseIngredient.value, ['oat']);
    assert.equal(de.productType.value, 'plant_drink');
    assert.equal(ro.productType.value, 'plant_drink');

    // Ambiguous "milk" without dairy or plant context must stay unknown (Section 5.3.A & 8.3)
    const ambig = normalizeProductEntity({ title: 'BrandX Barista Milk 1L', brand: 'BrandX' });
    assert.equal(ambig.baseIngredient.state, 'unknown');
  });
});

describe('Tier 3 v0.2 Hard Contradictions, Soft Incompatibilities & Ambiguity Margin', () => {
  it('rejects disjoint known base ingredients and incompatible product types regardless of lexical overlap', () => {
    const res = rankTier3Candidates(
      { title: 'Alpro Oat Drink Barista 1L', brand: 'Alpro' },
      [
        { code: '1', product_name: 'Almond Drink Barista', brands: 'Alpro', quantity: '1 L' },
        { code: '2', product_name: 'Oat Yogurt Barista', brands: 'Alpro', quantity: '400 g' }
      ]
    );
    assert.equal(res.bestMatch, null);
    assert.ok(res.rankedCandidates[0].hardContradictions.length > 0);
    assert.ok(res.rankedCandidates[1].hardContradictions.length > 0);
  });

  it('treats barista vs light/skimmed as soft incompatibility rather than automatic hard contradiction', () => {
    const res = rankTier3Candidates(
      { title: 'Oatly Oat Drink Barista 1L', brand: 'Oatly' },
      [{ code: '7394376616303', product_name: 'Oat Drink Light', brands: 'Oatly', quantity: '1 L', categories_tags: ['en:oat-milks'] }]
    );
    assert.equal(res.rankedCandidates[0].hardContradictions.length, 0);
    assert.notEqual(res.rankedCandidates[0].classification, 'Strong Candidate');
  });

  it('does not treat espresso as contradictory to decaf', () => {
    const res = rankTier3Candidates(
      { title: 'Lavazza Espresso Decaf Coffee 250g', brand: 'Lavazza' },
      [{ code: '8000070012345', product_name: 'Espresso Decaf Coffee', brands: 'Lavazza', quantity: '250 g' }]
    );
    assert.ok(res.bestMatch);
    assert.equal(res.bestMatch.hardContradictions.length, 0);
  });

  it('evaluates product identity independently of ingredient availability', () => {
    const res = rankTier3Candidates(
      { title: 'Oatly Oat Drink Barista Edition 1L', brand: 'Oatly' },
      [
        { code: '7394376616501', product_name: 'Oat Drink Barista Edition', brands: 'Oatly', quantity: '1 L', categories_tags: ['en:oat-milks'] },
        { code: '5411188119098', product_name: 'Almond Drink Barista', brands: 'Alpro', quantity: '1 L', ingredients_text: 'Water, almond' }
      ]
    );
    assert.equal(res.bestMatch?.barcode, '7394376616501');
    assert.equal(res.bestMatch?.hasIngredients, false);
  });
});

describe('Tier 3 Labelled Benchmark Suite (80 Cases across 17 Strata — Retrieval & Ranking)', () => {
  it('meets strict retrieval, false-match-rate, MRR, and classification accuracy guardrails', () => {
    assert.ok(benchmarkDataset.cases.length >= 75, 'Benchmark must contain at least 75 labelled cases');
    const report = evaluateBenchmarkDataset(benchmarkDataset);

    // Stage 1: Retrieval guardrails
    assert.ok(
      report.retrievalMetrics.correctCandidateRetrievalRate >= 0.85,
      `Retrieval rate below target: ${report.retrievalMetrics.correctCandidateRetrievalRate} (retrievalFailures: ${JSON.stringify(report.retrievalFailures)})`
    );
    assert.ok(
      report.retrievalMetrics.avgQueriesPerProduct >= 1 && report.retrievalMetrics.avgQueriesPerProduct <= 4.5,
      `Unexpected avg queries per product: ${report.retrievalMetrics.avgQueriesPerProduct}`
    );

    // Stage 2: Ranking guardrails
    assert.ok(
      report.rankingMetrics.falseMatchRateStrong <= 0.02,
      `Strong FMR too high: ${report.rankingMetrics.falseMatchRateStrong} (failures: ${JSON.stringify(report.failures)})`
    );
    assert.ok(
      report.rankingMetrics.falseMatchRate <= 0.05,
      `Overall FMR too high: ${report.rankingMetrics.falseMatchRate} (failures: ${JSON.stringify(report.failures)})`
    );
    assert.ok(
      report.rankingMetrics.precisionAt1 >= 0.95,
      `Precision@1 below target: ${report.rankingMetrics.precisionAt1}`
    );
    assert.ok(
      report.rankingMetrics.meanReciprocalRank >= 0.95,
      `MRR below target: ${report.rankingMetrics.meanReciprocalRank}`
    );
    assert.ok(
      report.rankingMetrics.correctRejectionRate >= 0.95,
      `Rejection rate below target: ${report.rankingMetrics.correctRejectionRate}`
    );
    assert.ok(
      report.rankingMetrics.recallAt1 >= 0.90,
      `Recall@1 below target: ${report.rankingMetrics.recallAt1} (failures: ${JSON.stringify(report.failures)})`
    );
    assert.ok(
      report.rankingMetrics.classificationAccuracy >= 0.95,
      `Classification accuracy below target: ${report.rankingMetrics.classificationAccuracy}`
    );
  });
});
