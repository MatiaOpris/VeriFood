import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createOffClient,
  isValidGs1CheckDigit,
  normalizeBarcode
} from '../src/infrastructure/openfoodfacts/off-client.js';

const v3Success = JSON.parse(fs.readFileSync(new URL('./fixtures/off/v3-product-nested.json', import.meta.url), 'utf8'));
const v3Failure = JSON.parse(fs.readFileSync(new URL('./fixtures/off/v3-product-failure.json', import.meta.url), 'utf8'));
const v2Search = JSON.parse(fs.readFileSync(new URL('./fixtures/off/v2-search-structured.json', import.meta.url), 'utf8'));
const legacySearch = JSON.parse(fs.readFileSync(new URL('./fixtures/off/legacy-search-keyword.json', import.meta.url), 'utf8'));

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
    async json() {
      if (body === '__INVALID_JSON__') throw new SyntaxError('Unexpected token');
      return body;
    }
  };
}

describe('GS1 Barcode Validation & Variable-Weight Guard', () => {
  it('validates check digits and normalizes UPC-A <-> EAN-13', () => {
    assert.equal(isValidGs1CheckDigit('7394376616501'), true);
    assert.equal(isValidGs1CheckDigit('3017620422003'), true);
    assert.equal(isValidGs1CheckDigit('3017620422009'), false);

    const upc = normalizeBarcode('0767707001708');
    assert.equal(upc.valid, true);
    assert.ok(upc.variants.includes('0767707001708'));
    assert.ok(upc.variants.includes('767707001708'));
  });

  it('rejects GS1 variable-weight in-store barcodes (prefix 20-29)', () => {
    // Valid GS1 check digit EAN-13 starting with 24 (2*1 + 4*3 + 1*1 = 15 -> check digit 5)
    const res = normalizeBarcode('2400001000005');
    assert.equal(res.valid, false);
    assert.equal(res.reason, 'variable_weight_prefix');
  });
});

describe('Open Food Facts Client (v3 Product, v2 Structured, Legacy Keyword, Resilience)', () => {
  it('validates OFF API v3 success envelope and caches response with versioned key', async () => {
    let calls = 0;
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async (url) => {
        calls++;
        assert.ok(url.includes('/api/v3/product/7394376616501'));
        return mockResp(200, v3Success);
      }
    });

    const first = await client.getProductByBarcode('7394376616501');
    assert.equal(first.status, 'found');
    assert.equal(first.apiVersion, 'v3');
    assert.equal(first.cached, false);
    assert.equal(first.product.product_name, 'Oat Drink Barista Edition');

    const second = await client.getProductByBarcode('7394376616501');
    assert.equal(second.status, 'found');
    assert.equal(second.cached, true);
    assert.equal(calls, 1);
  });

  it('handles OFF v3 failure envelope and malformed envelopes safely', async () => {
    const clientFail = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, v3Failure)
    });
    const resFail = await clientFail.getProductByBarcode('0000000000017');
    assert.equal(resFail.status, 'not_found');

    const clientBad = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, { unexpected: true })
    });
    const resBad = await clientBad.getProductByBarcode('7394376616501');
    assert.equal(resBad.status, 'malformed_envelope');
  });

  it('opens circuit breaker immediately on HTTP 503 with zero retry', async () => {
    let calls = 0;
    const sessionStore = makeMemoryStore();
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore,
      sleepFn: async () => {},
      fetchImpl: async () => {
        calls++;
        return mockResp(503, {});
      }
    });

    const r1 = await client.searchLegacyKeyword('oatly barista');
    assert.equal(r1.status, 'rate_limited');
    assert.equal(r1.errorCode, 'HTTP_503');
    assert.equal(calls, 1);

    // Subsequent search call blocked locally by open search circuit breaker (~5s)
    const r2 = await client.searchLegacyKeyword('alpro oat');
    assert.equal(r2.status, 'rate_limited');
    assert.equal(r2.errorCode, 'CIRCUIT_BREAKER_OPEN');
    assert.ok(r2.retryAfterMs <= 5000);
    assert.equal(calls, 1);

    // Separate bucket: product barcode read is NOT locked out by search 503
    const pClient = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore,
      sleepFn: async () => {},
      fetchImpl: async () => mockResp(200, v3Success)
    });
    const pRes = await pClient.getProductByBarcode('7394376616501');
    assert.equal(pRes.status, 'found');
  });

  it('enforces local search rate limit budget and handles v2 structured + legacy keyword fixtures', async () => {
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      searchLimitPerMin: 2,
      fetchImpl: async (url) => {
        if (url.includes('/api/v2/search')) return mockResp(200, v2Search);
        return mockResp(200, legacySearch);
      }
    });

    const s1 = await client.searchStructuredV2({ brandTag: 'oatly', categoryTag: 'oat-milks' });
    assert.equal(s1.status, 'ok');
    assert.equal(s1.adapter, 'v2_structured');
    assert.equal(s1.products.length, 2);

    const s2 = await client.searchLegacyKeyword('oatly barista');
    assert.equal(s2.status, 'ok');
    assert.equal(s2.adapter, 'legacy_cgi_search');

    const s3 = await client.searchLegacyKeyword('third distinct query');
    assert.equal(s3.status, 'rate_limited');
    assert.equal(s3.errorCode, 'RATE_LIMITED_LOCAL');
  });

  it('handles invalid JSON gracefully', async () => {
    const client = createOffClient({
      localStore: makeMemoryStore(),
      sessionStore: makeMemoryStore(),
      fetchImpl: async () => mockResp(200, '__INVALID_JSON__')
    });
    const res = await client.getProductByBarcode('7394376616501');
    assert.equal(res.status, 'invalid_json');
  });
});
