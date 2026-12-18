/**
 * VeriFood v2 — Product Regulatory Market Detection Engine
 *
 * Determines the intended sales / regulatory market (`EU`, `UK`, `US`, or `unknown`)
 * for a product being analyzed, strictly separate from:
 *  - Country of origin / harvest
 *  - Country of manufacture / processing / packing
 *  - Open Food Facts `countries_tags` (which only reflect record associations)
 *
 * Evidence Priority (highest to lowest):
 *  1. Explicit product sales-market declaration (e.g. eligibleRegion, "sold in US")
 *  2. Explicit regional storefront configuration (known regional retailer / locale)
 *  3. Product-specific regional labeling or metadata (e.g. FDA Nutrition Facts vs EU/UK)
 *  4. Consistent retailer-country and product-page evidence
 *  5. Supporting signals (website TLD, currency, page language, OFF countries_tags)
 *
 * Confidence states:
 *  - `explicit`: Direct product-specific or clear regional storefront evidence without unresolved conflict
 *  - `inferred`: Most likely based on supporting signals (or minor ambiguity), not explicitly established
 *  - `unknown`: Insufficient or conflicting evidence — never silently defaults to EU/UK/US
 */

export const SUPPORTED_MARKETS = Object.freeze(['EU', 'UK', 'US']);

export const MARKET_DISPLAY_NAMES = Object.freeze({
  EU: 'European Union',
  UK: 'United Kingdom',
  US: 'United States',
  unknown: 'Unknown'
});

const EU_COUNTRY_SLUGS = new Set([
  'austria', 'belgium', 'bulgaria', 'croatia', 'cyprus', 'czech-republic', 'czechia',
  'denmark', 'estonia', 'finland', 'france', 'germany', 'greece', 'hungary', 'ireland',
  'italy', 'latvia', 'lithuania', 'luxembourg', 'malta', 'netherlands', 'poland',
  'portugal', 'romania', 'slovakia', 'slovenia', 'spain', 'sweden', 'european-union', 'eu'
]);

const EU_TLD_COUNTRIES = new Map([
  ['ro', 'Romania'],
  ['de', 'Germany'],
  ['fr', 'France'],
  ['it', 'Italy'],
  ['es', 'Spain'],
  ['nl', 'Netherlands'],
  ['pl', 'Poland'],
  ['at', 'Austria'],
  ['be', 'Belgium'],
  ['se', 'Sweden'],
  ['dk', 'Denmark'],
  ['fi', 'Finland'],
  ['pt', 'Portugal'],
  ['gr', 'Greece'],
  ['cz', 'Czechia'],
  ['hu', 'Hungary'],
  ['bg', 'Bulgaria'],
  ['hr', 'Croatia'],
  ['sk', 'Slovakia'],
  ['si', 'Slovenia'],
  ['lt', 'Lithuania'],
  ['lv', 'Latvia'],
  ['ee', 'Estonia'],
  ['ie', 'Ireland'],
  ['lu', 'Luxembourg'],
  ['eu', 'European Union']
]);

// Known regional grocery / food retailer storefronts (explicit storefront configuration)
const KNOWN_RETAILER_STOREFRONTS = [
  // Romania (EU)
  { re: /(?:^|\.)(?:auchan|carrefour|mega-image|kaufland|lidl|profi|penny|cora|secom|freshful|sezamo|bringo)\.ro$/i, market: 'EU', label: 'Romanian retailer storefront (EU)' },
  // Germany / Austria (EU)
  { re: /(?:^|\.)(?:rewe|edeka|aldi-nord|aldi-sued|lidl|kaufland|dm|rossmann|amazon)\.de$/i, market: 'EU', label: 'German retailer storefront (EU)' },
  { re: /(?:^|\.)(?:billa|spar|hofer)\.at$/i, market: 'EU', label: 'Austrian retailer storefront (EU)' },
  // France / Benelux / Spain / Italy (EU)
  { re: /(?:^|\.)(?:carrefour|auchan|leclerc|e\.leclerc|intermarche|monoprix|franprix|chronodrive|amazon)\.fr$/i, market: 'EU', label: 'French retailer storefront (EU)' },
  { re: /(?:^|\.)(?:mercadona|carrefour|alcampo|dia|elcorteingles|amazon)\.es$/i, market: 'EU', label: 'Spanish retailer storefront (EU)' },
  { re: /(?:^|\.)(?:esselunga|coop|conad|carrefour|amazon)\.it$/i, market: 'EU', label: 'Italian retailer storefront (EU)' },
  { re: /(?:^|\.)(?:ah|jumbo|picnic|amazon)\.nl$/i, market: 'EU', label: 'Dutch retailer storefront (EU)' },
  // United Kingdom (UK)
  { re: /(?:^|\.)(?:tesco|sainsburys|asda|morrisons|waitrose|ocado|iceland|amazon)\.co\.uk$/i, market: 'UK', label: 'UK retailer storefront' },
  { re: /(?:^|\.)(?:tesco|ocado|waitrose|sainsburys)\.com$/i, market: 'UK', label: 'UK retailer storefront' },
  // United States (US)
  { re: /(?:^|\.)(?:walmart|target|wholefoodsmarket|kroger|instacart|heb|publix|safeway|albertsons|wegmans|traderjoes|sprouts|amazon)\.com$/i, market: 'US', label: 'US retailer storefront' }
];

function parseHostname(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function parseUrlPath(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    return new URL(url).pathname.toLowerCase();
  } catch {
    return '';
  }
}

function normalizeMarketCode(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase();
  if (s === 'EU' || s === 'EUROPEAN UNION' || s === 'EEA') return 'EU';
  if (s === 'UK' || s === 'GB' || s === 'UNITED KINGDOM' || s === 'GREAT BRITAIN') return 'UK';
  if (s === 'US' || s === 'USA' || s === 'UNITED STATES' || s === 'UNITED STATES OF AMERICA') return 'US';
  if (EU_COUNTRY_SLUGS.has(raw.trim().toLowerCase())) return 'EU';
  return null;
}

function detectExplicitSalesDeclaration(pageInfo) {
  const signals = [];
  const direct = normalizeMarketCode(pageInfo?.salesMarket || pageInfo?.marketHints?.salesMarket);
  if (direct) {
    signals.push({
      market: direct,
      priority: 1,
      tier: 'product',
      signal: 'explicit_sales_market',
      detail: `Explicitly declared sales market (${direct})`
    });
  }

  const eligibleRegions = pageInfo?.marketHints?.eligibleRegions || [];
  for (const reg of eligibleRegions) {
    const code = normalizeMarketCode(reg);
    if (code) {
      signals.push({
        market: code,
        priority: 1,
        tier: 'product',
        signal: 'structured_eligible_region',
        detail: `Product structured data specifies sales region "${reg}"`
      });
    }
  }

  const text = `${pageInfo?.description || ''} ${pageInfo?.rawSnippet || ''}`.slice(0, 6000);
  if (/\b(?:sold\s+in|distributed\s+in|for\s+(?:the\s+)?sale\s+in|marketed\s+in)\s+(?:the\s+)?(united\s+states|u\.s\.a?\.?|us)\b/i.test(text)) {
    signals.push({
      market: 'US',
      priority: 1,
      tier: 'product',
      signal: 'text_sales_market',
      detail: 'Product text declares US sales/distribution market'
    });
  }
  if (/\b(?:sold\s+in|distributed\s+in|for\s+(?:the\s+)?sale\s+in|marketed\s+in)\s+(?:the\s+)?(united\s+kingdom|great\s+britain|uk)\b/i.test(text)) {
    signals.push({
      market: 'UK',
      priority: 1,
      tier: 'product',
      signal: 'text_sales_market',
      detail: 'Product text declares UK sales/distribution market'
    });
  }
  if (/\b(?:sold\s+in|distributed\s+in|for\s+(?:the\s+)?sale\s+in|marketed\s+in)\s+(?:the\s+)?(european\s+union|eu)\b/i.test(text)) {
    signals.push({
      market: 'EU',
      priority: 1,
      tier: 'product',
      signal: 'text_sales_market',
      detail: 'Product text declares EU sales/distribution market'
    });
  }

  return signals;
}

function detectStorefrontSignals(pageInfo) {
  const signals = [];
  const url = pageInfo?.url || '';
  const hostname = parseHostname(url);
  const path = parseUrlPath(url);
  const hints = pageInfo?.marketHints || {};

  // 1. Known regional retailer storefront
  if (hostname) {
    for (const rule of KNOWN_RETAILER_STOREFRONTS) {
      if (rule.re.test(hostname)) {
        signals.push({
          market: rule.market,
          priority: 2,
          tier: 'storefront',
          signal: 'retailer_storefront',
          detail: `${rule.label} (${hostname})`
        });
        break;
      }
    }
  }

  // 2. Explicit regional URL locale path (e.g. /en-gb/, /en-us/, /de-de/, /ro-ro/)
  if (/^\/(?:en[-_]gb|uk)(?:\/|$)/i.test(path)) {
    signals.push({
      market: 'UK',
      priority: 2,
      tier: 'storefront',
      signal: 'storefront_locale_path',
      detail: 'Regional UK storefront path'
    });
  } else if (/^\/(?:en[-_]us|us)(?:\/|$)/i.test(path)) {
    signals.push({
      market: 'US',
      priority: 2,
      tier: 'storefront',
      signal: 'storefront_locale_path',
      detail: 'Regional US storefront path'
    });
  } else if (/^\/(?:ro[-_]ro|de[-_]de|fr[-_]fr|es[-_]es|it[-_]it|nl[-_]nl|pl[-_]pl|eu)(?:\/|$)/i.test(path)) {
    signals.push({
      market: 'EU',
      priority: 2,
      tier: 'storefront',
      signal: 'storefront_locale_path',
      detail: 'Regional EU storefront path'
    });
  }

  // 3. Explicit storefront country meta tag or og:locale with country
  const metaCountry = normalizeMarketCode(hints.storefrontCountry || '');
  if (metaCountry) {
    signals.push({
      market: metaCountry,
      priority: 2,
      tier: 'storefront',
      signal: 'storefront_country_meta',
      detail: `Storefront region metadata (${hints.storefrontCountry})`
    });
  }

  const ogLocale = String(hints.ogLocale || '').toLowerCase().replace('-', '_');
  if (ogLocale === 'en_gb') {
    signals.push({
      market: 'UK',
      priority: 2,
      tier: 'storefront',
      signal: 'og_locale',
      detail: 'Storefront og:locale is en_GB'
    });
  } else if (ogLocale === 'en_us') {
    signals.push({
      market: 'US',
      priority: 2,
      tier: 'storefront',
      signal: 'og_locale',
      detail: 'Storefront og:locale is en_US'
    });
  } else if (/^(?:ro_ro|de_de|de_at|fr_fr|fr_be|es_es|it_it|nl_nl|nl_be|pl_pl|pt_pt|el_gr|sv_se|da_dk|fi_fi|cs_cz|hu_hu|bg_bg|hr_hr|sk_sk|sl_si)$/.test(ogLocale)) {
    signals.push({
      market: 'EU',
      priority: 2,
      tier: 'storefront',
      signal: 'og_locale',
      detail: `Storefront og:locale is ${hints.ogLocale}`
    });
  }

  return signals;
}

function detectProductLabelingSignals(pageInfo) {
  const signals = [];
  const text = `${pageInfo?.title || ''} ${pageInfo?.description || ''} ${pageInfo?.rawSnippet || ''}`.slice(0, 6000);

  if (/\b(?:nutrition\s+facts|fda|usda\s+organic|bioengineered|net\s+wt\.?\s+\d+(?:\.\d+)?\s*(?:oz|lb))\b/i.test(text)) {
    signals.push({
      market: 'US',
      priority: 3,
      tier: 'product',
      signal: 'us_labeling_format',
      detail: 'US-style product labeling (Nutrition Facts / US net weight / USDA)'
    });
  }

  if (/\b(?:valori\s+nutri[tț]ionale|informa[tț]ii\s+nutri[tț]ionale|n[aä]hrwerte|valeurs\s+nutritionnelles|informaci[oó]n\s+nutricional|nutri-score|e\s*-\s*number)\b/i.test(text)) {
    signals.push({
      market: 'EU',
      priority: 3,
      tier: 'product',
      signal: 'eu_labeling_format',
      detail: 'EU-style nutrition/labeling terminology'
    });
  }

  if (/\b(?:uk\s+importer|great\s+britain|fsa\s+traffic\s+light|red\s+tractor)\b/i.test(text)) {
    signals.push({
      market: 'UK',
      priority: 3,
      tier: 'product',
      signal: 'uk_labeling_format',
      detail: 'UK-specific product labeling'
    });
  }

  return signals;
}

function detectSupportingSignals(pageInfo, offProduct) {
  const signals = [];
  const url = pageInfo?.url || '';
  const hostname = parseHostname(url);
  const hints = pageInfo?.marketHints || {};
  const text = `${pageInfo?.description || ''} ${pageInfo?.rawSnippet || ''}`.slice(0, 4000);

  // 1. Website TLD (supporting only — never definitive alone)
  if (hostname) {
    if (/\.(?:co\.uk|uk)$/i.test(hostname)) {
      signals.push({
        market: 'UK',
        priority: 5,
        tier: 'supporting',
        signal: 'website_tld',
        detail: `Website TLD (.uk) on ${hostname}`
      });
    } else {
      const tldMatch = hostname.match(/\.([a-z]{2})$/i);
      if (tldMatch) {
        const country = EU_TLD_COUNTRIES.get(tldMatch[1].toLowerCase());
        if (country) {
          signals.push({
            market: 'EU',
            priority: 5,
            tier: 'supporting',
            signal: 'website_tld',
            detail: `Website TLD (.${tldMatch[1].toLowerCase()} · ${country})`
          });
        }
      }
    }
  }

  // 2. Currency (supporting only)
  const currency = String(hints.currency || '').toUpperCase();
  if (currency === 'USD' || /\bUSD\b|\$\s*\d+(?:\.\d{2})?/.test(text)) {
    signals.push({
      market: 'US',
      priority: 5,
      tier: 'supporting',
      signal: 'currency',
      detail: 'US Dollar (USD) pricing'
    });
  }
  if (currency === 'GBP' || /\bGBP\b|£\s*\d+(?:\.\d{2})?/.test(text)) {
    signals.push({
      market: 'UK',
      priority: 5,
      tier: 'supporting',
      signal: 'currency',
      detail: 'British Pound (GBP) pricing'
    });
  }
  if (['EUR', 'RON', 'PLN', 'SEK', 'DKK', 'CZK', 'HUF', 'BGN'].includes(currency) ||
      /\b(?:EUR|RON|LEI)\b|€\s*\d+(?:[.,]\d{2})?/i.test(text)) {
    signals.push({
      market: 'EU',
      priority: 5,
      tier: 'supporting',
      signal: 'currency',
      detail: `EU currency (${currency || 'EUR/RON'})`
    });
  }

  // 3. Page language (supporting only — generic "en" is NOT treated as US/UK)
  const htmlLang = String(hints.htmlLang || '').toLowerCase().trim();
  if (htmlLang === 'en-us') {
    signals.push({
      market: 'US',
      priority: 5,
      tier: 'supporting',
      signal: 'page_language',
      detail: 'Page language tag en-US'
    });
  } else if (htmlLang === 'en-gb') {
    signals.push({
      market: 'UK',
      priority: 5,
      tier: 'supporting',
      signal: 'page_language',
      detail: 'Page language tag en-GB'
    });
  } else if (/^(?:ro|de|fr|es|it|nl|pl|pt|el|sv|da|fi|cs|hu|bg|hr|sk|sl)(?:-|$)/.test(htmlLang)) {
    signals.push({
      market: 'EU',
      priority: 5,
      tier: 'supporting',
      signal: 'page_language',
      detail: `EU page language (${htmlLang})`
    });
  }

  // 4. Open Food Facts countries_tags (weak contextual support only; never decisive alone)
  if (Array.isArray(offProduct?.countries_tags) && offProduct.countries_tags.length > 0) {
    const offMarkets = new Set();
    for (const tag of offProduct.countries_tags) {
      const slug = String(tag || '').replace(/^[a-z]{2}:/, '').toLowerCase();
      if (slug === 'united-states' || slug === 'usa') offMarkets.add('US');
      else if (slug === 'united-kingdom' || slug === 'uk' || slug === 'great-britain') offMarkets.add('UK');
      else if (EU_COUNTRY_SLUGS.has(slug)) offMarkets.add('EU');
    }
    if (offMarkets.size === 1) {
      const [onlyMarket] = [...offMarkets];
      signals.push({
        market: onlyMarket,
        priority: 5,
        tier: 'supporting',
        signal: 'off_countries_tag',
        detail: `Open Food Facts record associated with ${onlyMarket} (contextual only)`,
        weakOnly: true
      });
    }
  }

  return signals;
}

/**
 * Evaluates all available evidence and returns `{ market, confidence, evidence, reason, alternatives }`.
 *
 * @param {object} context - { pageInfo, offProduct }
 */
export function detectProductMarket(context = {}) {
  const pageInfo = context.pageInfo || {};
  const offProduct = context.offProduct || null;

  const allSignals = [
    ...detectExplicitSalesDeclaration(pageInfo),
    ...detectStorefrontSignals(pageInfo),
    ...detectProductLabelingSignals(pageInfo),
    ...detectSupportingSignals(pageInfo, offProduct)
  ];

  // Deduplicate identical (market, signal) pairs
  const seen = new Set();
  const evidence = [];
  for (const sig of allSignals) {
    const key = `${sig.market}:${sig.signal}`;
    if (seen.has(key)) continue;
    seen.add(key);
    evidence.push(sig);
  }

  if (evidence.length === 0) {
    return {
      market: 'unknown',
      confidence: 'unknown',
      evidence: [],
      reason: 'Insufficient retailer or product-market information to determine the regulatory market.',
      alternatives: []
    };
  }

  // Group signals by market and compute highest priority (lowest number) & count
  const byMarket = new Map();
  for (const sig of evidence) {
    if (!byMarket.has(sig.market)) byMarket.set(sig.market, []);
    byMarket.get(sig.market).push(sig);
  }

  const summaries = [...byMarket.entries()].map(([market, sigs]) => {
    const bestPriority = Math.min(...sigs.map((s) => s.priority));
    const hasExplicitTier = sigs.some((s) => s.priority <= 2);
    const strongCount = sigs.filter((s) => !s.weakOnly).length;
    return {
      market,
      sigs,
      bestPriority,
      hasExplicitTier,
      strongCount,
      totalCount: sigs.length
    };
  });

  // Sort: lowest priority number first, then most non-weak signals, then total signals
  summaries.sort((a, b) => {
    if (a.bestPriority !== b.bestPriority) return a.bestPriority - b.bestPriority;
    if (a.strongCount !== b.strongCount) return b.strongCount - a.strongCount;
    return b.totalCount - a.totalCount;
  });

  const top = summaries[0];
  const others = summaries.slice(1);
  const alternatives = others.map((o) => o.market);

  // Case 1: Only weak OFF countries_tags or a single weak supporting signal without storefront/product proof
  if (top.bestPriority === 5) {
    const nonWeakSignals = top.sigs.filter((s) => !s.weakOnly);
    // Single OFF tag alone -> unknown
    if (nonWeakSignals.length === 0) {
      return {
        market: 'unknown',
        confidence: 'unknown',
        evidence,
        reason: 'Open Food Facts country associations alone do not establish the intended sales market.',
        alternatives: SUPPORTED_MARKETS.filter((m) => byMarket.has(m))
      };
    }
  }

  // Check for conflicting evidence
  const hasExplicitConflict = others.some((o) => o.hasExplicitTier) && top.hasExplicitTier;
  if (hasExplicitConflict) {
    return {
      market: 'unknown',
      confidence: 'unknown',
      evidence,
      reason: `Conflicting regional storefront or sales-market signals detected (${[top.market, ...alternatives].join(' vs ')}).`,
      alternatives: [top.market, ...alternatives]
    };
  }

  // Supporting-signal conflict without any explicit Priority 1–2 anchor
  if (!top.hasExplicitTier && others.length > 0) {
    const closeCompetitor = others.some((o) => o.bestPriority <= top.bestPriority && o.strongCount >= top.strongCount);
    if (closeCompetitor) {
      return {
        market: 'unknown',
        confidence: 'unknown',
        evidence,
        reason: `Conflicting supporting regional signals (${[top.market, ...alternatives].join(' vs ')}) with no explicit sales-market declaration.`,
        alternatives: [top.market, ...alternatives]
      };
    }
  }

  // Priority 1 or 2 -> Explicit (downgraded to Inferred if non-trivial conflicting supporting signals exist)
  if (top.hasExplicitTier) {
    const hasSupportingConflict = others.some((o) => o.strongCount >= 1);
    if (hasSupportingConflict) {
      return {
        market: top.market,
        confidence: 'inferred',
        evidence,
        reason: `${top.sigs[0].detail}, though weaker signals also suggest ${alternatives.join(', ')}.`,
        alternatives
      };
    }
    return {
      market: top.market,
      confidence: 'explicit',
      evidence,
      reason: top.sigs[0].detail,
      alternatives
    };
  }

  // Priority 3–5 without explicit storefront/sales declaration -> Inferred
  const topNonWeak = top.sigs.filter((s) => !s.weakOnly);
  if (topNonWeak.length === 1 && top.bestPriority === 5 && topNonWeak[0].signal === 'page_language') {
    // Language alone is not reliable enough on its own -> unknown
    return {
      market: 'unknown',
      confidence: 'unknown',
      evidence,
      reason: `Only page language (${topNonWeak[0].detail}) was found, which is insufficient to determine sales market.`,
      alternatives: [top.market]
    };
  }

  return {
    market: top.market,
    confidence: 'inferred',
    evidence,
    reason: top.sigs.map((s) => s.detail).slice(0, 2).join(' · '),
    alternatives
  };
}
