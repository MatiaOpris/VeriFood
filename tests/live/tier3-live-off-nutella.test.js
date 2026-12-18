/**
 * VeriFood v2 — Optional Live Open Food Facts Integration Test (Test G)
 *
 * Intentionally placed in `tests/live/` so standard offline `node --test tests/*.test.js`
 * never depends on external network availability.
 *
 * Run manually when network access to Open Food Facts is available:
 *   node --test tests/live/tier3-live-off-nutella.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOffClient } from '../../src/infrastructure/openfoodfacts/off-client.js';
import { createDiscoveryOrchestrator } from '../../src/features/discovery/services/discovery-orchestrator.js';

function makeMemoryStore() {
  const map = new Map();
  return {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, structuredClone(v)); }
  };
}

describe('Test G: Live Open Food Facts Integration — Auchan Romania Nutella Biscuits', () => {
  it('retrieves barcode 8000500400807 dynamically from live OFF, ranks biscuits #1, and rejects spreads', async () => {
    const offClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: (url, opts = {}) =>
        fetch(url, {
          ...opts,
          headers: {
            ...(opts.headers || {}),
            'User-Agent': 'VeriFood/2.0 (verifood.contact@gmail.com)'
          }
        })
    });

    const orchestrator = createDiscoveryOrchestrator({ offClient, interQueryDelayMs: 250 });

    const pageInfo = {
      title: 'Biscuiti cu ciocolata Nutella, 193 g',
      brand: 'Nutella',
      breadcrumbs: ['Ciocolata, biscuiti si dulciuri'],
      url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p'
    };

    const discovery = await orchestrator.runExtendedTier3Discovery(pageInfo, {
      market: 'EU',
      maxQueries: 5,
      freshSearch: true
    });

    const diag = discovery.diagnostics;
    console.log('\n=== LIVE OFF TIER 3 DIAGNOSTIC SUMMARY ===');
    console.log('Retailer Input:', JSON.stringify(diag.retailerInput));
    console.log('Normalized Entity:', JSON.stringify({
      canonicalTitle: diag.normalizedEntity.canonicalTitle,
      productType: diag.normalizedEntity.productType,
      productFamily: diag.normalizedEntity.productFamily,
      descriptors: diag.normalizedEntity.descriptors,
      quantity: diag.normalizedEntity.quantity
    }));
    console.log('Executed Queries & OFF Responses:');
    for (const r of diag.offResponses) {
      console.log(`  ${r.order}. [${r.strategy} / ${r.adapter}] "${r.query}" -> HTTP ${r.httpStatus} (${r.responseStatus}), ${r.resultCount} hits, has 8000500400807=${r.returnedBarcodes.includes('8000500400807')}, has 80177128=${r.returnedBarcodes.includes('80177128')}`);
    }
    console.log('Top 8 Ranked Candidates:');
    for (const c of diag.candidateRanking.slice(0, 8)) {
      console.log(`  #${c.rank} ${c.barcode} | ${c.productName} | ${c.brand} | ${c.detectedProductType}/${c.detectedProductFamily} | ${c.finalScore}/100 | ${c.finalClassification}`);
    }

    // Assertions
    assert.equal(diag.normalizedEntity.productType.value, 'biscuits');
    assert.equal(diag.normalizedEntity.productFamily.value, 'baked_goods');

    const retrieved8000500400807 = diag.offResponses.some((r) => r.returnedBarcodes.includes('8000500400807'));
    assert.equal(
      retrieved8000500400807,
      true,
      'Expected live OFF search to retrieve Nutella Biscuits barcode 8000500400807'
    );

    const targetCandidate = discovery.acceptedCandidates.find((c) => c.barcode === '8000500400807');
    assert.ok(targetCandidate, 'Barcode 8000500400807 must be an accepted candidate');

    assert.ok(discovery.acceptedCandidates.length > 0, 'Must have accepted biscuit candidates');
    assert.equal(discovery.acceptedCandidates[0].productType, 'biscuits');

    // No spread candidate may ever appear in acceptedCandidates
    const acceptedSpreads = discovery.acceptedCandidates.filter((c) => c.productFamily === 'spreads');
    assert.equal(acceptedSpreads.length, 0, 'Spread candidates must NEVER be accepted for a biscuits listing');

    const spread80177128Accepted = discovery.acceptedCandidates.find((c) => c.barcode === '80177128');
    assert.equal(spread80177128Accepted, undefined, 'Nutella spread 80177128 must not be accepted');
  });
});
