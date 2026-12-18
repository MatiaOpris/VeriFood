/**
 * VeriFood v2 — Tier 3 Two-Stage Benchmark Evaluation Runner
 *
 * Evaluates two distinct stages cleanly:
 *  Stage 1 (Retrieval): Recall@K, correct candidate retrieval rate, API queries per product,
 *                       and candidate pool size against a simulated OFF index built from the corpus.
 *                       Unretrieved correct candidates count strictly as retrieval failures,
 *                       never as ranking failures.
 *  Stage 2 (Ranking):   Precision@1, Recall@1, Recall@3, Mean Reciprocal Rank (MRR),
 *                       False Match Rate (FMR), Correct Rejection Rate, and
 *                       Strong/Possible/Weak/Rejected classification accuracy.
 */

import fs from 'node:fs';
import {
  TIER3_WEIGHTS_EXPERIMENTAL,
  TIER3_WEIGHTS_V02_PREVIOUS,
  buildSearchQueries,
  deduplicateCandidates,
  normalizeProductEntity,
  normalizeUnicode,
  rankTier3Candidates
} from '../../src/features/discovery/services/fuzzy-matcher.js';
import { compareIngredientFingerprints, parseRawIngredientsToTree } from '../../src/features/ingredients/services/ingredient-analyzer.js';

function buildSimulatedOffCorpus(dataset) {
  const byCode = new Map();
  for (const tc of dataset.cases) {
    for (const p of tc.candidatePool || []) {
      if (!p?.code) continue;
      const key = String(p.code).replace(/\D/g, '');
      if (!key) continue;
      if (!byCode.has(key)) byCode.set(key, p);
    }
  }
  return [...byCode.values()].map((prod) => {
    const searchableText = normalizeUnicode([
      prod.product_name,
      prod.product_name_en,
      prod.generic_name,
      prod.brands,
      ...(prod.brands_tags || []),
      ...(prod.categories_tags || []),
      ...(prod.labels_tags || []),
      prod.quantity
    ]
      .filter(Boolean)
      .join(' '))
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const tokenSet = new Set(searchableText.split(/\s+/).filter(Boolean));
    return { prod, searchableText, tokenSet };
  });
}

function querySimulatedOffCorpus(corpus, queryObj, pageSize = 20) {
  const rawTerms = queryObj.type === 'v2_structured'
    ? [queryObj.brandTag, queryObj.categoryTag].filter(Boolean).join(' ')
    : queryObj.query || '';

  const tokens = normalizeUnicode(rawTerms)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) return [];

  const scoredHits = [];
  for (const entry of corpus) {
    let matched = 0;
    for (const tok of tokens) {
      if (entry.tokenSet.has(tok) || entry.searchableText.includes(tok)) {
        matched++;
      }
    }
    // Mirror OFF full-text retrieval: require all tokens for short queries (<=2), or >= ceil(0.75 * len) for longer queries
    const minNeeded = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.75);
    if (matched >= minNeeded) {
      scoredHits.push({ prod: entry.prod, ratio: matched / tokens.length, matched });
    }
  }

  scoredHits.sort((a, b) => (b.ratio - a.ratio) || (b.matched - a.matched));
  return scoredHits.slice(0, pageSize).map((h) => ({ ...h.prod, _retrievedByQuery: rawTerms }));
}

function isClassificationAccurate(tc, best) {
  if (tc.expectedOutcome === 'reject_all') {
    return !best || best.classification === 'Rejected Candidate' || best.classification === 'Identity Discrepancy';
  }
  if (!best) return false;
  const acceptable = new Set(tc.acceptableBarcodes);
  if (!acceptable.has(best.barcode)) return false;

  if (tc.expectedOutcome === 'exact_barcode_match') {
    return best.identityDecision === 'exact_barcode_match';
  }
  if (tc.expectedMaxClassification === 'Possible Candidate') {
    return best.classification === 'Possible Candidate' || best.classification === 'Weak Candidate';
  }
  if (tc.expectedOutcome === 'match_exact') {
    return (
      best.classification === 'Exact Barcode Match' ||
      best.classification === 'Strong Candidate' ||
      best.classification === 'Possible Candidate'
    );
  }
  if (tc.expectedOutcome === 'match_family') {
    return best.classification === 'Possible Candidate' || best.classification === 'Weak Candidate';
  }
  return best.classification !== 'Rejected Candidate' && best.classification !== 'Identity Discrepancy';
}

export function evaluateBenchmarkDataset(
  dataset,
  { maxQueries = 4, recallK = 10, weights = TIER3_WEIGHTS_EXPERIMENTAL } = {}
) {
  const corpus = buildSimulatedOffCorpus(dataset);

  let totalCases = 0;
  let positiveCases = 0;
  let negativeCases = 0;

  // Stage 1: Retrieval metrics
  let totalPlannedQueries = 0;
  let totalRetrievedPoolSize = 0;
  let retrievedPositiveHits = 0;
  let retrievedWithinKHits = 0;
  const retrievalFailures = [];

  // Stage 2: Ranking metrics (evaluated on case candidatePool + separately on retrieved pools)
  let acceptedStrongOrPossible = 0;
  let correctStrongOrPossible = 0;
  let falseMatchesStrong = 0;
  let falseMatchesPossible = 0;
  let falseMatchesAny = 0;

  let recallAt1Hits = 0;
  let recallAt3Hits = 0;
  let mrrSum = 0;
  let negativeRejected = 0;
  let coveredCases = 0;
  let classificationAccurateCount = 0;
  const classificationCounts = {
    'Exact Barcode Match': 0,
    'Strong Candidate': 0,
    'Possible Candidate': 0,
    'Weak Candidate': 0,
    'Identity Discrepancy': 0,
    'Rejected Candidate': 0
  };

  // Barcode & packaging specific diagnostics
  let barcodeCasesTotal = 0;
  let barcodeCasesAccurate = 0;
  let packagingEvaluatedCandidates = 0;
  let packagingComparableCandidates = 0;
  let packagingDifferentiatedCases = 0;
  let packagingDifferentiatedCorrect = 0;

  // End-to-end ranking strictly conditioned on successful retrieval
  let retrievedThenRankedTop1Hits = 0;

  const ingredientJaccards = [];
  const byLanguage = {};
  const byMarket = {};
  const byStratum = {};
  const failures = [];

  const touchSlice = (map, key) => {
    if (!map[key]) {
      map[key] = { total: 0, positive: 0, negative: 0, recall1: 0, falseMatches: 0, negRejected: 0, retrievedPos: 0 };
    }
    return map[key];
  };

  for (const tc of dataset.cases) {
    totalCases++;
    const isPositive = tc.expectedOutcome !== 'reject_all';
    const langSlice = touchSlice(byLanguage, tc.language);
    const mktSlice = touchSlice(byMarket, tc.market);
    const stratumSlice = touchSlice(byStratum, tc.stratum);
    langSlice.total++;
    mktSlice.total++;
    stratumSlice.total++;

    // --- Stage 1: Retrieval against simulated OFF corpus ---
    const queryEntity = normalizeProductEntity(tc.retailerListing);
    const plannedQueries = buildSearchQueries(queryEntity, { maxQueries });
    totalPlannedQueries += plannedQueries.length;

    const rawRetrieved = [];
    for (const q of plannedQueries) {
      rawRetrieved.push(...querySimulatedOffCorpus(corpus, q, 20));
    }
    const retrievedPool = deduplicateCandidates(rawRetrieved);
    totalRetrievedPoolSize += retrievedPool.length;

    const acceptable = new Set(tc.acceptableBarcodes);
    if (isPositive) {
      const foundIdx = retrievedPool.findIndex((c) => acceptable.has(String(c.code)));
      if (foundIdx >= 0) {
        retrievedPositiveHits++;
        langSlice.retrievedPos++;
        mktSlice.retrievedPos++;
        stratumSlice.retrievedPos++;
        if (foundIdx < recallK) retrievedWithinKHits++;

        const e2eRes = rankTier3Candidates(tc.retailerListing, retrievedPool, weights);
        if (e2eRes.bestMatch && acceptable.has(e2eRes.bestMatch.barcode)) {
          retrievedThenRankedTop1Hits++;
        }
      } else {
        retrievalFailures.push({
          caseId: tc.caseId,
          stratum: tc.stratum,
          queries: plannedQueries.map((q) => q.query),
          poolSize: retrievedPool.length
        });
      }
    }

    // --- Stage 2: Ranking on benchmark candidatePool ---
    const res = rankTier3Candidates(tc.retailerListing, tc.candidatePool, weights);
    const best = res.bestMatch;
    const nonRejected = res.rankedCandidates.filter(
      (c) => c.identityDecision !== 'rejected_candidate' && c.identityDecision !== 'identity_discrepancy'
    );

    if (tc.retailerListing?.barcode) {
      barcodeCasesTotal++;
      if (isClassificationAccurate(tc, best)) barcodeCasesAccurate++;
    }

    for (const c of res.rankedCandidates) {
      packagingEvaluatedCandidates++;
      if (c.packagingSimilarity?.comparable) packagingComparableCandidates++;
    }

    // Detect cases where multiple non-rejected candidates have comparable, distinct packaging sizes
    const comparableAccepted = nonRejected.filter((c) => c.packagingSimilarity?.comparable);
    if (isPositive && comparableAccepted.length >= 2) {
      const distinctSizes = new Set(comparableAccepted.map((c) => c.packagingSimilarity.candidateQuantity?.normalizedValue));
      if (distinctSizes.size >= 2) {
        packagingDifferentiatedCases++;
        if (best && acceptable.has(best.barcode)) {
          packagingDifferentiatedCorrect++;
        }
      }
    }

    const topClass = best ? best.classification : 'Rejected Candidate';
    classificationCounts[topClass] = (classificationCounts[topClass] || 0) + 1;
    if (isClassificationAccurate(tc, best)) {
      classificationAccurateCount++;
    }

    if (best) coveredCases++;

    if (isPositive) {
      positiveCases++;
      langSlice.positive++;
      mktSlice.positive++;
      stratumSlice.positive++;

      const top1Correct = Boolean(best && acceptable.has(best.barcode));
      const top3Correct = nonRejected.slice(0, 3).some((c) => acceptable.has(c.barcode));

      // MRR over non-rejected ranked list
      const correctRankIdx = nonRejected.findIndex((c) => acceptable.has(c.barcode));
      if (correctRankIdx >= 0) {
        mrrSum += 1 / (correctRankIdx + 1);
      }

      if (top1Correct) {
        recallAt1Hits++;
        langSlice.recall1++;
        mktSlice.recall1++;
        stratumSlice.recall1++;
      } else {
        failures.push({
          caseId: tc.caseId,
          stratum: tc.stratum,
          reason: best ? `wrong_match:${best.barcode}(${best.classification})` : 'missed_positive'
        });
      }
      if (top3Correct) recallAt3Hits++;

      if (best && (best.classification === 'Strong Candidate' || best.classification === 'Possible Candidate')) {
        acceptedStrongOrPossible++;
        if (top1Correct) correctStrongOrPossible++;
        else {
          falseMatchesAny++;
          if (best.classification === 'Strong Candidate') falseMatchesStrong++;
          else falseMatchesPossible++;
          langSlice.falseMatches++;
          mktSlice.falseMatches++;
          stratumSlice.falseMatches++;
        }
      }

      if (best && tc.expectedMaxClassification === 'Possible Candidate' && best.classification === 'Strong Candidate') {
        failures.push({
          caseId: tc.caseId,
          stratum: tc.stratum,
          reason: `exceeded_max_classification:${best.classification}`
        });
      }

      // Ingredient consistency diagnostic when both retailer & candidate have ingredients
      if (best && tc.retailerListing.ingredientsText && best.candidate?.ingredients_text) {
        const rTree = parseRawIngredientsToTree(tc.retailerListing.ingredientsText).tree;
        const cTree = parseRawIngredientsToTree(best.candidate.ingredients_text).tree;
        const fp = compareIngredientFingerprints(rTree, cTree);
        if (fp.status === 'available' && fp.ingredientJaccard !== null) {
          ingredientJaccards.push(fp.ingredientJaccard);
        }
      }
    } else {
      negativeCases++;
      langSlice.negative++;
      mktSlice.negative++;
      stratumSlice.negative++;

      if (!best) {
        negativeRejected++;
        langSlice.negRejected++;
        mktSlice.negRejected++;
        stratumSlice.negRejected++;
      } else {
        falseMatchesAny++;
        langSlice.falseMatches++;
        mktSlice.falseMatches++;
        stratumSlice.falseMatches++;
        if (best.classification === 'Strong Candidate') {
          acceptedStrongOrPossible++;
          falseMatchesStrong++;
        } else if (best.classification === 'Possible Candidate') {
          acceptedStrongOrPossible++;
          falseMatchesPossible++;
        }
        failures.push({
          caseId: tc.caseId,
          stratum: tc.stratum,
          reason: `false_positive:${best.barcode}(${best.classification}:${best.score})`
        });
      }
    }
  }

  const round3 = (n) => Math.round(n * 1000) / 1000;

  const precisionAt1 = acceptedStrongOrPossible > 0
    ? round3(correctStrongOrPossible / acceptedStrongOrPossible)
    : 1;
  const recallAt1 = positiveCases > 0 ? round3(recallAt1Hits / positiveCases) : 0;
  const recallAt3 = positiveCases > 0 ? round3(recallAt3Hits / positiveCases) : 0;
  const meanReciprocalRank = positiveCases > 0 ? round3(mrrSum / positiveCases) : 0;
  const falseMatchRate = negativeCases > 0 ? round3(falseMatchesAny / negativeCases) : 0;
  const falseMatchRateStrong = negativeCases > 0 ? round3(falseMatchesStrong / negativeCases) : 0;
  const rejectionRate = negativeCases > 0 ? round3(negativeRejected / negativeCases) : 1;
  const classificationAccuracy = totalCases > 0 ? round3(classificationAccurateCount / totalCases) : 0;
  const candidateCoverage = totalCases > 0 ? round3(coveredCases / totalCases) : 0;
  const ingredientConsistency = ingredientJaccards.length > 0
    ? round3(ingredientJaccards.reduce((a, b) => a + b, 0) / ingredientJaccards.length)
    : null;

  const retrievalMetrics = {
    recallAtK: positiveCases > 0 ? round3(retrievedWithinKHits / positiveCases) : 0,
    k: recallK,
    correctCandidateRetrievalRate: positiveCases > 0 ? round3(retrievedPositiveHits / positiveCases) : 0,
    avgQueriesPerProduct: totalCases > 0 ? round3(totalPlannedQueries / totalCases) : 0,
    avgCandidatePoolSize: totalCases > 0 ? round3(totalRetrievedPoolSize / totalCases) : 0,
    endToEndRankingPrecisionGivenRetrieved: retrievedPositiveHits > 0
      ? round3(retrievedThenRankedTop1Hits / retrievedPositiveHits)
      : 0,
    retrievalFailureCount: retrievalFailures.length
  };

  const rankingMetrics = {
    weightsVersion: weights.version || 'custom',
    precisionAt1,
    recallAt1,
    recallAt3,
    meanReciprocalRank,
    falseMatchRate,
    falseMatchRateStrong,
    rejectionRate,
    correctRejectionRate: rejectionRate,
    classificationAccuracy,
    classificationDistribution: classificationCounts,
    exactBarcodeIdentityAccuracy: barcodeCasesTotal > 0 ? round3(barcodeCasesAccurate / barcodeCasesTotal) : null,
    exactBarcodeCaseCount: barcodeCasesTotal,
    packagingComparisonAccuracy: packagingDifferentiatedCases > 0
      ? round3(packagingDifferentiatedCorrect / packagingDifferentiatedCases)
      : null,
    packagingDifferentiatedCaseCount: packagingDifferentiatedCases,
    packagingComparableCandidateRate: packagingEvaluatedCandidates > 0
      ? round3(packagingComparableCandidates / packagingEvaluatedCandidates)
      : 0,
    candidateCoverage,
    ingredientConsistency
  };

  return {
    weightsVersion: weights.version || 'custom',
    totalCases,
    positiveCases,
    negativeCases,
    retrievalMetrics,
    rankingMetrics,
    // Backwards-compatible `metrics` view
    metrics: rankingMetrics,
    byLanguage,
    byMarket,
    byStratum,
    retrievalFailures,
    failures
  };
}

export function compareScoringFormulas(dataset, options = {}) {
  const previous = evaluateBenchmarkDataset(dataset, { ...options, weights: TIER3_WEIGHTS_V02_PREVIOUS });
  const proposed = evaluateBenchmarkDataset(dataset, { ...options, weights: TIER3_WEIGHTS_EXPERIMENTAL });
  return { previous, proposed };
}

// Allow running directly via `node tests/benchmark/run-benchmark.js`
if (import.meta.url === `file://${process.argv[1]}`) {
  const dataset = JSON.parse(fs.readFileSync(new URL('./tier3-dataset.json', import.meta.url), 'utf8'));
  const comparison = compareScoringFormulas(dataset);
  console.log(JSON.stringify({
    previous: {
      weightsVersion: comparison.previous.weightsVersion,
      retrievalMetrics: comparison.previous.retrievalMetrics,
      rankingMetrics: comparison.previous.rankingMetrics,
      failures: comparison.previous.failures
    },
    proposed: {
      weightsVersion: comparison.proposed.weightsVersion,
      retrievalMetrics: comparison.proposed.retrievalMetrics,
      rankingMetrics: comparison.proposed.rankingMetrics,
      failures: comparison.proposed.failures
    }
  }, null, 2));
}
