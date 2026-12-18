import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { MiniDocument, el, installMiniMutationObserver } from './helpers/mini-dom.js';
import '../src/features/discovery/extractors/ingredient-validator.js';
import '../src/features/discovery/extractors/page-extractor.js';

const EXPECTED_NUTELLA_INGREDIENTS =
  'Zahar, ulei de palmier, Alune de Padure(13%), Lapte praf degresat (8,7%), cacao degresata pudra (7,4%), emulgator: lecitina (soia), vanilina.';

const extractor = globalThis.VeriFoodExtractor;
const validator = globalThis.VeriFoodIngredientValidator;

before(() => {
  installMiniMutationObserver();
});

function buildAuchanNutellaDoc() {
  const doc = new MiniDocument('ro');
  doc.head.append(
    el('meta', { property: 'og:title', content: 'Crema tartinabila cu alune de padure si cacao Nutella, 200 g' }),
    el('meta', { property: 'product:retailer_item_id', content: '80135463' }),
    el(
      'script',
      { type: 'application/ld+json' },
      JSON.stringify({
        '@context': 'https://schema.org/',
        '@type': 'Product',
        name: 'Crema tartinabila cu alune de padure si cacao Nutella, 200 g',
        brand: { '@type': 'Brand', name: 'Nutella' },
        description: 'Crema tartinabila cu alune de padure si cacao Nutella, 200 g',
        sku: '224855'
      })
    )
  );

  let addToCartClicked = false;
  const cartBtn = el('button', { type: 'button', id: 'add-to-cart' }, 'ADAUGA IN COS');
  cartBtn.addEventListener('click', () => { addToCartClicked = true; });

  const specPanel = el('div', { id: 'id-29k9cl', class: 'vtex-disclosure-layout-1-x-content--hidden' });
  const specTrigger = el(
    'button',
    {
      type: 'button',
      'aria-expanded': 'false',
      'aria-controls': 'id-29k9cl',
      class: 'vtex-disclosure-layout-1-x-trigger vtex-disclosure-layout-1-x-trigger--hidden'
    },
    [el('div', {}, [el('p', {}, 'Specificatii')])]
  );

  // Simulate real VTEX client-side hydration populating #id-29k9cl when "Specificatii" is clicked
  specTrigger.addEventListener('click', () => {
    specTrigger.setAttribute('aria-expanded', 'true');
    specPanel.append(
      // Caracteristici specifice -> Ingredient de baza (must NOT be confused with Ingrediente!)
      el('div', { class: 'vtex-flex-layout-0-x-flexRow--specification' }, [
        el('span', { 'data-specification-group': 'Caracteristici specifice' }, 'Caracteristici specifice'),
        el('div', { class: 'vtex-flex-layout-0-x-flexRow--specificationRow' }, [
          el('div', {}, [
            el('span', {
              'data-specification-group': 'Caracteristici specifice',
              'data-specification-name': 'Ingredient de baza',
              class: 'vtex-product-specifications-1-x-specificationName'
            }, 'Ingredient de baza')
          ]),
          el('div', {}, [
            el('span', {
              'data-specification-group': 'Caracteristici specifice',
              'data-specification-name': 'Ingredient de baza',
              'data-specification-value': 'Alune de padure',
              class: 'vtex-product-specifications-1-x-specificationValue'
            }, 'Alune de padure')
          ])
        ])
      ]),
      // Informatii Generale -> Ingrediente
      el('div', { class: 'vtex-flex-layout-0-x-flexRow--specification' }, [
        el('span', { 'data-specification-group': 'Informatii Generale' }, 'Informatii Generale'),
        el('div', { class: 'vtex-flex-layout-0-x-flexRow--specificationRow' }, [
          el('div', {}, [
            el('span', {
              'data-specification-group': 'Informatii Generale',
              'data-specification-name': 'Ingrediente',
              class: 'vtex-product-specifications-1-x-specificationName'
            }, 'Ingrediente')
          ]),
          el('div', {}, [
            el('span', {
              'data-specification-group': 'Informatii Generale',
              'data-specification-name': 'Ingrediente',
              'data-specification-value': EXPECTED_NUTELLA_INGREDIENTS,
              class: 'vtex-product-specifications-1-x-specificationValue'
            }, EXPECTED_NUTELLA_INGREDIENTS)
          ])
        ])
      ]),
      // Alte informatii -> Alergeni
      el('div', { class: 'vtex-flex-layout-0-x-flexRow--specification' }, [
        el('div', { class: 'vtex-flex-layout-0-x-flexRow--specificationRow' }, [
          el('div', {}, [el('span', { 'data-specification-name': 'Alergeni' }, 'Alergeni')]),
          el('div', {}, [el('span', { 'data-specification-name': 'Alergeni', 'data-specification-value': 'alune de padure, lapte, soia' }, 'alune de padure, lapte, soia')])
        ])
      ]),
      // Informatii nutritionale
      el('div', { class: 'vtex-flex-layout-0-x-flexRow--specification' }, [
        el('p', {}, 'Informatii nutritionale: KJ pe 100g: 2252 kJ, Kcal: 539 kcal, Grasimi: 30.9 g, Glucide: 57.5 g, Proteine: 6.3 g')
      ])
    );
  });

  doc.body.append(
    cartBtn,
    el('h1', {}, 'Crema tartinabila cu alune de padure si cacao Nutella, 200 g'),
    el('div', { class: 'vtex-disclosure-row' }, [specTrigger, specPanel])
  );

  return { doc, wasCartClicked: () => addToCartClicked };
}

describe('Auchan Nutella Reference Test (Simulated VTEX DOM)', () => {
  it('reports NOT_FOUND (not NOT_PRESENT) before expanding Specificatii, then extracts CONFIRMED verbatim declaration on async expansion without touching Add to Cart', async () => {
    const url = 'https://www.auchan.ro/crema-de-alune-cu-cacao-nutella-200-g/p';
    const { doc, wasCartClicked } = buildAuchanNutellaDoc();

    // Synchronous scan before expanding collapsed disclosure must report NOT_FOUND (not NOT_PRESENT!)
    const pre = extractor.extractProductFromDocument(doc, url);
    assert.equal(pre.ingredientExtraction.validationStatus, 'NOT_FOUND');
    assert.equal(pre.ingredientExtraction.unexpandedInfoSections, 1);
    assert.equal(pre.ingredients, '');
    assert.equal(pre.barcode, '80135463');

    // Async scan safely expands "Specificatii" and extracts verbatim Nutella ingredients
    const res = await extractor.extractProductFromDocumentAsync(doc, url, { waitMs: 120 });
    assert.equal(wasCartClicked(), false, 'Must NEVER click Add to Cart');
    assert.equal(res.ingredients, EXPECTED_NUTELLA_INGREDIENTS);
    assert.equal(res.ingredientExtraction.rawIngredients, EXPECTED_NUTELLA_INGREDIENTS);
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredientExtraction.confidence, 'high');
    assert.equal(res.ingredientExtraction.matchedLabel, 'Ingrediente');
    assert.equal(res.ingredientExtraction.source, 'retailer_page');
    assert.equal(res.ingredientExtraction.extractionMethod, 'dom_expanded_section');
  });
});

describe('Tier 1 First-Party Extraction Regression Suite (12 Retailer Structures)', () => {
  it('1. extracts ingredients from a product specification table (<tr><th>/<td>)', () => {
    const doc = new MiniDocument('en');
    doc.body.append(
      el('h1', {}, 'Organic Oat Drink 1L'),
      el('table', {}, [
        el('tr', {}, [el('th', {}, 'Main ingredient'), el('td', {}, 'Oats')]),
        el('tr', {}, [el('th', {}, 'Ingredients'), el('td', {}, 'Water, organic oats (11%), rapeseed oil, sea salt.')]),
        el('tr', {}, [el('th', {}, 'Allergens'), el('td', {}, 'Gluten')])
      ])
    );

    const res = extractor.extractProductFromDocument(doc, 'https://grocer.example/oat');
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredientExtraction.extractionMethod, 'dom_table');
    assert.equal(res.ingredientExtraction.matchedLabel, 'Ingredients');
    assert.equal(res.ingredients, 'Water, organic oats (11%), rapeseed oil, sea salt.');
  });

  it('2. extracts ingredients from an explicit labeled block inside product description', () => {
    const doc = new MiniDocument('en');
    doc.body.append(
      el('h1', {}, 'Artisan Tomato Sauce'),
      el('div', { class: 'product-description' },
        'Rich Italian sauce crafted for pasta nights. Ingredients: Tomatoes (85%), extra virgin olive oil, basil, sea salt. Storage instructions: Keep refrigerated.'
      )
    );

    const res = extractor.extractProductFromDocument(doc, 'https://shop.example/sauce');
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredients, 'Tomatoes (85%), extra virgin olive oil, basil, sea salt.');
  });

  it('3. extracts ingredients from Schema.org JSON-LD Product (ignoring excluded additionalProperty)', () => {
    const doc = new MiniDocument('en');
    doc.head.append(
      el(
        'script',
        { type: 'application/ld+json' },
        JSON.stringify({
          '@type': 'Product',
          name: 'Dark Chocolate 70%',
          additionalProperty: [
            { name: 'Main ingredient', value: 'Cocoa' },
            { name: 'Ingredients', value: 'Cocoa mass, cane sugar, cocoa butter, emulsifier (soy lecithin).' }
          ]
        })
      )
    );

    const res = extractor.extractProductFromDocument(doc, 'https://shop.example/choco');
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredientExtraction.extractionMethod, 'json_ld');
    assert.equal(res.ingredients, 'Cocoa mass, cane sugar, cocoa butter, emulsifier (soy lecithin).');
  });

  it('4. extracts ingredients from embedded product JSON (VTEX __STATE__ & __NEXT_DATA__)', () => {
    const doc = new MiniDocument('ro');
    doc.body.append(
      el(
        'template',
        { 'data-varname': '__STATE__' },
        JSON.stringify({
          'Product:224855.properties.1': { name: 'Ingredient de baza', values: ['Alune de padure'] },
          'Product:224855.properties.2': { name: 'Ingrediente', values: [EXPECTED_NUTELLA_INGREDIENTS] }
        })
      )
    );

    const res = extractor.extractProductFromDocument(doc, 'https://www.auchan.ro/nutella/p');
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredientExtraction.extractionMethod, 'embedded_state');
    assert.equal(res.ingredients, EXPECTED_NUTELLA_INGREDIENTS);
  });

  it('5. extracts ingredients inside an expandable accordion (<details> / aria-expanded)', async () => {
    const doc = new MiniDocument('de');
    const panel = el('div', { id: 'zutaten-panel' });
    const btn = el('button', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'zutaten-panel' }, 'Zutaten');
    btn.addEventListener('click', () => {
      btn.setAttribute('aria-expanded', 'true');
      panel.append(el('p', {}, 'Wasser, Hafer (10%), Rapsöl, Meersalz.'));
    });
    doc.body.append(el('h1', {}, 'Haferdrink'), btn, panel);

    const res = await extractor.extractProductFromDocumentAsync(doc, 'https://rewe.de/hafer', { waitMs: 100 });
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredients, 'Wasser, Hafer (10%), Rapsöl, Meersalz.');
  });

  it('6. extracts ingredients from dynamically rendered content after bounded wait', async () => {
    const doc = new MiniDocument('en');
    const container = el('div', { id: 'specs-mount' });
    doc.body.append(el('h1', {}, 'Greek Yogurt'), container);

    setTimeout(() => {
      container.append(
        el('dl', {}, [
          el('dt', {}, 'Ingredients'),
          el('dd', {}, 'Pasteurized milk, live active yogurt cultures.')
        ])
      );
    }, 30);

    const res = await extractor.extractProductFromDocumentAsync(doc, 'https://shop.example/yogurt', {
      waitForDynamicMs: 250
    });
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredientExtraction.extractionMethod, 'dom_dl');
    assert.equal(res.ingredients, 'Pasteurized milk, live active yogurt cultures.');
  });

  it('7. extracts ingredients from nested key-value components with NO semantic classes or colons', () => {
    const doc = new MiniDocument('ro');
    doc.body.append(
      el('div', { class: 'css-row-1a2b' }, [
        el('div', { class: 'css-col-left' }, [el('span', { class: 'css-lbl' }, 'Compoziție')]),
        el('div', { class: 'css-col-right' }, [
          el('span', { class: 'css-val' }, 'Apă, ovăz (12%), ulei de floarea-soarelui, sare de mare.')
        ])
      ])
    );

    const res = extractor.extractProductFromDocument(doc, 'https://shop.ro/ovaz');
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredientExtraction.extractionMethod, 'dom_kv_traversal');
    assert.equal(res.ingredientExtraction.matchedLabel, 'Compoziție');
    assert.equal(res.ingredients, 'Apă, ovăz (12%), ulei de floarea-soarelui, sare de mare.');
  });

  it('8. rejects ingredient-like marketing text without a genuine ingredient declaration', () => {
    const doc = new MiniDocument('en');
    doc.head.append(
      el('script', { type: 'application/ld+json' }, JSON.stringify({ '@type': 'Product', name: 'Cookies' }))
    );
    doc.body.append(
      el('h1', {}, 'Butter Cookies'),
      el('p', {}, 'Discover our delicious butter cookies made with the finest selected ingredients. Perfect for coffee breaks!')
    );

    const res = extractor.extractProductFromDocument(doc, 'https://shop.example/cookies');
    assert.equal(res.ingredients, '');
    assert.equal(res.ingredientExtraction.validationStatus, 'NOT_PRESENT');
  });

  it('9. rejects allergen declarations without an ingredient list', () => {
    const doc = new MiniDocument('ro');
    doc.head.append(
      el('script', { type: 'application/ld+json' }, JSON.stringify({ '@type': 'Product', name: 'Biscuiti' }))
    );
    doc.body.append(
      el('h1', {}, 'Biscuiti cu alune'),
      el('table', {}, [
        el('tr', {}, [el('th', {}, 'Alergeni'), el('td', {}, 'alune de padure, lapte, soia, gluten')]),
        el('tr', {}, [el('th', {}, 'Ingredient de baza'), el('td', {}, 'Alune de padure')])
      ])
    );

    const res = extractor.extractProductFromDocument(doc, 'https://shop.ro/biscuiti');
    assert.equal(res.ingredients, '');
    assert.equal(res.ingredientExtraction.validationStatus, 'NOT_PRESENT');
  });

  it('10. reports NOT_PRESENT when product specifications are thoroughly inspected and contain no ingredients', () => {
    const doc = new MiniDocument('en');
    doc.head.append(
      el('script', { type: 'application/ld+json' }, JSON.stringify({ '@type': 'Product', name: 'Spring Water 1L' }))
    );
    doc.body.append(
      el('h1', {}, 'Spring Water 1L'),
      el('section', {}, [
        el('h2', {}, 'Specifications'),
        el('dl', {}, [
          el('dt', {}, 'Origin'),
          el('dd', {}, 'Romania'),
          el('dt', {}, 'Manufacturer'),
          el('dd', {}, 'Alpine Springs')
        ])
      ])
    );

    const res = extractor.extractProductFromDocument(doc, 'https://shop.ro/water');
    assert.equal(res.ingredients, '');
    assert.equal(res.ingredientExtraction.validationStatus, 'NOT_PRESENT');
  });

  it('11. classifies ambiguous / unstructured ingredient text as CANDIDATE rather than CONFIRMED', () => {
    const check = validator.validateIngredientCandidate(
      'Water, organic oats (10%), rapeseed oil, calcium carbonate, sea salt',
      { labelType: 'other', matchedLabel: null }
    );
    assert.equal(check.valid, true);
    assert.equal(check.status, 'CANDIDATE');
    assert.notEqual(check.status, 'CONFIRMED');
  });

  it('12. selects ONLY the genuine Ingrediente field when multiple ingredient-related fields exist on the same page', () => {
    const doc = new MiniDocument('ro');
    doc.body.append(
      el('dl', {}, [
        el('dt', {}, 'Ingredient de baza'),
        el('dd', {}, 'Alune de padure'),
        el('dt', {}, 'Alergeni'),
        el('dd', {}, 'alune de padure, lapte, soia'),
        el('dt', {}, 'Valori nutritionale'),
        el('dd', {}, 'Energie: 2252 kJ / 539 kcal, Grasimi: 30.9 g, Glucide: 57.5 g, Proteine: 6.3 g'),
        el('dt', {}, 'Ingrediente'),
        el('dd', {}, EXPECTED_NUTELLA_INGREDIENTS)
      ])
    );

    const res = extractor.extractProductFromDocument(doc, 'https://shop.ro/nutella');
    assert.equal(res.ingredientExtraction.validationStatus, 'CONFIRMED');
    assert.equal(res.ingredientExtraction.matchedLabel, 'Ingrediente');
    assert.equal(res.ingredients, EXPECTED_NUTELLA_INGREDIENTS);
  });
});
