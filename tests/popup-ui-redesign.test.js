import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { analyzeProvenance } from '../src/features/provenance/services/provenance-engine.js';
import { createOffClient } from '../src/infrastructure/openfoodfacts/off-client.js';
import { createDiscoveryOrchestrator } from '../src/features/discovery/services/discovery-orchestrator.js';
import { renderReportInto } from '../src/shared/components/report-view.js';
import { renderManualTier3ResultsInto } from '../src/shared/components/extended-discovery.js';
import { loadSettings, saveSettings } from '../src/app/state/settings.js';
import { createUiLauncher } from '../src/app/background/ui-launcher.js';

const v3Nested = JSON.parse(fs.readFileSync(new URL('./fixtures/off/v3-product-nested.json', import.meta.url), 'utf8'));
const legacySearch = JSON.parse(fs.readFileSync(new URL('./fixtures/off/legacy-search-keyword.json', import.meta.url), 'utf8'));
const manifestJson = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const popupHtml = fs.readFileSync(new URL('../src/app/popup/popup.html', import.meta.url), 'utf8');
const popupCss = fs.readFileSync(new URL('../src/app/popup/popup.css', import.meta.url), 'utf8');
const themeInitJs = fs.readFileSync(new URL('../src/app/popup/theme-init.js', import.meta.url), 'utf8');
const floatingBadgeJs = fs.readFileSync(new URL('../src/features/badge/ui/floating-badge.js', import.meta.url), 'utf8');

function makeRichDomShim() {
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.id = '';
      this.className = '';
      this.textContent = '';
      this.style = {};
      this.disabled = false;
      this.type = '';
      this.href = '';
      this.target = '';
      this.rel = '';
      this.title = '';
      this.attrs = {};
      this.childNodes = [];
      this._classes = new Set();
      this._listeners = {};
      this._shadow = null;
      this.classList = {
        add: (...c) => c.forEach((x) => this._classes.add(x)),
        remove: (...c) => c.forEach((x) => this._classes.delete(x)),
        contains: (x) => this._classes.has(x)
      };
    }
    set innerHTML(val) {
      if (val === '') this.childNodes = [];
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return this.attrs[k] ?? null;
    }
    appendChild(ch) {
      this.childNodes.push(ch);
      return ch;
    }
    append(...chs) {
      for (const ch of chs) this.childNodes.push(ch);
    }
    addEventListener(ev, fn) {
      this._listeners[ev] = fn;
    }
    attachShadow() {
      this._shadow = new El('shadow-root');
      return this._shadow;
    }
    remove() {
      this._removed = true;
    }
    get allText() {
      const own = [this.textContent, ...this.childNodes.map((c) => c.allText || '')];
      if (this._shadow) own.push(this._shadow.allText);
      return own.filter(Boolean).join(' ');
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const ch of this.childNodes) {
        if (typeof ch.findAll === 'function') ch.findAll(pred, out);
      }
      if (this._shadow) this._shadow.findAll(pred, out);
      return out;
    }
  }

  const body = new El('body');
  return {
    body,
    createElement: (tag) => new El(tag),
    createElementNS: (_ns, tag) => new El(tag),
    getElementById: (id) => body.findAll((el) => el.id === id && !el._removed)[0] || null,
    makeRoot: () => new El('section')
  };
}

function makeMemoryStore() {
  const map = new Map();
  return {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, structuredClone(v)); }
  };
}

describe('VeriFood v2 UI/UX Redesign, Soft Dark Mode, Optional Comparison & Interactive Badge', () => {
  it('persists theme and showBadge in chrome.storage.local with sensible defaults (no global market override)', async () => {
    const store = {};
    const prevChrome = globalThis.chrome;
    globalThis.chrome = {
      storage: {
        local: {
          async get(keys) {
            const out = {};
            for (const k of keys) {
              if (k in store) out[k] = store[k];
            }
            return out;
          },
          async set(partial) {
            Object.assign(store, partial);
          }
        }
      }
    };

    try {
      const initial = await loadSettings();
      assert.equal(initial.theme, null);
      assert.equal(initial.showBadge, true);
      assert.equal(initial.preferredMarket, undefined);

      await saveSettings({ theme: 'dark', showBadge: false });
      const updated = await loadSettings();
      assert.equal(updated.theme, 'dark');
      assert.equal(updated.showBadge, false);

      await saveSettings({ theme: 'light', showBadge: true });
      const restored = await loadSettings();
      assert.equal(restored.theme, 'light');
      assert.equal(restored.showBadge, true);
    } finally {
      globalThis.chrome = prevChrome;
    }
  });

  it('theme-init.js resolves saved preference or OS dark/light mode synchronously before paint', () => {
    const runInit = ({ saved = null, osDark = false }) => {
      const docEl = { dataset: {}, style: {} };
      const ctx = {
        document: { documentElement: docEl },
        localStorage: { getItem: (k) => (k === 'verifood_theme' ? saved : null) },
        window: { matchMedia: () => ({ matches: osDark }) }
      };
      vm.runInNewContext(themeInitJs, ctx);
      return docEl.dataset.theme;
    };

    assert.equal(runInit({ saved: 'dark', osDark: false }), 'dark');
    assert.equal(runInit({ saved: 'light', osDark: true }), 'light');
    assert.equal(runInit({ saved: null, osDark: true }), 'dark');
    assert.equal(runInit({ saved: null, osDark: false }), 'light');
  });

  it('uses the energetic dark-mode visual hierarchy palette with no pure black or neon green accents', () => {
    const lowerCss = popupCss.toLowerCase();
    const lowerBadge = floatingBadgeJs.toLowerCase();

    // Energetic health-tech dark palette present
    assert.ok(lowerCss.includes('#101b16'));
    assert.ok(lowerCss.includes('#1b3024'));
    assert.ok(lowerCss.includes('#243d2d'));
    assert.ok(lowerCss.includes('#2b4935'));
    assert.ok(lowerCss.includes('#13271d'));
    assert.ok(lowerCss.includes('#20b968'));
    assert.ok(lowerCss.includes('#32d583'));
    assert.ok(lowerCss.includes('#80e0ac'));
    assert.ok(lowerCss.includes('#225e3c'));
    assert.ok(lowerCss.includes('#f2f7f2'));
    assert.ok(lowerCss.includes('#b9c9bd'));
    assert.ok(lowerCss.includes('#91a698'));
    assert.ok(lowerCss.includes('#3c5946'));
    assert.ok(lowerCss.includes('#e6b75e'));
    assert.ok(lowerCss.includes('#e77c7c'));

    // Old pure black & neon green eliminated from CSS & floating badge
    assert.equal(lowerCss.includes('#060d09'), false);
    assert.equal(lowerCss.includes('#0b1610'), false);
    assert.equal(lowerCss.includes('#2ce574'), false);
    assert.equal(lowerCss.includes('#22c55e'), false);
    assert.equal(lowerCss.includes('radial-gradient'), false);

    assert.equal(lowerBadge.includes('#0b1610'), false);
    assert.equal(lowerBadge.includes('#2ce574'), false);
    assert.ok(lowerBadge.includes('#1b3024'));
    assert.ok(lowerBadge.includes('#20b968'));
  });

  it('popup.html enforces MV3 CSP, Regulatory Market UI, relocated rescan, segmented search, and 3-tier guide', () => {
    assert.equal(/<script(?![^>]*\bsrc=)/i.test(popupHtml), false);
    assert.ok(popupHtml.includes('<script src="theme-init.js"></script>'));
    assert.ok(popupHtml.includes('id="badgeToggle"'));
    assert.ok(popupHtml.includes('id="themeToggle"'));
    assert.ok(popupHtml.includes('id="marketCard"'));
    assert.ok(popupHtml.includes('Regulatory Market'));
    assert.ok(popupHtml.includes('Determines which food regulations are used to evaluate this product.'));
    assert.ok(popupHtml.includes('European Union (EU)'));
    assert.ok(popupHtml.includes('United Kingdom (UK)'));
    assert.ok(popupHtml.includes('United States (US)'));
    assert.ok(popupHtml.includes('Automatic detection'));
    assert.equal(popupHtml.includes('id="settingsPanel"'), false);

    // Rescan in upper bar before footer
    const rescanIdx = popupHtml.indexOf('id="rescanBtn"');
    const footerIdx = popupHtml.indexOf('<footer');
    const pageBarIdx = popupHtml.indexOf('id="activePageBar"');
    assert.ok(pageBarIdx > 0 && rescanIdx > pageBarIdx && rescanIdx < footerIdx);

    // Manifest permissions unchanged (no unnecessary windows/tabs permissions added)
    assert.deepEqual(manifestJson.permissions, [
      'activeTab',
      'scripting',
      'storage',
      'declarativeNetRequestWithHostAccess'
    ]);
  });

  it('renders Ingredient Source Comparison as a collapsed expandable <details> card with chevron', () => {
    const dom = makeRichDomShim();
    const prevDoc = globalThis.document;
    globalThis.document = dom;

    try {
      const report = analyzeProvenance(
        {
          title: 'Oatly Oat Drink Barista Edition 1L',
          brand: 'Oatly',
          barcode: '7394376616501',
          url: 'https://shop.de/oatly',
          ingredients: 'Water, oats 10%, rapeseed oil, dipotassium phosphate, calcium carbonate, salt, mystery botanical extract.'
        },
        v3Nested.product,
        { market: 'EU', staleOffline: true }
      );

      const root = dom.makeRoot();
      renderReportInto(root, report);
      const text = root.allText;
      assert.ok(text.includes('Ingredient Source Comparison'));
      assert.ok(text.includes('Compares the ingredients declared on the retailer page with those stored in Open Food Facts.'));
      assert.ok(text.includes('Offline Cached Data'));
      assert.ok(text.includes('Important Findings'));

      const compareDetails = root.findAll((el) => el.tagName === 'DETAILS' && el.className.includes('vf-compare-details'))[0];
      assert.ok(compareDetails);
      assert.equal(Boolean(compareDetails.attrs.open), false);
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('renders Tier 3 fallback and manual Product Name discovery as Unverified Estimate without A–E grade', async () => {
    const dom = makeRichDomShim();
    const prevDoc = globalThis.document;
    globalThis.document = dom;

    try {
      const offClient = createOffClient({
        localStore: makeMemoryStore(),
        sessionStore: makeMemoryStore(),
        fetchImpl: async () => ({ ok: true, status: 200, async json() { return legacySearch; } })
      });
      const orchestrator = createDiscoveryOrchestrator({ offClient });

      const fallback = await orchestrator.runStandardAnalysis(
        { title: 'Oatly Oat Drink Barista Edition 1L', brand: 'Oatly', barcode: null, ingredients: '' },
        { allowTier3: true, market: 'EU' }
      );
      const reportRoot = dom.makeRoot();
      renderReportInto(reportRoot, fallback.report);
      const reportText = reportRoot.allText;

      assert.ok(reportText.includes('Unverified Estimate · Similar Product'));
      assert.ok(reportText.includes('Similar Product Estimate (Unverified)'));
      assert.ok(reportText.includes('Unverified · No A–E grade'));
      assert.equal(fallback.report.grade, null);
      assert.equal(fallback.report.summaryBadge, 'Est.');

      const discovery = await orchestrator.runExtendedTier3Discovery(
        { title: 'Oatly Oat Drink Barista Edition 1L' },
        { market: 'EU' }
      );
      const searchRoot = dom.makeRoot();
      renderManualTier3ResultsInto(searchRoot, {
        query: 'Oatly Oat Drink Barista Edition 1L',
        discovery,
        hasPageReport: true
      });
      const searchText = searchRoot.allText;

      assert.ok(searchText.includes('Similar Product Discovery · Tier 3'));
      assert.ok(searchText.includes('Unverified Estimates'));
      assert.ok(searchText.includes('Possible Candidate'));
      assert.ok(searchText.includes('84/100 similarity'));
      assert.ok(searchText.includes('Rejected Candidates (1 — ingredients withheld)'));
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('handles long ingredient lists with collapsible toggle and shows unavailable comparison when enabled', () => {
    const dom = makeRichDomShim();
    const prevDoc = globalThis.document;
    globalThis.document = dom;

    try {
      const longList = [
        'Water', 'Oats', 'Rapeseed oil', 'Salt', 'Sugar', 'Cocoa powder', 'Hazelnuts',
        'Wheat flour', 'Rice flour', 'Corn starch', 'Vanilla extract', 'Sea salt',
        'Sunflower oil', 'Citric acid', 'Natural flavoring'
      ].join(', ');

      const report = analyzeProvenance(
        { title: 'Complex Snack Bar', brand: 'TestBrand', ingredients: longList },
        null,
        { market: 'EU' }
      );
      const root = dom.makeRoot();
      renderReportInto(root, report, { showComparison: true });

      assert.ok(root.allText.includes('Ingredient Source Comparison'));
      assert.ok(root.allText.includes('Comparison data unavailable'));

      const toggleBtn = root.findAll((el) => el.className === 'vf-show-more-btn')[0];
      assert.ok(toggleBtn);
      assert.ok(toggleBtn.textContent.includes('Show all 15 ingredients'));

      toggleBtn._listeners.click();
      assert.equal(toggleBtn.textContent, 'Show fewer ingredients');
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('renders interactive Shadow DOM floating badge with soft dark mode, click-to-open, and isolated dismiss', () => {
    const dom = makeRichDomShim();
    const sandbox = {
      document: dom,
      window: { matchMedia: () => ({ matches: false }) },
      globalThis: {}
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(floatingBadgeJs, sandbox);

    const report = analyzeProvenance(
      {
        title: 'Oatly Oat Drink Barista Edition 1L',
        barcode: '7394376616501',
        ingredients: 'Water, oats 10%, rapeseed oil, salt.'
      },
      null,
      { market: 'EU' }
    );

    let openCalls = 0;
    sandbox.VeriFoodBadge.renderFloatingBadge(report, {
      theme: 'light',
      onOpen: () => { openCalls++; }
    });

    let host = dom.getElementById('verifood-badge-host');
    assert.ok(host);
    let shell = host._shadow.findAll((el) => el.className === 'vf-badge-shell')[0];
    assert.equal(shell.getAttribute('data-theme'), 'light');

    // Main button opens VeriFood and stops event propagation
    const mainBtn = host._shadow.findAll((el) => el.className === 'vf-badge-main')[0];
    assert.equal(mainBtn.getAttribute('aria-label'), 'Open VeriFood');
    let prevented = false;
    let stopped = false;
    mainBtn._listeners.click({
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; }
    });
    assert.equal(openCalls, 1);
    assert.equal(prevented, true);
    assert.equal(stopped, true);

    // Live switch to soft dark theme preserves onOpen callback
    sandbox.VeriFoodBadge.updateFloatingBadgeTheme('dark');
    host = dom.getElementById('verifood-badge-host');
    shell = host._shadow.findAll((el) => el.className === 'vf-badge-shell')[0];
    assert.equal(shell.getAttribute('data-theme'), 'dark');
    assert.ok(shell.style.cssText.includes('#1b3024'));

    const darkMainBtn = host._shadow.findAll((el) => el.className === 'vf-badge-main')[0];
    darkMainBtn._listeners.click({ preventDefault() {}, stopPropagation() {} });
    assert.equal(openCalls, 2);

    // Dismiss button closes badge WITHOUT triggering onOpen and stops propagation
    const closeBtn = host._shadow.findAll((el) => el.className === 'vf-badge-close')[0];
    let closeStopped = false;
    closeBtn._listeners.click({
      preventDefault() {},
      stopPropagation: () => { closeStopped = true; }
    });
    assert.equal(closeStopped, true);
    assert.equal(openCalls, 2);
    assert.equal(dom.getElementById('verifood-badge-host'), null);
  });

  it('ui-launcher opens native popup when permitted, falls back to popup window when blocked, and caches tab analysis', async () => {
    const sessionMap = new Map();
    const createdWindows = [];
    const focusedWindows = [];
    const removedWindows = [];
    let openPopupShouldFail = false;

    const fakeChrome = {
      storage: {
        session: {
          async get(k) { return { [k]: sessionMap.get(k) }; },
          async set(obj) { Object.entries(obj).forEach(([k, v]) => sessionMap.set(k, structuredClone(v))); },
          async remove(k) { sessionMap.delete(k); }
        }
      },
      runtime: {
        getURL: (p) => `chrome-extension://verifood-test/${p}`
      },
      action: {
        async openPopup(opts) {
          if (openPopupShouldFail) throw new Error('This function must be called in response to a user gesture.');
          return opts;
        }
      },
      windows: {
        async create(opts) {
          const win = { id: 900 + createdWindows.length, ...opts };
          createdWindows.push(win);
          return win;
        },
        async get(id) {
          const found = createdWindows.find((w) => w.id === id && !removedWindows.includes(id));
          if (!found) throw new Error('Window not found');
          return found;
        },
        async update(id, opts) {
          focusedWindows.push({ id, ...opts });
          return { id };
        },
        async remove(id) {
          removedWindows.push(id);
        }
      }
    };

    const launcher = createUiLauncher(fakeChrome);

    // 1. Cache & retrieve per-tab analysis snapshot
    await launcher.cacheTabAnalysis(42, {
      url: 'https://shop.de/oatly',
      market: 'EU',
      pageInfo: { title: 'Oatly Barista' },
      report: { summaryBadge: 'A', product: { title: 'Oatly Barista' } }
    });
    const cached = await launcher.getTabAnalysis(42);
    assert.equal(cached.tabId, 42);
    assert.equal(cached.report.summaryBadge, 'A');

    // 2. Native popup succeeds when permitted
    const nativeRes = await launcher.openVeriFoodForTab({
      tabId: 42,
      windowId: 7,
      pageUrl: 'https://shop.de/oatly'
    });
    assert.equal(nativeRes.ok, true);
    assert.equal(nativeRes.mode, 'native_popup');
    const pending = await launcher.consumePendingLaunch();
    assert.equal(pending.tabId, 42);
    assert.equal(pending.pageUrl, 'https://shop.de/oatly');
    // Consumed once -> second read is null
    assert.equal(await launcher.consumePendingLaunch(), null);

    // 3. Fallback popup window opens cleanly when native openPopup rejects
    openPopupShouldFail = true;
    const fb1 = await launcher.openVeriFoodForTab({
      tabId: 42,
      windowId: 7,
      pageUrl: 'https://shop.de/oatly'
    });
    assert.equal(fb1.ok, true);
    assert.equal(fb1.mode, 'fallback_window');
    assert.equal(createdWindows.length, 1);
    assert.ok(createdWindows[0].url.includes('sourceTabId=42'));
    assert.ok(createdWindows[0].url.includes('windowMode=1'));

    // 4. Clicking badge again on the same tab focuses existing fallback window (no duplicate window)
    const fb2 = await launcher.openVeriFoodForTab({
      tabId: 42,
      windowId: 7,
      pageUrl: 'https://shop.de/oatly'
    });
    assert.equal(fb2.reused, true);
    assert.equal(createdWindows.length, 1);
    assert.equal(focusedWindows.length, 1);

    // 5. Clicking badge on a different tab replaces old fallback window cleanly
    const fb3 = await launcher.openVeriFoodForTab({
      tabId: 99,
      windowId: 7,
      pageUrl: 'https://shop.de/nutella'
    });
    assert.equal(fb3.reused, false);
    assert.equal(removedWindows.length, 1);
    assert.equal(createdWindows.length, 2);
    assert.ok(createdWindows[1].url.includes('sourceTabId=99'));
  });
});
