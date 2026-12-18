/**
 * VeriFood v2 — On-Demand Content Script Bridge
 *
 * Injected via activeTab + scripting alongside:
 *   1. src/features/discovery/extractors/ingredient-validator.js
 *   2. src/features/discovery/extractors/page-extractor.js
 *   3. src/features/badge/ui/floating-badge.js
 */
(() => {
  if (window.__VERIFOOD_V2_LOADED__) return;
  window.__VERIFOOD_V2_LOADED__ = true;

  function requestOpenVeriFoodUi() {
    try {
      chrome.runtime.sendMessage(
        {
          type: 'OPEN_VERIFOOD_UI',
          pageUrl: window.location.href
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch {
      // Ignore invalidated extension context after reload
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message?.type) return false;

    if (message.type === 'GET_PAGE_PRODUCT') {
      const extractor = globalThis.VeriFoodExtractor;
      if (!extractor?.extractProductFromDocument) {
        sendResponse({ ok: false, error: 'Extractor not initialized.' });
        return false;
      }
      const run = typeof extractor.extractProductFromDocumentAsync === 'function'
        ? extractor.extractProductFromDocumentAsync(document, window.location.href)
        : Promise.resolve(extractor.extractProductFromDocument(document, window.location.href));

      run
        .then((pageInfo) => sendResponse({ ok: true, pageInfo }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === 'SHOW_BADGE') {
      globalThis.VeriFoodBadge?.renderFloatingBadge(message.report, {
        theme: message.theme,
        onOpen: requestOpenVeriFoodUi
      });
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'UPDATE_BADGE_THEME') {
      globalThis.VeriFoodBadge?.updateFloatingBadgeTheme?.(message.theme);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'HIDE_BADGE') {
      globalThis.VeriFoodBadge?.removeFloatingBadge();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
