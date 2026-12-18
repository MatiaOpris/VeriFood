/**
 * Shared legal disclaimer and display label constants.
 */

export const LEGAL_DISCLAIMER =
  'Informational tool only — not medical, dietary, or legal advice. Formulations vary by region and date; always verify physical product packaging, especially for allergies.';

export const RELIABILITY_BADGES = Object.freeze({
  retailer_declared: {
    text: 'Retailer Page',
    subtext: 'Retailer-declared',
    cls: 'vf-source-retailer'
  },
  retailer_candidate_unconfirmed: {
    text: 'Retailer Page (Unconfirmed)',
    subtext: 'Uncertain extraction',
    cls: 'vf-source-est'
  },
  crowdsourced_barcode: {
    text: 'Exact Barcode Match',
    subtext: 'Open Food Facts · Crowdsourced',
    cls: 'vf-source-off'
  },
  estimated_similar_product: {
    text: 'Similar Product Estimate (Unverified)',
    subtext: 'Open Food Facts · Tier 3',
    cls: 'vf-source-est'
  },
  unavailable: {
    text: 'Ingredients Unavailable',
    subtext: 'No declaration found',
    cls: 'vf-source-unavailable'
  }
});

export const IDENTITY_CONFIDENCE_LABELS = Object.freeze({
  exact_barcode_record: {
    label: 'Exact Barcode Record',
    detail: 'Matched barcode in Open Food Facts (crowdsourced)'
  },
  direct_listing: {
    label: 'Direct Listing',
    detail: 'Read directly from active retailer page'
  },
  fuzzy_strong: {
    label: 'Similar Product (Strong)',
    detail: 'Unverified Tier 3 estimate'
  },
  fuzzy_possible: {
    label: 'Similar Product (Possible)',
    detail: 'Unverified Tier 3 estimate'
  },
  fuzzy_weak: {
    label: 'Similar Product (Weak)',
    detail: 'Unverified Tier 3 estimate'
  },
  unresolved: {
    label: 'Unresolved',
    detail: 'Could not confirm product identity'
  }
});

export const PARSE_SOURCE_LABELS = Object.freeze({
  retailer_raw_text: 'Retailer text',
  retailer_candidate_text: 'Retailer candidate',
  off_structured: 'OFF structured',
  off_raw_text: 'OFF text'
});

export const NOVA_DESCRIPTIONS = Object.freeze({
  1: 'Unprocessed / minimally processed',
  2: 'Processed culinary ingredients',
  3: 'Processed foods',
  4: 'Ultra-processed foods'
});
