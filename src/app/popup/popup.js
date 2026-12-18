/**
 * VeriFood v2 — Application Popup Controller
 *
 * Maintains independent state for:
 *  - Active Retailer Page Analysis (Tier 1 + Tier 2 + Ingredient Source Comparison)
 *  - Manual Barcode Lookup (Tier 2 exact Open Food Facts lookup)
 *  - Manual Product Name Search & Optional Extended Discovery (User-initiated Tier 3)
 *  - Light / Dark Theme System + Display Preferences persisted in chrome.storage.local
 *  - Seamless operation in both Chrome toolbar popup and badge-triggered fallback window
 *
 * Running Extended Discovery NEVER resets, hides, or alters the Standard Analysis.
 */

import { LEGAL_DISCLAIMER } from '../../shared/constants/legal.js';
import { renderReportInto } from '../../shared/components/report-view.js';
import {
  renderExtendedDiscoveryInto,
  renderManualTier3ResultsInto
} from '../../shared/components/extended-discovery.js';
import { loadSettings, saveSettings } from '../state/settings.js';
import { makeEl } from '../../shared/components/dom.js';
import { validateSearchInput } from '../../features/discovery/services/search-input-validator.js';

const CONTENT_SCRIPT_FILES = [
  'src/features/discovery/extractors/ingredient-validator.js',
  'src/features/discovery/extractors/page-extractor.js',
  'src/features/badge/ui/floating-badge.js',
  'src/app/content/content-script.js'
];

// Detect badge-launched fallback popup window context immediately
const urlParams = new URLSearchParams(window.location.search);
const rawSourceTabId = urlParams.get('sourceTabId');
const parsedSourceTabId = rawSourceTabId !== null && /^\d+$/.test(rawSourceTabId)
  ? Number(rawSourceTabId)
  : null;
const isFallbackWindowMode = urlParams.get('windowMode') === '1';
const initialSourceUrl = urlParams.get('sourceUrl') || null;

if (isFallbackWindowMode) {
  document.documentElement.classList.add('vf-window-mode');
}

// DOM References
const statusMsg = document.getElementById('statusMsg');
const searchResultsEl = document.getElementById('searchResults');
const reportCard = document.getElementById('reportCard');
const extendedDiscoveryEl = document.getElementById('extendedDiscovery');

const activePageBar = document.getElementById('activePageBar');
const pageStatusDot = document.getElementById('pageStatusDot');
const pageStatusKicker = document.getElementById('pageStatusKicker');
const pageProductName = document.getElementById('pageProductName');
const rescanBtn = document.getElementById('rescanBtn');
const rescanBtnLabel = document.getElementById('rescanBtnLabel');

const modeBarcodeBtn = document.getElementById('modeBarcodeBtn');
const modeNameBtn = document.getElementById('modeNameBtn');
const searchInputLabel = document.getElementById('searchInputLabel');
const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const searchSubmitBtn = document.getElementById('searchSubmitBtn');
const searchValidation = document.getElementById('searchValidation');
const searchHint = document.getElementById('searchHint');

const badgeToggle = document.getElementById('badgeToggle');
const themeToggle = document.getElementById('themeToggle');
const legalDisclaimerEl = document.getElementById('legalDisclaimer');

const marketCard = document.getElementById('marketCard');
const marketSummaryBtn = document.getElementById('marketSummaryBtn');
const marketValueLabel = document.getElementById('marketValueLabel');
const marketStatusPill = document.getElementById('marketStatusPill');
const marketDropdown = document.getElementById('marketDropdown');
const marketReasonText = document.getElementById('marketReasonText');
const marketOptionBtns = [...document.querySelectorAll('.vf-market-option')];

legalDisclaimerEl.textContent = LEGAL_DISCLAIMER;

// Independent UI state slices
let pinnedSourceTabId = parsedSourceTabId;
let pinnedSourceUrl = initialSourceUrl;
let lastActiveTabId = parsedSourceTabId;
let lastActiveTabUrl = initialSourceUrl;
let lastPageInfo = null;
let lastPageReport = null;
let currentStandardReport = null;
let isScanning = false;
let isSearching = false;
let searchMode = 'barcode'; // 'barcode' | 'name'
let activeView = { type: 'page' }; // { type: 'page' } | { type: 'barcode', barcode } | { type: 'name', query }
let userThemePreference = null; // 'light' | 'dark' | null (follow OS)
const productMarketOverrides = new Map(); // productKey -> 'EU' | 'UK' | 'US'

let tier3State = {
  canExplore: false,
  loading: false,
  error: null,
  discovery: null
};
let lastManualTier3 = null; // { query, discovery }
let tier3CooldownTimerId = null;

function clearTier3CooldownTimer() {
  if (tier3CooldownTimerId !== null) {
    clearInterval(tier3CooldownTimerId);
    tier3CooldownTimerId = null;
  }
}

/**
 * UI-only countdown updater for active Open Food Facts cooldowns.
 * Re-enables Fresh Search when cooldown expires — NEVER auto-triggers a new search.
 */
function syncTier3CooldownTimer(discovery, onTick) {
  clearTier3CooldownTimer();
  const retryAfterAt = discovery?.rateLimit?.retryAfterAt ?? discovery?.diagnostics?.rateLimit?.retryAfterAt ?? null;
  if (!retryAfterAt || retryAfterAt <= Date.now()) return;

  tier3CooldownTimerId = setInterval(() => {
    onTick();
    if (Date.now() >= retryAfterAt) {
      clearTier3CooldownTimer();
    }
  }, 1000);
}

// ============================================================================
// Chrome Messaging Helpers
// ============================================================================

function sendRuntimeMessage(payload) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(payload, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res || { ok: false });
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || 'Runtime message failed.' });
    }
  });
}

function sendTabMessage(tabId, payload) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, payload, (res) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(res || null);
      });
    } catch {
      resolve(null);
    }
  });
}

// ============================================================================
// Theme Management (Light / Dark + System Preference + No-FOUC Mirror)
// ============================================================================

const systemDarkQuery =
  typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

function getResolvedTheme() {
  if (userThemePreference === 'dark' || userThemePreference === 'light') {
    return userThemePreference;
  }
  return systemDarkQuery?.matches ? 'dark' : 'light';
}

function applyTheme(resolved, { syncBadge = true } = {}) {
  const safeTheme = resolved === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = safeTheme;
  document.documentElement.style.colorScheme = safeTheme;

  const nextLabel = safeTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  themeToggle.setAttribute('aria-label', nextLabel);
  themeToggle.title = nextLabel;

  if (syncBadge && lastActiveTabId && badgeToggle.checked) {
    chrome.tabs.sendMessage(
      lastActiveTabId,
      { type: 'UPDATE_BADGE_THEME', theme: safeTheme },
      () => {
        void chrome.runtime.lastError;
      }
    );
  }
}

function toggleTheme() {
  const current = getResolvedTheme();
  const next = current === 'dark' ? 'light' : 'dark';
  userThemePreference = next;
  try {
    localStorage.setItem('verifood_theme', next);
  } catch {
    // Ignore storage quota / private mode restrictions
  }
  saveSettings({ theme: next });
  applyTheme(next, { syncBadge: true });
}

if (systemDarkQuery) {
  systemDarkQuery.addEventListener('change', () => {
    if (userThemePreference === null) {
      applyTheme(getResolvedTheme(), { syncBadge: true });
    }
  });
}

themeToggle.addEventListener('click', toggleTheme);

// ============================================================================
// Regulatory Market Selector & Per-Product Override State
// ============================================================================

const MARKET_NAMES = {
  EU: 'European Union',
  UK: 'United Kingdom',
  US: 'United States',
  unknown: 'Unknown'
};

function getCurrentProductKey() {
  if (activeView.type === 'barcode' && activeView.barcode) return `barcode:${activeView.barcode}`;
  if (activeView.type === 'name' && activeView.query) return `name:${activeView.query.toLowerCase()}`;
  if (lastPageInfo?.url) return `page:${lastPageInfo.url}`;
  if (lastActiveTabUrl) return `page:${lastActiveTabUrl}`;
  if (lastPageInfo?.barcode) return `barcode:${lastPageInfo.barcode}`;
  if (lastPageInfo?.title) return `title:${lastPageInfo.title.toLowerCase()}`;
  return null;
}

function getSelectedMarket() {
  const key = getCurrentProductKey();
  if (!key) return null;
  const override = productMarketOverrides.get(key);
  return ['EU', 'UK', 'US'].includes(override) ? override : null;
}

async function setProductMarketOverride(choice) {
  const key = getCurrentProductKey();
  if (!key) return;
  if (choice === 'AUTO' || !['EU', 'UK', 'US'].includes(choice)) {
    productMarketOverrides.delete(key);
  } else {
    productMarketOverrides.set(key, choice);
  }
  try {
    if (chrome?.storage?.session?.set) {
      await chrome.storage.session.set({
        vf_market_overrides: Object.fromEntries(productMarketOverrides.entries())
      });
    }
  } catch {
    // Ignore session storage errors
  }
}

async function loadSessionMarketOverrides() {
  try {
    if (chrome?.storage?.session?.get) {
      const res = await chrome.storage.session.get('vf_market_overrides');
      const saved = res?.vf_market_overrides;
      if (saved && typeof saved === 'object') {
        for (const [k, v] of Object.entries(saved)) {
          if (['EU', 'UK', 'US'].includes(v)) productMarketOverrides.set(k, v);
        }
      }
    }
  } catch {
    // Ignore session storage errors
  }
}

function setMarketDropdownOpen(open) {
  marketDropdown.classList.toggle('hidden', !open);
  marketSummaryBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function updateMarketUi(report = null) {
  const override = getSelectedMarket();
  if (!report) {
    marketCard.classList.remove('is-unknown');
    marketValueLabel.textContent = override ? MARKET_NAMES[override] : 'Detecting...';
    marketStatusPill.className = override ? 'vf-chip vf-chip-blue' : 'vf-chip vf-chip-neutral';
    marketStatusPill.textContent = override ? 'Manual' : 'Auto-detected';
    marketReasonText.className = 'vf-market-reason';
    marketReasonText.textContent = override
      ? 'Manually selected.'
      : 'Analyzing retailer and product information...';
  } else {
    const mkt = report.market || 'unknown';
    const info = report.marketInfo || {};
    const isManual = info.source === 'manual' || Boolean(override);
    const isUnknown = mkt === 'unknown';
    const isInferred = !isManual && !isUnknown && info.confidence === 'inferred';

    marketCard.classList.toggle('is-unknown', isUnknown);
    marketValueLabel.textContent = MARKET_NAMES[mkt] || mkt;

    if (isManual) {
      marketStatusPill.className = 'vf-chip vf-chip-blue';
      marketStatusPill.textContent = 'Manual';
      marketReasonText.className = 'vf-market-reason';
      marketReasonText.textContent = 'Manually selected.';
    } else if (isUnknown) {
      marketStatusPill.className = 'vf-chip vf-chip-amber';
      marketStatusPill.textContent = 'Unknown';
      marketReasonText.className = 'vf-market-reason is-unknown';
      marketReasonText.textContent = 'Market could not be determined. Select a market to apply regulatory rules.';
    } else if (isInferred) {
      marketStatusPill.className = 'vf-chip vf-chip-amber';
      marketStatusPill.textContent = 'Inferred';
      marketReasonText.className = 'vf-market-reason';
      marketReasonText.textContent = info.reason
        ? `Inferred from retailer and product information. (${info.reason})`
        : 'Inferred from retailer and product information.';
    } else {
      marketStatusPill.className = 'vf-chip vf-chip-green';
      marketStatusPill.textContent = 'Auto-detected';
      marketReasonText.className = 'vf-market-reason';
      marketReasonText.textContent = info.reason || 'Explicitly detected from retailer and product information.';
    }
  }

  const activeChoice = override || 'AUTO';
  for (const btn of marketOptionBtns) {
    const isSel = btn.dataset.market === activeChoice;
    btn.classList.toggle('is-selected', isSel);
    btn.setAttribute('aria-checked', isSel ? 'true' : 'false');
  }
}

marketSummaryBtn.addEventListener('click', () => {
  const isOpen = !marketDropdown.classList.contains('hidden');
  setMarketDropdownOpen(!isOpen);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !marketDropdown.classList.contains('hidden')) {
    setMarketDropdownOpen(false);
    marketSummaryBtn.focus();
  }
});

for (const btn of marketOptionBtns) {
  btn.addEventListener('click', async () => {
    const choice = btn.dataset.market;
    await setProductMarketOverride(choice);
    setMarketDropdownOpen(false);
    updateMarketUi(currentStandardReport);

    if (activeView.type === 'barcode' && activeView.barcode) {
      runBarcodeSearch(activeView.barcode);
    } else if (activeView.type === 'name' && activeView.query) {
      runProductNameSearch(activeView.query);
    } else if (lastPageInfo) {
      analyzePageInfo(lastPageInfo, true, false);
    }
  });
}

// ============================================================================
// Active Page Status Bar & Loading / Message States
// ============================================================================

function updatePageBar({ state = 'active', kicker, title }) {
  activePageBar.classList.remove('is-inactive', 'is-manual');
  pageStatusDot.className = 'vf-status-dot';

  if (state === 'scanning') {
    pageStatusDot.classList.add('vf-dot-scanning');
  } else if (state === 'active') {
    pageStatusDot.classList.add('vf-dot-active');
  } else if (state === 'manual') {
    activePageBar.classList.add('is-manual');
    pageStatusDot.classList.add('vf-dot-manual');
  } else if (state === 'warning') {
    activePageBar.classList.add('is-inactive');
    pageStatusDot.classList.add('vf-dot-warning');
  } else {
    activePageBar.classList.add('is-inactive');
    pageStatusDot.classList.add('vf-dot-inactive');
  }

  pageStatusKicker.textContent = kicker;
  pageProductName.textContent = title;
  pageProductName.title = title;
}

function setScanningUi(scanning) {
  isScanning = scanning;
  rescanBtn.disabled = scanning;
  rescanBtn.setAttribute('aria-busy', scanning ? 'true' : 'false');
  rescanBtn.classList.toggle('is-spinning', scanning);
  rescanBtnLabel.textContent = scanning ? 'Scanning...' : 'Rescan current page';
}

function showLoadingState(message) {
  statusMsg.innerHTML = '';
  statusMsg.className = 'vf-status-panel';

  const skel = makeEl('div', 'vf-skeleton-card');
  skel.setAttribute('aria-hidden', 'true');
  const head = makeEl('div', 'vf-skeleton-head');
  head.appendChild(makeEl('div', 'vf-skeleton vf-skel-ring'));
  const lines = makeEl('div', 'vf-skeleton-lines');
  lines.append(
    makeEl('div', 'vf-skeleton vf-skel-title'),
    makeEl('div', 'vf-skeleton vf-skel-sub'),
    makeEl('div', 'vf-skeleton vf-skel-chip')
  );
  head.appendChild(lines);
  skel.append(head, makeEl('div', 'vf-skeleton vf-skel-bar'));

  statusMsg.append(skel, makeEl('p', 'vf-status-text', message));
  statusMsg.classList.remove('hidden');
  searchResultsEl.classList.add('hidden');
  reportCard.classList.add('hidden');
  extendedDiscoveryEl.classList.add('hidden');
}

function showMessageState(heading, body, { isError = false } = {}) {
  statusMsg.innerHTML = '';
  statusMsg.className = isError ? 'vf-status-panel is-message is-error' : 'vf-status-panel is-message';
  statusMsg.appendChild(makeEl('div', 'vf-status-heading', heading));
  statusMsg.appendChild(makeEl('p', 'vf-status-text', body));
  statusMsg.classList.remove('hidden');
  searchResultsEl.classList.add('hidden');
  reportCard.classList.add('hidden');
  extendedDiscoveryEl.classList.add('hidden');
}

function clearValidation() {
  searchValidation.innerHTML = '';
  searchValidation.classList.add('hidden');
  searchInput.removeAttribute('aria-invalid');
}

function showValidation(message, { switchToMode = null, switchLabel = '', suggestedValue = null } = {}) {
  searchValidation.innerHTML = '';
  searchValidation.appendChild(makeEl('span', '', message));
  searchInput.setAttribute('aria-invalid', 'true');
  if (switchToMode) {
    const btn = makeEl('button', 'vf-inline-switch-btn', switchLabel);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      if (typeof suggestedValue === 'string' && suggestedValue.length > 0) {
        searchInput.value = suggestedValue;
        updateClearButton();
      }
      setSearchMode(switchToMode, { focus: true });
      clearValidation();
    });
    searchValidation.appendChild(btn);
  }
  searchValidation.classList.remove('hidden');
}

// ============================================================================
// Segmented Search Mode Controls
// ============================================================================

function setSearchMode(mode, { focus = false } = {}) {
  searchMode = mode === 'name' ? 'name' : 'barcode';
  const isBarcode = searchMode === 'barcode';

  modeBarcodeBtn.classList.toggle('is-active', isBarcode);
  modeBarcodeBtn.setAttribute('aria-selected', isBarcode ? 'true' : 'false');
  modeNameBtn.classList.toggle('is-active', !isBarcode);
  modeNameBtn.setAttribute('aria-selected', !isBarcode ? 'true' : 'false');

  if (searchInputLabel) {
    searchInputLabel.textContent = isBarcode ? 'Enter product barcode' : 'Enter product name';
  }
  searchInput.placeholder = isBarcode ? 'e.g. 8000500390306' : 'e.g. Nutella Biscuits 193 g';
  searchInput.inputMode = isBarcode ? 'numeric' : 'search';
  searchInput.setAttribute(
    'aria-label',
    isBarcode ? 'Enter product barcode' : 'Enter product name'
  );
  if (searchHint) {
    searchHint.textContent = isBarcode
      ? 'Searches Open Food Facts for an exact product record (GTIN-8, UPC-A, EAN-13, GTIN-14).'
      : 'Searches Open Food Facts for similar products (unverified estimates).';
  }
  clearValidation();

  if (focus) searchInput.focus();
}

modeBarcodeBtn.addEventListener('click', () => setSearchMode('barcode', { focus: true }));
modeNameBtn.addEventListener('click', () => setSearchMode('name', { focus: true }));

[modeBarcodeBtn, modeNameBtn].forEach((tabBtn) => {
  tabBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setSearchMode(searchMode === 'barcode' ? 'name' : 'barcode', { focus: false });
      (searchMode === 'barcode' ? modeBarcodeBtn : modeNameBtn).focus();
    }
  });
});

function updateClearButton() {
  clearSearchBtn.classList.toggle('hidden', searchInput.value.length === 0);
}

searchInput.addEventListener('input', () => {
  updateClearButton();
  const val = searchInput.value;
  if (!val.trim()) {
    clearValidation();
    return;
  }
  // Immediate helpful mode-mismatch feedback without blocking typing
  const check = validateSearchInput(searchMode, val);
  if (!check.valid && (check.code === 'looks_like_barcode' || check.code === 'looks_like_product_name')) {
    showValidation(check.message, {
      switchToMode: check.suggestedMode,
      switchLabel: check.switchLabel,
      suggestedValue: check.suggestedValue
    });
  } else {
    clearValidation();
  }
});

searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && searchInput.value) {
    searchInput.value = '';
    updateClearButton();
    clearValidation();
  }
});

clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  updateClearButton();
  clearValidation();
  searchInput.focus();
});

// ============================================================================
// Report & Discovery Orchestration
// ============================================================================

function getSelectedMarketOverride() {
  return getSelectedMarket();
}

function getTier3TargetInfo() {
  if (activeView.type === 'page' && lastPageInfo?.title) {
    return {
      ...lastPageInfo,
      barcodeOrigin: lastPageInfo.barcodeExtraction?.origin || 'retailer_page'
    };
  }
  if (currentStandardReport?.product?.title && currentStandardReport.product.title !== 'Unknown Product') {
    return {
      title: currentStandardReport.product.title,
      brand: currentStandardReport.product.brand === 'Not disclosed' ? '' : currentStandardReport.product.brand,
      barcode: currentStandardReport.product.barcode || null,
      barcodeOrigin: activeView.type === 'barcode' ? 'manual_entry' : 'retailer_page',
      ingredients: currentStandardReport.ingredientProfile?.rawIngredientsText || ''
    };
  }
  return null;
}

function renderExtendedSection() {
  const target = getTier3TargetInfo();
  tier3State.canExplore = Boolean(currentStandardReport && target?.title);

  renderExtendedDiscoveryInto(extendedDiscoveryEl, tier3State, {
    onExplore: () => runOptionalTier3Discovery({ freshSearch: false }),
    onFreshSearch: () => runOptionalTier3Discovery({ freshSearch: true }),
    onLookupBarcode: (barcode) => runBarcodeSearch(barcode)
  });
}

function syncFloatingBadge(report) {
  if (!lastActiveTabId || !badgeToggle.checked || !report) return;
  chrome.tabs.sendMessage(
    lastActiveTabId,
    { type: 'SHOW_BADGE', report, theme: getResolvedTheme() },
    () => {
      void chrome.runtime.lastError;
    }
  );
}

function persistTabSnapshot(report) {
  if (typeof lastActiveTabId !== 'number' || !report) return;
  void sendRuntimeMessage({
    type: 'CACHE_TAB_ANALYSIS',
    tabId: lastActiveTabId,
    url: lastPageInfo?.url || lastActiveTabUrl || null,
    market: getSelectedMarket() || 'AUTO',
    pageInfo: lastPageInfo,
    report
  });
}

function showReport(
  report,
  { resetTier3 = true, isPageReport = true, shouldCache = true, syncBadge = true } = {}
) {
  statusMsg.classList.add('hidden');
  searchResultsEl.classList.add('hidden');
  currentStandardReport = report;

  if (isPageReport) {
    lastPageReport = report;
    updatePageBar({
      state: 'active',
      kicker: 'Analyzing current page',
      title: report.product?.title || lastPageInfo?.title || 'Active product page'
    });
  } else {
    updatePageBar({
      state: 'manual',
      kicker: 'Barcode lookup (Tier 2)',
      title: report.product?.title || `Barcode ${report.product?.barcode || ''}`
    });
  }

  if (report.legalDisclaimer) {
    legalDisclaimerEl.textContent = report.legalDisclaimer;
  }

  renderReportInto(reportCard, report, {
    onRequestTier3: () => runOptionalTier3Discovery()
  });
  updateMarketUi(report);

  if (resetTier3) {
    tier3State = {
      canExplore: Boolean(getTier3TargetInfo()?.title),
      loading: false,
      error: null,
      discovery: null
    };
  }
  renderExtendedSection();

  if (isPageReport) {
    if (shouldCache) persistTabSnapshot(report);
    if (syncBadge) syncFloatingBadge(report);
  }
}

/**
 * User-initiated Optional Tier 3 Discovery (from a Standard Report).
 * Executes without hiding, resetting, or modifying currentStandardReport.
 */
function runOptionalTier3Discovery({ freshSearch = false } = {}) {
  const targetInfo = getTier3TargetInfo();
  if (!targetInfo || tier3State.loading) return;

  tier3State = {
    ...tier3State,
    canExplore: true,
    loading: true,
    error: null
  };
  renderExtendedSection();

  chrome.runtime.sendMessage(
    {
      type: 'RUN_TIER3_DISCOVERY',
      pageInfo: targetInfo,
      market: getSelectedMarket(),
      freshSearch
    },
    (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        tier3State = {
          ...tier3State,
          loading: false,
          error: res?.error || 'Tier 3 discovery failed.'
        };
        renderExtendedSection();
        return;
      }

      tier3State = {
        ...tier3State,
        loading: false,
        error: null,
        discovery: res.tier3Discovery
      };
      renderExtendedSection();
      syncTier3CooldownTimer(res.tier3Discovery, () => {
        if (activeView.type === 'page' && tier3State.discovery) {
          renderExtendedSection();
        }
      });
    }
  );
}

function analyzePageInfo(pageInfo, allowTier3 = true, forceTier3 = false) {
  activeView = { type: 'page' };
  updatePageBar({
    state: 'scanning',
    kicker: 'Analyzing current page',
    title: pageInfo.title || 'Inspecting page ingredients...'
  });
  showLoadingState(
    forceTier3
      ? 'Searching similar products in Open Food Facts (Tier 3)...'
      : pageInfo.barcode
        ? 'Product barcode detected. Checking exact Open Food Facts record...'
        : 'Analyzing page ingredients & Open Food Facts record...'
  );

  chrome.runtime.sendMessage(
    {
      type: 'ANALYZE_FULL',
      pageInfo,
      allowTier3,
      forceTier3,
      market: getSelectedMarket()
    },
    (res) => {
      setScanningUi(false);
      if (chrome.runtime.lastError || !res?.ok) {
        updatePageBar({
          state: 'warning',
          kicker: 'Analysis error',
          title: pageInfo.title || 'Could not complete analysis'
        });
        showMessageState(
          'Analysis could not be completed',
          res?.error || 'Failed to analyze this product. Try rescanning or searching manually above.',
          { isError: true }
        );
        return;
      }
      showReport(res.report, { resetTier3: true, isPageReport: true, shouldCache: true, syncBadge: true });
    }
  );
}

async function resolveTargetTab({ explicitTabId = null, explicitTabUrl = null } = {}) {
  // Preserve the originating retailer tab when opened from the floating badge
  const targetId = typeof explicitTabId === 'number' ? explicitTabId : pinnedSourceTabId;
  if (typeof targetId === 'number') {
    let tabUrl = explicitTabUrl || pinnedSourceUrl || lastActiveTabUrl || null;
    try {
      const tab = await chrome.tabs.get(targetId);
      if (tab?.url) tabUrl = tab.url;
      return { id: tab?.id ?? targetId, url: tabUrl, fromBadge: true };
    } catch {
      return { id: targetId, url: tabUrl, fromBadge: true };
    }
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return null;
  return { id: tab.id, url: tab.url || null, fromBadge: false };
}

async function extractProductFromTab(tabId, { allowInject = true } = {}) {
  // 1. Try messaging an already-injected content script first (works in both popup & fallback window)
  const existingRes = await sendTabMessage(tabId, { type: 'GET_PAGE_PRODUCT' });
  if (existingRes?.ok) {
    return { ok: true, pageInfo: existingRes.pageInfo };
  }

  if (!allowInject) {
    return { ok: false, error: 'Page script is no longer active on this tab.' };
  }

  if (!chrome.scripting?.executeScript) {
    return {
      ok: false,
      needsReload: true,
      error: 'Extension permissions updated: open chrome://extensions, click Reload (↻) on VeriFood, then try again.'
    };
  }

  // 2. Inject on-demand content script bundle via activeTab + scripting
  await chrome.scripting.executeScript({
    target: { tabId },
    files: CONTENT_SCRIPT_FILES
  });

  const injectedRes = await sendTabMessage(tabId, { type: 'GET_PAGE_PRODUCT' });
  if (!injectedRes?.ok) {
    return { ok: false, error: 'Could not inspect this page.' };
  }
  return { ok: true, pageInfo: injectedRes.pageInfo };
}

async function scanActiveTab({ explicitTabId = null, explicitTabUrl = null } = {}) {
  if (isScanning) return;
  setScanningUi(true);
  clearValidation();
  activeView = { type: 'page' };

  updatePageBar({
    state: 'scanning',
    kicker: 'Analyzing current page',
    title: 'Scanning open tab...'
  });
  showLoadingState('Scanning current page for product details & ingredients...');

  try {
    const target = await resolveTargetTab({ explicitTabId, explicitTabUrl });
    const hasWebUrl = Boolean(target?.url && /^https?:\/\//i.test(target.url));
    if (!target?.id || (!target.fromBadge && !hasWebUrl)) {
      lastActiveTabId = null;
      lastActiveTabUrl = null;
      lastPageInfo = null;
      lastPageReport = null;
      currentStandardReport = null;
      setScanningUi(false);
      updatePageBar({
        state: 'inactive',
        kicker: 'No retailer page active',
        title: 'Open a product webpage or search below'
      });
      showMessageState(
        'No product webpage active',
        'Open a grocery or food retailer product page and click "Rescan current page", or look up any EAN/UPC barcode or product name above.'
      );
      return;
    }

    lastActiveTabId = target.id;
    lastActiveTabUrl = target.url || null;

    let hostLabel = 'Active tab';
    if (target.url) {
      try {
        hostLabel = new URL(target.url).hostname.replace(/^www\./, '');
      } catch {
        // Keep fallback label
      }
    }

    const extraction = await extractProductFromTab(target.id, {
      allowInject: !isFallbackWindowMode
    });

    if (extraction.needsReload) {
      setScanningUi(false);
      updatePageBar({
        state: 'warning',
        kicker: 'Extension reload required',
        title: hostLabel
      });
      showMessageState('Extension permissions updated', extraction.error, { isError: true });
      return;
    }

    if (!extraction.ok) {
      setScanningUi(false);
      updatePageBar({
        state: 'inactive',
        kicker: 'Page unavailable',
        title: hostLabel
      });
      showMessageState(
        'Could not inspect this page',
        'This page restricts browser inspection or does not expose product metadata. Use Barcode or Product Name search above instead.'
      );
      return;
    }

    const pageInfo = extraction.pageInfo;
    lastPageInfo = pageInfo;
    if (pageInfo?.url) lastActiveTabUrl = pageInfo.url;

    if (!pageInfo?.title && !pageInfo?.barcode && !pageInfo?.ingredients) {
      setScanningUi(false);
      updatePageBar({
        state: 'inactive',
        kicker: 'No product detected',
        title: hostLabel
      });
      showMessageState(
        'No food product detected on this page',
        'VeriFood did not find product title, barcode, or ingredient data here. Navigate to a product page or search manually above.'
      );
      return;
    }

    analyzePageInfo(pageInfo, true, false);
  } catch (err) {
    setScanningUi(false);
    updatePageBar({
      state: 'warning',
      kicker: 'Cannot inspect page',
      title: 'Restricted browser page'
    });
    showMessageState(
      'Cannot inspect this page',
      `Browser restricted access (${err.message}). Use Barcode or Product Name search above instead.`
    );
  }
}

// ============================================================================
// Manual Search Flows (Barcode -> Tier 2, Product Name -> Tier 3)
// ============================================================================

function setSearchBusy(busy) {
  isSearching = busy;
  searchSubmitBtn.disabled = busy;
  searchSubmitBtn.textContent = busy ? 'Searching...' : 'Search';
}

function runBarcodeSearch(rawBarcode) {
  const validation = validateSearchInput('barcode', rawBarcode);
  if (!validation.valid) {
    showValidation(validation.message, {
      switchToMode: validation.suggestedMode,
      switchLabel: validation.switchLabel,
      suggestedValue: validation.suggestedValue
    });
    return;
  }

  const cleaned = validation.normalizedValue;
  if (isSearching) return;
  clearValidation();
  setSearchBusy(true);
  activeView = { type: 'barcode', barcode: cleaned };

  if (searchMode !== 'barcode') setSearchMode('barcode');
  searchInput.value = cleaned;
  updateClearButton();

  updatePageBar({
    state: 'manual',
    kicker: 'Barcode lookup (Tier 2)',
    title: `Looking up ${cleaned}...`
  });
  showLoadingState(`Checking exact Open Food Facts record for barcode ${cleaned}...`);

  chrome.runtime.sendMessage(
    { type: 'SEARCH_BARCODE', barcode: cleaned, market: getSelectedMarket() },
    (res) => {
      setSearchBusy(false);
      if (chrome.runtime.lastError || !res?.ok) {
        updatePageBar({
          state: 'warning',
          kicker: 'Barcode not found',
          title: cleaned
        });
        showMessageState(
          'No exact barcode record found',
          res?.error || 'This barcode was not found in Open Food Facts. You can try Product Name search (Tier 3) to explore similar products.',
          { isError: true }
        );
        return;
      }
      showReport(res.report, { resetTier3: true, isPageReport: false, shouldCache: false, syncBadge: false });
    }
  );
}

function runProductNameSearch(query, { freshSearch = false } = {}) {
  const validation = validateSearchInput('name', query);
  if (!validation.valid) {
    showValidation(validation.message, {
      switchToMode: validation.suggestedMode,
      switchLabel: validation.switchLabel,
      suggestedValue: validation.suggestedValue
    });
    return;
  }

  const q = validation.normalizedValue;
  if (!q || isSearching) return;

  clearValidation();
  setSearchBusy(true);
  activeView = { type: 'name', query: q };

  updatePageBar({
    state: 'manual',
    kicker: 'Similar product discovery (Tier 3)',
    title: q
  });
  showLoadingState(`Searching Open Food Facts for similar products matching "${q}"...`);

  chrome.runtime.sendMessage(
    {
      type: 'RUN_TIER3_DISCOVERY',
      pageInfo: {
        title: q,
        manualTier3: true,
        barcodeOrigin: 'manual_tier3_entry'
      },
      market: getSelectedMarket(),
      freshSearch
    },
    (res) => {
      setSearchBusy(false);
      if (chrome.runtime.lastError || !res?.ok || !res.tier3Discovery) {
        updatePageBar({
          state: 'warning',
          kicker: 'Discovery unavailable',
          title: q
        });
        showMessageState(
          'Similar product discovery failed',
          res?.error || 'Could not query Open Food Facts right now. Please try again shortly.',
          { isError: true }
        );
        return;
      }

      statusMsg.classList.add('hidden');
      reportCard.classList.add('hidden');
      extendedDiscoveryEl.classList.add('hidden');

      lastManualTier3 = { query: q, discovery: res.tier3Discovery };
      const renderManual = () => {
        if (!lastManualTier3 || activeView.type !== 'name') return;
        renderManualTier3ResultsInto(
          searchResultsEl,
          {
            query: lastManualTier3.query,
            discovery: lastManualTier3.discovery,
            hasPageReport: Boolean(lastPageReport)
          },
          {
            onBackToPage: () => {
              clearTier3CooldownTimer();
              if (lastPageReport) {
                activeView = { type: 'page' };
                showReport(lastPageReport, { resetTier3: false, isPageReport: true, shouldCache: false, syncBadge: false });
              } else {
                scanActiveTab();
              }
            },
            onFreshSearch: () => runProductNameSearch(lastManualTier3.query, { freshSearch: true }),
            onLookupBarcode: (barcode) => runBarcodeSearch(barcode)
          }
        );
      };
      renderManual();
      syncTier3CooldownTimer(res.tier3Discovery, renderManual);
    }
  );
}

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (isSearching) return;

  const raw = searchInput.value;
  const validation = validateSearchInput(searchMode, raw);
  if (!validation.valid) {
    showValidation(validation.message, {
      switchToMode: validation.suggestedMode,
      switchLabel: validation.switchLabel,
      suggestedValue: validation.suggestedValue
    });
    searchInput.focus();
    return;
  }

  if (searchMode === 'barcode') {
    runBarcodeSearch(validation.normalizedValue);
  } else {
    runProductNameSearch(validation.normalizedValue);
  }
});

// ============================================================================
// Header Controls & Rescan Wiring
// ============================================================================

badgeToggle.addEventListener('change', () => {
  saveSettings({ showBadge: badgeToggle.checked });
  if (!lastActiveTabId) return;

  if (!badgeToggle.checked) {
    chrome.tabs.sendMessage(lastActiveTabId, { type: 'HIDE_BADGE' }, () => {
      void chrome.runtime.lastError;
    });
  } else if (lastPageReport) {
    syncFloatingBadge(lastPageReport);
  }
});

rescanBtn.addEventListener('click', () => {
  scanActiveTab();
});

// ============================================================================
// Initialization (Settings First -> Reuse Cached Tab State on Badge Launch)
// ============================================================================

async function initialize() {
  const [settings] = await Promise.all([loadSettings(), loadSessionMarketOverrides()]);
  badgeToggle.checked = settings.showBadge;
  userThemePreference = settings.theme;
  updateMarketUi(null);

  // Keep synchronous anti-FOUC localStorage mirror in sync with chrome.storage.local
  try {
    if (settings.theme === 'light' || settings.theme === 'dark') {
      localStorage.setItem('verifood_theme', settings.theme);
    } else {
      localStorage.removeItem('verifood_theme');
    }
  } catch {
    // Ignore storage access errors
  }

  applyTheme(getResolvedTheme(), { syncBadge: false });

  // Enable smooth theme transitions only after initial paint completes
  requestAnimationFrame(() => {
    document.documentElement.classList.add('theme-ready');
  });

  // Check whether this UI was launched from a floating badge click
  const pendingRes = await sendRuntimeMessage({ type: 'CONSUME_PENDING_LAUNCH' });
  const pendingLaunch = pendingRes?.ok ? pendingRes.launch : null;

  if (pinnedSourceTabId === null && typeof pendingLaunch?.tabId === 'number') {
    pinnedSourceTabId = pendingLaunch.tabId;
    pinnedSourceUrl = pendingLaunch.pageUrl || null;
  }

  const launchedFromBadge = pinnedSourceTabId !== null;
  if (launchedFromBadge) {
    const cachedRes = await sendRuntimeMessage({
      type: 'GET_TAB_ANALYSIS',
      tabId: pinnedSourceTabId
    });
    const cached = cachedRes?.ok ? cachedRes.cached : null;
    const activeOverride = productMarketOverrides.get(`page:${pinnedSourceUrl || cached?.url || ''}`) || 'AUTO';
    const sameMarket = cached && cached.market === activeOverride;
    const sameUrl = !pinnedSourceUrl || !cached?.url || cached.url === pinnedSourceUrl;

    if (cached?.report && sameMarket && sameUrl) {
      lastActiveTabId = pinnedSourceTabId;
      lastActiveTabUrl = cached.url || pinnedSourceUrl;
      lastPageInfo = cached.pageInfo || null;
      showReport(cached.report, {
        resetTier3: true,
        isPageReport: true,
        shouldCache: false,
        syncBadge: false
      });
      return;
    }

    scanActiveTab({ explicitTabId: pinnedSourceTabId, explicitTabUrl: pinnedSourceUrl });
    return;
  }

  scanActiveTab();
}

initialize();
