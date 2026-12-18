/**
 * VeriFood v2 — Interactive Shadow DOM Floating Badge Renderer
 *
 * Features:
 *  - Clickable + keyboard-accessible ("Open VeriFood") trigger to open full VeriFood UI
 *  - Isolated dismiss button that closes the badge without opening VeriFood
 *  - Soft, calm dark mode palette matching popup.css + clean light mode palette
 *  - Event isolation so badge clicks never propagate into the retailer page
 */
(() => {
  const BADGE_COLORS_LIGHT = {
    A: '#15803d',
    B: '#4d7c0f',
    C: '#ca8a04',
    D: '#ea580c',
    E: '#dc2626',
    'Est.': '#d97706',
    'Limited Data': '#64748b'
  };

  const BADGE_COLORS_DARK = {
    A: '#20b968',
    B: '#7bc968',
    C: '#e6b75e',
    D: '#e49464',
    E: '#e77c7c',
    'Est.': '#e6b75e',
    'Limited Data': '#91a698'
  };

  let lastRenderedReport = null;
  let lastRenderOptions = {};

  function resolveTheme(explicitTheme) {
    if (explicitTheme === 'dark' || explicitTheme === 'light') return explicitTheme;
    try {
      if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch {
      // Fallback to light
    }
    return 'light';
  }

  function buildShadowStyles(isDark, accentColor, gradeTextColor) {
    const bg = isDark ? '#1b3024' : '#ffffff';
    const bgHover = isDark ? '#243d2d' : '#f4f8f5';
    const textPrimary = isDark ? '#f2f7f2' : '#0b1f14';
    const textSecondary = isDark ? '#b9c9bd' : '#698073';
    const brandColor = isDark ? '#80e0ac' : '#15803d';
    const border = isDark ? '#3c5946' : 'rgba(15, 68, 38, 0.16)';
    const borderHover = isDark ? '#20b968' : 'rgba(21, 128, 61, 0.34)';
    const shadow = isDark
      ? '0 6px 18px rgba(6, 13, 10, 0.42)'
      : '0 6px 20px rgba(11, 31, 20, 0.14)';
    const shadowHover = isDark
      ? '0 8px 22px rgba(6, 13, 10, 0.52)'
      : '0 8px 24px rgba(11, 31, 20, 0.18)';
    const focusRing = isDark
      ? '0 0 0 2.5px rgba(50, 213, 131, 0.48)'
      : '0 0 0 2.5px rgba(22, 163, 74, 0.35)';
    const closeHoverBg = isDark ? 'rgba(185, 201, 189, 0.16)' : 'rgba(11, 31, 20, 0.06)';

    return `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      .vf-badge-shell {
        display: flex;
        align-items: center;
        background: ${bg};
        color: ${textPrimary};
        border: 1px solid ${border};
        border-radius: 12px;
        box-shadow: ${shadow};
        font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
        font-size: 12px;
        line-height: 1.25;
        max-width: 360px;
        overflow: hidden;
        transition: background-color 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease, transform 0.15s ease;
      }
      .vf-badge-shell:hover {
        background: ${bgHover};
        border-color: ${borderHover};
        box-shadow: ${shadowHover};
        transform: translateY(-1px);
      }
      .vf-badge-shell:active {
        transform: translateY(0) scale(0.99);
      }
      .vf-badge-main {
        display: flex;
        align-items: center;
        gap: 9px;
        flex: 1;
        min-width: 0;
        padding: 7px 6px 7px 8px;
        background: transparent;
        border: none;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
      }
      .vf-badge-main:focus-visible,
      .vf-badge-close:focus-visible {
        outline: none;
        box-shadow: inset ${focusRing};
      }
      .vf-badge-grade {
        background: ${accentColor};
        color: ${gradeTextColor};
        font-weight: 800;
        min-width: 26px;
        height: 24px;
        padding: 0 6px;
        border-radius: 7px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        font-size: 11px;
        letter-spacing: -0.01em;
      }
      .vf-badge-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
        flex: 1;
      }
      .vf-badge-brand {
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: ${brandColor};
      }
      .vf-badge-summary {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-weight: 600;
        color: ${textPrimary};
      }
      .vf-badge-chevron {
        color: ${textSecondary};
        font-size: 13px;
        line-height: 1;
        padding-left: 2px;
        flex-shrink: 0;
        transition: transform 0.16s ease, color 0.16s ease;
      }
      .vf-badge-main:hover .vf-badge-chevron {
        color: ${brandColor};
        transform: translateX(2px);
      }
      .vf-badge-close {
        background: transparent;
        border: none;
        border-left: 1px solid ${border};
        color: ${textSecondary};
        cursor: pointer;
        font-size: 16px;
        width: 28px;
        align-self: stretch;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        line-height: 1;
        flex-shrink: 0;
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      .vf-badge-close:hover {
        background: ${closeHoverBg};
        color: ${textPrimary};
      }
    `;
  }

  function renderFloatingBadge(report, options = {}) {
    removeFloatingBadge();
    if (!report) return;
    lastRenderedReport = report;
    lastRenderOptions = { ...options };

    const theme = resolveTheme(options.theme);
    const isDark = theme === 'dark';

    const host = document.createElement('div');
    host.id = 'verifood-badge-host';
    host.style.cssText =
      'position:fixed;bottom:16px;right:16px;z-index:2147483647;pointer-events:auto;';

    // Prevent retailer-page click/pointer handlers from intercepting badge interactions
    const stopPagePropagation = (e) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    };
    host.addEventListener('click', stopPagePropagation);
    host.addEventListener('mousedown', stopPagePropagation);

    const shadow = host.attachShadow({ mode: 'open' });
    const badgeLabel = report.summaryBadge || 'Limited Data';
    const palette = isDark ? BADGE_COLORS_DARK : BADGE_COLORS_LIGHT;
    const accentColor = palette[badgeLabel] || (isDark ? '#91a698' : '#4b5563');
    const gradeTextColor = isDark ? '#06180e' : '#ffffff';

    const styleEl = document.createElement('style');
    styleEl.textContent = buildShadowStyles(isDark, accentColor, gradeTextColor);

    const shell = document.createElement('div');
    shell.className = 'vf-badge-shell';
    shell.setAttribute('data-theme', theme);
    shell.style.cssText = `background:${isDark ? '#1b3024' : '#ffffff'};`;

    // Main interactive button to open full VeriFood UI
    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'vf-badge-main';
    mainBtn.setAttribute('aria-label', 'Open VeriFood');
    mainBtn.title = 'Open VeriFood';

    const gradeBadge = document.createElement('span');
    gradeBadge.className = 'vf-badge-grade';
    gradeBadge.textContent = badgeLabel === 'Limited Data' ? '?' : badgeLabel;

    const regCount = report.notices?.regulatory?.length || 0;
    const textWrap = document.createElement('span');
    textWrap.className = 'vf-badge-text';

    const brandLine = document.createElement('span');
    brandLine.className = 'vf-badge-brand';
    brandLine.textContent = 'VeriFood';

    const mktLabel = report.market && report.market !== 'unknown' ? report.market : 'Market Required';
    let summaryLineText = `0 Regulatory Flags (${mktLabel})`;
    if (report.tier3Match) {
      summaryLineText = `Unverified Est. (${report.tier3Match.classification})`;
    } else if (report.market === 'unknown') {
      summaryLineText = 'Select Regulatory Market';
    } else if (regCount > 0) {
      summaryLineText = `${regCount} Regulatory Notice${regCount > 1 ? 's' : ''} (${mktLabel})`;
    } else if (report.certainty?.ingredientsReliability === 'unavailable') {
      summaryLineText = 'Ingredients Unavailable';
    }

    const summaryLine = document.createElement('span');
    summaryLine.className = 'vf-badge-summary';
    summaryLine.textContent = summaryLineText;

    textWrap.append(brandLine, summaryLine);

    const chevron = document.createElement('span');
    chevron.className = 'vf-badge-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '›';

    mainBtn.append(gradeBadge, textWrap, chevron);

    mainBtn.addEventListener('click', (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      if (typeof options.onOpen === 'function') {
        options.onOpen(report);
      }
    });

    // Independent dismiss button (does not trigger onOpen or propagate to page)
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vf-badge-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Dismiss VeriFood badge';
    closeBtn.setAttribute('aria-label', 'Dismiss VeriFood badge');
    closeBtn.addEventListener('click', (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      lastRenderedReport = null;
      host.remove();
    });

    shell.append(mainBtn, closeBtn);
    shadow.append(styleEl, shell);
    document.body.appendChild(host);
  }

  function updateFloatingBadgeTheme(theme) {
    if (!lastRenderedReport || !document.getElementById('verifood-badge-host')) return;
    renderFloatingBadge(lastRenderedReport, { ...lastRenderOptions, theme });
  }

  function removeFloatingBadge() {
    document.getElementById('verifood-badge-host')?.remove();
  }

  globalThis.VeriFoodBadge = {
    renderFloatingBadge,
    updateFloatingBadgeTheme,
    removeFloatingBadge
  };
})();
