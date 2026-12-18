/**
 * Lightweight zero-dependency DOM helper for Tier 1 extractor regression tests.
 * Supports nested elements, attributes, CSS selector matching (tag, #id, .class,
 * [attr], [attr="val"], [attr*="val" i], :not(...), descendant/child combinators),
 * click handlers, and simulated MutationObserver notifications.
 */

export class MiniElement {
  constructor(tagName, attrs = {}, text = '') {
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    for (const [k, v] of Object.entries(attrs)) {
      this.attributes.set(k.toLowerCase(), String(v));
    }
    this.children = [];
    this.parentElement = null;
    this._ownText = text;
    this._clickHandlers = [];
    this.ownerDocument = null;
  }

  get id() { return this.attributes.get('id') || ''; }
  get className() { return this.attributes.get('class') || ''; }

  getAttribute(name) {
    const k = String(name).toLowerCase();
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }

  setAttribute(name, val) {
    this.attributes.set(String(name).toLowerCase(), String(val));
    this.ownerDocument?._notifyMutation();
  }

  hasAttribute(name) {
    return this.attributes.has(String(name).toLowerCase());
  }

  append(...nodes) {
    for (const n of nodes) {
      n.parentElement = this;
      n._setOwnerDoc(this.ownerDocument);
      this.children.push(n);
    }
    this.ownerDocument?._notifyMutation();
    return this;
  }

  _setOwnerDoc(doc) {
    this.ownerDocument = doc;
    for (const ch of this.children) ch._setOwnerDoc(doc);
  }

  get textContent() {
    if (this.children.length === 0) return this._ownText;
    const parts = [];
    if (this._ownText) parts.push(this._ownText);
    for (const ch of this.children) {
      if (ch.tagName === 'SCRIPT' || ch.tagName === 'STYLE') continue;
      parts.push(ch.textContent);
    }
    return parts.join(' ');
  }

  get innerText() {
    return this.textContent;
  }

  get nextElementSibling() {
    if (!this.parentElement) return null;
    const siblings = this.parentElement.children;
    const idx = siblings.indexOf(this);
    return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
  }

  addEventListener(event, fn) {
    if (event === 'click') this._clickHandlers.push(fn);
  }

  click() {
    for (const fn of this._clickHandlers) fn({ target: this });
  }

  matches(selector) {
    return selector.split(',').some((s) => matchCompoundChain(this, s.trim()));
  }

  closest(selector) {
    let curr = this;
    while (curr) {
      if (curr.matches(selector)) return curr;
      curr = curr.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
    const out = [];
    const walk = (node) => {
      for (const ch of node.children) {
        if (parts.some((sel) => matchCompoundChain(ch, sel))) {
          out.push(ch);
        }
        walk(ch);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function matchSimple(el, sel) {
  if (!el || !sel) return false;
  let working = sel.trim();

  // Handle :not(...) clauses
  const notRe = /:not\(([^)]+)\)/g;
  let nm;
  while ((nm = notRe.exec(working)) !== null) {
    if (matchSimple(el, nm[1])) return false;
  }
  working = working.replace(/:not\([^)]+\)/g, '');

  // Handle [attr...] clauses
  const attrRe = /\[\s*([a-zA-Z0-9_-]+)(?:\s*(\*?=)\s*"([^"]*)"(?:\s*(i))?)?\s*\]/g;
  let am;
  while ((am = attrRe.exec(working)) !== null) {
    const [, attrName, op, val, ci] = am;
    if (!op) {
      if (!el.hasAttribute(attrName)) return false;
    } else {
      const actual = el.getAttribute(attrName);
      if (actual === null) return false;
      const a = ci ? actual.toLowerCase() : actual;
      const b = ci ? val.toLowerCase() : val;
      if (op === '=' && a !== b) return false;
      if (op === '*=' && !a.includes(b)) return false;
    }
  }
  working = working.replace(attrRe, '');

  // Handle #id and .class
  const idMatch = working.match(/#([a-zA-Z0-9_-]+)/);
  if (idMatch && el.id !== idMatch[1]) return false;
  working = working.replace(/#[a-zA-Z0-9_-]+/g, '');

  const classMatches = [...working.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
  if (classMatches.length > 0) {
    const clsList = el.className.split(/\s+/);
    for (const cm of classMatches) {
      if (!clsList.includes(cm[1])) return false;
    }
  }
  working = working.replace(/\.[a-zA-Z0-9_-]+/g, '').trim();

  if (working && working !== '*') {
    if (el.tagName.toLowerCase() !== working.toLowerCase()) return false;
  }
  return true;
}

function matchCompoundChain(el, chain) {
  // Supports child `>` and descendant ` ` combinators
  const tokens = chain.replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;

  let idx = tokens.length - 1;
  if (!matchSimple(el, tokens[idx])) return false;
  idx--;

  let curr = el;
  while (idx >= 0) {
    if (tokens[idx] === '>') {
      idx--;
      curr = curr.parentElement;
      if (!curr || !matchSimple(curr, tokens[idx])) return false;
      idx--;
    } else {
      let anc = curr.parentElement;
      let found = false;
      while (anc) {
        if (matchSimple(anc, tokens[idx])) {
          curr = anc;
          found = true;
          break;
        }
        anc = anc.parentElement;
      }
      if (!found) return false;
      idx--;
    }
  }
  return true;
}

export class MiniDocument {
  constructor(lang = 'ro') {
    this._observers = new Set();
    this.documentElement = new MiniElement('html', { lang });
    this.head = new MiniElement('head');
    this.body = new MiniElement('body');
    this.documentElement.ownerDocument = this;
    this.documentElement.append(this.head, this.body);
  }

  _notifyMutation() {
    for (const cb of this._observers) cb();
  }

  querySelectorAll(sel) {
    return this.documentElement.querySelectorAll(sel);
  }

  querySelector(sel) {
    return this.documentElement.querySelector(sel);
  }

  getElementById(id) {
    return this.querySelector(`#${id}`);
  }
}

export function el(tag, attrs = {}, childrenOrText = []) {
  if (typeof childrenOrText === 'string') {
    return new MiniElement(tag, attrs, childrenOrText);
  }
  const node = new MiniElement(tag, attrs, '');
  if (Array.isArray(childrenOrText)) {
    for (const c of childrenOrText) {
      if (typeof c === 'string') node._ownText += c;
      else if (c) node.append(c);
    }
  }
  return node;
}

/**
 * Installs a lightweight MutationObserver shim on globalThis for async dynamic DOM tests.
 */
export function installMiniMutationObserver() {
  globalThis.MutationObserver = class {
    constructor(cb) {
      this._cb = cb;
      this._doc = null;
    }
    observe(target) {
      this._doc = target?.ownerDocument || null;
      this._doc?._observers.add(this._cb);
    }
    disconnect() {
      this._doc?._observers.delete(this._cb);
    }
  };
}
