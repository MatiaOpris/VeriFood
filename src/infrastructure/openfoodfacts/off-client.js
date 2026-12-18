/**
 * VeriFood v2 — Open Food Facts API Client
 *
 * Strictly read-only, Open Food Facts exclusively:
 *  - Tier 2 Product Read: GET https://world.openfoodfacts.org/api/v3/product/{barcode} (envelope-validated)
 *  - Tier 3 Primary Search (Search-a-licious): GET https://search.openfoodfacts.org/search
 *  - Tier 3 Structured Search (API v2): GET https://world.openfoodfacts.org/api/v2/search
 *  - Tier 3 Legacy Keyword Search (fallback): GET https://world.openfoodfacts.org/cgi/search.pl
 *
 * Includes GS1 check-digit validation, variable-weight prefix guard (20-29),
 * persisted rate-limit budgets, 429/503 circuit breaker, AbortController timeouts,
 * explicit cache-bypass support (`bypassCache`), safe response diagnostics, and
 * bounded LRU caching with versioned schema keys.
 */

import { createChromeStorageAdapter } from '../chrome/storage.js';

export const OFF_DEFAULT_BASE_URL = 'https://world.openfoodfacts.org';
export const OFF_SEARCH_BASE_URL = 'https://search.openfoodfacts.org';
export const OFF_CACHE_SCHEMA_VERSION = 4;

export function hashFieldsSignature(fieldsStr) {
  const str = String(fieldsStr || '');
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(36)}_${str.length}`;
}

export const OFF_PRODUCT_FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'brands',
  'categories_tags',
  'origins',
  'origins_tags',
  'manufacturing_places',
  'manufacturing_places_tags',
  'countries_tags',
  'labels',
  'labels_tags',
  'ingredients',
  'ingredients_text',
  'ingredients_text_en',
  'ingredients_tags',
  'additives_tags',
  'allergens_tags',
  'nova_group',
  'ecoscore_grade',
  'quantity',
  'last_modified_t',
  'image_front_small_url',
  'url'
].join(',');

export const OFF_SEARCH_FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'generic_name',
  'brands',
  'brands_tags',
  'categories_tags',
  'countries_tags',
  'labels_tags',
  'ingredients',
  'ingredients_text',
  'ingredients_text_en',
  'quantity',
  'last_modified_t',
  'image_front_small_url',
  'url'
].join(',');

// Search-a-licious uses `categories`, `countries`, `labels`, and tagged `brands` arrays
export const OFF_SAL_SEARCH_FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'generic_name',
  'generic_name_en',
  'brands',
  'categories',
  'countries',
  'labels',
  'quantity',
  'product_quantity',
  'product_quantity_unit',
  'ingredients_text',
  'ingredients_text_en',
  'last_modified_t',
  'image_front_small_url'
].join(',');

// Experimental configurable defaults
export const OFF_CONFIG_DEFAULTS = Object.freeze({
  baseUrl: OFF_DEFAULT_BASE_URL,
  searchBaseUrl: OFF_SEARCH_BASE_URL,
  productReadLimitPerMin: 14, // under OFF 15/min/IP
  searchLimitPerMin: 9,       // under OFF 10/min/IP
  productTimeoutMs: 6000,
  searchTimeoutMs: 8000,
  circuitBreakerCooldownMs: 5_000,
  cacheMaxEntries: 500,
  cacheHitTtlMs: 24 * 60 * 60 * 1000,
  cacheMissTtlMs: 15 * 60 * 1000
});

/**
 * Normalizes a Search-a-licious hit OR legacy/v2 OFF product object into a consistent
 * OFF product record shape consumed by fuzzy-matcher and discovery-orchestrator.
 */
export function normalizeOffSearchHit(hit) {
  if (!hit || typeof hit !== 'object') return null;

  const stripLangPrefix = (tag) => String(tag || '').replace(/^[a-z]{2,3}:/i, '').trim();
  const cleanBrandLabel = (tag) => stripLangPrefix(tag).replace(/[-_]+/g, ' ').trim();

  let brandsStr = '';
  let brandsTags = Array.isArray(hit.brands_tags) ? [...hit.brands_tags] : [];

  if (Array.isArray(hit.brands)) {
    const cleaned = hit.brands.map(cleanBrandLabel).filter(Boolean);
    brandsStr = cleaned.join(', ');
    if (brandsTags.length === 0) {
      brandsTags = hit.brands.map(stripLangPrefix).filter(Boolean);
    }
  } else if (typeof hit.brands === 'string') {
    brandsStr = hit.brands.trim();
  }

  const categoriesTags = Array.isArray(hit.categories_tags) && hit.categories_tags.length > 0
    ? hit.categories_tags
    : Array.isArray(hit.categories)
      ? hit.categories
      : [];

  const countriesTags = Array.isArray(hit.countries_tags) && hit.countries_tags.length > 0
    ? hit.countries_tags
    : Array.isArray(hit.countries)
      ? hit.countries
      : [];

  const labelsTags = Array.isArray(hit.labels_tags) && hit.labels_tags.length > 0
    ? hit.labels_tags
    : Array.isArray(hit.labels)
      ? hit.labels
      : [];

  const quantity = hit.quantity ||
    (hit.product_quantity && hit.product_quantity_unit
      ? `${hit.product_quantity} ${hit.product_quantity_unit}`
      : '');

  const code = hit.code ? String(hit.code) : '';

  return {
    ...hit,
    code,
    product_name: hit.product_name || hit.product_name_en || '',
    product_name_en: hit.product_name_en || '',
    generic_name: hit.generic_name || hit.generic_name_en || '',
    brands: brandsStr,
    brands_tags: brandsTags,
    categories_tags: categoriesTags,
    countries_tags: countriesTags,
    labels_tags: labelsTags,
    ingredients_text: hit.ingredients_text || '',
    ingredients_text_en: hit.ingredients_text_en || '',
    quantity,
    last_modified_t: hit.last_modified_t || 0,
    image_front_small_url: hit.image_front_small_url || '',
    url: hit.url || (code ? `https://world.openfoodfacts.org/product/${code}` : '')
  };
}

/**
 * Validates GS1 modulo-10 check digit for GTIN-8, UPC-A (12), EAN-13 (13), or GTIN-14 (14).
 */
export function isValidGs1CheckDigit(digits) {
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(digits)) return false;
  const nums = digits.split('').map(Number);
  const check = nums.pop();
  let sum = 0;
  for (let i = nums.length - 1, pos = 0; i >= 0; i--, pos++) {
    sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const computed = (10 - (sum % 10)) % 10;
  return computed === check;
}

/**
 * Detects GS1 in-store variable-weight EAN-13 prefixes (20–29) which cause local store collisions.
 */
export function isVariableWeightBarcode(digits) {
  if (digits.length === 13 && /^2[0-9]/.test(digits)) return true;
  if (digits.length === 12 && /^2/.test(digits)) return true;
  return false;
}

/**
 * Validates and normalizes barcode candidates (handling UPC-A 12 <-> EAN-13 leading-zero padding).
 */
export function normalizeBarcode(rawBarcode) {
  const digits = String(rawBarcode || '').replace(/\D/g, '');
  if (!digits) return { valid: false, reason: 'empty', normalized: null, variants: [] };
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(digits)) {
    return { valid: false, reason: 'invalid_length', normalized: null, variants: [] };
  }
  if (!isValidGs1CheckDigit(digits)) {
    return { valid: false, reason: 'invalid_check_digit', normalized: null, variants: [] };
  }
  if (isVariableWeightBarcode(digits)) {
    return { valid: false, reason: 'variable_weight_prefix', normalized: null, variants: [] };
  }

  const variants = [digits];
  if (digits.length === 12) {
    variants.push(`0${digits}`);
  } else if (digits.length === 13 && digits.startsWith('0')) {
    variants.push(digits.slice(1));
  }

  return {
    valid: true,
    reason: null,
    normalized: digits.length === 12 ? `0${digits}` : digits,
    variants
  };
}

/**
 * Parses an HTTP Retry-After header value (delta-seconds or HTTP-date) without
 * artificially shortening the server's requested wait duration.
 */
export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (headerValue === null || headerValue === undefined) return null;
  const trimmed = String(headerValue).trim();
  if (!trimmed) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.round(secs * 1000);
    }
    return null;
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - nowMs;
    return delta > 0 ? Math.max(1000, Math.round(delta)) : null;
  }

  return null;
}

export function createOffClient(options = {}) {
  const cfg = {
    ...OFF_CONFIG_DEFAULTS,
    productFields: OFF_PRODUCT_FIELDS,
    searchFields: OFF_SEARCH_FIELDS,
    salSearchFields: OFF_SAL_SEARCH_FIELDS,
    ...options
  };
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const localStore = options.localStore || createChromeStorageAdapter('local');
  const sessionStore = options.sessionStore || createChromeStorageAdapter('session');
  const nowFn = options.nowFn || (() => Date.now());
  const sleepFn = options.sleepFn || ((ms) => new Promise((r) => setTimeout(r, ms)));

  const RATE_STATE_KEY = 'verifood_off_rate_state_v2';
  const CACHE_KEY = 'verifood_off_lru_cache_v4';
  const productFieldsSig = hashFieldsSignature(cfg.productFields);
  const searchFieldsSig = hashFieldsSignature(cfg.searchFields);
  const salFieldsSig = hashFieldsSignature(cfg.salSearchFields);

  async function readRateState() {
    const state = await sessionStore.get(RATE_STATE_KEY);
    return state && typeof state === 'object'
      ? {
          productTimestamps: [],
          searchTimestamps: [],
          productCircuitOpenUntil: 0,
          productCircuitReason: null,
          productCircuitRetryAfterMs: null,
          searchCircuitOpenUntil: 0,
          searchCircuitReason: null,
          searchCircuitRetryAfterMs: null,
          ...state
        }
      : {
          productTimestamps: [],
          searchTimestamps: [],
          productCircuitOpenUntil: 0,
          productCircuitReason: null,
          productCircuitRetryAfterMs: null,
          searchCircuitOpenUntil: 0,
          searchCircuitReason: null,
          searchCircuitRetryAfterMs: null
        };
  }

  async function writeRateState(state) {
    await sessionStore.set(RATE_STATE_KEY, state);
  }

  async function getRateLimitStatus(bucket = 'search') {
    const now = nowFn();
    const state = await readRateState();
    const isSearch = bucket === 'search';
    const circuitUntilKey = isSearch ? 'searchCircuitOpenUntil' : 'productCircuitOpenUntil';
    const circuitReasonKey = isSearch ? 'searchCircuitReason' : 'productCircuitReason';
    const circuitRetryKey = isSearch ? 'searchCircuitRetryAfterMs' : 'productCircuitRetryAfterMs';
    const tsKey = isSearch ? 'searchTimestamps' : 'productTimestamps';
    const limit = isSearch ? cfg.searchLimitPerMin : cfg.productReadLimitPerMin;
    const windowMs = 60_000;

    const openUntil = state[circuitUntilKey] || 0;
    const circuitRemainingMs = openUntil > now ? openUntil - now : 0;
    const circuitOpen = circuitRemainingMs > 0;

    const recent = (state[tsKey] || []).filter((ts) => now - ts < windowMs);
    const localBudgetUsed = recent.length;
    const localBudgetRemaining = Math.max(0, limit - localBudgetUsed);
    const localBudgetExhausted = localBudgetRemaining === 0;
    const localBudgetResetMs = localBudgetExhausted && recent.length > 0
      ? Math.max(1000, windowMs - (now - recent[0]))
      : 0;

    let blockedReason = null;
    let retryAfterMs = 0;
    let retryAfterAt = null;
    if (circuitOpen) {
      blockedReason = 'circuit_breaker';
      retryAfterMs = circuitRemainingMs;
      retryAfterAt = openUntil;
    } else if (localBudgetExhausted) {
      blockedReason = 'local_budget';
      retryAfterMs = localBudgetResetMs;
      retryAfterAt = now + localBudgetResetMs;
    }

    return {
      bucket,
      circuitOpen,
      circuitOpenUntil: circuitOpen ? openUntil : null,
      circuitRemainingMs,
      circuitReason: circuitOpen ? (state[circuitReasonKey] || null) : null,
      circuitServerRetryAfterMs: circuitOpen ? (state[circuitRetryKey] || null) : null,
      localBudgetUsed,
      localBudgetLimit: limit,
      localBudgetRemaining,
      localBudgetResetMs,
      localBudgetExhausted,
      blockedReason,
      retryAfterMs,
      retryAfterAt
    };
  }

  async function checkAndConsumeBudget(bucket) {
    const now = nowFn();
    const state = await readRateState();
    const isSearch = bucket === 'search';

    const circuitKey = isSearch ? 'searchCircuitOpenUntil' : 'productCircuitOpenUntil';
    const circuitReasonKey = isSearch ? 'searchCircuitReason' : 'productCircuitReason';
    const openUntil = state[circuitKey] || 0;
    if (openUntil && now < openUntil) {
      return {
        allowed: false,
        errorCode: 'CIRCUIT_BREAKER_OPEN',
        rateLimitSource: 'circuit_breaker',
        circuitReason: state[circuitReasonKey] || null,
        retryAfterMs: openUntil - now,
        retryAfterAt: openUntil
      };
    }

    const windowMs = 60_000;
    const key = isSearch ? 'searchTimestamps' : 'productTimestamps';
    const limit = isSearch ? cfg.searchLimitPerMin : cfg.productReadLimitPerMin;
    const recent = (state[key] || []).filter((ts) => now - ts < windowMs);

    if (recent.length >= limit) {
      const oldest = recent[0];
      const retryAfterMs = Math.max(1000, windowMs - (now - oldest));
      return {
        allowed: false,
        errorCode: 'RATE_LIMITED_LOCAL',
        rateLimitSource: 'local_budget',
        localBudgetLimit: limit,
        retryAfterMs,
        retryAfterAt: now + retryAfterMs
      };
    }

    recent.push(now);
    state[key] = recent;
    await writeRateState(state);
    return { allowed: true };
  }

  async function tripCircuitBreaker(bucket, cooldownMs, reason = null, serverRetryAfterMs = null) {
    const now = nowFn();
    const state = await readRateState();
    const isSearch = bucket === 'search';
    const until = now + cooldownMs;
    if (isSearch) {
      state.searchCircuitOpenUntil = until;
      state.searchCircuitReason = reason;
      state.searchCircuitRetryAfterMs = serverRetryAfterMs;
    } else {
      state.productCircuitOpenUntil = until;
      state.productCircuitReason = reason;
      state.productCircuitRetryAfterMs = serverRetryAfterMs;
    }
    await writeRateState(state);
    return until;
  }

  async function readCache(cacheKey) {
    const container = await localStore.get(CACHE_KEY);
    if (!container || container.schemaVersion !== OFF_CACHE_SCHEMA_VERSION || !container.entries) {
      return { hit: false, stale: false, value: null };
    }
    const entry = container.entries[cacheKey];
    if (!entry) return { hit: false, stale: false, value: null };

    const age = nowFn() - entry.ts;
    const ttl = entry.isMiss ? cfg.cacheMissTtlMs : cfg.cacheHitTtlMs;
    if (age < ttl) {
      entry.lastAccess = nowFn();
      await localStore.set(CACHE_KEY, container);
      return { hit: true, stale: false, value: entry.value };
    }
    return { hit: false, stale: true, value: entry.value };
  }

  async function writeCache(cacheKey, value, isMiss = false) {
    let container = await localStore.get(CACHE_KEY);
    if (!container || container.schemaVersion !== OFF_CACHE_SCHEMA_VERSION || !container.entries) {
      container = { schemaVersion: OFF_CACHE_SCHEMA_VERSION, entries: {} };
    }

    const now = nowFn();
    container.entries[cacheKey] = { ts: now, lastAccess: now, isMiss, value };

    const keys = Object.keys(container.entries);
    if (keys.length > cfg.cacheMaxEntries) {
      keys.sort((a, b) => (container.entries[a].lastAccess || 0) - (container.entries[b].lastAccess || 0));
      const toDelete = keys.slice(0, keys.length - cfg.cacheMaxEntries);
      for (const k of toDelete) delete container.entries[k];
    }

    await localStore.set(CACHE_KEY, container);
  }

  async function fetchJsonWithResilience(url, bucket, timeoutMs) {
    const budget = await checkAndConsumeBudget(bucket);
    if (!budget.allowed) {
      return {
        ok: false,
        status: 'rate_limited',
        errorCode: budget.errorCode,
        rateLimitSource: budget.rateLimitSource,
        circuitReason: budget.circuitReason || null,
        localBudgetLimit: budget.localBudgetLimit || null,
        retryAfterMs: budget.retryAfterMs,
        retryAfterAt: budget.retryAfterAt,
        serverRetryAfterSec: null,
        networkAttempted: false,
        httpStatus: null,
        data: null
      };
    }

    let attempt = 0;
    while (attempt < 2) {
      attempt++;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const resp = await fetchImpl(url, { signal: controller.signal });
        clearTimeout(timer);

        if (resp.status === 429 || resp.status === 503) {
          const retryHeader = resp.headers?.get?.('retry-after');
          const serverRetryMs = parseRetryAfterMs(retryHeader, nowFn());
          // Respect server Retry-After faithfully without shortening; fall back to default cooldown only when absent
          const cooldownMs = serverRetryMs !== null ? serverRetryMs : cfg.circuitBreakerCooldownMs;
          const retryAfterAt = await tripCircuitBreaker(bucket, cooldownMs, `HTTP_${resp.status}`, serverRetryMs);

          return {
            ok: false,
            status: 'rate_limited',
            errorCode: `HTTP_${resp.status}`,
            rateLimitSource: 'off_server',
            retryAfterMs: cooldownMs,
            retryAfterAt,
            serverRetryAfterSec: serverRetryMs !== null ? Math.ceil(serverRetryMs / 1000) : null,
            networkAttempted: true,
            httpStatus: resp.status,
            data: null
          };
        }

        if (resp.status === 404) {
          return { ok: false, status: 'not_found', errorCode: 'HTTP_404', networkAttempted: true, httpStatus: 404, data: null };
        }

        if ((resp.status === 502 || resp.status === 504) && attempt === 1) {
          await sleepFn(1000 + Math.floor(Math.random() * 400));
          continue;
        }

        if (!resp.ok) {
          return { ok: false, status: 'api_error', errorCode: `HTTP_${resp.status}`, networkAttempted: true, httpStatus: resp.status, data: null };
        }

        let json;
        try {
          json = await resp.json();
        } catch {
          return { ok: false, status: 'invalid_json', errorCode: 'INVALID_JSON', networkAttempted: true, httpStatus: resp.status, data: null };
        }

        return { ok: true, status: 'ok', errorCode: null, networkAttempted: true, httpStatus: resp.status, data: json };
      } catch (err) {
        clearTimeout(timer);
        const isAbort = err?.name === 'AbortError';
        if (attempt === 1 && !isAbort) {
          await sleepFn(1000 + Math.floor(Math.random() * 400));
          continue;
        }
        return {
          ok: false,
          status: isAbort ? 'timeout' : 'network_error',
          errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
          networkAttempted: true,
          httpStatus: null,
          data: null
        };
      }
    }

    return { ok: false, status: 'network_error', errorCode: 'NETWORK_ERROR', networkAttempted: true, httpStatus: null, data: null };
  }

  /**
   * Tier 2: Exact barcode lookup using Open Food Facts API v3 envelope.
   */
  async function getProductByBarcode(rawBarcode, { bypassCache = false } = {}) {
    const norm = normalizeBarcode(rawBarcode);
    if (!norm.valid) {
      return {
        status: norm.reason === 'variable_weight_prefix' ? 'rejected_variable_weight' : 'invalid_barcode',
        reason: norm.reason,
        product: null,
        cached: false,
        apiVersion: 'v3'
      };
    }

    for (const candidateCode of norm.variants) {
      const endpoint = `${cfg.baseUrl}/api/v3/product/${encodeURIComponent(candidateCode)}`;
      const cacheKey = `v3:product:${candidateCode}:f=${productFieldsSig}`;
      const cached = bypassCache ? { hit: false, stale: false, value: null } : await readCache(cacheKey);
      if (cached.hit) {
        return {
          status: cached.value ? 'found' : 'not_found',
          product: cached.value,
          cached: true,
          staleOffline: false,
          apiVersion: 'v3',
          endpoint,
          barcodeQueried: candidateCode
        };
      }

      const url = `${endpoint}?fields=${encodeURIComponent(cfg.productFields)}`;
      const res = await fetchJsonWithResilience(url, 'product', cfg.productTimeoutMs);

      if (!res.ok) {
        if (res.status === 'not_found') {
          await writeCache(cacheKey, null, true);
          continue;
        }
        if ((res.status === 'network_error' || res.status === 'timeout') && cached.stale && cached.value) {
          return {
            status: 'found',
            product: cached.value,
            cached: true,
            staleOffline: true,
            apiVersion: 'v3',
            endpoint,
            barcodeQueried: candidateCode
          };
        }
        return {
          status: res.status,
          errorCode: res.errorCode,
          retryAfterMs: res.retryAfterMs || null,
          product: null,
          cached: false,
          apiVersion: 'v3',
          endpoint
        };
      }

      const env = res.data;
      const validEnvelopeStatus =
        env &&
        typeof env === 'object' &&
        (env.status === 'success' || env.status === 'success_with_warnings');

      if (!validEnvelopeStatus) {
        if (env && env.status === 'failure') {
          await writeCache(cacheKey, null, true);
          continue;
        }
        return {
          status: 'malformed_envelope',
          errorCode: 'MALFORMED_V3_ENVELOPE',
          product: null,
          cached: false,
          apiVersion: 'v3',
          endpoint
        };
      }

      if (!env.product || typeof env.product !== 'object') {
        await writeCache(cacheKey, null, true);
        continue;
      }

      const product = { ...env.product, code: String(env.product.code || env.code || candidateCode) };
      await writeCache(cacheKey, product, false);

      return {
        status: 'found',
        product,
        envelopeWarnings: Array.isArray(env.warnings) ? env.warnings : [],
        cached: false,
        staleOffline: false,
        apiVersion: 'v3',
        endpoint,
        barcodeQueried: candidateCode
      };
    }

    return {
      status: 'not_found',
      product: null,
      cached: false,
      apiVersion: 'v3'
    };
  }

  /**
   * Tier 3 Primary Search Adapter (Search-a-licious):
   * GET https://search.openfoodfacts.org/search
   *
   * Supports both full-text keyword queries (`q=nutella biscuits`) and verified
   * Lucene structured filters (`q=brands:"xx:nutella" categories:"en:biscuits"`).
   */
  async function searchSearchALicious(query, { pageSize = 25, page = 1, langs = null, bypassCache = false } = {}) {
    const clean = String(query || '').trim();
    const endpoint = `${cfg.searchBaseUrl}/search`;
    if (clean.length < 2) {
      return {
        status: 'empty',
        httpStatus: null,
        endpoint,
        params: { q: clean, page_size: String(pageSize), page: String(page) },
        products: [],
        cached: false,
        adapter: 'search_a_licious'
      };
    }

    const params = new URLSearchParams({
      q: clean,
      page_size: String(pageSize),
      page: String(page),
      fields: cfg.salSearchFields
    });
    if (langs) params.set('langs', String(langs));

    const safeParams = {
      q: clean,
      page_size: String(pageSize),
      page: String(page),
      ...(langs ? { langs: String(langs) } : {})
    };

    const cacheKey = `sal:search:${clean.toLowerCase()}:ps=${pageSize}:p=${page}:f=${salFieldsSig}`;
    const cached = bypassCache ? { hit: false, stale: false, value: null } : await readCache(cacheKey);
    if (cached.hit) {
      return {
        status: cached.value.length ? 'ok' : 'empty',
        httpStatus: null,
        networkAttempted: false,
        endpoint,
        params: safeParams,
        products: cached.value,
        cached: true,
        adapter: 'search_a_licious'
      };
    }

    const url = `${endpoint}?${params.toString()}`;
    const res = await fetchJsonWithResilience(url, 'search', cfg.searchTimeoutMs);

    if (!res.ok) {
      if ((res.status === 'network_error' || res.status === 'timeout') && cached.stale && Array.isArray(cached.value)) {
        return {
          status: 'ok',
          httpStatus: null,
          endpoint,
          params: safeParams,
          products: cached.value,
          cached: true,
          staleOffline: true,
          adapter: 'search_a_licious'
        };
      }
      return {
        status: res.status,
        errorCode: res.errorCode,
        rateLimitSource: res.rateLimitSource || null,
        circuitReason: res.circuitReason || null,
        localBudgetLimit: res.localBudgetLimit || null,
        retryAfterMs: res.retryAfterMs || null,
        retryAfterAt: res.retryAfterAt || null,
        serverRetryAfterSec: res.serverRetryAfterSec || null,
        networkAttempted: Boolean(res.networkAttempted),
        httpStatus: res.httpStatus,
        endpoint,
        params: safeParams,
        products: [],
        cached: false,
        adapter: 'search_a_licious'
      };
    }

    const rawHits = Array.isArray(res.data?.hits)
      ? res.data.hits
      : Array.isArray(res.data?.products)
        ? res.data.products
        : [];
    const products = rawHits.map(normalizeOffSearchHit).filter(Boolean);
    await writeCache(cacheKey, products, products.length === 0);

    return {
      status: products.length ? 'ok' : 'empty',
      httpStatus: res.httpStatus,
      networkAttempted: true,
      endpoint,
      params: safeParams,
      totalCount: typeof res.data?.count === 'number' ? res.data.count : products.length,
      products,
      cached: false,
      adapter: 'search_a_licious'
    };
  }

  /**
   * Tier 3 Structured Search Adapter: GET /api/v2/search (canonical taxonomy filters only).
   */
  async function searchStructuredV2({ brandTag, categoryTag, pageSize = 20, bypassCache = false } = {}) {
    const endpoint = `${cfg.baseUrl}/api/v2/search`;
    if (!brandTag && !categoryTag) {
      return {
        status: 'empty',
        httpStatus: null,
        endpoint,
        params: {},
        products: [],
        cached: false,
        adapter: 'v2_structured'
      };
    }

    const params = new URLSearchParams();
    if (brandTag) params.set('brands_tags', brandTag);
    if (categoryTag) params.set('categories_tags_en', categoryTag);
    params.set('page_size', String(pageSize));
    params.set('fields', OFF_SEARCH_FIELDS);

    const safeParams = {
      ...(brandTag ? { brands_tags: brandTag } : {}),
      ...(categoryTag ? { categories_tags_en: categoryTag } : {}),
      page_size: String(pageSize)
    };

    const cacheKey = `v2:search:${params.toString()}`;
    const cached = bypassCache ? { hit: false, stale: false, value: null } : await readCache(cacheKey);
    if (cached.hit) {
      return {
        status: cached.value.length ? 'ok' : 'empty',
        httpStatus: null,
        networkAttempted: false,
        endpoint,
        params: safeParams,
        products: cached.value,
        cached: true,
        adapter: 'v2_structured'
      };
    }

    const url = `${endpoint}?${params.toString()}`;
    const res = await fetchJsonWithResilience(url, 'search', cfg.searchTimeoutMs);

    if (!res.ok) {
      if ((res.status === 'network_error' || res.status === 'timeout') && cached.stale && Array.isArray(cached.value)) {
        return {
          status: 'ok',
          httpStatus: null,
          endpoint,
          params: safeParams,
          products: cached.value,
          cached: true,
          staleOffline: true,
          adapter: 'v2_structured'
        };
      }
      return {
        status: res.status,
        errorCode: res.errorCode,
        rateLimitSource: res.rateLimitSource || null,
        circuitReason: res.circuitReason || null,
        localBudgetLimit: res.localBudgetLimit || null,
        retryAfterMs: res.retryAfterMs || null,
        retryAfterAt: res.retryAfterAt || null,
        serverRetryAfterSec: res.serverRetryAfterSec || null,
        networkAttempted: Boolean(res.networkAttempted),
        httpStatus: res.httpStatus,
        endpoint,
        params: safeParams,
        products: [],
        cached: false,
        adapter: 'v2_structured'
      };
    }

    const products = (Array.isArray(res.data?.products) ? res.data.products : [])
      .map(normalizeOffSearchHit)
      .filter(Boolean);
    await writeCache(cacheKey, products, products.length === 0);
    return {
      status: products.length ? 'ok' : 'empty',
      httpStatus: res.httpStatus,
      networkAttempted: true,
      endpoint,
      params: safeParams,
      products,
      cached: false,
      adapter: 'v2_structured'
    };
  }

  /**
   * Tier 3 Legacy Keyword Search Adapter (FALLBACK COMPATIBILITY ADAPTER):
   * GET /cgi/search.pl
   */
  async function searchLegacyKeyword(query, pageSize = 20, { bypassCache = false } = {}) {
    const clean = String(query || '').trim();
    const endpoint = `${cfg.baseUrl}/cgi/search.pl`;
    if (clean.length < 2) {
      return {
        status: 'empty',
        httpStatus: null,
        endpoint,
        params: { search_terms: clean },
        products: [],
        cached: false,
        adapter: 'legacy_cgi_search'
      };
    }

    const params = new URLSearchParams({
      search_terms: clean,
      search_simple: '1',
      action: 'process',
      json: '1',
      page_size: String(pageSize),
      fields: cfg.searchFields
    });

    const safeParams = {
      search_terms: clean,
      search_simple: '1',
      action: 'process',
      json: '1',
      page_size: String(pageSize)
    };

    const cacheKey = `legacy:search:${clean.toLowerCase()}:ps=${pageSize}:f=${searchFieldsSig}`;
    const cached = bypassCache ? { hit: false, stale: false, value: null } : await readCache(cacheKey);
    if (cached.hit) {
      return {
        status: cached.value.length ? 'ok' : 'empty',
        httpStatus: null,
        networkAttempted: false,
        endpoint,
        params: safeParams,
        products: cached.value,
        cached: true,
        adapter: 'legacy_cgi_search'
      };
    }

    const url = `${endpoint}?${params.toString()}`;
    const res = await fetchJsonWithResilience(url, 'search', cfg.searchTimeoutMs);

    if (!res.ok) {
      if ((res.status === 'network_error' || res.status === 'timeout') && cached.stale && Array.isArray(cached.value)) {
        return {
          status: 'ok',
          httpStatus: null,
          endpoint,
          params: safeParams,
          products: cached.value,
          cached: true,
          staleOffline: true,
          adapter: 'legacy_cgi_search'
        };
      }
      return {
        status: res.status,
        errorCode: res.errorCode,
        rateLimitSource: res.rateLimitSource || null,
        circuitReason: res.circuitReason || null,
        localBudgetLimit: res.localBudgetLimit || null,
        retryAfterMs: res.retryAfterMs || null,
        retryAfterAt: res.retryAfterAt || null,
        serverRetryAfterSec: res.serverRetryAfterSec || null,
        networkAttempted: Boolean(res.networkAttempted),
        httpStatus: res.httpStatus,
        endpoint,
        params: safeParams,
        products: [],
        cached: false,
        adapter: 'legacy_cgi_search'
      };
    }

    const products = (Array.isArray(res.data?.products) ? res.data.products : [])
      .map(normalizeOffSearchHit)
      .filter(Boolean);
    await writeCache(cacheKey, products, products.length === 0);
    return {
      status: products.length ? 'ok' : 'empty',
      httpStatus: res.httpStatus,
      networkAttempted: true,
      endpoint,
      params: safeParams,
      products,
      cached: false,
      adapter: 'legacy_cgi_search'
    };
  }

  return {
    getProductByBarcode,
    getRateLimitStatus,
    searchSearchALicious,
    searchStructuredV2,
    searchLegacyKeyword
  };
}
