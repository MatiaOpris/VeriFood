import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectProductMarket } from '../src/market-detector.js';
import { analyzeIngredientTree } from '../src/features/ingredients/services/ingredient-analyzer.js';
import { deriveIngredientDisplay, lookupIngredientById } from '../src/features/ingredients/data/ingredient-db.js';
import { analyzeProvenance } from '../src/features/provenance/services/provenance-engine.js';

describe('Product Market Detection Engine & Regulatory Integration', () => {
  it('1. Romanian retailer selling a product in Romania -> EU market (explicit)', () => {
    const res = detectProductMarket({
      pageInfo: {
        url: 'https://www.auchan.ro/biscuiti-cu-ciocolata-nutella-193-g/p',
        title: 'Biscuiti cu ciocolata Nutella 193g',
        marketHints: { htmlLang: 'ro', currency: 'RON' }
      }
    });
    assert.equal(res.market, 'EU');
    assert.equal(res.confidence, 'explicit');
    assert.ok(res.evidence.some((e) => e.signal === 'retailer_storefront'));
  });

  it('2. German retailer selling a product in Germany -> EU market (explicit)', () => {
    const res = detectProductMarket({
      pageInfo: {
        url: 'https://www.rewe.de/produkte/oatly-haferdrink-barista/12345',
        title: 'Oatly Haferdrink Barista Edition 1L',
        marketHints: { htmlLang: 'de-DE', currency: 'EUR' }
      }
    });
    assert.equal(res.market, 'EU');
    assert.equal(res.confidence, 'explicit');
  });

  it('3. UK retailer selling a product in the UK -> UK market (explicit)', () => {
    const res = detectProductMarket({
      pageInfo: {
        url: 'https://www.tesco.com/groceries/en-GB/products/123456',
        title: 'Oatly Barista Oat Drink 1L',
        marketHints: { htmlLang: 'en-GB', ogLocale: 'en_GB', currency: 'GBP' }
      }
    });
    assert.equal(res.market, 'UK');
    assert.equal(res.confidence, 'explicit');
  });

  it('4. US retailer selling a product in the US -> US market (explicit)', () => {
    const res = detectProductMarket({
      pageInfo: {
        url: 'https://www.walmart.com/ip/oatly-barista-edition/12345',
        title: 'Oatly Oatmilk Barista Edition',
        description: 'Nutrition Facts: Serving size 1 cup. Net Wt. 32 fl oz.',
        marketHints: { htmlLang: 'en-US', currency: 'USD' }
      }
    });
    assert.equal(res.market, 'US');
    assert.equal(res.confidence, 'explicit');
  });

  it('5. Italian-manufactured product sold by a US retailer -> US regulatory market, Italian origin preserved', () => {
    const pageInfo = {
      url: 'https://www.wholefoodsmarket.com/product/imported-italian-pasta',
      title: 'Organic Durum Wheat Spaghetti',
      countryOfOrigin: 'Italy',
      ingredients: 'Organic durum wheat semolina, water.',
      marketHints: { htmlLang: 'en-US', currency: 'USD' }
    };
    const report = analyzeProvenance(pageInfo, null, {});
    assert.equal(report.market, 'US');
    assert.equal(report.marketInfo.confidence, 'explicit');
    assert.deepEqual(report.provenanceProfile.origins, ['Italy']);
    assert.equal(report.provenanceProfile.originClarity, 'Disclosed');
  });

  it('6. Product with conflicting regional signals -> evaluates ambiguity transparently', () => {
    // Explicit conflict: UK storefront + US sales declaration
    const explicitConflict = detectProductMarket({
      pageInfo: {
        url: 'https://www.tesco.com/groceries/en-GB/products/123',
        description: 'Distributed in the United States.',
        marketHints: { currency: 'USD' }
      }
    });
    assert.equal(explicitConflict.market, 'unknown');
    assert.equal(explicitConflict.confidence, 'unknown');
    assert.ok(explicitConflict.alternatives.includes('UK'));
    assert.ok(explicitConflict.alternatives.includes('US'));

    // Supporting-only conflict: .co.uk TLD vs USD currency + en-US language
    const supportingConflict = detectProductMarket({
      pageInfo: {
        url: 'https://example-shop.co.uk/item/1',
        marketHints: { htmlLang: 'en-US', currency: 'USD' }
      }
    });
    assert.ok(['inferred', 'unknown'].includes(supportingConflict.confidence));
    assert.ok(supportingConflict.alternatives.includes('UK'));
  });

  it('7. Product with insufficient market information -> unknown (never silently assumes EU)', () => {
    // No URL, no locale, no currency
    const empty = detectProductMarket({
      pageInfo: { title: 'Chocolate Cookies', ingredients: 'Wheat flour, sugar, cocoa.' }
    });
    assert.equal(empty.market, 'unknown');
    assert.equal(empty.confidence, 'unknown');

    // OFF countries_tags alone must NOT establish sales market
    const offOnly = detectProductMarket({
      pageInfo: { title: 'Chocolate Cookies' },
      offProduct: { countries_tags: ['en:france', 'en:germany'] }
    });
    assert.equal(offOnly.market, 'unknown');
    assert.equal(offOnly.confidence, 'unknown');

    // Generic .com + generic English language alone -> unknown
    const genericCom = detectProductMarket({
      pageInfo: {
        url: 'https://generic-food-blog.com/product',
        marketHints: { htmlLang: 'en' }
      }
    });
    assert.equal(genericCom.market, 'unknown');
    assert.equal(genericCom.confidence, 'unknown');
  });

  it('8. Manual override updates regulatory classifications without modifying origin/manufacturing info', () => {
    const pageInfo = {
      url: 'https://www.walmart.com/ip/titanium-candy/99',
      title: 'White Candy Drops',
      countryOfOrigin: 'Italy',
      ingredients: 'Sugar, titanium dioxide (E171).',
      marketHints: { htmlLang: 'en-US', currency: 'USD' }
    };

    // Auto-detected US: E171 is permitted_with_conditions in US
    const usReport = analyzeProvenance(pageInfo, null, {});
    assert.equal(usReport.market, 'US');
    assert.equal(usReport.marketInfo.source, 'auto');
    assert.equal(usReport.ingredientProfile.counts.prohibited, 0);
    assert.equal(usReport.ingredientProfile.counts.permittedWithConditions, 1);

    // Manual override to EU: E171 becomes prohibited in EU, origin stays Italy
    const euOverrideReport = analyzeProvenance(pageInfo, null, { market: 'EU' });
    assert.equal(euOverrideReport.market, 'EU');
    assert.equal(euOverrideReport.marketInfo.source, 'manual');
    assert.equal(euOverrideReport.ingredientProfile.counts.prohibited, 1);
    assert.deepEqual(euOverrideReport.provenanceProfile.origins, ['Italy']);
  });

  it('9 & 10. Unknown market does NOT silently fall back to EU and preserves informational profiles', () => {
    const e171 = lookupIngredientById('e171_titanium_dioxide');
    const displayUnknown = deriveIngredientDisplay(e171, 'unknown');

    assert.equal(displayUnknown.market, 'unknown');
    assert.equal(displayUnknown.regulatoryStatus, 'not_evaluated');
    assert.equal(displayUnknown.regulatoryBadge, 'Market Required');
    assert.equal(displayUnknown.regulatorySeverity, 'neutral');
    assert.ok(displayUnknown.informationalProfile.includes('additive_function'));

    const treeAnalysis = analyzeIngredientTree(
      [{ rawName: 'Titanium Dioxide', canonicalIngredientId: 'e171_titanium_dioxide', children: [] }],
      { market: 'unknown' }
    );
    assert.equal(treeAnalysis.market, 'unknown');
    assert.equal(treeAnalysis.counts.prohibited, 0);
    assert.equal(treeAnalysis.counts.statusUnverified, 1);

    const report = analyzeProvenance(
      { title: 'Mystery Candy', ingredients: 'Sugar, titanium dioxide.' },
      null,
      {}
    );
    assert.equal(report.market, 'unknown');
    assert.equal(report.grade, null);
    assert.equal(report.ingredientProfile.score, null);
    assert.ok(report.notices.disclosure.some((n) => n.includes('Regulatory market could not be determined')));
  });
});
