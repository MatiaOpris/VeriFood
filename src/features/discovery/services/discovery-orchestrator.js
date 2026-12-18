/**
 * VeriFood v2 — Discovery Orchestrator
 *
 * Separates two independent workflows while sharing the exact same Open Food Facts
 * client, rate limiter, cache, ingredient analyzer, and Tier 3 v0.2 fuzzy matcher:
 *
 *  1. Standard Analysis: Tier 1 + Tier 2 + Ingredient Fingerprint Cross-Check
 *     (plus fallback Tier 3 only when both Tier 1 ingredients and Tier 2 are unavailable).
 *  2. Optional Extended Discovery (`runExtendedTier3Discovery`): User-initiated Tier 3
 *     that can run even when Tier 1 and Tier 2 succeed, without modifying or replacing
 *     the standard analysis, primary product identity, fingerprint, or A–E grade.
 *
 * Exposes explicit discovery completion statuses (`completed` | `partial` | `rate_limited` | `unavailable`),
 * accurate accounting of live requests vs. persistent/session cache hits vs. blocked/failed requests,
 * and explicit Fresh Search cache-bypass support that still respects rate limits and circuit breakers.
 */

import {
  buildSearchQueries,
  evaluateBarcodeIdentityConsistency,
  normalizeProductEntity,
  rankTier3Candidates
} from './fuzzy-matcher.js';
import { validateProductNameSearchInput } from './search-input-validator.js';
import { normalizeBarcode } from '../../../infrastructure/openfoodfacts/off-client.js';
import {
  analyzeIngredientTree,
  compareIngredientFingerprints,
  parseRawIngredientsToTree
} from '../../ingredients/services/ingredient-analyzer.js';
import { normalizeOffStructuredIngredients } from '../../ingredients/adapters/off-ingredient-normalizer.js';
import { analyzeProvenance } from '../../provenance/services/provenance-engine.js';
import { detectProductMarket } from '../../../market-detector.js';

export const TIER3_DEFAULT_QUERY_BUDGET = 5;

export const TIER3_UNCERTAINTY_WARNING =
  'Unverified estimate from a similar Open Food Facts product. Ingredients for this listing may differ. Verify on physical packaging.';

export function formatRateLimitNotice(res = {}) {
  const secs = Math.max(1, Math.ceil((res.retryAfterMs || 5_000) / 1000));
  if (res.errorCode === 'HTTP_429') {
    const headerNote = res.serverRetryAfterSec ? ` (Retry-After: ${res.serverRetryAfterSec}s)` : '';
    return `Open Food Facts rate-limited this search (HTTP 429)${headerNote} — try again in ${secs}s.`;
  }
  if (res.errorCode === 'HTTP_503') {
    const headerNote = res.serverRetryAfterSec ? ` (Retry-After: ${res.serverRetryAfterSec}s)` : '';
    return `Open Food Facts is temporarily busy (HTTP 503)${headerNote} — try again in ${secs}s.`;
  }
  if (res.errorCode === 'CIRCUIT_BREAKER_OPEN') {
    const reasonNote = res.circuitReason ? ` after ${res.circuitReason}` : '';
    return `Open Food Facts cooldown active${reasonNote} (${secs}s remaining) — fresh network requests are paused.`;
  }
  if (res.errorCode === 'RATE_LIMITED_LOCAL') {
    const limitNote = res.localBudgetLimit ? ` (${res.localBudgetLimit}/min)` : '';
    return `Local search rate budget reached${limitNote} to stay within Open Food Facts limits — try again in ${secs}s.`;
  }
  return `Paused briefly to stay within Open Food Facts rate limits — try again in ${secs}s.`;
}

function extractCandidateTree(offCandidate) {
  if (!offCandidate) return null;
  const structured = normalizeOffStructuredIngredients(offCandidate);
  if (structured.usable) {
    return { source: 'off_structured', tree: structured.tree, warnings: structured.warnings, rawText: structured.rawText };
  }
  const raw = offCandidate.ingredients_text || offCandidate.ingredients_text_en || '';
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = parseRawIngredientsToTree(raw, {
      source: 'off_raw_text',
      sourceRecordId: offCandidate.code ? String(offCandidate.code) : null
    });
    return { source: 'off_raw_text', tree: parsed.tree, warnings: parsed.warnings, rawText: parsed.rawText };
  }
  return null;
}

function makeDiscoveryCacheKey(pageInfo, market) {
  const entity = normalizeProductEntity({
    title: pageInfo.title || '',
    brand: pageInfo.brand || '',
    quantity: pageInfo.quantity || '',
    breadcrumbs: pageInfo.breadcrumbs || [],
    url: pageInfo.url || '',
    barcode: pageInfo.barcode || null,
    barcodeExtraction: pageInfo.barcodeExtraction || null,
    barcodeOrigin: pageInfo.barcodeOrigin || null,
    manualTier3: Boolean(pageInfo.manualTier3)
  });
  return [
    entity.brand.value || '',
    entity.canonicalTitle || '',
    entity.productType.value || '',
    entity.packaging?.raw || '',
    entity.barcodeEvidence?.normalizedGtin || '',
    entity.barcodeEvidence?.origin || 'none',
    market || 'AUTO'
  ].join('|').toLowerCase();
}

function computeResultOrigin({ discoveryStatus, sessionCacheHit, successfulLiveRequests, persistentCacheHits }) {
  if (sessionCacheHit) {
    return { resultOrigin: 'cached', sourceBadge: 'Cached' };
  }
  if (discoveryStatus === 'partial') {
    return { resultOrigin: 'partial', sourceBadge: 'Partial' };
  }
  if (discoveryStatus === 'rate_limited') {
    return { resultOrigin: 'rate_limited', sourceBadge: 'Rate Limited' };
  }
  if (discoveryStatus === 'unavailable') {
    return { resultOrigin: 'unavailable', sourceBadge: 'Unavailable' };
  }
  if (persistentCacheHits > 0 && successfulLiveRequests === 0) {
    return { resultOrigin: 'cached', sourceBadge: 'Cached' };
  }
  if (persistentCacheHits > 0 && successfulLiveRequests > 0) {
    return { resultOrigin: 'mixed', sourceBadge: 'Live + Cached' };
  }
  return { resultOrigin: 'live', sourceBadge: 'Live' };
}

function buildDiagnosticsPayload({
  pageInfo,
  entity,
  plannedQueries,
  executedQueries,
  offResponses,
  tier3Result,
  rawCandidateCount,
  cacheStatus,
  rateLimit
}) {
  return {
    retailerInput: {
      originalTitle: pageInfo.title || '',
      brand: pageInfo.brand || '',
      quantity: pageInfo.quantity || entity.quantity?.raw || '',
      url: pageInfo.url || '',
      breadcrumbs: Array.isArray(pageInfo.breadcrumbs) ? [...pageInfo.breadcrumbs] : [],
      detectedLanguage: entity.language,
      languageSource: entity.languageSource,
      barcodeEvidence: entity.barcodeEvidence || null
    },
    normalizedEntity: {
      canonicalTitle: entity.canonicalTitle,
      productType: entity.productType,
      productFamily: entity.productFamily,
      brandAliases: entity.brand?.aliases || [],
      descriptors: entity.descriptors?.value || [],
      quantity: entity.quantity,
      packaging: entity.packaging,
      barcodeEvidence: entity.barcodeEvidence || null,
      normalizationTrace: entity.normalizationTrace || []
    },
    plannedQueries: plannedQueries.map((q, idx) => ({
      order: idx + 1,
      query: q.query || '',
      brandTag: q.brandTag || null,
      categoryTag: q.categoryTag || null,
      strategy: q.strategy || 'unknown',
      type: q.type,
      executed: idx < executedQueries.length
    })),
    offResponses,
    retrievalSummary: {
      discoveryStatus: cacheStatus.discoveryStatus,
      plannedQueryCount: cacheStatus.plannedQueryCount,
      executedQueryCount: cacheStatus.executedQueryCount,
      remainingUnexecutedQueries: cacheStatus.remainingUnexecutedQueries,
      successfulLiveRequests: cacheStatus.successfulLiveRequests,
      persistentCacheHits: cacheStatus.persistentCacheHits,
      sessionCacheHits: cacheStatus.sessionCacheHits,
      rateLimitedRequests: cacheStatus.rateLimitedRequests,
      localRateLimitedRequests: cacheStatus.localRateLimitedRequests,
      serverRateLimitedRequests: cacheStatus.serverRateLimitedRequests,
      failedRequests: cacheStatus.failedRequests,
      rawCandidateCount,
      dedupedCandidateCount: tier3Result.rankedCandidates.length,
      acceptedCount: tier3Result.rankedCandidates.filter(
        (c) => c.identityDecision !== 'rejected_candidate' && c.identityDecision !== 'identity_discrepancy'
      ).length,
      discrepancyCount: tier3Result.rankedCandidates.filter((c) => c.identityDecision === 'identity_discrepancy').length,
      rejectedCount: tier3Result.rankedCandidates.filter((c) => c.identityDecision === 'rejected_candidate').length
    },
    candidateRanking: tier3Result.rankedCandidates.map((c, idx) => ({
      rank: idx + 1,
      barcode: c.barcode,
      productName: c.productName,
      brand: c.brand,
      categories: Array.isArray(c.candidate?.categories_tags) ? c.candidate.categories_tags : [],
      detectedProductType: c.productType,
      detectedProductFamily: c.productFamily,
      productTypeCompatibility: c.productTypeCompatibility,
      barcodeEvidence: c.barcodeEvidence,
      metadataConsistency: c.metadataConsistency,
      packagingSimilarity: c.packagingSimilarity,
      hardContradictions: c.hardContradictions,
      componentScores: c.componentScores,
      configuredWeights: c.configuredWeights,
      activeWeights: c.activeWeights,
      rawScoreBeforeModifiers: c.rawScoreBeforeModifiers,
      scoreModifiers: c.scoreModifiers,
      finalScore: c.score,
      fuzzyClassification: c.fuzzyClassification,
      identityDecision: c.identityDecision,
      finalClassification: c.classification,
      requiresVerification: Boolean(c.requiresVerification),
      rejectionReason: c.rejectionReason,
      retrievedByQueries: c.retrievedByQueries
    })),
    cacheStatus,
    rateLimit
  };
}

export function createDiscoveryOrchestrator({ offClient, interQueryDelayMs = 0, sleepFn = null }) {
  const sessionDiscoveryCache = new Map();
  const sleep = sleepFn || ((ms) => new Promise((r) => setTimeout(r, ms)));

  function formatQueryLabel(q) {
    if (q.type === 'v2_structured') {
      return `v2:${q.brandTag || ''}|${q.categoryTag || ''}`;
    }
    return q.query || '';
  }

  async function readCurrentSearchRateLimit(lastRateLimitInfo = null) {
    const liveStatus = typeof offClient.getRateLimitStatus === 'function'
      ? await offClient.getRateLimitStatus('search')
      : null;

    if (lastRateLimitInfo) {
      return {
        limited: true,
        source: lastRateLimitInfo.source || liveStatus?.blockedReason || null,
        errorCode: lastRateLimitInfo.errorCode || null,
        httpStatus: lastRateLimitInfo.httpStatus ?? null,
        retryAfterMs: lastRateLimitInfo.retryAfterMs ?? liveStatus?.retryAfterMs ?? null,
        retryAfterAt: lastRateLimitInfo.retryAfterAt ?? liveStatus?.retryAfterAt ?? null,
        serverRetryAfterSec: lastRateLimitInfo.serverRetryAfterSec ?? null,
        circuitOpen: Boolean(liveStatus?.circuitOpen || lastRateLimitInfo.source === 'off_server' || lastRateLimitInfo.source === 'circuit_breaker'),
        localBudgetUsed: liveStatus?.localBudgetUsed ?? null,
        localBudgetLimit: liveStatus?.localBudgetLimit ?? lastRateLimitInfo.localBudgetLimit ?? null
      };
    }

    return {
      limited: Boolean(liveStatus?.blockedReason),
      source: liveStatus?.blockedReason || null,
      errorCode: liveStatus?.circuitOpen
        ? 'CIRCUIT_BREAKER_OPEN'
        : liveStatus?.localBudgetExhausted
          ? 'RATE_LIMITED_LOCAL'
          : null,
      httpStatus: null,
      retryAfterMs: liveStatus?.retryAfterMs || 0,
      retryAfterAt: liveStatus?.retryAfterAt || null,
      serverRetryAfterSec: liveStatus?.circuitServerRetryAfterMs
        ? Math.ceil(liveStatus.circuitServerRetryAfterMs / 1000)
        : null,
      circuitOpen: Boolean(liveStatus?.circuitOpen),
      localBudgetUsed: liveStatus?.localBudgetUsed ?? null,
      localBudgetLimit: liveStatus?.localBudgetLimit ?? null
    };
  }

  async function executeOffQuery(q, { pageSize, bypassCache }) {
    if (q.type === 'search_a_licious' || q.type === 'search_a_licious_structured') {
      if (typeof offClient.searchSearchALicious === 'function') {
        const salRes = await offClient.searchSearchALicious(q.query, { pageSize, bypassCache });
        // Fallback to legacy keyword search ONLY for plain keyword queries on transport/server error (never on rate_limited!)
        if (
          q.type === 'search_a_licious' &&
          (salRes.status === 'network_error' || salRes.status === 'timeout' || salRes.status === 'api_error') &&
          typeof offClient.searchLegacyKeyword === 'function'
        ) {
          return offClient.searchLegacyKeyword(q.query, pageSize, { bypassCache });
        }
        return salRes;
      }
      if (q.type === 'search_a_licious_structured' && typeof offClient.searchStructuredV2 === 'function') {
        return offClient.searchStructuredV2({ brandTag: q.brandTag, categoryTag: q.categoryTag, pageSize, bypassCache });
      }
      return offClient.searchLegacyKeyword(q.query, pageSize, { bypassCache });
    }

    if (q.type === 'v2_structured') {
      return offClient.searchStructuredV2({ ...q, pageSize, bypassCache });
    }

    return offClient.searchLegacyKeyword(q.query, pageSize, { bypassCache });
  }

  /**
   * Executes the full planned multilingual search strategy within the coherent request budget,
   * collecting and deduplicating candidates across all planned queries BEFORE final ranking.
   * Never stops prematurely on an early Possible/Strong candidate; explicitly reports partial
   * or rate-limited completion if interrupted.
   */
  async function runTier3Waterfall(pageInfo, options = {}) {
    const maxQueries = Math.max(1, Math.min(6, options.maxQueries ?? TIER3_DEFAULT_QUERY_BUDGET));
    const pageSize = Math.max(5, Math.min(25, options.pageSize ?? 25));
    const delayMs = options.interQueryDelayMs ?? interQueryDelayMs;
    const freshSearch = Boolean(options.freshSearch || options.bypassCache);

    const entity = normalizeProductEntity({
      title: pageInfo.title || '',
      brand: pageInfo.brand || '',
      quantity: pageInfo.quantity || '',
      breadcrumbs: pageInfo.breadcrumbs || [],
      url: pageInfo.url || '',
      barcode: pageInfo.barcode || null,
      barcodeExtraction: pageInfo.barcodeExtraction || null,
      barcodeOrigin: pageInfo.barcodeOrigin || null,
      manualTier3: Boolean(pageInfo.manualTier3)
    });

    const plannedQueries = buildSearchQueries(entity, {
      maxQueries,
      includeStructuredSearch: options.includeStructuredSearch !== false,
      includeStructuredV2: Boolean(options.includeStructuredV2),
      includeQuantityQuery: options.includeQuantityQuery !== false
    });

    const collected = [];
    const executedQueries = [];
    const offResponses = [];
    let apiNotice = null;
    let staleOffline = false;
    let successfulLiveRequests = 0;
    let persistentCacheHits = 0;
    let rateLimitedRequests = 0;
    let localRateLimitedRequests = 0;
    let serverRateLimitedRequests = 0;
    let failedRequests = 0;
    let networkAttempts = 0;
    let lastRateLimitInfo = null;

    for (let i = 0; i < plannedQueries.length; i++) {
      const q = plannedQueries[i];

      if (delayMs > 0 && networkAttempts > 0) {
        await sleep(delayMs);
      }

      const res = await executeOffQuery(q, { pageSize, bypassCache: freshSearch });
      const qLabel = formatQueryLabel(q);
      const products = Array.isArray(res.products) ? res.products : [];
      const hitCount = products.length;
      const isCached = Boolean(res.cached);
      const isRateLimited = res.status === 'rate_limited';
      const isFailed =
        res.status === 'network_error' ||
        res.status === 'timeout' ||
        res.status === 'api_error' ||
        res.status === 'invalid_json';
      const isSuccess = !isRateLimited && !isFailed;
      const networkAttempted = typeof res.networkAttempted === 'boolean'
        ? res.networkAttempted
        : (!isCached && res.errorCode !== 'RATE_LIMITED_LOCAL' && res.errorCode !== 'CIRCUIT_BREAKER_OPEN');

      if (networkAttempted) networkAttempts++;

      if (isCached) {
        persistentCacheHits++;
      } else if (isRateLimited) {
        rateLimitedRequests++;
        if (res.rateLimitSource === 'off_server' || res.errorCode === 'HTTP_429' || res.errorCode === 'HTTP_503') {
          serverRateLimitedRequests++;
        } else {
          localRateLimitedRequests++;
        }
        lastRateLimitInfo = {
          source: res.rateLimitSource || (res.httpStatus ? 'off_server' : 'local_budget'),
          errorCode: res.errorCode || null,
          httpStatus: res.httpStatus ?? null,
          retryAfterMs: res.retryAfterMs ?? null,
          retryAfterAt: res.retryAfterAt ?? null,
          serverRetryAfterSec: res.serverRetryAfterSec ?? null,
          localBudgetLimit: res.localBudgetLimit ?? null
        };
      } else if (isFailed) {
        failedRequests++;
      } else if (isSuccess) {
        successfulLiveRequests++;
      }

      executedQueries.push({
        order: i + 1,
        ...q,
        adapter: res.adapter || q.type,
        httpStatus: isCached ? null : (res.httpStatus ?? null),
        status: res.status || 'ok',
        errorCode: res.errorCode || null,
        rateLimitSource: res.rateLimitSource || null,
        networkAttempted,
        cached: isCached,
        resultCount: hitCount
      });

      offResponses.push({
        order: i + 1,
        strategy: q.strategy || 'unknown',
        query: qLabel,
        adapter: res.adapter || q.type,
        endpoint: res.endpoint || null,
        params: res.params || null,
        httpStatus: isCached ? null : (res.httpStatus ?? null),
        responseStatus: res.status || 'ok',
        errorCode: res.errorCode || null,
        rateLimitSource: res.rateLimitSource || null,
        retryAfterMs: res.retryAfterMs ?? null,
        retryAfterAt: res.retryAfterAt ?? null,
        serverRetryAfterSec: res.serverRetryAfterSec ?? null,
        networkAttempted,
        resultCount: hitCount,
        returnedProductNames: products.map((p) => p.product_name || p.product_name_en || ''),
        returnedBarcodes: products.map((p) => String(p.code || '')),
        returnedBrands: products.map((p) => p.brands || ''),
        returnedCategories: products.map((p) => Array.isArray(p.categories_tags) ? p.categories_tags : []),
        cached: isCached,
        freshSearch
      });

      if (res.staleOffline) staleOffline = true;

      if (isRateLimited) {
        apiNotice = formatRateLimitNotice(res);
        break;
      }

      if (isFailed) {
        apiNotice = 'Open Food Facts could not be reached (offline, timeout, or API error). Showing available local data.';
        break;
      }

      if (hitCount > 0) {
        for (const prod of products) {
          collected.push({ ...prod, _retrievedByQuery: qLabel });
        }
      }
    }

    const finalResult = rankTier3Candidates(pageInfo, collected);
    const dedupedCount = finalResult.rankedCandidates.length;
    const plannedQueryCount = plannedQueries.length;
    const executedQueryCount = executedQueries.length;
    const remainingUnexecutedQueries = Math.max(0, plannedQueryCount - executedQueryCount);
    const successfulQueries = successfulLiveRequests + persistentCacheHits;

    let discoveryStatus = 'completed';
    if (plannedQueryCount === 0) {
      discoveryStatus = 'unavailable';
    } else if (rateLimitedRequests > 0) {
      discoveryStatus = dedupedCount > 0 ? 'partial' : 'rate_limited';
    } else if (failedRequests > 0) {
      discoveryStatus = dedupedCount > 0 ? 'partial' : 'unavailable';
    } else if (remainingUnexecutedQueries > 0) {
      discoveryStatus = 'partial';
    }

    if (discoveryStatus === 'partial' && apiNotice) {
      apiNotice = `Partial discovery (${successfulQueries}/${plannedQueryCount} planned queries completed before interruption). ${apiNotice}`;
    }

    const rateLimit = await readCurrentSearchRateLimit(lastRateLimitInfo);
    const fromCache =
      discoveryStatus === 'completed' &&
      persistentCacheHits > 0 &&
      successfulLiveRequests === 0 &&
      !freshSearch;

    const { resultOrigin, sourceBadge } = computeResultOrigin({
      discoveryStatus,
      sessionCacheHit: false,
      successfulLiveRequests,
      persistentCacheHits
    });

    const cacheStatus = {
      discoveryStatus,
      resultOrigin,
      sourceBadge,
      freshSearch,
      sessionCacheHit: false,
      sessionCacheHits: 0,
      allQueriesFromPersistentCache: fromCache,
      plannedQueryCount,
      executedQueryCount,
      remainingUnexecutedQueries,
      successfulLiveRequests,
      // Backwards-compatible alias strictly counting successful live requests (never blocked/failed/cached)
      liveNetworkFetches: successfulLiveRequests,
      persistentCacheHits,
      rateLimitedRequests,
      localRateLimitedRequests,
      serverRateLimitedRequests,
      failedRequests,
      retryAfterMs: rateLimit.retryAfterMs || null,
      retryAfterAt: rateLimit.retryAfterAt || null
    };

    const diagnostics = buildDiagnosticsPayload({
      pageInfo,
      entity,
      plannedQueries,
      executedQueries,
      offResponses,
      tier3Result: finalResult,
      rawCandidateCount: collected.length,
      cacheStatus,
      rateLimit
    });

    if (options.logDiagnostics) {
      console.info('[VeriFood Tier 3 Diagnostics]', JSON.stringify(diagnostics, null, 2));
    }

    return {
      discoveryStatus,
      resultOrigin,
      sourceBadge,
      tier3Result: finalResult,
      queryEntity: entity,
      plannedQueries,
      executedQueries,
      offResponses,
      rawCandidateCount: collected.length,
      dedupedCandidateCount: dedupedCount,
      diagnostics,
      cacheStatus,
      rateLimit,
      apiNotice,
      staleOffline,
      fromCache
    };
  }

  function hasUsableOffIngredients(prod) {
    if (!prod || typeof prod !== 'object') return false;
    if (normalizeOffStructuredIngredients(prod).usable) return true;
    const rawMain = typeof prod.ingredients_text === 'string' && prod.ingredients_text.trim().length > 0;
    const rawEn = typeof prod.ingredients_text_en === 'string' && prod.ingredients_text_en.trim().length > 0;
    return rawMain || rawEn;
  }

  /**
   * Tier 2 exact barcode lookup with safe same-barcode ingredient enrichment fallback.
   * If OFF v3 returns a product record with no usable structured or raw ingredients, attempts
   * a targeted same-barcode lookup on Search-a-licious (`code:"<gtin>"`). Only accepts an
   * enrichment declaration when:
   *  1. The returned record's validated GTIN exactly equals the queried barcode.
   *  2. Product metadata is consistent with the v3 record (and retailer pageInfo if given).
   *  3. Usable ingredients are present.
   * Never substitutes a different or similar product's ingredients.
   */
  async function lookupTier2Barcode(rawBarcode, { pageInfo = null, bypassCache = false } = {}) {
    const t2 = await offClient.getProductByBarcode(rawBarcode, { bypassCache });
    const defaultEnrichment = {
      attempted: false,
      used: false,
      matchedSameBarcode: false,
      identityConsistent: null,
      rejectedReason: null,
      endpoint: null,
      source: null,
      cached: false,
      matchedBarcode: null
    };

    if (t2.status !== 'found' || !t2.product) {
      return {
        ...t2,
        sameBarcodeEnrichment: defaultEnrichment
      };
    }

    if (hasUsableOffIngredients(t2.product)) {
      return {
        ...t2,
        sameBarcodeEnrichment: defaultEnrichment
      };
    }

    if (typeof offClient.searchSearchALicious !== 'function') {
      return {
        ...t2,
        sameBarcodeEnrichment: {
          ...defaultEnrichment,
          rejectedReason: 'enrichment_adapter_unavailable'
        }
      };
    }

    const targetNorm = normalizeBarcode(t2.product.code || t2.barcodeQueried || rawBarcode);
    if (!targetNorm.valid) {
      return {
        ...t2,
        sameBarcodeEnrichment: defaultEnrichment
      };
    }
    const targetGtinSet = new Set([targetNorm.normalized, ...targetNorm.variants]);
    const queryCode = t2.barcodeQueried || targetNorm.variants[0];

    const salRes = await offClient.searchSearchALicious(`code:"${queryCode}"`, {
      pageSize: 5,
      bypassCache
    });

    if (salRes.status === 'rate_limited' || salRes.status === 'network_error' || salRes.status === 'timeout' || salRes.status === 'api_error') {
      return {
        ...t2,
        sameBarcodeEnrichment: {
          ...defaultEnrichment,
          attempted: true,
          endpoint: salRes.endpoint || null,
          source: 'search_a_licious',
          cached: Boolean(salRes.cached),
          rejectedReason: salRes.errorCode || salRes.status
        }
      };
    }

    const hits = Array.isArray(salRes.products) ? salRes.products : [];
    const exactHit = hits.find((h) => {
      if (!h?.code) return false;
      const hNorm = normalizeBarcode(h.code);
      if (!hNorm.valid) return false;
      return hNorm.variants.some((v) => targetGtinSet.has(v));
    });

    if (!exactHit) {
      return {
        ...t2,
        sameBarcodeEnrichment: {
          ...defaultEnrichment,
          attempted: true,
          endpoint: salRes.endpoint || null,
          source: 'search_a_licious',
          cached: Boolean(salRes.cached),
          rejectedReason: hits.length > 0 ? 'different_barcode_returned' : 'no_matching_barcode_record'
        }
      };
    }

    if (!hasUsableOffIngredients(exactHit)) {
      return {
        ...t2,
        sameBarcodeEnrichment: {
          ...defaultEnrichment,
          attempted: true,
          matchedSameBarcode: true,
          matchedBarcode: String(exactHit.code),
          endpoint: salRes.endpoint || null,
          source: 'search_a_licious',
          cached: Boolean(salRes.cached),
          rejectedReason: 'enrichment_missing_ingredients'
        }
      };
    }

    // Verify metadata consistency against v3 record (and retailer pageInfo when available)
    const v3Title = t2.product.product_name || t2.product.product_name_en || '';
    const v3Check = v3Title
      ? evaluateBarcodeIdentityConsistency(
          {
            title: v3Title,
            brand: t2.product.brands || '',
            quantity: t2.product.quantity || '',
            breadcrumbs: t2.product.categories_tags || []
          },
          exactHit
        )
      : { consistent: true };

    const pageCheck = pageInfo?.title
      ? evaluateBarcodeIdentityConsistency(pageInfo, exactHit)
      : { consistent: true };

    if (!v3Check.consistent || !pageCheck.consistent) {
      return {
        ...t2,
        sameBarcodeEnrichment: {
          ...defaultEnrichment,
          attempted: true,
          matchedSameBarcode: true,
          identityConsistent: false,
          matchedBarcode: String(exactHit.code),
          endpoint: salRes.endpoint || null,
          source: 'search_a_licious',
          cached: Boolean(salRes.cached),
          rejectedReason: 'conflicting_product_metadata'
        }
      };
    }

    const enrichmentMeta = {
      attempted: true,
      used: true,
      matchedSameBarcode: true,
      identityConsistent: true,
      rejectedReason: null,
      endpoint: salRes.endpoint || null,
      source: 'search_a_licious',
      cached: Boolean(salRes.cached),
      matchedBarcode: String(exactHit.code)
    };

    const enrichedProduct = {
      ...t2.product,
      ...(Array.isArray(exactHit.ingredients) && exactHit.ingredients.length > 0
        ? { ingredients: exactHit.ingredients }
        : {}),
      ...(typeof exactHit.ingredients_text === 'string' && exactHit.ingredients_text.trim()
        ? { ingredients_text: exactHit.ingredients_text }
        : {}),
      ...(typeof exactHit.ingredients_text_en === 'string' && exactHit.ingredients_text_en.trim()
        ? { ingredients_text_en: exactHit.ingredients_text_en }
        : {}),
      _ingredientEnrichment: enrichmentMeta
    };

    return {
      ...t2,
      product: enrichedProduct,
      sameBarcodeEnrichment: enrichmentMeta
    };
  }

  /**
   * Standard Product Analysis: Tier 1 + Tier 2 + Ingredient Fingerprint Cross-Check.
   * Uses the same coherent Tier 3 query budget when fallback discovery is triggered.
   * Never runs Tier 3 automatically when Tier 1 or Tier 2 already succeeded.
   */
  async function runStandardAnalysis(pageInfo = {}, options = {}) {
    const allowTier3 = Boolean(options.allowTier3);
    const market = options.market || null;

    let offProduct = null;
    let tier2Status = 'skipped';
    let tier2Cached = false;
    let tier2Endpoint = null;
    let sameBarcodeEnrichment = null;
    let apiNotice = null;
    let staleOffline = false;
    let identityConsistency = null;
    let barcodeConflict = null;
    let barcodeVerification = {
      status: 'no_barcode',
      statusMessage: null,
      barcode: null,
      source: pageInfo.barcodeExtraction?.source || null,
      identifierType: pageInfo.barcodeExtraction?.identifierType || null,
      discrepancies: [],
      conflictingProduct: null
    };

    if (pageInfo.barcode) {
      const bcCheck = normalizeBarcode(pageInfo.barcode);
      if (!bcCheck.valid) {
        tier2Status = bcCheck.reason === 'variable_weight_prefix' ? 'rejected_variable_weight' : 'invalid_barcode';
        barcodeVerification = {
          status: tier2Status,
          statusMessage: tier2Status === 'rejected_variable_weight'
            ? 'Skipped in-store variable-weight barcode (GS1 prefix 20–29) to avoid local store collisions.'
            : 'Extracted page barcode failed GTIN validation.',
          barcode: String(pageInfo.barcode),
          source: pageInfo.barcodeExtraction?.source || null,
          identifierType: pageInfo.barcodeExtraction?.identifierType || null,
          discrepancies: [],
          conflictingProduct: null
        };
        if (tier2Status === 'rejected_variable_weight') {
          apiNotice = barcodeVerification.statusMessage;
        }
      } else {
        const t2 = await lookupTier2Barcode(bcCheck.variants[0], {
          pageInfo,
          bypassCache: Boolean(options.freshSearch)
        });
        tier2Status = t2.status;
        tier2Cached = Boolean(t2.cached);
        tier2Endpoint = t2.endpoint || null;
        sameBarcodeEnrichment = t2.sameBarcodeEnrichment || null;

        if (t2.status === 'found' && t2.product) {
          identityConsistency = evaluateBarcodeIdentityConsistency(pageInfo, t2.product);
          staleOffline = Boolean(t2.staleOffline);

          if (!identityConsistency.consistent) {
            // Identity conflict: NEVER silently substitute a conflicting OFF product
            tier2Status = 'identity_conflict';
            barcodeConflict = {
              barcode: String(t2.product.code || bcCheck.variants[0]),
              discrepancies: identityConsistency.discrepancies,
              offProductSummary: identityConsistency.offProductSummary,
              message: identityConsistency.summary
            };
            barcodeVerification = {
              status: 'identity_conflict',
              statusMessage: identityConsistency.summary,
              barcode: barcodeConflict.barcode,
              source: pageInfo.barcodeExtraction?.source || null,
              identifierType: pageInfo.barcodeExtraction?.identifierType || null,
              discrepancies: identityConsistency.discrepancies,
              conflictingProduct: identityConsistency.offProductSummary
            };
            offProduct = null;
          } else {
            const offHasIngredients = hasUsableOffIngredients(t2.product);
            const retailerHasIngredients = Boolean(pageInfo.ingredients && String(pageInfo.ingredients).trim());

            if (!offHasIngredients && !retailerHasIngredients && allowTier3 && pageInfo.title) {
              // Incomplete OFF record (no ingredients on OFF or retailer): keep barcode metadata and allow Tier 3 fallback
              tier2Status = 'incomplete_record';
              barcodeVerification = {
                status: 'incomplete_record',
                statusMessage: 'No usable exact barcode record found. Searching for similar products instead.',
                barcode: String(t2.product.code || bcCheck.variants[0]),
                source: pageInfo.barcodeExtraction?.source || null,
                identifierType: pageInfo.barcodeExtraction?.identifierType || null,
                discrepancies: ['off_record_missing_ingredients'],
                conflictingProduct: null
              };
              offProduct = null;
            } else {
              offProduct = t2.product;
              barcodeVerification = {
                status: 'exact_match',
                statusMessage: 'Exact barcode record found.',
                barcode: String(t2.product.code || bcCheck.variants[0]),
                source: pageInfo.barcodeExtraction?.source || null,
                identifierType: pageInfo.barcodeExtraction?.identifierType || null,
                discrepancies: [],
                warnings: identityConsistency.warnings || [],
                conflictingProduct: null
              };
            }
          }
        } else if (t2.status === 'not_found') {
          barcodeVerification = {
            status: 'not_found',
            statusMessage: 'No usable exact barcode record found. Searching for similar products instead.',
            barcode: bcCheck.variants[0],
            source: pageInfo.barcodeExtraction?.source || null,
            identifierType: pageInfo.barcodeExtraction?.identifierType || null,
            discrepancies: [],
            conflictingProduct: null
          };
        } else if (t2.status === 'rejected_variable_weight') {
          apiNotice = 'Skipped in-store variable-weight barcode (GS1 prefix 20–29) to avoid local store collisions.';
          barcodeVerification = {
            status: 'rejected_variable_weight',
            statusMessage: apiNotice,
            barcode: String(pageInfo.barcode),
            source: pageInfo.barcodeExtraction?.source || null,
            identifierType: pageInfo.barcodeExtraction?.identifierType || null,
            discrepancies: [],
            conflictingProduct: null
          };
        } else if (t2.status === 'rate_limited') {
          apiNotice = formatRateLimitNotice(t2);
          barcodeVerification = {
            status: 'rate_limited',
            statusMessage: apiNotice,
            barcode: bcCheck.variants[0],
            source: pageInfo.barcodeExtraction?.source || null,
            identifierType: pageInfo.barcodeExtraction?.identifierType || null,
            discrepancies: [],
            conflictingProduct: null
          };
        } else if (t2.status === 'network_error' || t2.status === 'timeout') {
          apiNotice = 'Open Food Facts could not be reached (offline or timeout). Showing on-page data.';
          barcodeVerification = {
            status: t2.status,
            statusMessage: apiNotice,
            barcode: bcCheck.variants[0],
            source: pageInfo.barcodeExtraction?.source || null,
            identifierType: pageInfo.barcodeExtraction?.identifierType || null,
            discrepancies: [],
            conflictingProduct: null
          };
        }
      }
    }

    let tier3Result = null;
    let tier3Diagnostics = null;
    // Note: Tier 2 barcode failure (not_found, incomplete_record, identity_conflict, or even product-bucket rate limit)
    // must NOT prevent Tier 3 product-name fallback (product and search buckets are independent), unless network is offline.
    const tier2Offline = tier2Status === 'network_error' || tier2Status === 'timeout';
    const titleValidation = validateProductNameSearchInput(pageInfo.title || '');
    const shouldRunFallbackTier3 =
      allowTier3 &&
      !offProduct &&
      titleValidation.valid &&
      (!pageInfo.ingredients || Boolean(options.forceTier3)) &&
      !tier2Offline;

    if (shouldRunFallbackTier3) {
      const t3 = await runTier3Waterfall(pageInfo, {
        maxQueries: options.maxQueries ?? TIER3_DEFAULT_QUERY_BUDGET,
        freshSearch: Boolean(options.freshSearch),
        logDiagnostics: Boolean(options.logDiagnostics)
      });
      tier3Result = t3.tier3Result;
      tier3Diagnostics = t3.diagnostics;
      if (t3.apiNotice) apiNotice = t3.apiNotice;
      if (t3.staleOffline) staleOffline = true;
    }

    const report = analyzeProvenance(pageInfo, offProduct, {
      market,
      tier3Result,
      barcodeVerification,
      tier2Meta: {
        endpoint: tier2Endpoint,
        cached: tier2Cached,
        sameBarcodeEnrichment
      },
      apiNotice,
      staleOffline
    });

    return {
      tier1Result: {
        title: pageInfo.title || '',
        brand: pageInfo.brand || '',
        barcode: pageInfo.barcode || null,
        barcodeExtraction: pageInfo.barcodeExtraction || null,
        hasIngredients: Boolean(pageInfo.ingredients),
        ingredientExtraction: pageInfo.ingredientExtraction || null
      },
      tier2Result: {
        status: tier2Status,
        barcode: offProduct?.code || pageInfo.barcode || null,
        found: Boolean(offProduct),
        cached: tier2Cached,
        identityConsistency,
        conflict: barcodeConflict,
        statusMessage: barcodeVerification.statusMessage,
        staleOffline
      },
      barcodeVerification,
      tier3Diagnostics,
      ingredientFingerprint: report.ingredientFingerprint,
      report
    };
  }

  /**
   * Optional Extended Tier 3 Discovery (User-Initiated).
   * Can run even when Tier 1 and Tier 2 have already succeeded.
   * Never mutates Tier 1, Tier 2, original ingredientFingerprint, or authoritative A–E grade.
   */
  async function runExtendedTier3Discovery(pageInfo = {}, options = {}) {
    const detected = detectProductMarket({ pageInfo });
    const selectedMarket = ['EU', 'US', 'UK'].includes(options.market)
      ? options.market
      : detected.market;
    const freshSearch = Boolean(options.freshSearch || options.bypassSessionCache || options.bypassCache);

    const nameValidation = validateProductNameSearchInput(pageInfo?.title || '');
    if (!nameValidation.valid) {
      const rateLimit = await readCurrentSearchRateLimit();
      return {
        status: 'unavailable',
        discoveryStatus: 'unavailable',
        resultOrigin: 'unavailable',
        sourceBadge: 'Unavailable',
        validationError: nameValidation,
        error: nameValidation.message,
        weightsVersion: 'v0.3-experimental',
        uncertaintyWarning: TIER3_UNCERTAINTY_WARNING,
        acceptedCandidates: [],
        discrepancyCandidates: [],
        rejectedCandidates: [],
        executedQueries: [],
        diagnostics: null,
        rateLimit,
        fromCache: false,
        apiNotice: null
      };
    }

    const cacheKey = makeDiscoveryCacheKey(pageInfo, selectedMarket);
    if (!freshSearch && sessionDiscoveryCache.has(cacheKey)) {
      const cached = sessionDiscoveryCache.get(cacheKey);
      const currentRateLimit = await readCurrentSearchRateLimit();
      const prevPlanned = cached.diagnostics?.cacheStatus?.plannedQueryCount ?? cached.executedQueries?.length ?? 0;
      const sessionCacheStatus = {
        discoveryStatus: 'completed',
        resultOrigin: 'cached',
        sourceBadge: 'Cached',
        freshSearch: false,
        sessionCacheHit: true,
        sessionCacheHits: 1,
        allQueriesFromPersistentCache: false,
        plannedQueryCount: prevPlanned,
        executedQueryCount: 0,
        remainingUnexecutedQueries: 0,
        successfulLiveRequests: 0,
        liveNetworkFetches: 0,
        persistentCacheHits: 0,
        rateLimitedRequests: 0,
        localRateLimitedRequests: 0,
        serverRateLimitedRequests: 0,
        failedRequests: 0,
        retryAfterMs: currentRateLimit.retryAfterMs || null,
        retryAfterAt: currentRateLimit.retryAfterAt || null
      };

      const cachedDiagnostics = cached.diagnostics
        ? {
            ...cached.diagnostics,
            retrievalSummary: {
              ...cached.diagnostics.retrievalSummary,
              discoveryStatus: 'completed',
              executedQueryCount: 0,
              remainingUnexecutedQueries: 0,
              successfulLiveRequests: 0,
              persistentCacheHits: 0,
              sessionCacheHits: 1,
              rateLimitedRequests: 0,
              localRateLimitedRequests: 0,
              serverRateLimitedRequests: 0,
              failedRequests: 0
            },
            cacheStatus: sessionCacheStatus,
            rateLimit: currentRateLimit
          }
        : null;

      return {
        ...cached,
        status: 'completed',
        discoveryStatus: 'completed',
        resultOrigin: 'cached',
        sourceBadge: 'Cached',
        diagnostics: cachedDiagnostics,
        rateLimit: currentRateLimit,
        fromCache: true
      };
    }

    const {
      discoveryStatus,
      resultOrigin,
      sourceBadge,
      tier3Result,
      executedQueries,
      diagnostics,
      rateLimit,
      apiNotice,
      staleOffline,
      fromCache
    } = await runTier3Waterfall(pageInfo, {
      maxQueries: Math.min(6, options.maxQueries ?? TIER3_DEFAULT_QUERY_BUDGET),
      pageSize: options.pageSize ?? 25,
      freshSearch,
      includeStructuredSearch: options.includeStructuredSearch !== false,
      includeStructuredV2: Boolean(options.includeStructuredV2),
      logDiagnostics: Boolean(options.logDiagnostics)
    });

    const retailerTree = pageInfo.ingredients
      ? parseRawIngredientsToTree(pageInfo.ingredients, { source: 'retailer_raw_text' }).tree
      : [];

    const acceptedCandidates = [];
    const discrepancyCandidates = [];
    const rejectedCandidates = [];

    for (const scored of tier3Result.rankedCandidates) {
      const isRejected = scored.identityDecision === 'rejected_candidate';
      const isDiscrepancy = scored.identityDecision === 'identity_discrepancy';
      const candEntity = normalizeProductEntity({
        title: scored.productName,
        brand: scored.brand,
        brands_tags: scored.candidate?.brands_tags || [],
        labels_tags: scored.candidate?.labels_tags || [],
        categories_tags: scored.candidate?.categories_tags || []
      });

      if (isRejected || isDiscrepancy) {
        const entry = {
          productName: scored.productName,
          brand: scored.brand || 'Not disclosed',
          barcode: scored.barcode || null,
          sourceUrl: scored.sourceUrl,
          score: scored.score,
          fuzzyScore: scored.fuzzyScore,
          rawScoreBeforeModifiers: scored.rawScoreBeforeModifiers,
          scoreModifiers: scored.scoreModifiers,
          identityDecision: scored.identityDecision,
          classification: scored.classification,
          fuzzyClassification: scored.fuzzyClassification,
          requiresVerification: Boolean(scored.requiresVerification),
          barcodeEvidence: scored.barcodeEvidence,
          metadataConsistency: scored.metadataConsistency,
          rejectionReason: scored.rejectionReason,
          hardContradictions: scored.hardContradictions,
          productType: scored.productType,
          productFamily: scored.productFamily,
          productTypeCompatibility: scored.productTypeCompatibility,
          packagingSimilarity: scored.packagingSimilarity,
          packagingCompatibility: scored.packagingCompatibility,
          componentScores: scored.componentScores,
          configuredWeights: scored.configuredWeights,
          activeWeights: scored.activeWeights,
          softNotes: scored.softNotes,
          retrievedByQueries: scored.retrievedByQueries,
          evidenceCoverage: scored.evidenceCoverage,
          structuredCoverage: scored.structuredCoverage,
          estimatedIngredients: null,
          tier1VsCandidateFingerprint: null
        };
        if (isDiscrepancy) {
          discrepancyCandidates.push(entry);
        } else {
          rejectedCandidates.push(entry);
        }
        continue;
      }

      const candParsed = extractCandidateTree(scored.candidate);
      const estimatedAnalysis = candParsed && candParsed.tree.length > 0
        ? analyzeIngredientTree(candParsed.tree, { market: selectedMarket })
        : null;

      const tier1VsCandidateFingerprint = compareIngredientFingerprints(
        retailerTree,
        candParsed?.tree || []
      );

      acceptedCandidates.push({
        productName: scored.productName,
        brand: scored.brand || 'Not disclosed',
        barcode: scored.barcode || null,
        sourceUrl: scored.sourceUrl,
        score: scored.score,
        fuzzyScore: scored.fuzzyScore,
        rawScoreBeforeModifiers: scored.rawScoreBeforeModifiers,
        scoreModifiers: scored.scoreModifiers,
        identityDecision: scored.identityDecision,
        classification: scored.classification,
        fuzzyClassification: scored.fuzzyClassification,
        requiresVerification: Boolean(scored.requiresVerification),
        barcodeEvidence: scored.barcodeEvidence,
        metadataConsistency: scored.metadataConsistency,
        granularity: scored.granularity,
        productType: scored.productType,
        productFamily: scored.productFamily,
        productTypeCompatibility: scored.productTypeCompatibility,
        retrievedByQueries: scored.retrievedByQueries,
        evidenceCoverage: scored.evidenceCoverage,
        structuredCoverage: scored.structuredCoverage,
        ambiguousMatch: scored.ambiguousMatch,
        marginToSecond: scored.marginToSecond,
        marketCompatibility: scored.marketCompatibility,
        packagingSimilarity: scored.packagingSimilarity,
        packagingCompatibility: scored.packagingCompatibility,
        variants: {
          formulations: candEntity.formulation.value,
          qualifiers: candEntity.variants.value,
          flavors: candEntity.flavor.value
        },
        softNotes: scored.softNotes,
        componentScores: scored.componentScores,
        configuredWeights: scored.configuredWeights,
        activeWeights: scored.activeWeights,
        hasIngredients: scored.hasIngredients,
        // Keep product identity confidence separate from OFF ingredient declaration reliability:
        // even an exact barcode match uses crowdsourced OFF ingredients unless verified on packaging.
        ingredientsCertainty: 'unverified_estimate',
        collapseIngredientsByDefault: scored.classification === 'Weak Candidate',
        estimatedIngredients: estimatedAnalysis
          ? {
              source: candParsed.source,
              counts: estimatedAnalysis.counts,
              tree: estimatedAnalysis.tree,
              rawText: candParsed.rawText
            }
          : null,
        tier1VsCandidateFingerprint
      });
    }

    const result = {
      status: discoveryStatus,
      discoveryStatus,
      resultOrigin,
      sourceBadge,
      market: selectedMarket,
      weightsVersion: tier3Result.weightsVersion,
      uncertaintyWarning: TIER3_UNCERTAINTY_WARNING,
      acceptedCandidates,
      discrepancyCandidates,
      rejectedCandidates,
      executedQueries,
      diagnostics,
      rateLimit,
      fromCache,
      staleOffline,
      apiNotice
    };

    // Strict integrity rule: ONLY save complete discoveries in the session cache;
    // never store partial, rate_limited, or unavailable results as completed session results.
    if (discoveryStatus === 'completed' && !apiNotice) {
      sessionDiscoveryCache.set(cacheKey, result);
    }

    return result;
  }

  return {
    lookupTier2Barcode,
    runStandardAnalysis,
    runExtendedTier3Discovery,
    runTier3Waterfall
  };
}
