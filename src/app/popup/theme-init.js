/**
 * Synchronous pre-paint theme initializer (MV3 CSP compliant external script).
 * Prevents flashes of the wrong theme before popup.css renders.
 * Mirrored from chrome.storage.local via localStorage; falls back to OS preference.
 */
(() => {
  try {
    const saved = localStorage.getItem('verifood_theme');
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const resolved = saved === 'dark' || saved === 'light' ? saved : prefersDark ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
  } catch {
    document.documentElement.dataset.theme = 'light';
  }
})();
