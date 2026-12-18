import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createOffClient, parseRetryAfterMs } from '../src/infrastructure/openfoodfacts/off-client.js';
import { createDiscoveryOrchestrator } from '../src/features/discovery/services/discovery-orchestrator.js';
import { renderExtendedDiscoveryInto } from '../src/shared/components/extended-discovery.js';

const recordedSal = JSON.parse(
  fs.readFileSync(new URL('./fixtures/off/search-a-licious-nutella-biscuits.json', import.meta.url), 'utf8')
);

function makeMemoryStore() {
  const map = new Map();
  return {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, structuredClone(v)); }
  };
}

function mockResp(status, body = {}, headersObj = {}) {
  const lowerHeaders = Object.fromEntries(
    Object.entries(headersObj).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => lowerHeaders[String(name).toLowerCase()] ?? null
    },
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
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const ch of this.childNodes) {
        if (ch && typeof ch.findAll === 'function') ch.findAll(pred, out);
      }
      return out;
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

const AUCHAN_NUTELLA = {
  title: 'Biscuiti cu ciocolata Nutella, 193 g',
  brand: 'Nutella',
  url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
};

describe('Tier 3 Rate Limiting, Retry-After, Cache Layers & Partial Discovery (Tests 1–12)', () => {
  it('1. respects HTTP 429 with Retry-After of 30s (and does not shorten server Retry-After > 30s)', async () => {
    let now = 1_700_000_000_000;
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      nowFn: () => now,
      fetchImpl: async () => mockResp(429, {}, { 'Retry-After': '30' })
    });

    const res = await client.searchSearchALicious('nutella biscuits');
    assert.equal(res.status, 'rate_limited');
    assert.equal(res.errorCode, 'HTTP_429');
    assert.equal(res.httpStatus, 429);
    assert.equal(res.rateLimitSource, 'off_server');
    assert.equal(res.serverRetryAfterSec, 30);
    assert.equal(res.retryAfterMs, 30_000);
    assert.equal(res.retryAfterAt, now + 30_000);
    assert.equal(res.networkAttempted, true);

    // Server Retry-After: 60s must NOT be shortened to 30s
    assert.equal(parseRetryAfterMs('60', now), 60_000);
    assert.equal(parseRetryAfterMs(new Date(now + 45_000).toUTCString(), now), 45_000);
  });

  it('2. respects HTTP 503 with Retry-After header and exposes server cooldown', async () => {
    let now = 1_700_000_000_000;
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      nowFn: () => now,
      fetchImpl: async () => mockResp(503, {}, { 'Retry-After': '45' })
    });

    const res = await client.searchSearchALicious('nutella biscuits');
    assert.equal(res.status, 'rate_limited');
    assert.equal(res.errorCode, 'HTTP_503');
    assert.equal(res.httpStatus, 503);
    assert.equal(res.rateLimitSource, 'off_server');
    assert.equal(res.retryAfterMs, 45_000);
    assert.equal(res.serverRetryAfterSec, 45);

    const status = await client.getRateLimitStatus('search');
    assert.equal(status.circuitOpen, true);
    assert.equal(status.circuitRemainingMs, 45_000);
    assert.equal(status.circuitReason, 'HTTP_503');
  });

  it('3. distinguishes local search budget exhaustion from OFF server responses', async () => {
    let now = 1_700_000_000_000;
    let fetches = 0;
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      nowFn: () => now,
      searchLimitPerMin: 2,
      fetchImpl: async () => {
        fetches++;
        return mockResp(200, recordedSal);
      }
    });

    await client.searchSearchALicious('query one');
    now += 5_000;
    await client.searchSearchALicious('query two');
    now += 5_000;

    const blocked = await client.searchSearchALicious('query three');
    assert.equal(fetches, 2, 'Locally rate-limited request must NOT invoke fetch');
    assert.equal(blocked.status, 'rate_limited');
    assert.equal(blocked.errorCode, 'RATE_LIMITED_LOCAL');
    assert.equal(blocked.rateLimitSource, 'local_budget');
    assert.equal(blocked.httpStatus, null, 'Local budget block must never report an OFF HTTP status');
    assert.equal(blocked.networkAttempted, false);
    assert.equal(blocked.retryAfterMs, 50_000);
    assert.equal(blocked.retryAfterAt, now + 50_000);
  });

  it('4. blocks all search requests during circuit-breaker cooldown and resumes after expiry', async () => {
    let now = 1_700_000_000_000;
    let fetches = 0;
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      nowFn: () => now,
      fetchImpl: async () => {
        fetches++;
        if (fetches === 1) return mockResp(429, {}, { 'Retry-After': '30' });
        return mockResp(200, recordedSal);
      }
    });

    const first = await client.searchSearchALicious('nutella biscuits');
    assert.equal(first.errorCode, 'HTTP_429');
    assert.equal(fetches, 1);

    // 10s later: still in 30s cooldown -> blocked locally with 20s remaining and ZERO fetch calls
    now += 10_000;
    const duringCooldown = await client.searchSearchALicious('other query');
    assert.equal(fetches, 1);
    assert.equal(duringCooldown.status, 'rate_limited');
    assert.equal(duringCooldown.errorCode, 'CIRCUIT_BREAKER_OPEN');
    assert.equal(duringCooldown.rateLimitSource, 'circuit_breaker');
    assert.equal(duringCooldown.httpStatus, null);
    assert.equal(duringCooldown.networkAttempted, false);
    assert.equal(duringCooldown.retryAfterMs, 20_000);

    // 20s later (30s total): cooldown expired -> request proceeds
    now += 20_000;
    const afterCooldown = await client.searchSearchALicious('other query');
    assert.equal(fetches, 2);
    assert.equal(afterCooldown.status, 'ok');
    assert.equal(afterCooldown.networkAttempted, true);
  });

  it('5. normal Explore reuses completed session cache with 0 network calls and accurate accounting', async () => {
    let fetches = 0;
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => {
        fetches++;
        return mockResp(200, recordedSal);
      }
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient: client });

    const first = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 4 });
    assert.equal(first.discoveryStatus, 'completed');
    assert.equal(first.sourceBadge, 'Live');
    assert.equal(first.diagnostics.cacheStatus.successfulLiveRequests, 4);
    assert.equal(first.diagnostics.cacheStatus.sessionCacheHits, 0);
    assert.equal(fetches, 4);

    // Second normal Explore reuses session cache with zero extra network calls
    const second = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 4 });
    assert.equal(fetches, 4);
    assert.equal(second.fromCache, true);
    assert.equal(second.discoveryStatus, 'completed');
    assert.equal(second.sourceBadge, 'Cached');
    assert.equal(second.diagnostics.cacheStatus.sessionCacheHit, true);
    assert.equal(second.diagnostics.cacheStatus.sessionCacheHits, 1);
    assert.equal(second.diagnostics.cacheStatus.successfulLiveRequests, 0);
    assert.equal(second.diagnostics.cacheStatus.persistentCacheHits, 0);
  });

  it('6. Fresh Search bypasses both session cache and persistent OFF cache across every adapter', async () => {
    const localStore = makeMemoryStore();
    const sessionStore = makeMemoryStore();
    let fetches = 0;

    const client = createOffClient({
      localStore,
      sessionStore,
      searchLimitPerMin: 20,
      fetchImpl: async () => {
        fetches++;
        return mockResp(200, { hits: recordedSal.hits, products: recordedSal.hits });
      }
    });

    // Populate persistent caches on all 3 search adapters
    await client.searchSearchALicious('nutella biscuits');
    await client.searchStructuredV2({ brandTag: 'nutella', categoryTag: 'biscuits' });
    await client.searchLegacyKeyword('nutella biscuits');
    assert.equal(fetches, 3);

    // Without bypassCache -> all 3 hit persistent cache (0 network calls)
    const c1 = await client.searchSearchALicious('nutella biscuits');
    const c2 = await client.searchStructuredV2({ brandTag: 'nutella', categoryTag: 'biscuits' });
    const c3 = await client.searchLegacyKeyword('nutella biscuits');
    assert.equal(fetches, 3);
    assert.equal(c1.cached, true);
    assert.equal(c2.cached, true);
    assert.equal(c3.cached, true);
    assert.equal(c1.networkAttempted, false);

    // With bypassCache -> all 3 execute live network fetches
    const f1 = await client.searchSearchALicious('nutella biscuits', { bypassCache: true });
    const f2 = await client.searchStructuredV2({ brandTag: 'nutella', categoryTag: 'biscuits', bypassCache: true });
    const f3 = await client.searchLegacyKeyword('nutella biscuits', 20, { bypassCache: true });
    assert.equal(fetches, 6);
    assert.equal(f1.cached, false);
    assert.equal(f2.cached, false);
    assert.equal(f3.cached, false);

    // Orchestrator Fresh Search bypasses both session cache and persistent cache
    const orchestrator = createDiscoveryOrchestrator({ offClient: client });
    const run1 = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 2 });
    const fetchesAfterRun1 = fetches;
    const freshRun = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 2, freshSearch: true });
    assert.equal(fetches, fetchesAfterRun1 + 2);
    assert.equal(freshRun.diagnostics.cacheStatus.freshSearch, true);
    assert.equal(freshRun.diagnostics.cacheStatus.successfulLiveRequests, 2);
    assert.equal(freshRun.diagnostics.cacheStatus.persistentCacheHits, 0);
    assert.equal(run1.discoveryStatus, 'completed');
  });

  it('7. Fresh Search still respects local rate limits and OFF circuit breaker', async () => {
    let now = 1_700_000_000_000;
    let fetches = 0;
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      nowFn: () => now,
      fetchImpl: async () => {
        fetches++;
        return mockResp(429, {}, { 'Retry-After': '30' });
      }
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient: client });

    // Trip circuit breaker with HTTP 429
    const first = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 3, freshSearch: true });
    assert.equal(fetches, 1);
    assert.equal(first.discoveryStatus, 'rate_limited');
    assert.equal(first.rateLimit.retryAfterMs, 30_000);

    // Immediate Fresh Search while circuit is open MUST still be blocked with 0 fetches!
    now += 5_000;
    const blockedFresh = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 3, freshSearch: true });
    assert.equal(fetches, 1, 'Fresh Search must NEVER bypass an open circuit breaker');
    assert.equal(blockedFresh.discoveryStatus, 'rate_limited');
    assert.equal(blockedFresh.rateLimit.source, 'circuit_breaker');
    assert.equal(blockedFresh.rateLimit.retryAfterMs, 25_000);
    assert.equal(blockedFresh.diagnostics.cacheStatus.successfulLiveRequests, 0);
    assert.equal(blockedFresh.diagnostics.cacheStatus.localRateLimitedRequests, 1);
  });

  it('8. accurately accounts for mixed persistent-cached and live query responses', async () => {
    const localStore = makeMemoryStore();
    const sessionStore = makeMemoryStore();
    let fetches = 0;

    const client = createOffClient({
      localStore,
      sessionStore,
      fetchImpl: async () => {
        fetches++;
        return mockResp(200, recordedSal);
      }
    });

    // Pre-cache only Query #1 ("nutella biscuits") in persistent cache
    await client.searchSearchALicious('nutella biscuits', { pageSize: 25 });
    assert.equal(fetches, 1);

    // Run 3 planned queries via orchestrator: Query 1 hits persistent cache, Queries 2-3 run live
    const orchestrator = createDiscoveryOrchestrator({ offClient: client });
    const disc = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 3 });

    assert.equal(fetches, 3, 'Only the 2 uncached queries should hit the network');
    assert.equal(disc.discoveryStatus, 'completed');
    assert.equal(disc.sourceBadge, 'Live + Cached');
    assert.equal(disc.diagnostics.cacheStatus.persistentCacheHits, 1);
    assert.equal(disc.diagnostics.cacheStatus.successfulLiveRequests, 2);
    assert.equal(disc.diagnostics.cacheStatus.rateLimitedRequests, 0);
    assert.equal(disc.diagnostics.offResponses[0].cached, true);
    assert.equal(disc.diagnostics.offResponses[0].networkAttempted, false);
    assert.equal(disc.diagnostics.offResponses[1].cached, false);
    assert.equal(disc.diagnostics.offResponses[1].networkAttempted, true);
  });

  it('9 & 10. marks interrupted discovery with earlier candidates as partial and does NOT store it as completed session cache', async () => {
    let now = 1_700_000_000_000;
    let callIndex = 0;
    const localStore = makeMemoryStore();
    const sessionStore = makeMemoryStore();

    const client = createOffClient({
      localStore,
      sessionStore,
      nowFn: () => now,
      fetchImpl: async () => {
        callIndex++;
        if (callIndex <= 2) return mockResp(200, recordedSal);
        if (callIndex === 3) return mockResp(429, {}, { 'Retry-After': '30' });
        return mockResp(200, recordedSal);
      }
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient: client });

    // Run 1: 5 planned queries -> Q1 & Q2 succeed, Q3 returns HTTP 429 (Retry-After: 30s), Q4 & Q5 unexecuted
    const partial = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 5 });
    assert.equal(partial.discoveryStatus, 'partial');
    assert.equal(partial.status, 'partial');
    assert.equal(partial.sourceBadge, 'Partial');
    assert.ok(partial.acceptedCandidates.length > 0, 'Candidates from successful Q1-Q2 must be preserved');
    assert.equal(partial.diagnostics.cacheStatus.plannedQueryCount, 5);
    assert.equal(partial.diagnostics.cacheStatus.executedQueryCount, 3);
    assert.equal(partial.diagnostics.cacheStatus.remainingUnexecutedQueries, 2);
    assert.equal(partial.diagnostics.cacheStatus.successfulLiveRequests, 2);
    assert.equal(partial.diagnostics.cacheStatus.rateLimitedRequests, 1);
    assert.equal(partial.diagnostics.cacheStatus.serverRateLimitedRequests, 1);
    assert.equal(partial.rateLimit.retryAfterMs, 30_000);

    // Run 2 during cooldown: MUST NOT return a fake "completed" session cache hit!
    // Q1 & Q2 hit persistent OFF cache, Q3 hits open circuit breaker -> still strictly 'partial'
    now += 5_000;
    const duringCooldown = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 5 });
    assert.equal(duringCooldown.discoveryStatus, 'partial');
    assert.equal(duringCooldown.diagnostics.cacheStatus.sessionCacheHit, false);
    assert.equal(duringCooldown.diagnostics.cacheStatus.persistentCacheHits, 2);
    assert.equal(duringCooldown.diagnostics.cacheStatus.localRateLimitedRequests, 1);
    assert.equal(duringCooldown.diagnostics.cacheStatus.successfulLiveRequests, 0);

    // Run 3 after 30s cooldown expires: Q1-Q2 reuse persistent cache, Q3-Q5 succeed live -> now 'completed'!
    now += 30_000;
    const completed = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 5 });
    assert.equal(completed.discoveryStatus, 'completed');
    assert.equal(completed.sourceBadge, 'Live + Cached');
    assert.equal(completed.diagnostics.cacheStatus.persistentCacheHits, 2);
    assert.equal(completed.diagnostics.cacheStatus.successfulLiveRequests, 3);
    assert.equal(completed.diagnostics.cacheStatus.remainingUnexecutedQueries, 0);
  });

  it('11. never counts rate-limited, blocked, failed, or cached requests as successful live requests', async () => {
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      sleepFn: async () => {},
      fetchImpl: async () => {
        throw new Error('simulated offline');
      }
    });
    const orchestrator = createDiscoveryOrchestrator({ offClient: client });

    const unavailable = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 4 });
    assert.equal(unavailable.discoveryStatus, 'unavailable');
    assert.equal(unavailable.sourceBadge, 'Unavailable');
    assert.equal(unavailable.diagnostics.cacheStatus.successfulLiveRequests, 0);
    assert.equal(unavailable.diagnostics.cacheStatus.liveNetworkFetches, 0);
    assert.equal(unavailable.diagnostics.cacheStatus.failedRequests, 1);
    assert.equal(unavailable.diagnostics.cacheStatus.remainingUnexecutedQueries, 3);
  });

  it('12. renders Partial and Rate-Limited UI states, disables Fresh Search during cooldown, and re-enables on expiry', async () => {
    const dom = makeMiniUiDom();
    const prevDoc = globalThis.document;
    globalThis.document = dom;

    try {
      let now = 1_700_000_000_000;
      let calls = 0;
      const client = createOffClient({
        localStore: makeMemoryStore(),
        sessionStore: makeMemoryStore(),
        nowFn: () => now,
        fetchImpl: async () => {
          calls++;
          if (calls === 1) return mockResp(200, recordedSal);
          return mockResp(429, {}, { 'Retry-After': '30' });
        }
      });
      const orchestrator = createDiscoveryOrchestrator({ offClient: client });
      const partialDisc = await orchestrator.runExtendedTier3Discovery(AUCHAN_NUTELLA, { market: 'EU', maxQueries: 4 });

      // Render during active 30s cooldown
      const rootDuring = dom.makeRoot();
      renderExtendedDiscoveryInto(
        rootDuring,
        { canExplore: true, loading: false, error: null, discovery: partialDisc },
        { onExplore: () => {}, onFreshSearch: () => {}, nowMs: now }
      );
      const textDuring = rootDuring.allText;
      assert.ok(textDuring.includes('Partial'), 'UI must clearly label partial results');
      assert.ok(textDuring.includes('Partial Discovery Results'), 'UI must show interruption notice');
      assert.ok(textDuring.includes('30s'), 'UI must display remaining cooldown');
      assert.ok(textDuring.includes('1 live, 0 cached'), 'UI must show live vs cached query counts');

      const freshBtnsDuring = rootDuring.findAll((el) => el.tagName === 'BUTTON' && el.textContent.includes('Fresh Search'));
      assert.equal(freshBtnsDuring.length, 1);
      assert.equal(freshBtnsDuring[0].disabled, true, 'Fresh Search must be disabled while cooldown is active');

      // Render after cooldown expires (+31s) -> Fresh Search re-enabled!
      const rootAfter = dom.makeRoot();
      renderExtendedDiscoveryInto(
        rootAfter,
        { canExplore: true, loading: false, error: null, discovery: partialDisc },
        { onExplore: () => {}, onFreshSearch: () => {}, nowMs: now + 31_000 }
      );
      const freshBtnsAfter = rootAfter.findAll((el) => el.tagName === 'BUTTON' && el.textContent.includes('Fresh Search'));
      assert.equal(freshBtnsAfter.length, 1);
      assert.equal(freshBtnsAfter[0].disabled, false, 'Fresh Search must re-enable once cooldown expires');
      assert.ok(freshBtnsAfter[0].textContent.includes('Fresh Search (bypass cache)'));
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
