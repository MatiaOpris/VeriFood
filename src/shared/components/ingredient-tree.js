/**
 * Shared recursive ingredient tree UI component (safe DOM nodes only).
 * Clearly separates regulatory status (Red/Amber/Green/Gray) from neutral
 * informational profiles (dietary, allergen/sensitivity, processing, additive).
 */

import { makeEl, regChipClass } from './dom.js';

const COLLAPSE_THRESHOLD = 12;

export function renderIngredientNode(node) {
  const severity = node.display?.regulatorySeverity || 'neutral';
  const itemClass =
    severity === 'high'
      ? 'vf-ing-item is-high'
      : severity === 'medium'
        ? 'vf-ing-item is-medium'
        : 'vf-ing-item';

  const li = makeEl('li', itemClass);
  const head = makeEl('div', 'vf-ing-item-head');

  const nameWrap = makeEl('div', 'vf-ing-name-wrap');
  nameWrap.appendChild(makeEl('span', 'vf-ing-name', node.rawName));

  if (node.percentage?.raw) {
    const pctSourceLabel =
      node.percentage.source === 'manufacturer_declared'
        ? 'Declared'
        : node.percentage.source === 'off_estimated'
          ? 'OFF Est.'
          : 'Unverified %';
    nameWrap.appendChild(makeEl('span', 'vf-ing-pct', `${node.percentage.raw} · ${pctSourceLabel}`));
  }

  const regChip = makeEl(
    'span',
    `vf-chip ${regChipClass(severity)}`,
    node.display?.regulatoryBadge || 'Unclassified'
  );
  head.append(nameWrap, regChip);
  li.appendChild(head);

  // Separate informational profile row (strictly non-regulatory styling)
  const infoRow = makeEl('div', 'vf-ing-info-row');
  if (node.additiveCode) {
    infoRow.appendChild(makeEl('span', 'vf-info-tag vf-info-tag-code', node.additiveCode));
  }
  const infoBadges = (node.display?.informationalBadges || []).filter((tag) => {
    // Avoid redundant "Review manually" chip next to Unclassified status
    if (!node.canonicalIngredientId && tag === 'Review manually') return false;
    return true;
  });
  for (const tag of infoBadges) {
    infoRow.appendChild(makeEl('span', 'vf-info-tag', tag));
  }
  if (node.display?.otherJurisdictionNotice) {
    infoRow.appendChild(
      makeEl('span', 'vf-info-tag vf-info-tag-jurisdiction', node.display.otherJurisdictionNotice)
    );
  }
  if (infoRow.childNodes.length > 0) {
    li.appendChild(infoRow);
  }

  // Expandable explanation when regulatory rule, cross-jurisdiction note, or unclassified note applies
  const hasRegulatoryDetails =
    Boolean(node.canonicalIngredientId) &&
    (severity !== 'low' || Boolean(node.display?.otherJurisdictionNotice));
  const isUnclassified = !node.canonicalIngredientId;

  if (hasRegulatoryDetails) {
    const details = makeEl('details', 'vf-details');
    details.appendChild(makeEl('summary', '', 'Regulatory details & citation'));
    const body = makeEl('div', 'vf-details-body');
    if (node.display.explanation) {
      body.appendChild(makeEl('p', '', node.display.explanation));
    }
    if (node.display.conditions) {
      body.appendChild(makeEl('p', '', `${node.display.market} rule: ${node.display.conditions}`));
    }
    if (node.display.citation) {
      body.appendChild(
        makeEl(
          'p',
          '',
          `Citation: ${node.display.citation}${node.display.effectiveDate ? ` (effective ${node.display.effectiveDate})` : ''}`
        )
      );
    }
    details.appendChild(body);
    li.appendChild(details);
  } else if (isUnclassified) {
    const details = makeEl('details', 'vf-details');
    details.appendChild(makeEl('summary', '', 'Why unclassified?'));
    const body = makeEl('div', 'vf-details-body');
    body.appendChild(
      makeEl(
        'p',
        '',
        'Not currently in VeriFood’s curated regulatory database. Unclassified does not indicate that an ingredient is harmful — check packaging details if needed.'
      )
    );
    details.appendChild(body);
    li.appendChild(details);
  }

  if (Array.isArray(node.children) && node.children.length > 0) {
    const subUl = makeEl('ul', 'vf-ing-subtree');
    for (const child of node.children) {
      subUl.appendChild(renderIngredientNode(child));
    }
    li.appendChild(subUl);
  }

  return li;
}

export function renderIngredientTreeList(tree, { maxInitial = COLLAPSE_THRESHOLD } = {}) {
  const wrapper = makeEl('div', 'vf-ing-list-wrap');
  const ul = makeEl('ul', 'vf-ing-tree');
  const shouldTruncate = Array.isArray(tree) && tree.length > maxInitial;
  const hiddenItems = [];

  for (let i = 0; i < (tree || []).length; i++) {
    const itemEl = renderIngredientNode(tree[i]);
    if (shouldTruncate && i >= maxInitial) {
      itemEl.classList.add('hidden');
      hiddenItems.push(itemEl);
    }
    ul.appendChild(itemEl);
  }

  wrapper.appendChild(ul);

  if (shouldTruncate && hiddenItems.length > 0) {
    let expanded = false;
    const toggleBtn = makeEl(
      'button',
      'vf-show-more-btn',
      `Show all ${tree.length} ingredients (+${hiddenItems.length} more)`
    );
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', () => {
      expanded = !expanded;
      for (const item of hiddenItems) {
        if (expanded) item.classList.remove('hidden');
        else item.classList.add('hidden');
      }
      toggleBtn.textContent = expanded
        ? `Show fewer ingredients`
        : `Show all ${tree.length} ingredients (+${hiddenItems.length} more)`;
    });
    wrapper.appendChild(toggleBtn);
  }

  return wrapper;
}
