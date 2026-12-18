/**
 * VeriFood v2 — MV3 UI Launcher & Per-Tab Analysis State Cache
 *
 * Handles opening the full VeriFood interface when the user clicks the floating badge:
 *  1. Attempts Chrome's native `chrome.action.openPopup({ windowId })` when supported & permitted.
 *  2. Falls back cleanly to a dedicated extension popup window (`chrome.windows.create`)
 *     reusing the exact same `src/app/popup/popup.html` and preserving `sourceTabId`.
 *  3. Caches per-tab analysis snapshots in memory + `chrome.storage.session` so opening
 *     VeriFood from the badge reuses valid results without unnecessary re-extraction.
 *
 * Requires zero additional manifest permissions beyond existing `storage` + `activeTab`.
 */

const TAB_STATE_PREFIX = 'vf_tab_state_';
const PENDING_LAUNCH_KEY = 'vf_pending_launch';
const FALLBACK_WINDOW_KEY = 'vf_fallback_window';
const PENDING_LAUNCH_TTL_MS = 15_000;
const MAX_MEM_TABS = 30;

export function createUiLauncher(chromeApi = globalThis.chrome) {
  const memTabCache = new Map();
  let memPendingLaunch = null;
  let memFallbackWindow = null; // { windowId, tabId }

  const sessionStorage = chromeApi?.storage?.session || null;

  async function sessionGet(key) {
    if (!sessionStorage?.get) return undefined;
    try {
      const res = await sessionStorage.get(key);
      return res?.[key];
    } catch {
      return undefined;
    }
  }

  async function sessionSet(key, val) {
    if (!sessionStorage?.set) return;
    try {
      await sessionStorage.set({ [key]: val });
    } catch {
      // Ignore quota or unavailable session storage
    }
  }

  async function sessionRemove(key) {
    if (!sessionStorage?.remove) return;
    try {
      await sessionStorage.remove(key);
    } catch {
      // Ignore
    }
  }

  async function cacheTabAnalysis(tabId, snapshot) {
    if (typeof tabId !== 'number' || !snapshot?.report) return;
    const entry = {
      tabId,
      url: snapshot.url || null,
      market: snapshot.market || 'AUTO',
      pageInfo: snapshot.pageInfo || null,
      report: snapshot.report,
      updatedAt: Date.now()
    };

    if (memTabCache.size >= MAX_MEM_TABS) {
      const oldestKey = memTabCache.keys().next().value;
      if (oldestKey !== undefined) memTabCache.delete(oldestKey);
    }
    memTabCache.set(tabId, entry);
    await sessionSet(`${TAB_STATE_PREFIX}${tabId}`, entry);
  }

  async function getTabAnalysis(tabId) {
    if (typeof tabId !== 'number') return null;
    if (memTabCache.has(tabId)) return memTabCache.get(tabId);
    const stored = await sessionGet(`${TAB_STATE_PREFIX}${tabId}`);
    if (stored && stored.report) {
      memTabCache.set(tabId, stored);
      return stored;
    }
    return null;
  }

  async function setPendingLaunch(launch) {
    memPendingLaunch = launch;
    await sessionSet(PENDING_LAUNCH_KEY, launch);
  }

  async function consumePendingLaunch() {
    const entry = memPendingLaunch || (await sessionGet(PENDING_LAUNCH_KEY));
    memPendingLaunch = null;
    await sessionRemove(PENDING_LAUNCH_KEY);
    if (!entry || typeof entry.tabId !== 'number') return null;
    if (Date.now() - (entry.timestamp || 0) > PENDING_LAUNCH_TTL_MS) return null;
    return entry;
  }

  async function getFallbackWindowState() {
    if (memFallbackWindow) return memFallbackWindow;
    const stored = await sessionGet(FALLBACK_WINDOW_KEY);
    if (stored && typeof stored.windowId === 'number') {
      memFallbackWindow = stored;
      return stored;
    }
    return null;
  }

  async function setFallbackWindowState(state) {
    memFallbackWindow = state;
    if (state) await sessionSet(FALLBACK_WINDOW_KEY, state);
    else await sessionRemove(FALLBACK_WINDOW_KEY);
  }

  function buildPopupWindowUrl(tabId, pageUrl) {
    const params = new URLSearchParams({
      sourceTabId: String(tabId),
      windowMode: '1'
    });
    if (pageUrl) params.set('sourceUrl', pageUrl);
    const relPath = `src/app/popup/popup.html?${params.toString()}`;
    return chromeApi?.runtime?.getURL ? chromeApi.runtime.getURL(relPath) : relPath;
  }

  async function openVeriFoodForTab({ tabId, windowId = null, pageUrl = null } = {}) {
    if (typeof tabId !== 'number') {
      return { ok: false, error: 'Missing source tab identifier.' };
    }

    await setPendingLaunch({
      tabId,
      windowId,
      pageUrl: pageUrl || null,
      timestamp: Date.now()
    });

    // 1. Attempt Chrome's native extension action popup when available & permitted
    if (typeof chromeApi?.action?.openPopup === 'function') {
      try {
        if (typeof windowId === 'number') {
          await chromeApi.action.openPopup({ windowId });
        } else {
          await chromeApi.action.openPopup();
        }
        return { ok: true, mode: 'native_popup', tabId };
      } catch {
        // Expected in MV3 when invoked from a content-script message without
        // extension-context user gesture or on unsupported Chrome versions.
        // Fall through to dedicated popup window.
      }
    }

    // 2. Clean fallback: open the exact same popup UI in a dedicated extension popup window
    if (typeof chromeApi?.windows?.create !== 'function') {
      return { ok: false, error: 'Chrome windows API unavailable.' };
    }

    const popupUrl = buildPopupWindowUrl(tabId, pageUrl);

    try {
      const existing = await getFallbackWindowState();
      if (existing && typeof chromeApi.windows.get === 'function') {
        try {
          const win = await chromeApi.windows.get(existing.windowId);
          if (win && win.id) {
            if (existing.tabId === tabId) {
              await chromeApi.windows.update(win.id, { focused: true });
              return { ok: true, mode: 'fallback_window', reused: true, windowId: win.id, tabId };
            }
            // Different retailer tab clicked: replace old fallback window cleanly
            if (typeof chromeApi.windows.remove === 'function') {
              await chromeApi.windows.remove(win.id).catch(() => {});
            }
          }
        } catch {
          // Existing window was already closed by the user
          await setFallbackWindowState(null);
        }
      }

      const created = await chromeApi.windows.create({
        url: popupUrl,
        type: 'popup',
        width: 456,
        height: 640,
        focused: true
      });

      if (created?.id) {
        await setFallbackWindowState({ windowId: created.id, tabId });
      }
      return {
        ok: true,
        mode: 'fallback_window',
        reused: false,
        windowId: created?.id ?? null,
        tabId
      };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to open VeriFood window.' };
    }
  }

  return {
    cacheTabAnalysis,
    getTabAnalysis,
    consumePendingLaunch,
    openVeriFoodForTab
  };
}
