/**
 * Shared report view renderer for VeriFood v2 popup shell.
 *
 * Preserves all existing data & state semantics:
 *  - Dual-axis certainty: `identityConfidence` vs. `ingredientsReliability`
 *  - Diagnostic-only Ingredient Source Comparison (never treated as identity confidence)
 *  - No A–E grade for Tier 3 estimated ingredients
 *  - Non-accusatory provenance & farming disclosures
 */

import {
  IDENTITY_CONFIDENCE_LABELS,
  NOVA_DESCRIPTIONS,
  PARSE_SOURCE_LABELS,
  RELIABILITY_BADGES
} from '../constants/legal.js';
import {
  badgeClass,
  formatComparisonIngredient,
  hormoneChipClass,
  makeEl,
  originClarityChipClass,
  safeSetAttr
} from './dom.js';
import { renderIngredientTreeList } from './ingredient-tree.js';

function buildScoreRing(summaryBadge, score) {
  const wrap = makeEl('div', 'vf-ring-wrap');
  const gradeCls = badgeClass(summaryBadge);
  const isEst = summaryBadge === 'Est.';
  const isLimited = summaryBadge === 'Limited Data';

  // Render crisp SVG radial ring in real browsers; degrade gracefully in minimal Node test shims
  if (typeof document.createElementNS === 'function') {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(SVG_NS, 'svg');
    safeSetAttr(svg, 'viewBox', '0 0 60 60');
    safeSetAttr(svg, 'class', 'vf-ring-svg');
    safeSetAttr(svg, 'aria-hidden', 'true');

    const radius = 25;
    const circumference = 2 * Math.PI * radius;
    const pct = isLimited
      ? 0.25
      : typeof score === 'number'
        ? Math.max(0.08, Math.min(1, score / 100))
        : 0.5;

    const track = document.createElementNS(SVG_NS, 'circle');
    safeSetAttr(track, 'cx', '30');
    safeSetAttr(track, 'cy', '30');
    safeSetAttr(track, 'r', String(radius));
    safeSetAttr(track, 'class', 'vf-ring-track');

    const arc = document.createElementNS(SVG_NS, 'circle');
    safeSetAttr(arc, 'cx', '30');
    safeSetAttr(arc, 'cy', '30');
    safeSetAttr(arc, 'r', String(radius));
    safeSetAttr(arc, 'class', `vf-ring-arc ${gradeCls}`);
    safeSetAttr(arc, 'stroke-dasharray', isEst ? '5 4' : `${circumference.toFixed(1)}`);
    safeSetAttr(arc, 'stroke-dashoffset', isEst ? '0' : `${(circumference * (1 - pct)).toFixed(1)}`);

    svg.appendChild(track);
    svg.appendChild(arc);
    wrap.appendChild(svg);
  }

  const inner = makeEl('div', 'vf-ring-inner');
  const labelCls = isEst
    ? `vf-ring-grade ${gradeCls} is-est`
    : isLimited
      ? `vf-ring-grade ${gradeCls} is-limited`
      : `vf-ring-grade ${gradeCls}`;
  inner.appendChild(makeEl('span', labelCls, isLimited ? 'Limited' : summaryBadge));
  if (!isLimited && !isEst && typeof score === 'number') {
    inner.appendChild(makeEl('span', 'vf-ring-sub', `${score}/100`));
  } else if (isEst) {
    inner.appendChild(makeEl('span', 'vf-ring-sub', 'Tier 3'));
  }
  wrap.appendChild(inner);
  return wrap;
}

function buildChevronIcon(className = 'vf-chevron') {
  if (typeof document.createElementNS !== 'function') {
    return makeEl('span', className, '▾');
  }
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG_NS, 'svg');
  safeSetAttr(svg, 'viewBox', '0 0 24 24');
  safeSetAttr(svg, 'fill', 'none');
  safeSetAttr(svg, 'stroke', 'currentColor');
  safeSetAttr(svg, 'stroke-width', '2');
  safeSetAttr(svg, 'stroke-linecap', 'round');
  safeSetAttr(svg, 'stroke-linejoin', 'round');
  safeSetAttr(svg, 'class', className);
  safeSetAttr(svg, 'aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  safeSetAttr(path, 'd', 'm6 9 6 6 6-6');
  svg.appendChild(path);
  return svg;
}

function renderSourceComparisonSection(report) {
  const fp = report.ingredientFingerprint;
  const hasAnyIngredients = report.ingredientProfile?.tree?.length > 0;

  if (!fp || fp.status !== 'available') {
    // Only show "Unavailable comparison data" when at least one declaration exists so user understands why
    if (!hasAnyIngredients) return null;
    const details = makeEl('details', 'vf-card vf-compare-details');
    const summary = makeEl('summary', 'vf-compare-summary');
    summary.appendChild(makeEl('span', 'vf-card-title', 'Ingredient Source Comparison'));
    const right = makeEl('span', 'vf-compare-summary-right');
    right.appendChild(makeEl('span', 'vf-chip vf-chip-neutral', 'Unavailable'));
    right.appendChild(buildChevronIcon('vf-chevron vf-compare-chevron'));
    summary.appendChild(right);
    details.appendChild(summary);

    const body = makeEl('div', 'vf-compare-body');
    body.appendChild(
      makeEl(
        'p',
        'vf-compare-desc',
        'Compares the ingredients declared on the retailer page with those stored in Open Food Facts.'
      )
    );
    body.appendChild(
      makeEl(
        'p',
        'vf-diagnostic-note',
        'Comparison data unavailable — requires ingredient declarations on both the active retailer page and an exact Open Food Facts barcode record (distinct from a 0% overlap result).'
      )
    );
    details.appendChild(body);
    return details;
  }

  const overlapPct = Math.round((fp.ingredientJaccard || 0) * 100);
  const coveragePct = Math.round((fp.ingredientCoverage || 0) * 100);

  const details = makeEl('details', 'vf-card vf-compare-details');
  const summary = makeEl('summary', 'vf-compare-summary');
  summary.appendChild(makeEl('span', 'vf-card-title', 'Ingredient Source Comparison'));
  const right = makeEl('span', 'vf-compare-summary-right');
  right.appendChild(makeEl('span', 'vf-chip vf-chip-neutral', `${overlapPct}% overlap`));
  right.appendChild(buildChevronIcon('vf-chevron vf-compare-chevron'));
  summary.appendChild(right);
  details.appendChild(summary);

  const body = makeEl('div', 'vf-compare-body');
  body.appendChild(
    makeEl(
      'p',
      'vf-compare-desc',
      'Compares the ingredients declared on the retailer page with those stored in Open Food Facts.'
    )
  );

  // Overlap bar
  const barWrap = makeEl('div', 'vf-overlap-bar-wrap');
  const track = makeEl('div', 'vf-overlap-track');
  const fill = makeEl('div', 'vf-overlap-fill');
  fill.style.width = `${overlapPct}%`;
  track.appendChild(fill);
  barWrap.append(track, makeEl('span', 'vf-overlap-pct', `${overlapPct}% overlap`));
  body.appendChild(barWrap);

  const statsRow = makeEl('div', 'vf-compare-stats');
  statsRow.appendChild(makeEl('span', 'vf-chip vf-chip-green', `${fp.matchingIngredients.length} Matching`));
  statsRow.appendChild(
    makeEl(
      'span',
      `vf-chip ${fp.missingInCandidate.length > 0 ? 'vf-chip-amber' : 'vf-chip-neutral'}`,
      `${fp.missingInCandidate.length} Retailer-only`
    )
  );
  statsRow.appendChild(
    makeEl(
      'span',
      `vf-chip ${fp.additionalInCandidate.length > 0 ? 'vf-chip-amber' : 'vf-chip-neutral'}`,
      `${fp.additionalInCandidate.length} OFF-only`
    )
  );
  body.appendChild(statsRow);

  const cols = makeEl('div', 'vf-compare-cols');

  // Column 1: Retailer Page
  const colRetailer = makeEl('div', 'vf-compare-col');
  colRetailer.appendChild(makeEl('div', 'vf-compare-col-title', 'Retailer Page'));
  const retTags = makeEl('div', 'vf-compare-tags');
  for (const key of fp.matchingIngredients) {
    retTags.appendChild(makeEl('span', 'vf-compare-tag vf-compare-tag-match', formatComparisonIngredient(key)));
  }
  for (const key of fp.missingInCandidate) {
    const t = makeEl('span', 'vf-compare-tag vf-compare-tag-only', formatComparisonIngredient(key));
    t.title = 'Declared on retailer page, missing from Open Food Facts';
    retTags.appendChild(t);
  }
  if (retTags.childNodes.length === 0) {
    retTags.appendChild(makeEl('span', 'vf-diagnostic-note', 'None'));
  }
  colRetailer.appendChild(retTags);

  // Column 2: Open Food Facts
  const colOff = makeEl('div', 'vf-compare-col');
  colOff.appendChild(makeEl('div', 'vf-compare-col-title', 'Open Food Facts'));
  const offTags = makeEl('div', 'vf-compare-tags');
  for (const key of fp.matchingIngredients) {
    offTags.appendChild(makeEl('span', 'vf-compare-tag vf-compare-tag-match', formatComparisonIngredient(key)));
  }
  for (const key of fp.additionalInCandidate) {
    const t = makeEl('span', 'vf-compare-tag vf-compare-tag-only', formatComparisonIngredient(key));
    t.title = 'Listed in Open Food Facts, missing from retailer page';
    offTags.appendChild(t);
  }
  if (offTags.childNodes.length === 0) {
    offTags.appendChild(makeEl('span', 'vf-diagnostic-note', 'None'));
  }
  colOff.appendChild(offTags);

  cols.append(colRetailer, colOff);
  body.appendChild(cols);

  const metaBits = [`Canonical coverage: ${coveragePct}%`];
  if (fp.orderConsistency !== null && fp.orderConsistency !== undefined) {
    metaBits.push(`Top-3 order match: ${Math.round(fp.orderConsistency * 100)}%`);
  }
  body.appendChild(makeEl('p', 'vf-diagnostic-note', metaBits.join(' · ')));

  body.appendChild(
    makeEl(
      'p',
      'vf-diagnostic-note',
      'Diagnostic comparison only — does not establish which declaration is correct and is not a product identity confidence score.'
    )
  );

  details.appendChild(body);
  return details;
}

function renderProvenanceSection(report) {
  const prov = report.provenanceProfile;
  const sec = makeEl('div', 'vf-card');
  const head = makeEl('div', 'vf-card-head');
  head.appendChild(makeEl('h3', 'vf-card-title', 'Provenance & Farming Disclosures'));
  sec.appendChild(head);

  const groups = makeEl('div', 'vf-prov-groups');

  const addKv = (parent, label, val, { muted = false } = {}) => {
    const row = makeEl('div', 'vf-kv-row');
    row.appendChild(makeEl('span', 'vf-kv-label', label));
    row.appendChild(makeEl('span', muted ? 'vf-kv-val is-muted' : 'vf-kv-val', val));
    parent.appendChild(row);
  };

  // Group 1: Origin
  const originGrp = makeEl('div', 'vf-prov-group');
  originGrp.appendChild(makeEl('div', 'vf-prov-group-title', 'Origin'));
  const originList = makeEl('div', 'vf-kv-list');

  const clarityRow = makeEl('div', 'vf-kv-row');
  clarityRow.appendChild(makeEl('span', 'vf-kv-label', 'Origin clarity'));
  clarityRow.appendChild(
    makeEl('span', `vf-chip ${originClarityChipClass(prov.originClarity)}`, prov.originClarity)
  );
  originList.appendChild(clarityRow);

  const originsText = prov.origins.join(', ');
  const mfgText = prov.manufacturingPlaces.join(', ');
  addKv(originList, 'Country / Grown in', originsText, { muted: originsText === 'Not disclosed' });
  addKv(originList, 'Processed / Packed', mfgText, { muted: mfgText === 'Not disclosed' });
  originGrp.appendChild(originList);
  groups.appendChild(originGrp);

  // Group 2: Farming & Production Disclosures
  const farmGrp = makeEl('div', 'vf-prov-group');
  farmGrp.appendChild(makeEl('div', 'vf-prov-group-title', 'Farming & Production Disclosures'));
  const farmList = makeEl('div', 'vf-kv-list');

  const hRow = makeEl('div', 'vf-kv-row');
  hRow.appendChild(makeEl('span', 'vf-kv-label', 'Hormone disclosure'));
  hRow.appendChild(
    makeEl('span', `vf-chip ${hormoneChipClass(prov.hormoneStatus.level)}`, prov.hormoneStatus.label)
  );
  farmList.appendChild(hRow);

  const abLevel = prov.antibioticStatus.level;
  const abChipCls = abLevel === 'disclosed_free' ? 'vf-chip-green' : 'vf-chip-neutral';
  const aRow = makeEl('div', 'vf-kv-row');
  aRow.appendChild(makeEl('span', 'vf-kv-label', 'Antibiotic disclosure'));
  aRow.appendChild(makeEl('span', `vf-chip ${abChipCls}`, prov.antibioticStatus.label));
  farmList.appendChild(aRow);

  farmGrp.appendChild(farmList);

  if (prov.hormoneStatus.detail) {
    farmGrp.appendChild(makeEl('p', 'vf-detail-note', prov.hormoneStatus.detail));
  }

  if (prov.certifications.length > 0) {
    const certRow = makeEl('div', 'vf-cert-row');
    for (const c of prov.certifications) {
      const chip = makeEl('span', 'vf-chip vf-chip-green', c.label);
      chip.title = c.summary;
      certRow.appendChild(chip);
    }
    farmGrp.appendChild(certRow);
  }
  groups.appendChild(farmGrp);

  // Group 3: Processing
  const procGrp = makeEl('div', 'vf-prov-group');
  procGrp.appendChild(makeEl('div', 'vf-prov-group-title', 'Processing'));
  const procList = makeEl('div', 'vf-kv-list');

  const novaRow = makeEl('div', 'vf-kv-row');
  novaRow.appendChild(makeEl('span', 'vf-kv-label', 'NOVA classification'));
  if (prov.novaGroup) {
    const novaValWrap = makeEl('span', 'vf-kv-val');
    novaValWrap.appendChild(makeEl('span', '', `Group ${prov.novaGroup} / 4`));
    const meter = makeEl('span', 'vf-nova-meter');
    safeSetAttr(meter, 'aria-hidden', 'true');
    for (let i = 1; i <= 4; i++) {
      const pip = makeEl('span', i <= prov.novaGroup ? `vf-nova-pip is-on-${prov.novaGroup}` : 'vf-nova-pip');
      meter.appendChild(pip);
    }
    novaValWrap.appendChild(meter);
    novaRow.appendChild(novaValWrap);
  } else {
    novaRow.appendChild(makeEl('span', 'vf-kv-val is-muted', 'Unknown'));
  }
  procList.appendChild(novaRow);

  if (prov.ecoscoreGrade) {
    addKv(procList, 'Eco-Score (OFF)', `Grade ${prov.ecoscoreGrade}`);
  }
  procGrp.appendChild(procList);

  if (prov.novaGroup && NOVA_DESCRIPTIONS[prov.novaGroup]) {
    procGrp.appendChild(
      makeEl('p', 'vf-detail-note', `${NOVA_DESCRIPTIONS[prov.novaGroup]} (Open Food Facts).`)
    );
  }
  groups.appendChild(procGrp);

  sec.appendChild(groups);
  return sec;
}

function renderImportantFindingsSection(report) {
  const regulatory = report.notices?.regulatory || [];
  const informational = report.notices?.informational || [];
  const disclosure = [...(report.notices?.disclosure || [])];

  const unclassifiedCount = report.ingredientProfile?.counts?.unclassifiedCount || 0;
  if (unclassifiedCount > 0) {
    disclosure.push(
      `${unclassifiedCount} ingredient${unclassifiedCount > 1 ? 's' : ''} could not be classified in VeriFood’s curated database.`
    );
  }

  if (regulatory.length === 0 && informational.length === 0 && disclosure.length === 0) {
    return null;
  }

  const sec = makeEl('div', 'vf-card');
  const head = makeEl('div', 'vf-card-head');
  head.appendChild(makeEl('h3', 'vf-card-title', 'Important Findings'));
  const total = regulatory.length + informational.length + disclosure.length;
  head.appendChild(makeEl('span', 'vf-card-meta', `${total} note${total > 1 ? 's' : ''}`));
  sec.appendChild(head);

  const ul = makeEl('ul', 'vf-findings-list');

  const appendItems = (items, itemCls, tagLabel) => {
    for (const text of items) {
      const li = makeEl('li', `vf-finding-item ${itemCls}`);
      li.appendChild(makeEl('span', 'vf-finding-tag', tagLabel));
      li.appendChild(makeEl('span', '', text));
      ul.appendChild(li);
    }
  };

  appendItems(regulatory, 'vf-finding-reg', 'Regulatory');
  appendItems(informational, 'vf-finding-info', 'Profile');
  appendItems(disclosure, 'vf-finding-disc', 'Disclosure');

  sec.appendChild(ul);
  return sec;
}

export function renderReportInto(container, report, { onRequestTier3 } = {}) {
  container.innerHTML = '';
  container.classList.remove('hidden');

  // 1. API / Offline Banner
  if (report.notices?.apiNotice || report.notices?.staleOffline) {
    const noticeBanner = makeEl('div', 'vf-banner vf-banner-info');
    const txt = report.notices.staleOffline
      ? `Showing cached offline Open Food Facts data. ${report.notices.apiNotice || ''}`.trim()
      : report.notices.apiNotice;
    noticeBanner.appendChild(makeEl('div', 'vf-banner-title', report.notices.staleOffline ? 'Offline Cached Data' : 'Data Notice'));
    noticeBanner.appendChild(makeEl('p', '', txt));
    container.appendChild(noticeBanner);
  }

  // 1b. Barcode Identification Status / Identity Discrepancy Banner
  const bv = report.barcodeVerification;
  if (bv && bv.status === 'identity_conflict') {
    const conflictBox = makeEl('div', 'vf-banner vf-banner-amber');
    conflictBox.appendChild(makeEl('div', 'vf-banner-title', 'Barcode Identity Discrepancy'));
    conflictBox.appendChild(
      makeEl(
        'p',
        '',
        bv.statusMessage || 'Product identity discrepancy: the barcode record does not appear consistent with the retailer listing.'
      )
    );
    if (bv.conflictingProduct?.productName) {
      conflictBox.appendChild(
        makeEl(
          'p',
          'vf-banner-note',
          `OFF barcode ${bv.barcode || ''} record: "${bv.conflictingProduct.productName}" (${bv.conflictingProduct.brand || 'Unknown brand'}) · Discrepancies: ${(bv.discrepancies || []).join(', ')}`
        )
      );
    }
    container.appendChild(conflictBox);
  } else if (bv && bv.status === 'exact_match' && bv.statusMessage) {
    const exactBox = makeEl('div', 'vf-banner vf-banner-info');
    exactBox.appendChild(makeEl('p', '', bv.statusMessage));
    container.appendChild(exactBox);
  } else if (bv && (bv.status === 'not_found' || bv.status === 'incomplete_record') && bv.statusMessage) {
    const fallbackBox = makeEl('div', 'vf-banner vf-banner-info');
    fallbackBox.appendChild(makeEl('p', '', bv.statusMessage));
    container.appendChild(fallbackBox);
  }

  // 2. Tier 3 Unverified Estimate Warning Banner
  if (report.tier3Match) {
    const t3 = report.tier3Match;
    const warn = makeEl('div', 'vf-banner vf-banner-amber');
    const titleRow = makeEl('div', 'vf-banner-title');
    titleRow.appendChild(makeEl('span', '', 'Unverified Estimate · Similar Product'));
    titleRow.appendChild(
      makeEl('span', 'vf-chip vf-chip-amber', `${t3.classification} · ${t3.score}/100`)
    );
    warn.appendChild(titleRow);

    warn.appendChild(
      makeEl(
        'p',
        '',
        `Matched similar Open Food Facts record: "${t3.productName}" (Barcode: ${t3.barcode || 'N/A'}). Formulation for this listing may differ — verify on physical packaging.`
      )
    );
    if (t3.softNotes?.length) {
      warn.appendChild(makeEl('p', 'vf-banner-note', `Match notes: ${t3.softNotes.join(' · ')}`));
    }
    if (t3.sourceUrl) {
      const linkWrap = makeEl('p', 'vf-banner-note');
      const a = document.createElement('a');
      a.href = t3.sourceUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Inspect matched record on Open Food Facts ↗';
      linkWrap.appendChild(a);
      warn.appendChild(linkWrap);
    }
    container.appendChild(warn);
  }

  // 3. Product Summary Card
  const summaryCard = makeEl('div', 'vf-card vf-summary-card');
  const topRow = makeEl('div', 'vf-summary-top');

  const ringScore = report.ingredientProfile?.score !== null
    ? report.ingredientProfile.score
    : report.ingredientProfile?.estimatedScore;
  const ring = buildScoreRing(report.summaryBadge, ringScore);

  const identity = makeEl('div', 'vf-summary-identity');
  identity.appendChild(makeEl('h2', 'vf-product-title', report.product.title));
  if (report.product.brand && report.product.brand !== 'Not disclosed') {
    identity.appendChild(makeEl('div', 'vf-product-brand', report.product.brand));
  }

  // Distinct Ingredient Discovery Source label
  const relKey = report.certainty.ingredientsReliability;
  const relMeta = RELIABILITY_BADGES[relKey] || RELIABILITY_BADGES.unavailable;
  const sourceRow = makeEl('div', 'vf-source-row');
  const sourceTag = makeEl('span', `vf-source-tag ${relMeta.cls}`);
  sourceTag.appendChild(makeEl('span', 'vf-source-tag-dot'));
  sourceTag.appendChild(makeEl('span', '', relMeta.text));
  sourceRow.appendChild(sourceTag);
  if (relMeta.subtext) {
    sourceRow.appendChild(makeEl('span', 'vf-source-caption', relMeta.subtext));
  }
  identity.appendChild(sourceRow);

  topRow.append(ring, identity);
  summaryCard.appendChild(topRow);

  // Structured 2x2 Metadata Grid (keeps Identity Confidence & Ingredient Reliability cleanly separate)
  const metaGrid = makeEl('div', 'vf-meta-grid');
  const idInfo =
    IDENTITY_CONFIDENCE_LABELS[report.certainty.identityConfidence] ||
    IDENTITY_CONFIDENCE_LABELS.unresolved;

  const addMetric = (label, value, { sub = '', amber = false, title = '' } = {}) => {
    const cell = makeEl('div', 'vf-metric-cell');
    if (title) cell.title = title;
    cell.appendChild(makeEl('div', 'vf-metric-label', label));
    cell.appendChild(makeEl('div', amber ? 'vf-metric-value is-amber' : 'vf-metric-value', value));
    if (sub) cell.appendChild(makeEl('div', 'vf-metric-sub', sub));
    metaGrid.appendChild(cell);
  };

  const marketNames = {
    EU: 'European Union',
    UK: 'United Kingdom',
    US: 'United States',
    unknown: 'Unknown'
  };
  const mktInfo = report.marketInfo || {};
  const marketSub =
    report.market === 'unknown'
      ? 'Select a market above'
      : mktInfo.source === 'manual'
        ? 'Manually selected'
        : mktInfo.confidence === 'inferred'
          ? 'Inferred from page/product'
          : 'Auto-detected';
  addMetric('Market Rules', marketNames[report.market] || report.market, {
    sub: marketSub,
    amber: report.market === 'unknown' || mktInfo.confidence === 'inferred'
  });
  addMetric('Identity Confidence', idInfo.label, {
    sub: report.certainty.reportConfidence,
    amber: Boolean(report.tier3Match),
    title: `${idInfo.detail} (${report.certainty.identityConfidence})`
  });
  addMetric('Disclosure Completeness', report.disclosureCompleteness, {
    sub: 'Transparency, not safety'
  });

  if (report.ingredientProfile.score !== null) {
    addMetric('Ingredient Profile', `${report.ingredientProfile.score} / 100`, {
      sub: report.grade ? `Summary grade ${report.grade}` : 'Below coverage threshold'
    });
  } else if (report.ingredientProfile.estimatedScore !== null) {
    addMetric('Est. Profile', `${report.ingredientProfile.estimatedScore} / 100`, {
      sub: 'Unverified · No A–E grade',
      amber: true
    });
  } else {
    addMetric('Ingredient Profile', 'Unavailable', {
      sub: report.certainty.identityConfidence === 'exact_barcode_record'
        ? 'Declaration unavailable in OFF'
        : 'Declaration unavailable'
    });
  }

  summaryCard.appendChild(metaGrid);

  if (report.product.barcode || report.product.offUrl) {
    const foot = makeEl('div', 'vf-summary-foot');
    if (report.product.barcode) {
      const bcWrap = makeEl('span');
      bcWrap.appendChild(makeEl('span', '', 'Barcode: '));
      bcWrap.appendChild(makeEl('span', 'vf-barcode-code', report.product.barcode));
      foot.appendChild(bcWrap);
    }
    if (report.product.offUrl) {
      const a = document.createElement('a');
      a.href = report.product.offUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Open Food Facts ↗';
      foot.appendChild(a);
    }
    summaryCard.appendChild(foot);
  }

  container.appendChild(summaryCard);

  // 4. Ingredient Analysis Section
  const ingSec = makeEl('div', 'vf-card');
  const ingHead = makeEl('div', 'vf-card-head');
  ingHead.appendChild(makeEl('h3', 'vf-card-title', 'Ingredient Analysis'));
  const ingMetaWrap = makeEl('div', 'vf-card-meta');
  const parseLabel = PARSE_SOURCE_LABELS[report.certainty.parseSource] || report.certainty.parseSource;
  const mktHeaderLabel = report.market === 'unknown' ? 'No market selected' : `${report.market} rules`;
  ingMetaWrap.textContent = parseLabel ? `${mktHeaderLabel} · ${parseLabel}` : mktHeaderLabel;
  ingHead.appendChild(ingMetaWrap);
  ingSec.appendChild(ingHead);

  const t2Diag = report.tier2Diagnostics || report.certainty?.tier2Diagnostics || null;
  const enrichment = t2Diag?.sameBarcodeEnrichment || null;
  if (enrichment?.used) {
    ingSec.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        `Ingredient declaration retrieved via same-barcode fallback (${enrichment.endpoint || 'OFF Search-a-licious'}, barcode ${enrichment.matchedBarcode || report.product.barcode}) — crowdsourced OFF data.`
      )
    );
  }

  const counts = report.ingredientProfile.counts;
  if (!counts || report.ingredientProfile.tree.length === 0) {
    ingSec.appendChild(
      makeEl(
        'p',
        'vf-detail-note',
        report.certainty.identityConfidence === 'exact_barcode_record'
          ? 'Ingredient declaration unavailable in Open Food Facts. Exact barcode identity was found, but no ingredient declaration is stored for this record.'
          : 'Ingredient declaration unavailable in Open Food Facts. No ingredient declaration was found on this retailer page or exact barcode record.'
      )
    );
    if (onRequestTier3 && !report.tier3Match) {
      const btn = makeEl('button', 'vf-action-btn', 'Search similar products in Open Food Facts (Tier 3)');
      btn.type = 'button';
      btn.addEventListener('click', onRequestTier3);
      ingSec.appendChild(btn);
    }
  } else {
    const highCount = counts.prohibited + counts.revokedOrPhaseout;
    const condCount = counts.permittedWithConditions;
    const permCount = counts.permittedStandard;
    const unclassCount = counts.unclassifiedCount + (counts.statusUnverified || 0);

    // Compact 4-tile regulatory breakdown
    const statGrid = makeEl('div', 'vf-ing-stats');
    const makeStatTile = (num, label, cls) => {
      const tile = makeEl('div', `vf-stat-tile ${cls}`);
      tile.appendChild(makeEl('div', 'vf-stat-num', String(num)));
      tile.appendChild(makeEl('div', 'vf-stat-lbl', label));
      return tile;
    };

    statGrid.append(
      makeStatTile(highCount, 'Prohibited / Revoked', highCount > 0 ? 'is-red' : ''),
      makeStatTile(condCount, 'Conditional', condCount > 0 ? 'is-amber' : ''),
      makeStatTile(permCount, 'Permitted', permCount > 0 ? 'is-green' : ''),
      makeStatTile(unclassCount, 'Unclassified', '')
    );
    ingSec.appendChild(statGrid);

    // Proportional segmented bar
    const totalForBar = highCount + condCount + permCount + unclassCount;
    if (totalForBar > 0) {
      const bar = makeEl('div', 'vf-stat-bar');
      safeSetAttr(bar, 'aria-hidden', 'true');
      const addSeg = (count, cls) => {
        if (count <= 0) return;
        const seg = makeEl('div', cls);
        seg.style.width = `${(count / totalForBar) * 100}%`;
        bar.appendChild(seg);
      };
      addSeg(highCount, 'vf-bar-seg-red');
      addSeg(condCount, 'vf-bar-seg-amber');
      addSeg(permCount, 'vf-bar-seg-green');
      addSeg(unclassCount, 'vf-bar-seg-neutral');
      ingSec.appendChild(bar);
    }

    if (report.ingredientProfile.parseWarnings?.length > 0) {
      ingSec.appendChild(
        makeEl(
          'p',
          'vf-detail-note',
          `Parser note: ${report.ingredientProfile.parseWarnings.join(', ')} — raw text preserved.`
        )
      );
    }

    if (report.tier3Match?.collapseByDefault) {
      const weakDetails = makeEl('details', 'vf-details');
      weakDetails.appendChild(
        makeEl('summary', '', 'Show unverified estimate (Weak Candidate — click to expand)')
      );
      weakDetails.appendChild(renderIngredientTreeList(report.ingredientProfile.tree));
      ingSec.appendChild(weakDetails);
    } else {
      ingSec.appendChild(renderIngredientTreeList(report.ingredientProfile.tree));
    }

    const adv = report.ingredientProfile.advisories;
    if (adv?.allergenSummary) {
      const box = makeEl('div', 'vf-advisory-box');
      box.appendChild(makeEl('strong', '', 'Allergen declaration: '));
      box.appendChild(makeEl('span', '', adv.allergenSummary));
      ingSec.appendChild(box);
    }
    if (adv?.mayContainTraces) {
      const box = makeEl('div', 'vf-advisory-box');
      box.appendChild(makeEl('strong', '', 'Trace advisory: '));
      box.appendChild(makeEl('span', '', adv.mayContainTraces));
      ingSec.appendChild(box);
    }
  }

  if (t2Diag && (t2Diag.barcode || t2Diag.endpoint)) {
    const diagDetails = makeEl('details', 'vf-details');
    diagDetails.style.marginTop = '8px';
    diagDetails.appendChild(makeEl('summary', '', 'Inspect Tier 2 Barcode & Ingredient Diagnostics'));
    const grid = makeEl('div', 'vf-component-grid');
    const addDiagRow = (k, v) => {
      const row = makeEl('div', 'vf-kv-row');
      row.appendChild(makeEl('span', 'vf-kv-label', k));
      row.appendChild(makeEl('span', 'vf-kv-val', String(v ?? 'Unknown')));
      grid.appendChild(row);
    };
    addDiagRow('Barcode', t2Diag.barcode || 'None');
    addDiagRow('OFF Endpoint', t2Diag.endpoint || 'None');
    addDiagRow('Cached Response', t2Diag.cached ? 'Yes' : 'No');
    addDiagRow('Structured Ingredients Present', t2Diag.structuredIngredientsPresent ? 'Yes' : 'No');
    addDiagRow('Raw Ingredient Text Present', t2Diag.rawIngredientTextPresent ? 'Yes' : 'No');
    addDiagRow('Selected Ingredient Source', t2Diag.selectedIngredientSource || 'none');
    addDiagRow('Same-Barcode Enrichment', enrichment?.attempted ? (enrichment.used ? `Used (${enrichment.matchedBarcode})` : `Attempted (${enrichment.rejectedReason || 'unavailable'})`) : 'Not needed');
    addDiagRow('Parse Outcome', `${t2Diag.outcome} (${t2Diag.classifiedCount} classified, ${t2Diag.unclassifiedCount} unclassified)`);
    diagDetails.appendChild(grid);
    ingSec.appendChild(diagDetails);
  }
  container.appendChild(ingSec);

  // 5. Ingredient Source Comparison (Collapsible Diagnostic Cross-Check)
  const compSec = renderSourceComparisonSection(report);
  if (compSec) container.appendChild(compSec);

  // 6. Provenance & Farming Disclosures
  container.appendChild(renderProvenanceSection(report));

  // 7. Important Findings
  const findingsSec = renderImportantFindingsSection(report);
  if (findingsSec) container.appendChild(findingsSec);
}

export function renderSearchResultsInto(container, reports, onSelect) {
  container.innerHTML = '';
  if (!reports || reports.length === 0) {
    container.classList.add('hidden');
    return;
  }
  container.classList.remove('hidden');
  for (const r of reports) {
    const btn = makeEl('button', 'vf-card');
    btn.type = 'button';
    btn.style.textAlign = 'left';
    btn.style.cursor = 'pointer';
    btn.appendChild(makeEl('div', 'vf-candidate-title', r.product.title));
    btn.appendChild(
      makeEl('div', 'vf-candidate-meta', `${r.product.brand} · ${r.product.barcode || 'No barcode'}`)
    );
    btn.addEventListener('click', () => {
      container.classList.add('hidden');
      onSelect(r);
    });
    container.appendChild(btn);
  }
}
