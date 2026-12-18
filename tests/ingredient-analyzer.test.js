import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  INGREDIENT_DB,
  REGULATORY_STATUSES,
  INFORMATIONAL_PROFILES,
  EVIDENCE_LEVELS,
  deriveIngredientDisplay,
  lookupIngredientById
} from '../src/features/ingredients/data/ingredient-db.js';
import { normalizeOffStructuredIngredients } from '../src/features/ingredients/adapters/off-ingredient-normalizer.js';
import {
  parseRawIngredientsToTree,
  analyzeIngredientTree,
  compareIngredientFingerprints
} from '../src/features/ingredients/services/ingredient-analyzer.js';

const v3NestedFixture = JSON.parse(
  fs.readFileSync(new URL('./fixtures/off/v3-product-nested.json', import.meta.url), 'utf8')
);

describe('Ingredient DB Schema & Legal Guardrails', () => {
  it('validates every entry against required schema with no global tier field or defamatory wording', () => {
    const forbiddenCopy = /\b(toxic|poisonous|causes\s+cancer|unsafe\s+to\s+eat)\b/i;

    for (const entry of INGREDIENT_DB) {
      assert.ok(entry.id && typeof entry.id === 'string');
      assert.ok(entry.displayName && typeof entry.displayName === 'string');
      assert.equal(entry.tier, undefined, `Entry ${entry.id} must not store a single global tier`);
      assert.ok(Array.isArray(entry.eNumbers));
      assert.ok(Array.isArray(entry.informationalProfile));
      assert.ok(EVIDENCE_LEVELS.includes(entry.evidenceLevel), `Invalid evidenceLevel on ${entry.id}`);
      assert.ok(entry.lastReviewedDate);
      assert.ok(!forbiddenCopy.test(entry.userExplanation), `Forbidden wording in ${entry.id}`);

      for (const prof of entry.informationalProfile) {
        assert.ok(INFORMATIONAL_PROFILES.includes(prof), `Invalid profile ${prof} on ${entry.id}`);
      }
      for (const jur of ['EU', 'US', 'UK']) {
        const j = entry.jurisdictions[jur];
        assert.ok(j, `Missing ${jur} jurisdiction on ${entry.id}`);
        assert.ok(REGULATORY_STATUSES.includes(j.status), `Invalid status ${j.status} on ${entry.id}.${jur}`);
      }
    }
  });

  it('enforces accurate jurisdiction rules for E129, E171, E216, hydrogenated oils, and E322', () => {
    const e129 = lookupIngredientById('e129_allura_red_red40');
    assert.equal(deriveIngredientDisplay(e129, 'EU').regulatoryStatus, 'permitted_with_conditions');
    assert.notEqual(deriveIngredientDisplay(e129, 'EU').regulatoryStatus, 'prohibited');

    const e171 = lookupIngredientById('e171_titanium_dioxide');
    assert.equal(deriveIngredientDisplay(e171, 'EU').regulatoryStatus, 'prohibited');
    assert.equal(deriveIngredientDisplay(e171, 'US').regulatoryStatus, 'permitted_with_conditions');

    const e216 = lookupIngredientById('e216_propylparaben');
    assert.equal(e216.jurisdictions.EU.status, 'unknown');
    assert.equal(e216.evidenceLevel, 'not_assessed');

    const pho = lookupIngredientById('partially_hydrogenated_oil');
    const fho = lookupIngredientById('fully_hydrogenated_oil');
    assert.equal(pho.jurisdictions.US.status, 'authorization_revoked_or_phaseout');
    assert.equal(fho.jurisdictions.US.status, 'permitted');

    const e322 = lookupIngredientById('e322_lecithin');
    assert.ok(e322.informationalProfile.includes('additive_function'));
    assert.equal(e322.eNumbers[0], 'E322');
  });
});

describe('6-Stage Non-Destructive Recursive Raw-Text Parser', () => {
  it('protects European decimal commas, isolates allergen advisories, and parses nested compounds', () => {
    const raw =
      'Ingrédients: Eau, avoine (10,5%), chocolat noir (sucre, pâte de cacao, lécithine de soja), huile de colza, conservateur (E250). Peut contenir des traces d\'arachides.';
    const res = parseRawIngredientsToTree(raw);

    assert.equal(res.warnings.length, 0);
    assert.ok(res.advisories.mayContainTraces?.includes('arachides'));
    assert.equal(res.tree.length, 5);
    assert.equal(res.tree[1].canonicalIngredientId, 'oat');
    assert.equal(res.tree[1].percentage.value, 10.5);
    assert.equal(res.tree[1].percentage.source, 'manufacturer_declared');

    // Compound chocolate with 3 children
    assert.equal(res.tree[2].isCompound, true);
    assert.equal(res.tree[2].children.length, 3);
    assert.equal(res.tree[2].children[2].canonicalIngredientId, 'e322_lecithin');

    // Functional-class alias resolved to single node (no double counting)
    assert.equal(res.tree[4].isCompound, false);
    assert.equal(res.tree[4].canonicalIngredientId, 'e250_sodium_nitrite');
    assert.equal(res.tree[4].additiveCode, 'E250');
  });

  it('handles US "Contains 2% or less of:" and preserves unbalanced malformed strings without data loss', () => {
    const raw = 'Ingredients: Enriched wheat flour, sugar, soybean oil (TBHQ, contains 2% or less of: salt, Red 40';
    const res = parseRawIngredientsToTree(raw);

    assert.ok(res.warnings.includes('unbalanced_parentheses'));
    assert.ok(res.tree.length >= 3);
    const combinedRaw = res.tree.map((n) => n.rawName).join(' ');
    assert.ok(combinedRaw.includes('Red 40'));
  });
});

describe('OFF Structured Ingredient Normalizer (C6 / Section 4.3)', () => {
  it('recursively normalizes product.ingredients[], preserves taxonomy IDs, percentage sources, and avoids parent-child double counting', () => {
    const norm = normalizeOffStructuredIngredients(v3NestedFixture.product);
    assert.equal(norm.usable, true);
    assert.equal(norm.source, 'off_structured');
    assert.equal(norm.tree.length, 8);

    const oatBase = norm.tree[0];
    assert.equal(oatBase.sourceTaxonomyId, 'en:oat-base');
    assert.equal(oatBase.isCompound, true);
    assert.equal(oatBase.children.length, 2);
    assert.equal(oatBase.percentage.source, 'off_estimated');

    const oatChild = oatBase.children[1];
    assert.equal(oatChild.sourceTaxonomyId, 'en:oat');
    assert.equal(oatChild.canonicalIngredientId, 'oat');
    assert.equal(oatChild.percentage.value, 10);
    assert.equal(oatChild.percentage.source, 'manufacturer_declared');

    const phosphate = norm.tree[2];
    assert.equal(phosphate.sourceTaxonomyId, 'en:e340ii');
    assert.equal(phosphate.canonicalIngredientId, 'e340ii_dipotassium_phosphate');
    assert.equal(phosphate.additiveCode, 'E340ii');

    // Analyze tree: oat-base compound wrapper must NOT be double-counted alongside its 2 children
    const analysis = analyzeIngredientTree(norm.tree, { market: 'EU' });
    // 2 children (water, oat) + 7 other top-level leaves = 9 evaluated nodes (not 10!)
    assert.equal(analysis.counts.totalEvaluated, 9);
    assert.equal(analysis.counts.unclassifiedCount, 0);
  });

  it('preserves unrecognized OFF node shapes instead of silently discarding them', () => {
    const norm = normalizeOffStructuredIngredients({
      code: '123',
      ingredients: [{ id: 'en:water', text: 'water' }, 'unexpected_primitive_node']
    });
    assert.equal(norm.usable, true);
    assert.equal(norm.tree.length, 2);
    assert.equal(norm.tree[1].normalizationStatus, 'fallback_raw');
    assert.ok(norm.warnings.length > 0);
  });
});

describe('Diagnostic Ingredient Fingerprint Comparison', () => {
  it('preserves chemically distinct compounds (dicalcium phosphate vs dipotassium phosphate)', () => {
    const t1 = parseRawIngredientsToTree('Water, oats, rapeseed oil, dipotassium phosphate, salt').tree;
    const t2 = parseRawIngredientsToTree('Water, oats, rapeseed oil, dicalcium phosphate, salt').tree;

    const fp = compareIngredientFingerprints(t1, t2);
    assert.equal(fp.status, 'available');
    assert.ok(fp.missingInCandidate.includes('e340ii_dipotassium_phosphate'));
    assert.ok(fp.additionalInCandidate.includes('e341ii_dicalcium_phosphate'));
    assert.ok(fp.ingredientJaccard < 1);
  });

  it('returns unavailable when either ingredient declaration is missing', () => {
    const t1 = parseRawIngredientsToTree('Water, oats').tree;
    const fp = compareIngredientFingerprints(t1, []);
    assert.equal(fp.status, 'unavailable');
    assert.equal(fp.ingredientJaccard, null);
  });
});
