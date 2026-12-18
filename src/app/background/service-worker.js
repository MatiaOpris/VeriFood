/**
 * VeriFood v2 — Stateless MV3 Application Service Worker
 *
 * Orchestrates:
 *  - ANALYZE_PASSIVE: Tier 1 + Tier 2 exact barcode lookup only (never auto-triggers Tier 3)
 *  - ANALYZE_FULL: Standard Product Analysis (Tier 1 + Tier 2 + Ingredient Fingerprint Cross-Check,
 *                  plus fallback Tier 3 only when standard identification/ingredients are unavailable)
 *  - RUN_TIER3_DISCOVERY: Independent user-initiated Extended Tier 3 Discovery (runs even when
 *                         Tier 1 and Tier 2 succeeded, without mutating standard analysis)
 *  - SEARCH_BARCODE: Manual Tier 2 OFF API v3 barcode lookup
 *  - SEARCH_QUERY: Manual explicit-submit OFF keyword search
 *  - OPEN_VERIFOOD_UI: Opens full VeriFood UI from the floating Shadow DOM badge
 *                      (native chrome.action.openPopup -> dedicated popup window fallback)
 *  - CACHE_TAB_ANALYSIS / GET_TAB_ANALYSIS / CONSUME_PENDING_LAUNCH: Per-tab context preservation
 */

import { createOffClient } from '../../infrastructure/openfoodfacts/off-client.js';
import {
  TIER3_DEFAULT_QUERY_BUDGET,
  createDiscoveryOrchestrator,
  formatRateLimitNotice
} from '../../features/discovery/services/discovery-orchestrator.js';
import { analyzeProvenance } from '../../features/provenance/services/provenance-engine.js';
import { validateBarcodeSearchInput } from '../../features/discovery/services/search-input-validator.js';
import { createUiLauncher } from './ui-launcher.js';

const offClient = createOffClient();
const orchestrator = createDiscoveryOrchestrator({ offClient, interQueryDelayMs: 250 });
const uiLauncher = createUiLauncher(chrome);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'OPEN_VERIFOOD_UI') {
    const tabId = sender?.tab?.id ?? message.tabId;
    const windowId = sender?.tab?.windowId ?? null;
    const pageUrl = message.pageUrl || sender?.tab?.url || null;
    uiLauncher
      .openVeriFoodForTab({ tabId, windowId, pageUrl })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'CACHE_TAB_ANALYSIS') {
    uiLauncher
      .cacheTabAnalysis(message.tabId, {
        url: message.url,
        market: message.market,
        pageInfo: message.pageInfo,
        report: message.report
      })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'GET_TAB_ANALYSIS') {
    uiLauncher
      .getTabAnalysis(message.tabId)
      .then((cached) => sendResponse({ ok: true, cached }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'CONSUME_PENDING_LAUNCH') {
    uiLauncher
      .consumePendingLaunch()
      .then((launch) => sendResponse({ ok: true, launch }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'ANALYZE_PASSIVE') {
    orchestrator
      .runStandardAnalysis(message.pageInfo || {}, { allowTier3: false, market: message.market })
      .then((bundle) => sendResponse({ ok: true, report: bundle.report, analysis: bundle }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'ANALYZE_FULL') {
    orchestrator
      .runStandardAnalysis(message.pageInfo || {}, {
        allowTier3: message.allowTier3 !== false,
        forceTier3: Boolean(message.forceTier3),
        freshSearch: Boolean(message.freshSearch),
        logDiagnostics: true,
        market: message.market
      })
      .then((bundle) => sendResponse({ ok: true, report: bundle.report, analysis: bundle }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RUN_TIER3_DISCOVERY') {
    orchestrator
      .runExtendedTier3Discovery(message.pageInfo || {}, {
        market: message.market,
        maxQueries: message.maxQueries ?? TIER3_DEFAULT_QUERY_BUDGET,
        freshSearch: Boolean(message.freshSearch),
        logDiagnostics: true
      })
      .then((tier3Discovery) => sendResponse({ ok: true, tier3Discovery }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'GET_OFF_RATE_STATUS') {
    offClient
      .getRateLimitStatus(message.bucket || 'search')
      .then((rateStatus) => sendResponse({ ok: true, rateStatus }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'SEARCH_BARCODE') {
    const validation = validateBarcodeSearchInput(message.barcode);
    if (!validation.valid) {
      sendResponse({ ok: false, error: validation.message, validation });
      return false;
    }

    orchestrator
      .lookupTier2Barcode(validation.normalizedValue, { bypassCache: Boolean(message.freshSearch) })
      .then((res) => {
        if (res.status === 'rejected_variable_weight') {
          sendResponse({ ok: false, error: 'In-store variable-weight barcode (prefix 20–29) cannot be matched globally.' });
          return;
        }
        if (res.status === 'invalid_barcode') {
          sendResponse({ ok: false, error: 'Invalid barcode format or GS1 check digit.' });
          return;
        }
        if (res.status === 'rate_limited') {
          sendResponse({ ok: false, error: formatRateLimitNotice(res) });
          return;
        }
        if (res.status !== 'found' || !res.product) {
          sendResponse({ ok: false, error: 'Barcode not found in Open Food Facts.' });
          return;
        }
        const report = analyzeProvenance({ barcode: res.barcodeQueried }, res.product, {
          market: message.market,
          tier2Meta: {
            endpoint: res.endpoint || null,
            cached: Boolean(res.cached),
            sameBarcodeEnrichment: res.sameBarcodeEnrichment || null
          },
          staleOffline: res.staleOffline
        });
        sendResponse({ ok: true, report });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'SEARCH_QUERY') {
    offClient
      .searchSearchALicious(message.query, { pageSize: 10, bypassCache: Boolean(message.freshSearch) })
      .then((res) => {
        if (res.status === 'rate_limited') {
          sendResponse({ ok: false, error: formatRateLimitNotice(res) });
          return;
        }
        if (!res.products || res.products.length === 0) {
          sendResponse({ ok: false, error: 'No matching products found in Open Food Facts.' });
          return;
        }
        const reports = res.products.map((p) =>
          analyzeProvenance({}, p, { market: message.market, staleOffline: res.staleOffline })
        );
        sendResponse({ ok: true, reports });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
