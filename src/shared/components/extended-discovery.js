/**
 * VeriFood v2 — Independent Extended Discovery & Manual Product Name Search (Tier 3) UI
 *
 * Renders into its own dedicated container below the Standard Product Analysis
 * so running optional Tier 3 never resets, hides, or alters Tier 1, Tier 2,
 * the original Ingredient Source Comparison, or the authoritative A–E grade.
 *
 * Also renders manual user-triggered Product Name Search (Tier 3) results,
 * explicitly labeled as unverified estimates (never verified matches or A–E grades).
 */

import { makeEl } from './dom.js';
import { renderIngredientTreeList } from './ingredient-tree.js';

const COMPONENT_META = [
  ['weightedJaccard', 'Weighted Jaccard', 0.18],
  ['tokenSimilarity', 'Token Similarity', 0.13],
  ['charBigram', 'Character Bigram', 0.07],
  ['brandSimilarity', 'Brand', 0.15],
  ['categorySimilarity', 'Category', 0.10],
  ['variantSimilarity', 'Variant', 0.12],
  ['productTypeSimilarity', 'Product Type', 0.14],
  ['baseIngredientSimilarity', 'Base Ingredient', 0.06],
  ['packagingSimilarity', 'Packaging Similarity', 0.05]
];

function classificationChipClass(classification) {
  if (classification === 'Exact Barcode Match') return 'vf-chip-green';
  if (classification === 'Strong Candidate') return 'vf-chip-green';
  if (classification === 'Possible Candidate') return 'vf-chip-blue';
  if (classification === 'Weak Candidate') return 'vf-chip-amber';
  return 'vf-chip-red';
}

function scoreBarFillClass(classification) {
  if (classification === 'Possible Candidate') return 'vf-score-fill is-possible';
  if (classification === 'Weak Candidate') return 'vf-score-fill is-weak';
  return 'vf-score-fill';
}

function formatMarketCompat(mc) {
  if (!mc || mc.status === 'unknown') return 'Market: Unknown';
  if (mc.status === 'aligned') return 'Market: Aligned';
  if (mc.status === 'cross_market_explicit') return 'Market: Cross-market (explicit)';
  if (mc.status === 'cross_market_inferred') return 'Market: Cross-market (inferred)';
  return `Market: ${mc.status}`;
}

function formatBarcodeEvidenceStatus(status) {
  switch (status) {
    case 'exact_match': return 'Exact GTIN Match';
    case 'different_valid_barcode': return 'Different Valid GTIN';
    case 'missing_candidate_barcode': return 'Missing Candidate GTIN';
    case 'invalid_source_barcode': return 'Invalid Retailer GTIN';
    case 'invalid_candidate_barcode': return 'Invalid Candidate GTIN';
    case 'not_available': return 'Not Available';
    default: return status || 'Not Available';
  }
}

function formatWeightPct(w) {
  const pct = w * 100;
  return Number.isInteger(Math.round(pct * 10) / 10)
    ? `${Math.round(pct)}%`
    : `${(Math.round(pct * 10) / 10).toFixed(1)}%`;
}

function addKvRow(parent, label, value) {
  const row = makeEl('div', 'vf-kv-row');
  row.appendChild(makeEl('span', 'vf-kv-label', label));
  row.appendChild(makeEl('span', 'vf-kv-val', String(value ?? 'Unknown')));
  parent.appendChild(row);
}

function appendCandidateEvidenceDetails(details, cand) {
  // 1. Identity Evidence & Barcode Diagnostics
  const bc = cand.barcodeEvidence || {};
  const mc = cand.metadataConsistency || null;
  details.appendChild(makeEl('p', 'vf-subhead', 'Identity Evidence & Barcode Diagnostics'));
  const idGrid = makeEl('div', 'vf-component-grid');
  addKvRow(idGrid, 'Final Identity Decision', `${cand.classification} (${cand.identityDecision || 'fuzzy'})`);
  addKvRow(idGrid, 'Barcode Comparison', formatBarcodeEvidenceStatus(bc.status));
  addKvRow(idGrid, 'Retailer GTIN', bc.retailerGtin || bc.retailerOriginalValue || 'None');
  addKvRow(idGrid, 'Candidate GTIN', bc.candidateGtin || bc.candidateOriginalValue || cand.barcode || 'None');
  addKvRow(
    idGrid,
    'Validation Status',
    `Retailer: ${bc.retailerValidationStatus || 'missing'} · Candidate: ${bc.candidateValidationStatus || 'missing'}`
  );
  addKvRow(
    idGrid,
    'Extraction Source',
    bc.retailerExtractionSource
      ? `${bc.retailerExtractionSource}${bc.retailerSourceField ? ` (${bc.retailerSourceField})` : ''} [${bc.retailerOrigin || 'unknown'}]`
      : 'None'
  );
  addKvRow(
    idGrid,
    'Metadata Consistency',
    mc
      ? mc.consistent
        ? (mc.missingMetadataFields?.length ? `Consistent (sparse OFF metadata: ${mc.missingMetadataFields.join(', ')})` : 'Consistent')
        : `Conflict (${mc.discrepancies.join('; ')})`
      : 'Not required (fuzzy identity path)'
  );
  details.appendChild(idGrid);

  // 2. Fuzzy Similarity Breakdown (actual normalized active weights)
  details.appendChild(
    makeEl(
      'p',
      'vf-subhead',
      `Fuzzy Similarity Breakdown (${cand.fuzzyScore ?? cand.score}/100 heuristic score — not a probability)`
    )
  );
  const grid = makeEl('div', 'vf-component-grid');
  for (const [key, label, defaultBaseWeight] of COMPONENT_META) {
    const val = cand.componentScores?.[key];
    const baseW = cand.configuredWeights?.[key] ?? defaultBaseWeight;
    const activeW = cand.activeWeights?.[key];
    const isExcluded = val === null || val === undefined || activeW === 0;
    const weightNote = isExcluded
      ? `excluded · base ${formatWeightPct(baseW)}`
      : activeW !== undefined
        ? `weight ${formatWeightPct(activeW)}`
        : `weight ${formatWeightPct(baseW)}`;
    const excludedText =
      key === 'packagingSimilarity' && cand.packagingSimilarity?.status === 'not_comparable'
        ? 'Not comparable (excluded)'
        : 'Unknown (excluded)';
    addKvRow(
      grid,
      `${label} (${weightNote})`,
      val === null || val === undefined ? excludedText : `${Math.round(val * 100)}%`
    );
  }
  details.appendChild(grid);

  if (cand.scoreModifiers?.length > 0) {
    const modSummary = cand.scoreModifiers.map((m) => `${m.reason} (${m.delta >= 0 ? '+' : ''}${m.delta})`).join(', ');
    details.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        `Weighted base score: ${Math.round(cand.rawScoreBeforeModifiers ?? cand.score)}/100 · Modifiers: ${modSummary}`
      )
    );
  }

  // 3. Packaging Information
  const pkg = cand.packagingSimilarity || null;
  details.appendChild(makeEl('p', 'vf-subhead', 'Packaging Information'));
  const pkgGrid = makeEl('div', 'vf-component-grid');
  addKvRow(pkgGrid, 'Retailer Quantity', pkg?.retailerQuantity?.raw || 'Unknown');
  addKvRow(pkgGrid, 'Candidate Quantity', pkg?.candidateQuantity?.raw || 'Unknown');
  addKvRow(
    pkgGrid,
    'Normalized Quantities',
    `${pkg?.retailerQuantity?.normalizedLabel || 'Unknown'} vs. ${pkg?.candidateQuantity?.normalizedLabel || 'Unknown'}`
  );
  addKvRow(
    pkgGrid,
    'Comparable',
    pkg?.comparable ? 'Yes' : `No (${pkg?.reason || pkg?.status || 'unknown'})`
  );
  addKvRow(
    pkgGrid,
    'Relative Difference',
    pkg?.comparable && pkg.relativeDifference !== null && pkg.relativeDifference !== undefined
      ? `${Math.round(pkg.relativeDifference * 1000) / 10}%`
      : 'N/A'
  );
  addKvRow(
    pkgGrid,
    'Packaging Similarity',
    pkg?.comparable && pkg.similarity !== null && pkg.similarity !== undefined
      ? `${Math.round(pkg.similarity * 100)}%`
      : pkg?.status === 'not_comparable'
        ? 'Not comparable (excluded)'
        : 'Unknown (excluded)'
  );
  details.appendChild(pkgGrid);
}

function renderAcceptedCandidate(cand, { onLookupBarcode } = {}) {
  const card = makeEl('div', 'vf-candidate-card');
  const isExactBarcodeMatch =
    cand.identityDecision === 'exact_barcode_match' &&
    cand.barcodeEvidence?.status === 'exact_match';

  const head = makeEl('div', 'vf-candidate-head');
  const titleWrap = makeEl('div');
  titleWrap.appendChild(makeEl('div', 'vf-candidate-title', cand.productName));
  titleWrap.appendChild(
    makeEl('div', 'vf-candidate-meta', `${cand.brand} · Barcode: ${cand.barcode || 'N/A'}`)
  );
  const clsChip = makeEl('span', `vf-chip ${classificationChipClass(cand.classification)}`, cand.classification);
  head.append(titleWrap, clsChip);
  card.appendChild(head);

  if (isExactBarcodeMatch) {
    card.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        `Retailer listing and Open Food Facts record share the same validated GTIN (${cand.barcodeEvidence.candidateGtin}). Product identity is established by exact barcode match; OFF ingredients remain crowdsourced and unverified.`
      )
    );
  }

  // Fuzzy similarity score progress bar (supplementary diagnostic for exact barcode matches)
  const scoreRow = makeEl('div', 'vf-score-row');
  const scoreTrack = makeEl('div', 'vf-score-track');
  const scoreFill = makeEl('div', scoreBarFillClass(cand.classification));
  scoreFill.style.width = `${Math.max(0, Math.min(100, cand.score || 0))}%`;
  scoreTrack.appendChild(scoreFill);
  const scoreLabel = isExactBarcodeMatch
    ? `${cand.score}/100 fuzzy similarity (diagnostic)`
    : `${cand.score}/100 similarity`;
  scoreRow.append(scoreTrack, makeEl('span', 'vf-score-val', scoreLabel));
  card.appendChild(scoreRow);

  // Key metadata chips (ONLY show Exact Barcode Match when validated GTIN equality is established)
  const tagsRow = makeEl('div', 'vf-candidate-tags');
  tagsRow.appendChild(
    makeEl(
      'span',
      'vf-chip vf-chip-amber',
      isExactBarcodeMatch ? 'Unverified OFF Ingredients' : 'Unverified Estimate'
    )
  );
  if (isExactBarcodeMatch) {
    tagsRow.appendChild(makeEl('span', 'vf-chip vf-chip-green', 'Exact Barcode Match'));
  } else {
    tagsRow.appendChild(
      makeEl(
        'span',
        'vf-chip vf-chip-neutral',
        cand.granularity === 'exact_sku_candidate' ? 'Variant Match' : 'Product Family'
      )
    );
  }
  tagsRow.appendChild(makeEl('span', 'vf-chip vf-chip-neutral', formatMarketCompat(cand.marketCompatibility)));
  tagsRow.appendChild(
    makeEl(
      'span',
      'vf-chip vf-chip-neutral',
      `Coverage ${Math.round((cand.evidenceCoverage || 0) * 100)}%`
    )
  );
  card.appendChild(tagsRow);

  const variantTags = [
    ...(cand.variants?.formulations || []),
    ...(cand.variants?.qualifiers || []),
    ...(cand.variants?.flavors || [])
  ];
  if (variantTags.length > 0) {
    card.appendChild(makeEl('p', 'vf-detail-note', `Detected variants: ${variantTags.join(', ')}`));
  }

  if (cand.softNotes?.length > 0) {
    card.appendChild(makeEl('p', 'vf-detail-note', `Notes: ${cand.softNotes.join(' · ')}`));
  }

  // Action links row
  const actionsRow = makeEl('div', 'vf-candidate-actions');
  if (cand.sourceUrl) {
    const a = document.createElement('a');
    a.href = cand.sourceUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'View on Open Food Facts ↗';
    actionsRow.appendChild(a);
  }
  if (onLookupBarcode && cand.barcode) {
    const bcBtn = makeEl('button', 'vf-mini-link-btn', 'Inspect Barcode Record (Tier 2)');
    bcBtn.type = 'button';
    bcBtn.addEventListener('click', () => onLookupBarcode(cand.barcode));
    actionsRow.appendChild(bcBtn);
  }
  if (actionsRow.childNodes.length > 0) {
    card.appendChild(actionsRow);
  }

  // Expandable details: identity & barcode diagnostics, 9-component breakdown, packaging, ingredient fingerprint, estimated profile
  const details = makeEl('details', 'vf-details');
  details.appendChild(makeEl('summary', '', 'Expand candidate evidence & estimated ingredients'));

  appendCandidateEvidenceDetails(details, cand);

  // Separate diagnostic ingredient comparison
  const fp = cand.tier1VsCandidateFingerprint;
  details.appendChild(
    makeEl('p', 'vf-subhead', 'Diagnostic Ingredient Comparison (Retailer Page vs. Tier 3 Candidate)')
  );
  if (!fp || fp.status !== 'available') {
    details.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        'Unavailable — requires ingredient declarations on both the retailer page and the candidate record. (Separate from identity score.)'
      )
    );
  } else {
    details.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        `Overlap: ${Math.round((fp.ingredientJaccard || 0) * 100)}% · Matching: ${fp.matchingIngredients.length} · Page-only: ${fp.missingInCandidate.length} · Candidate-only: ${fp.additionalInCandidate.length} (diagnostic only — not included in identity score)`
      )
    );
  }

  // Estimated ingredient profile (strictly unverified)
  details.appendChild(makeEl('p', 'vf-subhead', 'Estimated Ingredient Profile (Unverified)'));
  if (!cand.estimatedIngredients || cand.estimatedIngredients.tree.length === 0) {
    details.appendChild(makeEl('p', 'vf-detail-note', 'No ingredient declaration stored in this Open Food Facts record.'));
  } else if (cand.collapseIngredientsByDefault) {
    const weakWrap = makeEl('details', 'vf-details');
    weakWrap.appendChild(makeEl('summary', '', 'Show weak-candidate estimated ingredients (click to expand)'));
    weakWrap.appendChild(renderIngredientTreeList(cand.estimatedIngredients.tree));
    details.appendChild(weakWrap);
  } else {
    details.appendChild(renderIngredientTreeList(cand.estimatedIngredients.tree));
  }

  card.appendChild(details);
  return card;
}

function renderDiscrepancyCandidate(cand, { onLookupBarcode } = {}) {
  const item = makeEl('div', 'vf-candidate-card vf-candidate-rejected');
  const head = makeEl('div', 'vf-candidate-head');
  const titleWrap = makeEl('div');
  titleWrap.appendChild(makeEl('div', 'vf-candidate-title', cand.productName));
  titleWrap.appendChild(
    makeEl('div', 'vf-candidate-meta', `${cand.brand} · Barcode: ${cand.barcode || 'N/A'}`)
  );
  head.append(titleWrap, makeEl('span', 'vf-chip vf-chip-red', 'Identity Discrepancy'));
  item.appendChild(head);

  const discrepancies = cand.metadataConsistency?.discrepancies?.length
    ? cand.metadataConsistency.discrepancies.join(', ')
    : cand.rejectionReason || 'conflicting_product_metadata';
  item.appendChild(
    makeEl(
      'p',
      'vf-detail-note',
      `Barcode matches retailer GTIN (${cand.barcodeEvidence?.candidateGtin || cand.barcode}), but product metadata conflicts (${discrepancies}). Manual verification required — ingredients withheld.`
    )
  );

  const actionsRow = makeEl('div', 'vf-candidate-actions');
  if (cand.sourceUrl) {
    const a = document.createElement('a');
    a.href = cand.sourceUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'View on Open Food Facts ↗';
    actionsRow.appendChild(a);
  }
  if (onLookupBarcode && cand.barcode) {
    const bcBtn = makeEl('button', 'vf-mini-link-btn', 'Inspect Barcode Record (Tier 2)');
    bcBtn.type = 'button';
    bcBtn.addEventListener('click', () => onLookupBarcode(cand.barcode));
    actionsRow.appendChild(bcBtn);
  }
  if (actionsRow.childNodes.length > 0) {
    item.appendChild(actionsRow);
  }

  const details = makeEl('details', 'vf-details');
  details.appendChild(makeEl('summary', '', 'Inspect barcode discrepancy diagnostics'));
  appendCandidateEvidenceDetails(details, cand);
  item.appendChild(details);

  return item;
}

function renderRejectedCandidate(cand) {
  const item = makeEl('div', 'vf-candidate-card vf-candidate-rejected');
  const head = makeEl('div', 'vf-candidate-head');
  const titleWrap = makeEl('div');
  titleWrap.appendChild(makeEl('div', 'vf-candidate-title', cand.productName));
  titleWrap.appendChild(
    makeEl('div', 'vf-candidate-meta', `${cand.brand} · Barcode: ${cand.barcode || 'N/A'}`)
  );
  head.append(titleWrap, makeEl('span', 'vf-chip vf-chip-red', `Rejected (${cand.score}/100)`));
  item.appendChild(head);

  const reason = cand.hardContradictions?.length
    ? `Hard contradiction: ${cand.hardContradictions.join(', ')}`
    : `Rejection reason: ${cand.rejectionReason || 'below_threshold'}`;
  item.appendChild(makeEl('p', 'vf-detail-note', `${reason} · Ingredients withheld per safety policy.`));
  return item;
}

function originChipClass(badge) {
  if (badge === 'Live') return 'vf-chip-green';
  if (badge === 'Live + Cached') return 'vf-chip-blue';
  if (badge === 'Cached') return 'vf-chip-neutral';
  if (badge === 'Partial') return 'vf-chip-amber';
  return 'vf-chip-red';
}

function getCooldownInfo(disc, nowMs = Date.now()) {
  const rl = disc?.rateLimit || disc?.diagnostics?.rateLimit || null;
  if (!rl) return { active: false, remainingSec: 0, circuitOpen: false, source: null, retryAfterAt: null };

  const retryAfterAt = typeof rl.retryAfterAt === 'number' ? rl.retryAfterAt : null;
  let remainingMs = 0;
  if (retryAfterAt !== null) {
    remainingMs = Math.max(0, retryAfterAt - nowMs);
  } else if (typeof rl.retryAfterMs === 'number' && rl.retryAfterMs > 0) {
    remainingMs = rl.retryAfterMs;
  }

  const remainingSec = remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
  const active = remainingSec > 0 && Boolean(rl.limited || rl.circuitOpen || rl.source);
  return {
    active,
    remainingSec,
    circuitOpen: Boolean(rl.circuitOpen) && remainingSec > 0,
    source: rl.source || null,
    errorCode: rl.errorCode || null,
    serverRetryAfterSec: rl.serverRetryAfterSec || null,
    retryAfterAt
  };
}

function formatQuerySummaryLine(disc, cooldown) {
  const cs = disc?.diagnostics?.cacheStatus;
  if (!cs) {
    return disc.fromCache ? 'Served from cache · 0 live requests' : 'Live search';
  }
  const planned = cs.plannedQueryCount ?? 0;
  const live = cs.successfulLiveRequests ?? 0;
  const pCache = cs.persistentCacheHits ?? 0;
  const sCache = cs.sessionCacheHits ?? 0;
  const limited = cs.rateLimitedRequests ?? 0;
  const failed = cs.failedRequests ?? 0;
  const unexec = cs.remainingUnexecutedQueries ?? 0;

  if (cs.sessionCacheHit || sCache > 0) {
    return `Session cache reused · 0 live requests · 0 persistent cache reads (${planned} planned in original completed run)`;
  }

  const parts = [`${live} live`, `${pCache} cached`];
  if (limited > 0) parts.push(`${limited} rate-limited`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (unexec > 0) parts.push(`${unexec} not run`);

  const status = disc.discoveryStatus || cs.discoveryStatus || 'completed';
  const completedCount = live + pCache;
  let prefix = `${completedCount}/${planned} queries completed`;
  if (status === 'partial') {
    prefix = `Partial discovery: ${completedCount}/${planned} planned queries completed`;
  } else if (status === 'rate_limited') {
    prefix = `Interrupted by rate limit: 0/${planned} queries returned candidates`;
  } else if (status === 'unavailable') {
    prefix = `Search unavailable: ${completedCount}/${planned} queries completed`;
  }

  const cdPart = cooldown.active ? ` · Cooldown: ${cooldown.remainingSec}s remaining` : '';
  return `${prefix} (${parts.join(', ')})${cdPart}`;
}

function formatCacheStatus(cacheStatus, fromCache) {
  if (!cacheStatus) {
    return fromCache ? 'Served from cache' : 'Live search';
  }
  if (cacheStatus.sessionCacheHit) {
    return 'Session cache hit (0 live, 0 persistent reads)';
  }
  if (cacheStatus.freshSearch) {
    return `Fresh search (cache bypassed · ${cacheStatus.successfulLiveRequests ?? 0} live, ${cacheStatus.rateLimitedRequests ?? 0} rate-limited, ${cacheStatus.failedRequests ?? 0} failed)`;
  }
  if (cacheStatus.allQueriesFromPersistentCache) {
    return `Persistent OFF cache (${cacheStatus.persistentCacheHits ?? 0} cached, 0 live)`;
  }
  return `${cacheStatus.successfulLiveRequests ?? 0} live · ${cacheStatus.persistentCacheHits ?? 0} persistent cached · ${cacheStatus.rateLimitedRequests ?? 0} rate-limited · ${cacheStatus.failedRequests ?? 0} failed`;
}

function formatRateLimitSource(rl) {
  if (!rl || (!rl.limited && !rl.source)) return 'None';
  if (rl.source === 'off_server') {
    return `OFF server (${rl.errorCode || `HTTP ${rl.httpStatus || ''}`}${rl.serverRetryAfterSec ? `, Retry-After ${rl.serverRetryAfterSec}s` : ''})`;
  }
  if (rl.source === 'circuit_breaker') {
    return 'Circuit breaker open (local guard — no network call sent)';
  }
  if (rl.source === 'local_budget') {
    return `Local search budget exhausted (${rl.localBudgetLimit || 9}/min — no network call sent)`;
  }
  return String(rl.source);
}

function renderDiagnosticsPanel(diag, fromCache, cooldown) {
  if (!diag) return null;

  const details = makeEl('details', 'vf-details');
  details.style.marginTop = '8px';
  details.appendChild(makeEl('summary', '', 'Inspect Tier 3 Search & Matching Diagnostics'));

  const addKv = (parent, label, value) => {
    const row = makeEl('div', 'vf-kv-row');
    row.appendChild(makeEl('span', 'vf-kv-label', label));
    row.appendChild(makeEl('span', 'vf-kv-val', String(value ?? 'Unknown')));
    parent.appendChild(row);
  };

  const cs = diag.cacheStatus || {};
  const rl = diag.rateLimit || {};

  // 1. Retailer Input, Normalized Entity & Execution Accounting
  details.appendChild(makeEl('p', 'vf-subhead', 'Retailer Input, Normalization & Cache Accounting'));
  const normGrid = makeEl('div', 'vf-component-grid');
  addKv(normGrid, 'Extracted Title', diag.retailerInput?.originalTitle || 'None');
  addKv(normGrid, 'Extracted Brand', diag.retailerInput?.brand || 'Not disclosed');
  const rBc = diag.retailerInput?.barcodeEvidence || diag.normalizedEntity?.barcodeEvidence || null;
  addKv(
    normGrid,
    'Retailer GTIN',
    rBc?.normalizedGtin
      ? `${rBc.normalizedGtin} (${rBc.identifierType || 'GTIN'}, ${rBc.extractionSource || 'unknown'})`
      : rBc?.validationStatus && rBc.validationStatus !== 'missing'
        ? `None (${rBc.validationStatus})`
        : 'None'
  );
  addKv(normGrid, 'Language', diag.retailerInput?.detectedLanguage || 'unknown');
  addKv(normGrid, 'Normalized Type', diag.normalizedEntity?.productType?.value || 'unknown');
  addKv(normGrid, 'Product Family', diag.normalizedEntity?.productFamily?.value || 'unknown');
  addKv(
    normGrid,
    'Descriptors',
    diag.normalizedEntity?.descriptors?.length ? diag.normalizedEntity.descriptors.join(', ') : 'None'
  );
  addKv(normGrid, 'Discovery Status', cs.discoveryStatus || diag.retrievalSummary?.discoveryStatus || 'completed');
  addKv(normGrid, 'Cache Status', formatCacheStatus(cs, fromCache));
  addKv(normGrid, 'Planned / Executed / Unexecuted', `${cs.plannedQueryCount ?? 0} / ${cs.executedQueryCount ?? 0} / ${cs.remainingUnexecutedQueries ?? 0}`);
  addKv(normGrid, 'Live / Persistent / Session', `${cs.successfulLiveRequests ?? 0} / ${cs.persistentCacheHits ?? 0} / ${cs.sessionCacheHits ?? 0}`);
  addKv(normGrid, 'Rate-Limited / Failed', `${cs.rateLimitedRequests ?? 0} (local ${cs.localRateLimitedRequests ?? 0}, server ${cs.serverRateLimitedRequests ?? 0}) / ${cs.failedRequests ?? 0}`);
  addKv(normGrid, 'Rate-Limit Source', formatRateLimitSource(rl));
  addKv(
    normGrid,
    'Cooldown / Retry-After',
    cooldown.active
      ? `${cooldown.remainingSec}s remaining${cooldown.retryAfterAt ? ` (until ${new Date(cooldown.retryAfterAt).toLocaleTimeString()})` : ''}`
      : 'None'
  );
  details.appendChild(normGrid);

  // 2. Planned & Executed Queries
  details.appendChild(
    makeEl(
      'p',
      'vf-subhead',
      `Planned & Executed Queries (${diag.retrievalSummary?.executedQueryCount || 0}/${diag.retrievalSummary?.plannedQueryCount || 0})`
    )
  );
  const respByOrder = new Map((diag.offResponses || []).map((r) => [r.order, r]));
  for (const pq of diag.plannedQueries || []) {
    const resp = respByOrder.get(pq.order);
    const qText = pq.query || `${pq.brandTag || ''}:${pq.categoryTag || ''}`;
    let statusText = 'Not executed';
    if (pq.executed && resp) {
      if (resp.cached) {
        statusText = `Persistent cache hit · ${resp.resultCount ?? 0} hits (0 network calls)`;
      } else if (resp.responseStatus === 'rate_limited' && !resp.networkAttempted) {
        statusText = `Blocked locally (${resp.errorCode}) · 0 network calls · retry in ${Math.max(1, Math.ceil((resp.retryAfterMs || 0) / 1000))}s`;
      } else if (resp.responseStatus === 'rate_limited') {
        statusText = `OFF server HTTP ${resp.httpStatus ?? 'N/A'} (${resp.errorCode}) · retry in ${Math.max(1, Math.ceil((resp.retryAfterMs || 0) / 1000))}s`;
      } else {
        statusText = `Live HTTP ${resp.httpStatus ?? 'N/A'} · ${resp.responseStatus || 'ok'} · ${resp.resultCount ?? 0} hits`;
      }
    }
    details.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        `${pq.order}. [${pq.strategy} / ${resp?.adapter || pq.type}] "${qText}" -> ${statusText}`
      )
    );
  }

  // 3. Retrieval & Candidate Ranking Summary
  const sum = diag.retrievalSummary || {};
  details.appendChild(
    makeEl(
      'p',
      'vf-subhead',
      `Candidate Retrieval & Ranking (${sum.rawCandidateCount || 0} raw -> ${sum.dedupedCandidateCount || 0} unique · ${sum.acceptedCount || 0} accepted, ${sum.rejectedCount || 0} rejected)`
    )
  );

  if ((sum.dedupedCandidateCount || 0) === 0) {
    details.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        sum.rateLimitedRequests > 0
          ? 'No candidates were retrieved before search was interrupted by rate limiting.'
          : 'Retrieval failure: Open Food Facts returned 0 candidates across all executed queries.'
      )
    );
  } else if ((sum.acceptedCount || 0) === 0) {
    details.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        'Candidates were retrieved from Open Food Facts, but all were rejected due to product-family, brand, or coverage safety gates.'
      )
    );
  }

  for (const cand of (diag.candidateRanking || []).slice(0, 12)) {
    const bcPart = cand.barcodeEvidence?.status && cand.barcodeEvidence.status !== 'not_available'
      ? ` · GTIN: ${cand.barcodeEvidence.status}`
      : '';
    const pkgPart = cand.packagingSimilarity?.comparable
      ? ` · Pkg: ${Math.round((cand.packagingSimilarity.similarity ?? 0) * 100)}%`
      : '';
    const reasonPart = cand.hardContradictions?.length
      ? ` · Contradiction: ${cand.hardContradictions.join('; ')}`
      : cand.rejectionReason
        ? ` · Reason: ${cand.rejectionReason}`
        : '';
    const srcPart = cand.retrievedByQueries?.length ? ` · via [${cand.retrievedByQueries.join(', ')}]` : '';
    details.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        `#${cand.rank} ${cand.productName} (${cand.barcode || 'N/A'}) · ${cand.detectedProductType || 'unknown'}/${cand.detectedProductFamily || 'unknown'} · ${cand.finalClassification} (${cand.finalScore}/100)${bcPart}${pkgPart}${reasonPart}${srcPart}`
      )
    );
  }

  return details;
}

function appendDiscoveryBody(parent, disc, { onLookupBarcode, onFreshSearch, nowMs = Date.now() } = {}) {
  const cooldown = getCooldownInfo(disc, nowMs);
  const status = disc.discoveryStatus || disc.status || 'completed';
  const badgeLabel = disc.sourceBadge || (
    status === 'partial'
      ? 'Partial'
      : status === 'rate_limited'
        ? 'Rate Limited'
        : status === 'unavailable'
          ? 'Unavailable'
          : disc.fromCache
            ? 'Cached'
            : 'Live'
  );

  if (disc.apiNotice || status === 'partial' || status === 'rate_limited' || cooldown.active) {
    const noticeText = disc.apiNotice ||
      (cooldown.active
        ? `Open Food Facts cooldown active (${cooldown.remainingSec}s remaining) — Fresh Search is temporarily paused.`
        : 'Discovery did not complete all planned queries.');
    const bannerCls = status === 'partial' || status === 'rate_limited' ? 'vf-banner vf-banner-amber' : 'vf-banner vf-banner-info';
    const apiBox = makeEl('div', bannerCls);
    apiBox.style.marginTop = '8px';
    if (status === 'partial') {
      apiBox.appendChild(makeEl('div', 'vf-banner-title', 'Partial Discovery Results — Interrupted Before Completing All Queries'));
    } else if (status === 'rate_limited') {
      apiBox.appendChild(makeEl('div', 'vf-banner-title', `Search Paused by Rate Limit (${cooldown.remainingSec > 0 ? `${cooldown.remainingSec}s cooldown` : 'try again shortly'})`));
    }
    apiBox.appendChild(makeEl('p', '', noticeText));
    parent.appendChild(apiBox);
  }

  const warn = makeEl('div', 'vf-banner vf-banner-amber');
  warn.style.marginTop = '8px';
  const titleRow = makeEl('div', 'vf-banner-title');
  titleRow.appendChild(makeEl('span', '', `Unverified Discovery Results (${disc.weightsVersion}) `));
  titleRow.appendChild(makeEl('span', `vf-chip ${originChipClass(badgeLabel)}`, badgeLabel));
  warn.appendChild(titleRow);
  warn.appendChild(makeEl('p', '', disc.uncertaintyWarning));
  warn.appendChild(makeEl('p', 'vf-detail-note', formatQuerySummaryLine(disc, cooldown)));
  parent.appendChild(warn);

  const discrepancies = Array.isArray(disc.discrepancyCandidates) ? disc.discrepancyCandidates : [];
  if (discrepancies.length > 0) {
    parent.appendChild(
      makeEl('p', 'vf-subhead', `Identity Discrepancy — Verification Required (${discrepancies.length})`)
    );
    for (const dCand of discrepancies) {
      parent.appendChild(renderDiscrepancyCandidate(dCand, { onLookupBarcode }));
    }
  }

  if (disc.acceptedCandidates.length > 0) {
    const headingText = status === 'partial'
      ? `Partial Accepted Candidates (${disc.acceptedCandidates.length} — not all planned queries ran)`
      : `Accepted Candidates (${disc.acceptedCandidates.length})`;
    parent.appendChild(makeEl('p', 'vf-subhead', headingText));
    for (const cand of disc.acceptedCandidates) {
      parent.appendChild(renderAcceptedCandidate(cand, { onLookupBarcode }));
    }
  } else if (discrepancies.length === 0) {
    const emptyMsg = status === 'rate_limited'
      ? 'No candidates were retrieved before Open Food Facts rate limiting paused this search.'
      : disc.rejectedCandidates.length > 0
        ? 'No compatible Open Food Facts product passed VeriFood’s product-family and safety gates (see rejected candidates or diagnostics below).'
        : 'No Open Food Facts candidates were retrieved for the planned search queries.';
    parent.appendChild(makeEl('p', 'vf-detail-note', emptyMsg));
  }

  if (disc.rejectedCandidates.length > 0) {
    const rejDetails = makeEl('details', 'vf-details');
    rejDetails.style.marginTop = '8px';
    rejDetails.appendChild(
      makeEl('summary', '', `Rejected Candidates (${disc.rejectedCandidates.length} — ingredients withheld)`)
    );
    for (const rej of disc.rejectedCandidates) {
      rejDetails.appendChild(renderRejectedCandidate(rej));
    }
    parent.appendChild(rejDetails);
  }

  if (onFreshSearch) {
    const freshWrap = makeEl('div', 'vf-candidate-actions');
    freshWrap.style.marginTop = '8px';
    const disabledByCooldown = cooldown.active;
    const freshBtn = makeEl(
      'button',
      'vf-mini-link-btn',
      disabledByCooldown
        ? `Fresh Search unavailable (${cooldown.remainingSec}s cooldown)`
        : 'Fresh Search (bypass cache)'
    );
    freshBtn.type = 'button';
    freshBtn.disabled = disabledByCooldown;
    if (!disabledByCooldown) {
      freshBtn.addEventListener('click', onFreshSearch);
    }
    freshWrap.appendChild(freshBtn);
    parent.appendChild(freshWrap);
  }

  const diagEl = renderDiagnosticsPanel(disc.diagnostics, disc.fromCache, cooldown);
  if (diagEl) {
    parent.appendChild(diagEl);
  }
}

/**
 * Renders the independent Extended Discovery (Tier 3) card below a Standard Report.
 */
export function renderExtendedDiscoveryInto(container, state, { onExplore, onFreshSearch, onLookupBarcode, nowMs = Date.now() } = {}) {
  container.innerHTML = '';

  if (!state.canExplore) {
    container.classList.add('hidden');
    return;
  }

  container.classList.remove('hidden');

  const sec = makeEl('div', 'vf-card');
  const head = makeEl('div', 'vf-card-head');
  head.appendChild(makeEl('h3', 'vf-card-title', 'Extended Discovery · Find Similar Products in Open Food Facts'));
  head.appendChild(makeEl('span', 'vf-chip vf-chip-neutral', 'Optional · Tier 3'));
  sec.appendChild(head);

  sec.appendChild(
    makeEl(
      'p',
      'vf-detail-note',
      'Search Open Food Facts for potentially similar products using VeriFood’s multilingual fuzzy-matching algorithm. Results are unverified estimates and do not replace the primary report above.'
    )
  );

  const btn = makeEl(
    'button',
    'vf-action-btn',
    state.loading
      ? 'Searching Open Food Facts (Tier 3)...'
      : state.discovery
        ? 'Re-run Similar Products · Tier 3'
        : 'Explore Similar Products · Tier 3'
  );
  btn.type = 'button';
  btn.disabled = Boolean(state.loading);
  if (onExplore) btn.addEventListener('click', onExplore);
  sec.appendChild(btn);

  if (state.error) {
    const errBox = makeEl('div', 'vf-banner vf-banner-info');
    errBox.style.marginTop = '8px';
    errBox.appendChild(makeEl('p', '', state.error));
    sec.appendChild(errBox);
  }

  if (state.discovery) {
    appendDiscoveryBody(sec, state.discovery, { onLookupBarcode, onFreshSearch, nowMs });
  }

  container.appendChild(sec);
}

/**
 * Renders manual Product Name Search (Tier 3) results into the dedicated search results container.
 * Explicitly labels all results as unverified estimates and never assigns an A–E grade.
 */
export function renderManualTier3ResultsInto(
  container,
  { query, discovery, hasPageReport = false },
  { onBackToPage, onFreshSearch, onLookupBarcode, nowMs = Date.now() } = {}
) {
  container.innerHTML = '';
  if (!discovery) {
    container.classList.add('hidden');
    return;
  }

  container.classList.remove('hidden');

  const sec = makeEl('div', 'vf-card');
  const head = makeEl('div', 'vf-card-head');
  head.appendChild(makeEl('h3', 'vf-card-title', 'Similar Product Discovery · Tier 3'));
  head.appendChild(makeEl('span', 'vf-chip vf-chip-amber', 'Unverified Estimates'));
  sec.appendChild(head);

  const subBar = makeEl('div', 'vf-back-bar');
  subBar.appendChild(makeEl('span', 'vf-detail-note', `Query: "${query}" · Market: ${discovery.market || 'EU'}`));
  if (hasPageReport && onBackToPage) {
    const backBtn = makeEl('button', 'vf-back-btn', '← Back to page report');
    backBtn.type = 'button';
    backBtn.addEventListener('click', onBackToPage);
    subBar.appendChild(backBtn);
  }
  sec.appendChild(subBar);

  appendDiscoveryBody(sec, discovery, { onLookupBarcode, onFreshSearch, nowMs });
  container.appendChild(sec);
}
