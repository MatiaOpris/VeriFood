/**
 * Application state/settings persistence for VeriFood popup.
 * Uses chrome.storage.local for global UI preferences (theme, floating badge).
 * Regulatory market overrides are scoped per-product (not stored globally).
 */

export async function loadSettings() {
  const res = await chrome.storage.local.get(['showBadge', 'theme']);
  const theme = res.theme === 'light' || res.theme === 'dark' ? res.theme : null;
  return {
    showBadge: res.showBadge !== undefined ? Boolean(res.showBadge) : true,
    theme
  };
}

export async function saveSettings(partial) {
  await chrome.storage.local.set(partial);
}
