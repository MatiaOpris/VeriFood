/**
 * VeriFood v2 — Jurisdiction-Aware Ingredient Knowledge Base
 *
 * Separates three independent concepts:
 *  1. Regulatory status by jurisdiction (EU, US, UK) with scope, effectiveDate, and citation
 *  2. Informational profile (processing/dietary/sensitivity/additive/standard food)
 *  3. Evidence level
 *
 * No single global "tier" field is stored on entries; display labels are derived
 * from the selected market's regulatory status + informational profile.
 */

export const LAST_REVIEWED_DEFAULT = '2026-12-17';

export const REGULATORY_STATUSES = Object.freeze([
  'prohibited',
  'authorization_revoked_or_phaseout',
  'permitted_with_conditions',
  'permitted',
  'not_evaluated',
  'unknown'
]);

export const INFORMATIONAL_PROFILES = Object.freeze([
  'processing_consideration',
  'dietary_consideration',
  'sensitivity_or_allergen',
  'additive_function',
  'standard_food_ingredient',
  'unclassified'
]);

export const EVIDENCE_LEVELS = Object.freeze([
  'statutory_rule',
  'authority_assessment',
  'systematic_review',
  'consensus_guidance',
  'limited_evidence',
  'not_assessed'
]);

function jur(status, conditions, citation, effectiveDate = null, lastReviewedDate = LAST_REVIEWED_DEFAULT) {
  return { status, conditions, citation, effectiveDate, lastReviewedDate };
}

export const INGREDIENT_DB = [
  // --- Jurisdiction-Specific Prohibitions / Revocations ---
  {
    id: 'e171_titanium_dioxide',
    displayName: 'Titanium Dioxide',
    eNumbers: ['E171'],
    synonyms: {
      en: ['titanium dioxide', 'ci 77891'],
      fr: ['dioxyde de titane'],
      de: ['titandioxid'],
      es: ['dioxido de titanio', 'dióxido de titanio'],
      it: ['biossido di titanio'],
      ro: ['dioxid de titan'],
      aliases: ['ins 171', 'e 171', 'e-171']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('prohibited', 'Prohibited as a food additive in EU foods following EFSA 2021 re-evaluation.', 'Commission Regulation (EU) 2022/63', '2022-08-07'),
      UK: jur('permitted_with_conditions', 'Permitted as a food colorant in Great Britain under retained additive regulations; monitored by FSA.', 'Retained Regulation (EC) No 1333/2008 (GB)', null),
      US: jur('permitted_with_conditions', 'Permitted as a color additive up to 1% by weight of food.', '21 CFR 73.575', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'White pigment colorant prohibited in EU foods since August 2022; remains permitted with limits in US foods.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'bvo_brominated_vegetable_oil',
    displayName: 'Brominated Vegetable Oil (BVO)',
    eNumbers: ['E443'],
    synonyms: {
      en: ['brominated vegetable oil', 'bvo'],
      fr: ['huile vegetale bromee', 'huile végétale bromée'],
      de: ['bromiertes pflanzenol', 'bromiertes pflanzenöl'],
      es: ['aceite vegetal bromado'],
      it: ['olio vegetale bromurato'],
      ro: ['ulei vegetal bromurat'],
      aliases: ['ins 443', 'e 443']
    },
    functionalClass: 'stabilizer',
    jurisdictions: {
      EU: jur('prohibited', 'Not authorized as a food additive in the EU Union List.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('prohibited', 'Not authorized as a food additive in UK foods.', 'Retained Regulation (EC) No 1333/2008 (GB)', null),
      US: jur('authorization_revoked_or_phaseout', 'US FDA revoked food authorization effective August 2, 2024 (one-year compliance period).', 'US FDA Final Rule (21 CFR Part 180, Jul 2024)', '2024-08-02')
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Citrus-flavor stabilizer whose US FDA authorization was revoked effective August 2024 and which is not authorized in the EU or UK.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e127_erythrosine_red3',
    displayName: 'Red No. 3 (Erythrosine)',
    eNumbers: ['E127'],
    synonyms: {
      en: ['red 3', 'red no 3', 'red no. 3', 'fd&c red 3', 'fd&c red no. 3', 'fd&c red no 3', 'erythrosine'],
      fr: ['erythrosine', 'érythrosine'],
      de: ['erythrosin'],
      es: ['eritrosina'],
      it: ['eritrosina'],
      ro: ['eritrozina', 'eritrozină'],
      aliases: ['ins 127', 'e 127', 'ci 45430']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Restricted in the EU to narrow categories (primarily cocktail and candied cherries) with strict maximum limits.', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Restricted to narrow cherry categories under UK additive limits.', 'Retained Regulation (EC) No 1333/2008 (GB)', null),
      US: jur('authorization_revoked_or_phaseout', 'US FDA issued revocation order for food use; manufacturer reformulation deadline January 15, 2027.', 'US FDA Revocation Order (Jan 2025, 21 CFR Part 74)', '2027-01-15')
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Synthetic red colorant whose US FDA food authorization has been revoked (compliance deadline Jan 15, 2027) and which is narrowly restricted in the EU.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e924_potassium_bromate',
    displayName: 'Potassium Bromate',
    eNumbers: ['E924', 'E924a'],
    synonyms: {
      en: ['potassium bromate', 'bromated flour'],
      fr: ['bromate de potassium'],
      de: ['kaliumbromat'],
      es: ['bromato de potasio'],
      it: ['bromato di potassio'],
      ro: ['bromat de potasiu'],
      aliases: ['ins 924', 'e 924']
    },
    functionalClass: 'flour_treatment_agent',
    jurisdictions: {
      EU: jur('prohibited', 'Not authorized as a food additive / flour treatment agent in the EU.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('prohibited', 'Prohibited in UK flour and bread production.', 'Bread and Flour Regulations (UK)', null),
      US: jur('permitted_with_conditions', 'Permitted as a flour treatment agent under federal limits; state-level restrictions apply (e.g. California Food Safety Act effective 2027).', '21 CFR 137.155', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Flour-maturing agent prohibited in the EU and UK; permitted under federal limits in the US with upcoming state-level restrictions.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e927a_azodicarbonamide',
    displayName: 'Azodicarbonamide',
    eNumbers: ['E927a'],
    synonyms: {
      en: ['azodicarbonamide'],
      fr: ['azodicarbonamide'],
      de: ['azodicarbonamid'],
      es: ['azodicarbonamida'],
      it: ['azodicarbonammide'],
      ro: ['azodicarbonamida', 'azodicarbonamidă'],
      aliases: ['ins 927a', 'e 927a', 'ada']
    },
    functionalClass: 'flour_treatment_agent',
    jurisdictions: {
      EU: jur('prohibited', 'Not authorized as a food additive in the EU.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('prohibited', 'Not authorized as a food additive in UK foods.', 'Retained Regulation (EC) No 1333/2008 (GB)', null),
      US: jur('permitted_with_conditions', 'Permitted as an aging/bleaching agent in cereal flour up to 45 ppm.', '21 CFR 172.806', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Flour bleaching/dough conditioning agent not authorized in EU or UK foods; permitted up to 45 ppm in US flour.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'partially_hydrogenated_oil',
    displayName: 'Partially Hydrogenated Oil',
    eNumbers: [],
    synonyms: {
      en: ['partially hydrogenated oil', 'partially hydrogenated vegetable oil', 'partially hydrogenated soybean oil', 'partially hydrogenated palm oil', 'partially hydrogenated cottonseed oil'],
      fr: ['huile partiellement hydrogenee', 'huile partiellement hydrogénée', 'graisse partiellement hydrogenee'],
      de: ['teilweise gehartetes pflanzenfett', 'teilweise gehärtetes pflanzenöl', 'teilweise gehartetes ol'],
      es: ['aceite parcialmente hidrogenado', 'grasa parcialmente hidrogenada'],
      it: ['olio parzialmente idrogenato', 'grassi parzialmente idrogenati'],
      ro: ['ulei partial hidrogenat', 'ulei parțial hidrogenat', 'grasimi partial hidrogenate'],
      aliases: ['pho']
    },
    functionalClass: 'fat_or_oil',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Industrial trans fats are strictly capped at 2 g per 100 g of fat in EU retail foods.', 'Commission Regulation (EU) 2019/649', '2021-04-02'),
      UK: jur('permitted_with_conditions', 'Subject to strict trans-fat limits and UK food safety standards.', 'Retained Regulation (EC) No 1925/2006', null),
      US: jur('authorization_revoked_or_phaseout', 'US FDA revoked GRAS status for partially hydrogenated oils as primary source of artificial trans fat.', 'US FDA Final Determination (80 FR 34650 / 21 CFR 184)', '2018-06-18')
    },
    informationalProfile: ['processing_consideration', 'dietary_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Primary source of industrial trans fats; US FDA revoked GRAS status and EU law caps industrial trans fats at 2 g per 100 g of fat. Distinct from fully hydrogenated oils.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'fully_hydrogenated_oil',
    displayName: 'Fully Hydrogenated Oil',
    eNumbers: [],
    synonyms: {
      en: ['fully hydrogenated oil', 'fully hydrogenated vegetable oil', 'fully hydrogenated rapeseed oil', 'fully hydrogenated palm oil', 'fully hydrogenated soybean oil'],
      fr: ['huile totalement hydrogenee', 'huile entièrement hydrogénée'],
      de: ['vollstandig gehartetes pflanzenfett', 'vollständig gehärtetes pflanzenöl'],
      es: ['aceite totalmente hidrogenado'],
      it: ['olio completamente idrogenato'],
      ro: ['ulei total hidrogenat', 'ulei complet hidrogenat'],
      aliases: []
    },
    functionalClass: 'fat_or_oil',
    jurisdictions: {
      EU: jur('permitted', 'Permitted; full hydrogenation converts unsaturated fats to saturated fats rather than industrial trans fats.', 'Regulation (EU) No 1169/2011 (mandatory labeling)', null),
      UK: jur('permitted', 'Permitted with mandatory hydrogenation labeling.', 'Retained Regulation (EU) No 1169/2011', null),
      US: jur('permitted', 'Permitted; distinct from partially hydrogenated oils.', 'US FDA Trans Fat Guidance', null)
    },
    informationalProfile: ['processing_consideration', 'dietary_consideration'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Chemically distinct from partially hydrogenated oil; converts oil to saturated fat rather than industrial trans fat, though it indicates refined processing.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  // E216 intentionally kept out of definitive prohibition pending dedicated legal-source audit (Plan Section 4.1 & 8.3)
  {
    id: 'e216_propylparaben',
    displayName: 'Propylparaben',
    eNumbers: ['E216'],
    synonyms: {
      en: ['propylparaben', 'propyl p-hydroxybenzoate'],
      fr: ['propylparabene', 'p-hydroxybenzoate de propyle'],
      de: ['propylparaben'],
      es: ['propilparabeno'],
      it: ['propilparabene'],
      ro: ['propilparaben'],
      aliases: ['ins 216', 'e 216']
    },
    functionalClass: 'preservative',
    jurisdictions: {
      EU: jur('unknown', 'Pending dedicated legal-source audit of current scope and food-category applicability before definitive status assignment.', 'Audit required', null),
      UK: jur('unknown', 'Pending dedicated legal-source audit.', 'Audit required', null),
      US: jur('unknown', 'Pending dedicated legal-source audit (federal vs. state provisions).', 'Audit required', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'not_assessed',
    userExplanation: 'Synthetic paraben preservative; regulatory scope is marked pending dedicated legal-source audit in this database version.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },

  // --- EU Annex V Warning-Label Colorants ("Southampton Six") ---
  {
    id: 'e102_tartrazine_yellow5',
    displayName: 'Yellow 5 (Tartrazine)',
    eNumbers: ['E102'],
    synonyms: {
      en: ['yellow 5', 'yellow no 5', 'yellow no. 5', 'fd&c yellow 5', 'fd&c yellow no. 5', 'tartrazine'],
      fr: ['tartrazine'],
      de: ['tartrazin'],
      es: ['tartrazina', 'tartracina'],
      it: ['tartrazina'],
      ro: ['tartrazina', 'tartrazină'],
      aliases: ['ins 102', 'e 102', 'ci 19140']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted with maximum limits; requires mandatory label warning: "may have an adverse effect on activity and attention in children".', 'Regulation (EC) No 1333/2008 Article 24 & Annex V', '2010-07-20'),
      UK: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory behavioral warning label.', 'Retained Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      US: jur('permitted_with_conditions', 'Permitted as a certified color additive; must be specifically declared on food labels.', '21 CFR 74.705', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration', 'sensitivity_or_allergen'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Synthetic yellow dye. Legally permitted in the EU and UK subject to maximum limits and a mandatory child-activity warning label; permitted in the US.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e104_quinoline_yellow',
    displayName: 'Quinoline Yellow',
    eNumbers: ['E104'],
    synonyms: {
      en: ['quinoline yellow'],
      fr: ['jaune de quinoleine', 'jaune de quinoléine'],
      de: ['chinolingelb'],
      es: ['amarillo de quinoleina'],
      it: ['giallo di chinolina'],
      ro: ['galben de chinolina', 'galben de chinolină'],
      aliases: ['ins 104', 'e 104']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory Annex V child-activity warning label.', 'Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      UK: jur('permitted_with_conditions', 'Permitted with mandatory Annex V warning label.', 'Retained Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      US: jur('prohibited', 'Not listed as an approved color additive for US foods.', '21 CFR Part 74', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Synthetic yellow dye requiring a warning label in the EU/UK and not approved for food use in the US.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e110_sunset_yellow_yellow6',
    displayName: 'Yellow 6 (Sunset Yellow FCF)',
    eNumbers: ['E110'],
    synonyms: {
      en: ['yellow 6', 'yellow no 6', 'yellow no. 6', 'fd&c yellow 6', 'fd&c yellow no. 6', 'sunset yellow', 'sunset yellow fcf'],
      fr: ['jaune orange s', 'jaune orangé s'],
      de: ['gelborange s'],
      es: ['amarillo ocaso fcf', 'amarillo anaranjado s'],
      it: ['giallo tramonto fcf'],
      ro: ['galben portocaliu s'],
      aliases: ['ins 110', 'e 110', 'ci 15985']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory Annex V child-activity warning label.', 'Regulation (EC) No 1333/2008 Article 24 & Annex V', '2010-07-20'),
      UK: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory Annex V warning label.', 'Retained Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      US: jur('permitted_with_conditions', 'Permitted as a batch-certified color additive in foods.', '21 CFR 74.706', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Synthetic orange-yellow dye. Permitted in the EU/UK with a mandatory behavioral warning label and permitted in US foods.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e122_azorubine',
    displayName: 'Azorubine (Carmoisine)',
    eNumbers: ['E122'],
    synonyms: {
      en: ['azorubine', 'carmoisine'],
      fr: ['azorubine', 'carmoisine'],
      de: ['azorubin'],
      es: ['azorrubina', 'carmoisina'],
      it: ['azorubina'],
      ro: ['azorubina', 'azorubină'],
      aliases: ['ins 122', 'e 122']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory Annex V child-activity warning label.', 'Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      UK: jur('permitted_with_conditions', 'Permitted with mandatory Annex V warning label.', 'Retained Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      US: jur('prohibited', 'Not authorized as a color additive for US foods.', '21 CFR Part 74', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Synthetic red dye permitted in the EU/UK with a mandatory Annex V warning label; not authorized for food use in the US.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e124_ponceau4r',
    displayName: 'Ponceau 4R',
    eNumbers: ['E124'],
    synonyms: {
      en: ['ponceau 4r', 'cochineal red a'],
      fr: ['ponceau 4r', 'rouge cochenille a'],
      de: ['cochenillerot a', 'ponceau 4r'],
      es: ['ponceau 4r', 'rojo cochinilla a'],
      it: ['ponceau 4r'],
      ro: ['ponceau 4r', 'rosu ponceau'],
      aliases: ['ins 124', 'e 124']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory Annex V child-activity warning label.', 'Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      UK: jur('permitted_with_conditions', 'Permitted with mandatory Annex V warning label.', 'Retained Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      US: jur('prohibited', 'Not authorized as a color additive for US foods.', '21 CFR Part 74', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Synthetic red dye permitted in the EU/UK with a mandatory Annex V warning label; not authorized for food use in the US.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e129_allura_red_red40',
    displayName: 'Red 40 (Allura Red AC)',
    eNumbers: ['E129'],
    synonyms: {
      en: ['red 40', 'red no 40', 'red no. 40', 'fd&c red 40', 'fd&c red no. 40', 'allura red', 'allura red ac'],
      fr: ['rouge allura ac'],
      de: ['allurarot ac'],
      es: ['rojo allura ac'],
      it: ['rosso allura ac'],
      ro: ['rosu allura ac', 'roșu allura ac'],
      aliases: ['ins 129', 'e 129', 'ci 16035']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory Annex V child-activity warning label.', 'Regulation (EC) No 1333/2008 Article 24 & Annex V', '2010-07-20'),
      UK: jur('permitted_with_conditions', 'Permitted with maximum limits and mandatory Annex V warning label.', 'Retained Regulation (EC) No 1333/2008 Annex V', '2010-07-20'),
      US: jur('permitted_with_conditions', 'Permitted as a batch-certified color additive in foods.', '21 CFR 74.340', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Synthetic red dye. Legally permitted in the EU/UK subject to a mandatory behavioral warning label and permitted in US foods.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },

  // --- Permitted Additives with Statutory Limits or Ongoing Scrutiny ---
  {
    id: 'e133_brilliant_blue_blue1',
    displayName: 'Blue 1 (Brilliant Blue FCF)',
    eNumbers: ['E133'],
    synonyms: {
      en: ['blue 1', 'blue no 1', 'blue no. 1', 'fd&c blue 1', 'fd&c blue no. 1', 'brilliant blue', 'brilliant blue fcf'],
      fr: ['bleu brillant fcf'],
      de: ['brillantblau fcf'],
      es: ['azul brillante fcf'],
      it: ['blu brillante fcf'],
      ro: ['albastru stralucitor fcf', 'albastru strălucitor fcf'],
      aliases: ['ins 133', 'e 133', 'ci 42090']
    },
    functionalClass: 'colorant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted under standard food-category maximum limits (not part of the Annex V Southampton Six warning list).', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Permitted under standard maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Permitted as a batch-certified color additive in foods.', '21 CFR 74.101', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Synthetic blue dye permitted with maximum limits in the EU, UK, and US. Does not carry the EU Annex V behavioral warning label.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e250_sodium_nitrite',
    displayName: 'Sodium Nitrite',
    eNumbers: ['E250'],
    synonyms: {
      en: ['sodium nitrite'],
      fr: ['nitrite de sodium'],
      de: ['natriumnitrit'],
      es: ['nitrito sodico', 'nitrito de sodio'],
      it: ['nitrito di sodio'],
      ro: ['nitrit de sodiu'],
      aliases: ['ins 250', 'e 250']
    },
    functionalClass: 'preservative',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted in specified cured meat products with lowered statutory maximum limits to balance botulism prevention and nitrosamine formation.', 'Commission Regulation (EU) 2023/2108', '2025-10-09'),
      UK: jur('permitted_with_conditions', 'Permitted in cured meats under statutory maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Permitted in cured meat/poultry/fish under strict ppm limits to prevent Clostridium botulinum.', '21 CFR 172.175', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration', 'dietary_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Curing preservative used in processed meats to prevent botulism. Strictly regulated with maximum limits due to nitrosamine considerations.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e251_sodium_nitrate',
    displayName: 'Sodium Nitrate',
    eNumbers: ['E251'],
    synonyms: {
      en: ['sodium nitrate'],
      fr: ['nitrate de sodium'],
      de: ['natriumnitrat'],
      es: ['nitrato sodico', 'nitrato de sodio'],
      it: ['nitrato di sodio'],
      ro: ['nitrat de sodiu'],
      aliases: ['ins 251', 'e 251']
    },
    functionalClass: 'preservative',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted in specific cured meats and aged cheeses under statutory maximum limits.', 'Commission Regulation (EU) 2023/2108', '2025-10-09'),
      UK: jur('permitted_with_conditions', 'Permitted under category maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Permitted in cured meats under strict ppm limits.', '21 CFR 172.170', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration', 'dietary_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Curing preservative permitted in specific cured meats and cheeses under strict statutory limits.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e320_bha',
    displayName: 'BHA (Butylated Hydroxyanisole)',
    eNumbers: ['E320'],
    synonyms: {
      en: ['bha', 'butylated hydroxyanisole'],
      fr: ['bha', 'butylhydroxyanisole'],
      de: ['bha', 'butylhydroxyanisol'],
      es: ['bha', 'butilhidroxianisol'],
      it: ['bha', 'butilidrossianisolo'],
      ro: ['bha', 'butilhidroxianisol'],
      aliases: ['ins 320', 'e 320']
    },
    functionalClass: 'antioxidant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted as an antioxidant in specified fat/oil categories under strict maximum limits.', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Permitted in specified categories under maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Permitted up to 0.02% of total fat/oil content in specified foods.', '21 CFR 172.110', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Synthetic antioxidant used to prevent rancidity in fats and oils; permitted under strict limits in the EU, UK, and US.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e321_bht',
    displayName: 'BHT (Butylated Hydroxytoluene)',
    eNumbers: ['E321'],
    synonyms: {
      en: ['bht', 'butylated hydroxytoluene'],
      fr: ['bht', 'butylhydroxytoluene'],
      de: ['bht', 'butylhydroxytoluol'],
      es: ['bht', 'butilhidroxitolueno'],
      it: ['bht', 'butilidrossitoluene'],
      ro: ['bht', 'butilhidroxitoluen'],
      aliases: ['ins 321', 'e 321']
    },
    functionalClass: 'antioxidant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted as an antioxidant in specific categories under maximum limits.', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Permitted under category maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Permitted up to statutory ppm limits in specific fats, oils, and cereals.', '21 CFR 172.115', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Synthetic antioxidant permitted under maximum limits in the EU, UK, and US to stabilize oils and packaged foods.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e319_tbhq',
    displayName: 'TBHQ (Tertiary-Butylhydroquinone)',
    eNumbers: ['E319'],
    synonyms: {
      en: ['tbhq', 'tertiary butylhydroquinone', 'tert-butylhydroquinone'],
      fr: ['tbhq', 'butylhydroquinone tertiaire'],
      de: ['tbhq', 'tert-butylhydrochinon'],
      es: ['tbhq', 'terbutilhidroquinona'],
      it: ['tbhq', 'terz-butilidrochinone'],
      ro: ['tbhq', 'tert-butilhidrochinona'],
      aliases: ['ins 319', 'e 319']
    },
    functionalClass: 'antioxidant',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted as an antioxidant in specified fat/oil categories under maximum limits.', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Permitted in specified categories under maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Permitted up to 0.02% of oil/fat content.', '21 CFR 172.185', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Synthetic antioxidant used to stabilize refined oils and packaged snacks; permitted under statutory limits in the EU, UK, and US.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e211_sodium_benzoate',
    displayName: 'Sodium Benzoate',
    eNumbers: ['E211'],
    synonyms: {
      en: ['sodium benzoate'],
      fr: ['benzoate de sodium'],
      de: ['natriumbenzoat'],
      es: ['benzoato sodico', 'benzoato de sodio'],
      it: ['benzoato di sodio'],
      ro: ['benzoat de sodiu'],
      aliases: ['ins 211', 'e 211']
    },
    functionalClass: 'preservative',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted in specified acidic foods and drinks under maximum limits.', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Permitted under maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'GRAS up to 0.1% in foods.', '21 CFR 184.1733', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Preservative permitted with limits across EU, UK, and US acidic beverages and condiments.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e202_potassium_sorbate',
    displayName: 'Potassium Sorbate',
    eNumbers: ['E202'],
    synonyms: {
      en: ['potassium sorbate'],
      fr: ['sorbate de potassium'],
      de: ['kaliumsorbat'],
      es: ['sorbato potasico', 'sorbato de potasio'],
      it: ['sorbato di potassio'],
      ro: ['sorbat de potasiu'],
      aliases: ['ins 202', 'e 202']
    },
    functionalClass: 'preservative',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted under category maximum limits.', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Permitted under category maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS preservative in foods.', '21 CFR 182.3640', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Common mold- and yeast-inhibiting preservative permitted in EU, UK, and US foods.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e220_sulfites',
    displayName: 'Sulfites / Sulphur Dioxide',
    eNumbers: ['E220', 'E221', 'E222', 'E223', 'E224', 'E226', 'E227', 'E228'],
    synonyms: {
      en: ['sulphur dioxide', 'sulfur dioxide', 'sulfites', 'sulphites', 'sodium metabisulfite', 'potassium metabisulfite'],
      fr: ['dioxyde de soufre', 'sulfites', 'anhydride sulfureux'],
      de: ['schwefeldioxid', 'sulfite'],
      es: ['dioxido de azufre', 'sulfitos'],
      it: ['anidride solforosa', 'solfiti'],
      ro: ['dioxid de sulf', 'sulfiti', 'sulfiți'],
      aliases: ['ins 220', 'e 220', 'e 223', 'e 224']
    },
    functionalClass: 'preservative',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted under limits; mandatory allergen declaration above 10 mg/kg or 10 mg/L.', 'Regulation (EU) No 1169/2011 Annex II', null),
      UK: jur('permitted_with_conditions', 'Mandatory allergen declaration above 10 mg/kg or 10 mg/L.', 'Retained Regulation (EU) No 1169/2011', null),
      US: jur('permitted_with_conditions', 'Permitted with mandatory declaration at >= 10 ppm; prohibited on fresh raw produce intended to be served raw.', '21 CFR 101.100(a)(4)', null)
    },
    informationalProfile: ['additive_function', 'sensitivity_or_allergen'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Preservatives requiring mandatory allergen/sensitivity labeling above 10 ppm due to potential reactions in sulfite-sensitive individuals.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e407_carrageenan',
    displayName: 'Carrageenan',
    eNumbers: ['E407', 'E407a'],
    synonyms: {
      en: ['carrageenan', 'processed eucheuma seaweed'],
      fr: ['carraghenanes', 'carraghénanes'],
      de: ['carrageen'],
      es: ['carragenanos', 'carragenina'],
      it: ['carragenina'],
      ro: ['caragenan'],
      aliases: ['ins 407', 'e 407']
    },
    functionalClass: 'thickener_or_stabilizer',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted in many food categories; prohibited in infant formula under EU rules.', 'Regulation (EC) No 1333/2008 / EFSA 2018', null),
      UK: jur('permitted_with_conditions', 'Permitted in general foods; restricted in infant formula.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'Permitted as a food stabilizer/thickener.', '21 CFR 172.620', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Seaweed-derived thickener/stabilizer permitted in general foods in EU, UK, and US (not permitted in EU infant formula).',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e433_polysorbate80',
    displayName: 'Polysorbate 80',
    eNumbers: ['E433'],
    synonyms: {
      en: ['polysorbate 80', 'polyoxyethylene sorbitan monooleate'],
      fr: ['polysorbate 80'],
      de: ['polysorbat 80'],
      es: ['polisorbato 80'],
      it: ['polisorbato 80'],
      ro: ['polisorbat 80'],
      aliases: ['ins 433', 'e 433']
    },
    functionalClass: 'emulsifier',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted as an emulsifier in specified categories under maximum limits.', 'Regulation (EC) No 1333/2008 Annex II', null),
      UK: jur('permitted_with_conditions', 'Permitted under maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Permitted in specified foods under maximum limits.', '21 CFR 172.840', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Synthetic emulsifier permitted under maximum limits in the EU, UK, and US; indicative of industrial formulation.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e466_carboxymethylcellulose',
    displayName: 'Carboxymethylcellulose (CMC)',
    eNumbers: ['E466'],
    synonyms: {
      en: ['carboxymethylcellulose', 'sodium carboxymethylcellulose', 'cellulose gum'],
      fr: ['carboxymethylcellulose', 'gomme cellulosique'],
      de: ['carboxymethylcellulose', 'cellulosegummi'],
      es: ['carboximetilcelulosa', 'goma de celulosa'],
      it: ['carbossimetilcellulosa'],
      ro: ['carboximetilceluloza', 'guma de celuloza'],
      aliases: ['ins 466', 'e 466', 'cmc']
    },
    functionalClass: 'thickener_or_stabilizer',
    jurisdictions: {
      EU: jur('permitted', 'Permitted as a food thickener/stabilizer.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted as a food thickener/stabilizer.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS thickener/stabilizer.', '21 CFR 182.1745', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Modified cellulose thickener permitted across the EU, UK, and US; commonly used in processed textures.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e621_msg',
    displayName: 'Monosodium Glutamate (MSG)',
    eNumbers: ['E621'],
    synonyms: {
      en: ['monosodium glutamate', 'msg'],
      fr: ['glutamate monosodique', 'glutamate de sodium'],
      de: ['mononatriumglutamat', 'natriumglutamat'],
      es: ['glutamato monosodico', 'glutamato monosódico'],
      it: ['glutammato monosodico'],
      ro: ['glutamat monosodic', 'monoglutamat de sodiu'],
      aliases: ['ins 621', 'e 621']
    },
    functionalClass: 'flavor_enhancer',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted under group maximum limits for glutamates.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted_with_conditions', 'Permitted under group maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS flavor enhancer; must be declared on ingredient lists when added.', '21 CFR 182.1', null)
    },
    informationalProfile: ['additive_function', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Umami flavor enhancer permitted in the EU, UK, and US; commonly associated with savory processed foods.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e950_acesulfame_k',
    displayName: 'Acesulfame K',
    eNumbers: ['E950'],
    synonyms: {
      en: ['acesulfame k', 'acesulfame potassium', 'acesulfame-k'],
      fr: ['acesulfame k', 'acésulfame k'],
      de: ['acesulfam k', 'acesulfam-k'],
      es: ['acesulfamo k', 'acesulfamo potasico'],
      it: ['acesulfame k'],
      ro: ['acesulfam k', 'acesulfam de potasiu'],
      aliases: ['ins 950', 'e 950']
    },
    functionalClass: 'non_sugar_sweetener',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted as a non-sugar sweetener under category maximum limits.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted_with_conditions', 'Permitted under category maximum limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'Approved high-intensity sweetener.', '21 CFR 172.800', null)
    },
    informationalProfile: ['additive_function', 'dietary_consideration', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'High-intensity non-sugar sweetener permitted in EU, UK, and US foods.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e951_aspartame',
    displayName: 'Aspartame',
    eNumbers: ['E951'],
    synonyms: {
      en: ['aspartame'],
      fr: ['aspartame'],
      de: ['aspartam'],
      es: ['aspartamo'],
      it: ['aspartame'],
      ro: ['aspartam'],
      aliases: ['ins 951', 'e 951']
    },
    functionalClass: 'non_sugar_sweetener',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted under limits; requires phenylalanine source warning label.', 'Regulation (EC) No 1333/2008 / (EU) No 1169/2011', null),
      UK: jur('permitted_with_conditions', 'Permitted with phenylalanine warning label.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted_with_conditions', 'Approved sweetener; requires phenylalanine statement for PKU.', '21 CFR 172.804', null)
    },
    informationalProfile: ['additive_function', 'dietary_consideration', 'sensitivity_or_allergen'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Non-sugar sweetener permitted across EU, UK, and US within ADI limits; carries mandatory phenylalanine labeling for individuals with PKU.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e955_sucralose',
    displayName: 'Sucralose',
    eNumbers: ['E955'],
    synonyms: {
      en: ['sucralose'],
      fr: ['sucralose'],
      de: ['sucralose'],
      es: ['sucralosa'],
      it: ['sucralosio'],
      ro: ['sucraloza', 'sucraloză'],
      aliases: ['ins 955', 'e 955']
    },
    functionalClass: 'non_sugar_sweetener',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted as a non-sugar sweetener under category limits.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted_with_conditions', 'Permitted under category limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'Approved high-intensity sweetener.', '21 CFR 172.831', null)
    },
    informationalProfile: ['additive_function', 'dietary_consideration', 'processing_consideration'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Non-sugar sweetener permitted in EU, UK, and US foods within established ADI limits.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'hfcs_glucose_fructose_syrup',
    displayName: 'High-Fructose Corn Syrup / Glucose-Fructose Syrup',
    eNumbers: [],
    synonyms: {
      en: ['high fructose corn syrup', 'high-fructose corn syrup', 'hfcs', 'glucose-fructose syrup', 'glucose fructose syrup', 'fructose-glucose syrup'],
      fr: ['sirop de glucose-fructose', 'sirop de glucose fructose', 'sirop de mais riche en fructose'],
      de: ['glukose-fruktose-sirup', 'glucose-fructose-sirup', 'fruktose-glukose-sirup'],
      es: ['jarabe de glucosa y fructosa', 'jarabe de maiz de alta fructosa'],
      it: ['sciroppo di glucosio-fruttosio', 'sciroppo di glucosio fruttosio'],
      ro: ['sirop de glucoza-fructoza', 'sirop de glucoză-fructoză'],
      aliases: []
    },
    functionalClass: 'sweetener_caloric',
    jurisdictions: {
      EU: jur('permitted', 'Permitted caloric sweetener.', 'EU Food Law', null),
      UK: jur('permitted', 'Permitted caloric sweetener.', 'UK Food Law', null),
      US: jur('permitted', 'GRAS caloric sweetener.', '21 CFR 184.1866', null)
    },
    informationalProfile: ['dietary_consideration', 'processing_consideration'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Refined free-sugar syrup; legally permitted everywhere, noted for dietary free-sugar and processing awareness.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'added_sugar',
    displayName: 'Sugar',
    eNumbers: [],
    synonyms: {
      en: ['sugar', 'cane sugar', 'white sugar', 'brown sugar', 'sucrose', 'invert sugar'],
      fr: ['sucre', 'sucre de canne'],
      de: ['zucker', 'rohrzucker'],
      es: ['azucar', 'azúcar', 'azucar de cana'],
      it: ['zucchero', 'zucchero di canna'],
      ro: ['zahar', 'zahăr', 'zahar din trestie'],
      aliases: []
    },
    functionalClass: 'sweetener_caloric',
    jurisdictions: {
      EU: jur('permitted', 'Permitted standard caloric sweetener.', 'EU Food Law', null),
      UK: jur('permitted', 'Permitted standard caloric sweetener.', 'UK Food Law', null),
      US: jur('permitted', 'Permitted standard caloric sweetener.', 'US FDA', null)
    },
    informationalProfile: ['dietary_consideration'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard caloric sweetener; noted as a dietary consideration especially when listed among top ingredients.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'palm_oil',
    displayName: 'Palm Oil',
    eNumbers: [],
    synonyms: {
      en: ['palm oil', 'palm fat', 'refined palm oil'],
      fr: ['huile de palme', 'graisse de palme'],
      de: ['palmol', 'palmöl', 'palmfett'],
      es: ['aceite de palma', 'grasa de palma'],
      it: ['olio di palma', 'grasso di palma'],
      ro: ['ulei de palmier', 'grasime de palmier'],
      aliases: []
    },
    functionalClass: 'fat_or_oil',
    jurisdictions: {
      EU: jur('permitted', 'Permitted vegetable oil; specific oil origin must be named on EU labels.', 'Regulation (EU) No 1169/2011', null),
      UK: jur('permitted', 'Permitted vegetable oil.', 'UK Food Labeling Regulations', null),
      US: jur('permitted', 'Permitted vegetable oil.', 'US FDA', null)
    },
    informationalProfile: ['dietary_consideration', 'processing_consideration'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Saturated-fat-rich vegetable oil frequently used in processed foods; legally permitted across jurisdictions.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'maltodextrin',
    displayName: 'Maltodextrin',
    eNumbers: [],
    synonyms: {
      en: ['maltodextrin'],
      fr: ['maltodextrine'],
      de: ['maltodextrin'],
      es: ['maltodextrina'],
      it: ['maltodestrina', 'maltodestrine'],
      ro: ['maltodextrina', 'maltodextrină'],
      aliases: []
    },
    functionalClass: 'carbohydrate_bulking',
    jurisdictions: {
      EU: jur('permitted', 'Permitted processed starch derivative.', 'EU Food Law', null),
      UK: jur('permitted', 'Permitted processed starch derivative.', 'UK Food Law', null),
      US: jur('permitted', 'GRAS starch hydrolysis product.', '21 CFR 184.1444', null)
    },
    informationalProfile: ['processing_consideration', 'dietary_consideration'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Highly processed starch derivative used as a bulking agent or carrier; permitted across jurisdictions.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'artificial_or_natural_flavors',
    displayName: 'Flavors / Flavorings',
    eNumbers: [],
    synonyms: {
      en: ['artificial flavor', 'artificial flavors', 'artificial flavour', 'artificial flavours', 'natural flavor', 'natural flavors', 'natural flavour', 'natural flavouring', 'flavoring', 'flavouring'],
      fr: ['arome', 'arôme', 'aromes', 'arômes', 'arome naturel', 'arôme naturel', 'arome artificiel'],
      de: ['aroma', 'aromen', 'naturliches aroma', 'natürliches aroma'],
      es: ['aroma', 'aromas', 'aroma natural', 'saborizante artificial'],
      it: ['aroma', 'aromi', 'aroma naturale', 'aromi naturali'],
      ro: ['aroma', 'aromă', 'arome', 'aroma naturala', 'arome naturale'],
      aliases: []
    },
    functionalClass: 'flavoring',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Regulated under EU flavourings legislation; specific sub-components are typically grouped under umbrella terms.', 'Regulation (EC) No 1334/2008', null),
      UK: jur('permitted_with_conditions', 'Regulated under retained flavourings legislation.', 'Retained Regulation (EC) No 1334/2008', null),
      US: jur('permitted_with_conditions', 'Permitted under umbrella labeling rules.', '21 CFR 101.22', null)
    },
    informationalProfile: ['processing_consideration'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Umbrella flavoring declaration permitted by law; individual aromatic compounds are not itemized on packaging.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },

  // --- Chemically Distinct Mineral Salts & Buffers (CRITICAL: never conflate!) ---
  {
    id: 'e340ii_dipotassium_phosphate',
    displayName: 'Dipotassium Phosphate',
    eNumbers: ['E340', 'E340ii'],
    synonyms: {
      en: ['dipotassium phosphate', 'potassium phosphate', 'dipotassium hydrogen phosphate'],
      fr: ['phosphate dipotassique'],
      de: ['dikaliumphosphat', 'kaliumphosphat'],
      es: ['fosfato dipotasico', 'fosfato dipotásico'],
      it: ['fosfato dipotassico'],
      ro: ['fosfat dipotasic'],
      aliases: ['ins 340ii', 'e 340', 'e 340ii']
    },
    functionalClass: 'acidity_regulator',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted under group maximum limits for phosphates.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted_with_conditions', 'Permitted under phosphate group limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS acidity regulator / stabilizer.', '21 CFR 182.6285', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Potassium-based acidity regulator/buffer commonly used in barista plant drinks; chemically distinct from dicalcium phosphate.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e341ii_dicalcium_phosphate',
    displayName: 'Dicalcium Phosphate',
    eNumbers: ['E341', 'E341ii'],
    synonyms: {
      en: ['dicalcium phosphate', 'calcium phosphate', 'dicalcium hydrogen phosphate'],
      fr: ['phosphate dicalcique', 'phosphate de calcium'],
      de: ['dicalciumphosphat', 'calciumphosphat'],
      es: ['fosfato dicalcico', 'fosfato dicálcico', 'fosfato de calcio'],
      it: ['fosfato dicalcico', 'fosfato di calcio'],
      ro: ['fosfat dicalcic', 'fosfat de calciu'],
      aliases: ['ins 341ii', 'e 341', 'e 341ii']
    },
    functionalClass: 'mineral_salt_or_stabilizer',
    jurisdictions: {
      EU: jur('permitted_with_conditions', 'Permitted under group maximum limits for phosphates.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted_with_conditions', 'Permitted under phosphate group limits.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS calcium source / stabilizer.', '21 CFR 182.1217', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Calcium-based mineral salt and stabilizer; chemically distinct from dipotassium phosphate.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e170_calcium_carbonate',
    displayName: 'Calcium Carbonate',
    eNumbers: ['E170'],
    synonyms: {
      en: ['calcium carbonate'],
      fr: ['carbonate de calcium'],
      de: ['calciumcarbonat'],
      es: ['carbonato calcico', 'carbonato de calcio'],
      it: ['carbonato di calcio'],
      ro: ['carbonat de calciu'],
      aliases: ['ins 170', 'e 170']
    },
    functionalClass: 'mineral_salt_or_acidity_regulator',
    jurisdictions: {
      EU: jur('permitted', 'Permitted mineral salt / acidity regulator.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted mineral salt / acidity regulator.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS calcium fortification salt.', '21 CFR 184.1191', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Common calcium fortification mineral and acidity regulator.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },

  // --- Standard Additives (Non-mutually exclusive with ingredient role) ---
  {
    id: 'e322_lecithin',
    displayName: 'Lecithin',
    eNumbers: ['E322'],
    synonyms: {
      en: ['lecithin', 'lecithins', 'soy lecithin', 'soya lecithin', 'sunflower lecithin', 'rapeseed lecithin'],
      fr: ['lecithine', 'lécithine', 'lecithines', 'lecithine de soja', 'lecithine de tournesol'],
      de: ['lecithin', 'lecithine', 'sojalecithin', 'sonnenblumenlecithin'],
      es: ['lecitina', 'lecitinas', 'lecitina de soja', 'lecitina de girasol'],
      it: ['lecitina', 'lecitine', 'lecitina di soia', 'lecitina di girasole'],
      ro: ['lecitina', 'lecitină', 'lecitina din soia', 'lecitina din floarea soarelui'],
      aliases: ['ins 322', 'e 322']
    },
    functionalClass: 'emulsifier',
    jurisdictions: {
      EU: jur('permitted', 'Permitted emulsifier (quantum satis).', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted emulsifier.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS emulsifier.', '21 CFR 184.1400', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Widely permitted emulsifier (commonly derived from soy or sunflower); functions both as an ingredient and as an additive (E322).',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e330_citric_acid',
    displayName: 'Citric Acid',
    eNumbers: ['E330'],
    synonyms: {
      en: ['citric acid'],
      fr: ['acide citrique'],
      de: ['citronensaure', 'citronensäure', 'zitronensaure', 'zitronensäure'],
      es: ['acido citrico', 'ácido cítrico'],
      it: ['acido citrico'],
      ro: ['acid citric'],
      aliases: ['ins 330', 'e 330']
    },
    functionalClass: 'acidity_regulator',
    jurisdictions: {
      EU: jur('permitted', 'Permitted acidity regulator (quantum satis).', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted acidity regulator.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS acidity regulator.', '21 CFR 184.1033', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Widely permitted organic acid used for acidity regulation and flavor.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e300_ascorbic_acid',
    displayName: 'Ascorbic Acid (Vitamin C)',
    eNumbers: ['E300'],
    synonyms: {
      en: ['ascorbic acid', 'vitamin c'],
      fr: ['acide ascorbique', 'vitamine c'],
      de: ['ascorbinsaure', 'ascorbinsäure', 'vitamin c'],
      es: ['acido ascorbico', 'ácido ascórbico', 'vitamina c'],
      it: ['acido ascorbico', 'vitamina c'],
      ro: ['acid ascorbic', 'vitamina c'],
      aliases: ['ins 300', 'e 300']
    },
    functionalClass: 'antioxidant',
    jurisdictions: {
      EU: jur('permitted', 'Permitted antioxidant / vitamin.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted antioxidant / vitamin.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS antioxidant / nutrient.', '21 CFR 182.3013', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Vitamin C used as a nutrient or antioxidant to prevent browning.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e440_pectin',
    displayName: 'Pectin',
    eNumbers: ['E440'],
    synonyms: {
      en: ['pectin', 'pectins', 'fruit pectin'],
      fr: ['pectine', 'pectines'],
      de: ['pektin', 'pektine'],
      es: ['pectina', 'pectinas'],
      it: ['pectina', 'pectine'],
      ro: ['pectina', 'pectină'],
      aliases: ['ins 440', 'e 440']
    },
    functionalClass: 'gelling_agent',
    jurisdictions: {
      EU: jur('permitted', 'Permitted fruit-derived gelling agent.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted gelling agent.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS gelling agent.', '21 CFR 184.1588', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Plant-derived dietary fiber used as a gelling and thickening agent.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'e500_sodium_bicarbonate',
    displayName: 'Sodium Bicarbonate (Baking Soda)',
    eNumbers: ['E500', 'E500ii'],
    synonyms: {
      en: ['sodium bicarbonate', 'baking soda', 'sodium hydrogen carbonate'],
      fr: ['bicarbonate de sodium', 'carbonate acide de sodium'],
      de: ['natriumhydrogencarbonat', 'natron'],
      es: ['bicarbonato de sodio', 'bicarbonato sodico'],
      it: ['bicarbonato di sodio'],
      ro: ['bicarbonat de sodiu'],
      aliases: ['ins 500ii', 'e 500', 'e 500ii']
    },
    functionalClass: 'raising_agent',
    jurisdictions: {
      EU: jur('permitted', 'Permitted raising agent / acidity regulator.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted raising agent.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'GRAS leavening agent.', '21 CFR 184.1736', null)
    },
    informationalProfile: ['additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Standard leavening agent and acidity regulator (baking soda).',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },

  // --- Standard Whole / Staple Food Ingredients (never labeled "healthy", strictly "standard_food_ingredient") ---
  {
    id: 'water',
    displayName: 'Water',
    eNumbers: [],
    synonyms: { en: ['water', 'filtered water', 'spring water'], fr: ['eau'], de: ['wasser'], es: ['agua'], it: ['acqua'], ro: ['apa', 'apă'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      UK: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      US: jur('permitted', 'Standard food ingredient.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard food ingredient.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'oat',
    displayName: 'Oats',
    eNumbers: [],
    synonyms: { en: ['oat', 'oats', 'whole grain oats', 'rolled oats', 'oat base'], fr: ['avoine', 'flocons d avoine'], de: ['hafer', 'haferflocken'], es: ['avena'], it: ['avena'], ro: ['ovaz', 'ovăz'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard food ingredient (gluten-containing cereal unless certified gluten-free).', 'Regulation (EU) No 1169/2011', null),
      UK: jur('permitted', 'Standard food ingredient.', 'UK Food Law', null),
      US: jur('permitted', 'Standard food ingredient.', 'US FDA', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard grain ingredient.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'almond',
    displayName: 'Almonds',
    eNumbers: [],
    synonyms: { en: ['almond', 'almonds', 'roasted almonds'], fr: ['amande', 'amandes'], de: ['mandel', 'mandeln'], es: ['almendra', 'almendras'], it: ['mandorla', 'mandorle'], ro: ['migdale', 'migdala'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard food ingredient; mandatory tree-nut allergen declaration.', 'Regulation (EU) No 1169/2011 Annex II', null),
      UK: jur('permitted', 'Mandatory tree-nut allergen declaration.', 'UK Food Law', null),
      US: jur('permitted', 'Major tree-nut allergen.', 'FALCPA', null)
    },
    informationalProfile: ['standard_food_ingredient', 'sensitivity_or_allergen'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Standard nut ingredient; regulated major tree-nut allergen.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'milk_dairy',
    displayName: 'Milk',
    eNumbers: [],
    synonyms: { en: ['milk', 'whole milk', 'cow milk', 'raw milk', 'pasteurized milk', 'skimmed milk', 'skim milk'], fr: ['lait', 'lait entier', 'lait cru', 'lait ecreme'], de: ['milch', 'vollmilch', 'magermilch'], es: ['leche', 'leche entera', 'leche desnatada'], it: ['latte', 'latte intero'], ro: ['lapte', 'lapte integral', 'lapte de vaca'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard dairy ingredient; mandatory milk allergen declaration.', 'Regulation (EU) No 1169/2011 Annex II', null),
      UK: jur('permitted', 'Mandatory milk allergen declaration.', 'UK Food Law', null),
      US: jur('permitted', 'Major milk allergen.', 'FALCPA', null)
    },
    informationalProfile: ['standard_food_ingredient', 'sensitivity_or_allergen'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Standard dairy ingredient; regulated milk allergen.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'salt',
    displayName: 'Salt',
    eNumbers: [],
    synonyms: { en: ['salt', 'sea salt', 'table salt', 'iodized salt'], fr: ['sel', 'sel marin'], de: ['salz', 'meersalz', 'speisesalz'], es: ['sal', 'sal marina'], it: ['sale', 'sale marino'], ro: ['sare', 'sare de mare'], aliases: [] },
    functionalClass: 'seasoning',
    jurisdictions: {
      EU: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      UK: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      US: jur('permitted', 'Standard food ingredient.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient', 'dietary_consideration'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard culinary ingredient; sodium intake is a dietary consideration.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'rapeseed_oil',
    displayName: 'Rapeseed / Canola Oil',
    eNumbers: [],
    synonyms: { en: ['rapeseed oil', 'canola oil'], fr: ['huile de colza'], de: ['rapsol', 'rapsöl'], es: ['aceite de colza', 'aceite de canola'], it: ['olio di colza'], ro: ['ulei de rapita', 'ulei de rapiță'], aliases: [] },
    functionalClass: 'fat_or_oil',
    jurisdictions: {
      EU: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null),
      UK: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null),
      US: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard plant oil; chemically distinct from sunflower oil and palm oil.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'sunflower_oil',
    displayName: 'Sunflower Oil',
    eNumbers: [],
    synonyms: { en: ['sunflower oil', 'high oleic sunflower oil'], fr: ['huile de tournesol'], de: ['sonnenblumenol', 'sonnenblumenöl'], es: ['aceite de girasol'], it: ['olio di girasole', 'olio di semi di girasole'], ro: ['ulei de floarea soarelui', 'ulei de floarea-soarelui'], aliases: [] },
    functionalClass: 'fat_or_oil',
    jurisdictions: {
      EU: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null),
      UK: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null),
      US: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard plant oil; chemically distinct from rapeseed oil and olive oil.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'olive_oil',
    displayName: 'Olive Oil',
    eNumbers: [],
    synonyms: { en: ['olive oil', 'extra virgin olive oil'], fr: ['huile d olive', 'huile d\'olive', 'huile d olive vierge extra'], de: ['olivenol', 'olivenöl'], es: ['aceite de oliva', 'aceite de oliva virgen extra'], it: ['olio di oliva', 'olio extravergine di oliva'], ro: ['ulei de masline', 'ulei de măsline'], aliases: [] },
    functionalClass: 'fat_or_oil',
    jurisdictions: {
      EU: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null),
      UK: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null),
      US: jur('permitted', 'Standard vegetable oil.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard culinary oil.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'wheat_flour',
    displayName: 'Wheat Flour',
    eNumbers: [],
    synonyms: { en: ['wheat flour', 'enriched wheat flour', 'whole wheat flour'], fr: ['farine de ble', 'farine de blé'], de: ['weizenmehl'], es: ['harina de trigo'], it: ['farina di grano tenero', 'farina di frumento'], ro: ['faina de grau', 'făină de grâu'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard cereal ingredient; gluten allergen.', 'Regulation (EU) No 1169/2011 Annex II', null),
      UK: jur('permitted', 'Standard cereal ingredient; gluten allergen.', 'UK Food Law', null),
      US: jur('permitted', 'Major wheat allergen.', 'FALCPA', null)
    },
    informationalProfile: ['standard_food_ingredient', 'sensitivity_or_allergen'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Standard cereal flour; contains regulated wheat/gluten allergen.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'cocoa',
    displayName: 'Cocoa',
    eNumbers: [],
    synonyms: { en: ['cocoa', 'cocoa powder', 'cocoa mass', 'cocoa butter', 'fat-reduced cocoa'], fr: ['cacao', 'poudre de cacao', 'pate de cacao', 'beurre de cacao'], de: ['kakao', 'kakaopulver', 'kakaomasse', 'kakaobutter'], es: ['cacao', 'manteca de cacao'], it: ['cacao', 'burro di cacao'], ro: ['cacao', 'unt de cacao'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      UK: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      US: jur('permitted', 'Standard food ingredient.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard plant-derived ingredient.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'hazelnuts',
    displayName: 'Hazelnuts',
    eNumbers: [],
    synonyms: { en: ['hazelnut', 'hazelnuts'], fr: ['noisette', 'noisettes'], de: ['haselnuss', 'haselnusse', 'haselnüsse'], es: ['avellana', 'avellanas'], it: ['nocciola', 'nocciole'], ro: ['alune de padure', 'alune de pădure'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard food ingredient; mandatory tree-nut allergen declaration.', 'Regulation (EU) No 1169/2011 Annex II', null),
      UK: jur('permitted', 'Mandatory tree-nut allergen declaration.', 'UK Food Law', null),
      US: jur('permitted', 'Major tree-nut allergen.', 'FALCPA', null)
    },
    informationalProfile: ['standard_food_ingredient', 'sensitivity_or_allergen'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Standard nut ingredient; regulated tree-nut allergen.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'tomatoes',
    displayName: 'Tomatoes',
    eNumbers: [],
    synonyms: { en: ['tomato', 'tomatoes', 'tomato paste', 'tomato puree'], fr: ['tomate', 'tomates', 'puree de tomates'], de: ['tomate', 'tomaten', 'tomatenmark'], es: ['tomate', 'tomates'], it: ['pomodoro', 'pomodori', 'polpa di pomodoro'], ro: ['rosii', 'roșii', 'pasta de tomate'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      UK: jur('permitted', 'Standard food ingredient.', 'General Food Law', null),
      US: jur('permitted', 'Standard food ingredient.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard vegetable/fruit ingredient.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'vitamin_d2',
    displayName: 'Vitamin D2 (Ergocalciferol)',
    eNumbers: [],
    synonyms: { en: ['vitamin d2', 'ergocalciferol'], fr: ['vitamine d2'], de: ['vitamin d2'], es: ['vitamina d2'], it: ['vitamina d2'], ro: ['vitamina d2'], aliases: [] },
    functionalClass: 'vitamin_or_mineral',
    jurisdictions: {
      EU: jur('permitted', 'Permitted vitamin fortification.', 'Regulation (EC) No 1925/2006', null),
      UK: jur('permitted', 'Permitted vitamin fortification.', 'UK Food Law', null),
      US: jur('permitted', 'Permitted nutrient fortification.', '21 CFR 184.1950', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Vitamin D2 fortification nutrient.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'vitamin_b12',
    displayName: 'Vitamin B12 (Cyanocobalamin)',
    eNumbers: [],
    synonyms: { en: ['vitamin b12', 'cyanocobalamin'], fr: ['vitamine b12'], de: ['vitamin b12'], es: ['vitamina b12'], it: ['vitamina b12'], ro: ['vitamina b12'], aliases: [] },
    functionalClass: 'vitamin_or_mineral',
    jurisdictions: {
      EU: jur('permitted', 'Permitted vitamin fortification.', 'Regulation (EC) No 1925/2006', null),
      UK: jur('permitted', 'Permitted vitamin fortification.', 'UK Food Law', null),
      US: jur('permitted', 'Permitted nutrient fortification.', '21 CFR 184.1945', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Vitamin B12 fortification nutrient.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'riboflavin_b2',
    displayName: 'Riboflavin (Vitamin B2)',
    eNumbers: ['E101'],
    synonyms: { en: ['riboflavin', 'vitamin b2'], fr: ['riboflavine', 'vitamine b2'], de: ['riboflavin', 'vitamin b2'], es: ['riboflavina', 'vitamina b2'], it: ['riboflavina', 'vitamina b2'], ro: ['riboflavina', 'vitamina b2'], aliases: ['ins 101', 'e 101'] },
    functionalClass: 'vitamin_or_mineral',
    jurisdictions: {
      EU: jur('permitted', 'Permitted vitamin / natural yellow colorant.', 'Regulation (EC) No 1333/2008', null),
      UK: jur('permitted', 'Permitted vitamin / colorant.', 'Retained Regulation (EC) No 1333/2008', null),
      US: jur('permitted', 'Permitted nutrient / colorant.', '21 CFR 184.1695', null)
    },
    informationalProfile: ['standard_food_ingredient', 'additive_function'],
    evidenceLevel: 'authority_assessment',
    userExplanation: 'Vitamin B2, also used as a natural yellow food colorant (E101).',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'beef',
    displayName: 'Beef',
    eNumbers: [],
    synonyms: { en: ['beef', 'ground beef', 'beef steak'], fr: ['boeuf', 'bœuf', 'viande bovine'], de: ['rindfleisch', 'rind'], es: ['carne de vacuno', 'ternera', 'res'], it: ['carne bovina', 'manzo'], ro: ['carne de vita', 'carne de vită'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard animal food ingredient (EU hormone ban applies to EU-produced/imported beef).', 'Directive 96/22/EC', null),
      UK: jur('permitted', 'Standard animal food ingredient.', 'UK Food Law', null),
      US: jur('permitted', 'Standard animal food ingredient.', 'USDA FSIS', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'statutory_rule',
    userExplanation: 'Standard animal protein ingredient.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  },
  {
    id: 'ferments_cultures',
    displayName: 'Lactic Ferments / Live Cultures',
    eNumbers: [],
    synonyms: { en: ['lactic ferments', 'live cultures', 'cheese cultures', 'rennet', 'starter cultures'], fr: ['ferments lactiques', 'presure', 'présure'], de: ['milchsaurekulturen', 'milchsäurekulturen', 'lab'], es: ['fermentos lacticos', 'fermentos lácticos', 'cuajo'], it: ['fermenti lattici', 'caglio'], ro: ['fermenti lactici', 'cheag'], aliases: [] },
    functionalClass: 'whole_food',
    jurisdictions: {
      EU: jur('permitted', 'Standard dairy fermentation ingredient.', 'General Food Law', null),
      UK: jur('permitted', 'Standard dairy fermentation ingredient.', 'General Food Law', null),
      US: jur('permitted', 'Standard dairy fermentation ingredient.', 'General Food Law', null)
    },
    informationalProfile: ['standard_food_ingredient'],
    evidenceLevel: 'consensus_guidance',
    userExplanation: 'Standard fermentation cultures or coagulant used in dairy products.',
    lastReviewedDate: LAST_REVIEWED_DEFAULT
  }
];

export function normalizeLookupKey(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeENumber(text) {
  const m = String(text || '').trim().match(/^(?:e|ins)[\s\-]?(\d{3,4}[a-z]{0,2})$/i);
  if (!m) return null;
  return `E${m[1].toLowerCase()}`;
}

// Build fast lookup indices once at module load
const BY_ENUMBER = new Map();
const BY_SYNONYM = new Map();
const BY_ID = new Map();

for (const entry of INGREDIENT_DB) {
  BY_ID.set(entry.id, entry);
  for (const code of entry.eNumbers) {
    BY_ENUMBER.set(code.toLowerCase(), entry);
  }
  const allSyn = [
    entry.displayName,
    ...(entry.synonyms.en || []),
    ...(entry.synonyms.fr || []),
    ...(entry.synonyms.de || []),
    ...(entry.synonyms.es || []),
    ...(entry.synonyms.it || []),
    ...(entry.synonyms.ro || []),
    ...(entry.synonyms.aliases || [])
  ];
  for (const syn of allSyn) {
    const key = normalizeLookupKey(syn);
    if (key) BY_SYNONYM.set(key, entry);
  }
}

export function lookupIngredientById(id) {
  return BY_ID.get(id) || null;
}

/**
 * Resolves a single ingredient name and/or additive code against the knowledge base.
 * Prefers exact E-number match, then exact normalized synonym match, then safe multi-word phrase match.
 */
export function lookupIngredient(rawName, additiveCode = null) {
  if (additiveCode) {
    const normCode = normalizeENumber(additiveCode);
    if (normCode && BY_ENUMBER.has(normCode.toLowerCase())) {
      return BY_ENUMBER.get(normCode.toLowerCase());
    }
  }

  const directCode = normalizeENumber(rawName);
  if (directCode && BY_ENUMBER.has(directCode.toLowerCase())) {
    return BY_ENUMBER.get(directCode.toLowerCase());
  }

  // Check embedded E-code in text e.g. "colorant e129"
  const embeddedCodeMatch = String(rawName || '').match(/\b(?:e|ins)[\s\-]?(\d{3,4}[a-z]{0,2})\b/i);
  if (embeddedCodeMatch) {
    const code = `e${embeddedCodeMatch[1].toLowerCase()}`;
    if (BY_ENUMBER.has(code)) return BY_ENUMBER.get(code);
  }

  const key = normalizeLookupKey(rawName);
  if (!key) return null;

  if (BY_SYNONYM.has(key)) return BY_SYNONYM.get(key);

  // Guard: never let "fully hydrogenated" match "partially hydrogenated" or vice versa
  // Check longest synonym substring boundary match for phrases >= 5 chars
  let best = null;
  let bestLen = 0;
  for (const [synKey, entry] of BY_SYNONYM.entries()) {
    if (synKey.length < 4) continue;
    if (synKey.length <= bestLen) continue;
    const re = new RegExp(`(?:^|\\s)${synKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s)`);
    if (re.test(key)) {
      best = entry;
      bestLen = synKey.length;
    }
  }
  return best;
}

/**
 * Derives jurisdiction-aware UI display metadata without conflating regulatory status
 * and informational/dietary profile into a single misleading tier.
 * When `market` is `'unknown'`, never substitutes EU or another arbitrary jurisdiction.
 * @param {object|null} entry
 * @param {'EU'|'US'|'UK'|'unknown'} market
 */
export function deriveIngredientDisplay(entry, market = 'unknown') {
  const safeMarket = ['EU', 'US', 'UK'].includes(market) ? market : 'unknown';

  const profileLabels = {
    processing_consideration: 'Processing note',
    dietary_consideration: 'Dietary note',
    sensitivity_or_allergen: 'Allergen / Sensitivity',
    additive_function: 'Additive function',
    standard_food_ingredient: 'Standard ingredient',
    unclassified: 'Unclassified'
  };

  if (!entry) {
    return {
      market: safeMarket,
      regulatoryStatus: 'unknown',
      regulatoryBadge: 'Unclassified',
      regulatorySeverity: 'neutral', // 'high' | 'medium' | 'low' | 'neutral'
      informationalProfile: ['unclassified'],
      informationalBadges: ['Review manually'],
      otherJurisdictionNotice: null,
      citation: null,
      conditions: null,
      explanation: 'Not in VeriFood curated database — review manually.'
    };
  }

  // If regulatory market is unknown, preserve informational profile & cross-jurisdiction
  // facts without classifying under an arbitrary default jurisdiction.
  if (safeMarket === 'unknown') {
    const prohibitedElsewhere = Object.entries(entry.jurisdictions)
      .filter(([, info]) => info.status === 'prohibited' || info.status === 'authorization_revoked_or_phaseout')
      .map(([code]) => code);

    return {
      market: 'unknown',
      regulatoryStatus: 'not_evaluated',
      regulatoryBadge: 'Market Required',
      regulatorySeverity: 'neutral',
      informationalProfile: [...entry.informationalProfile],
      informationalBadges: entry.informationalProfile.map((p) => profileLabels[p] || p),
      otherJurisdictionNotice: prohibitedElsewhere.length > 0
        ? `Prohibited or revoked in: ${prohibitedElsewhere.join(', ')}`
        : null,
      citation: null,
      conditions: null,
      effectiveDate: null,
      lastReviewedDate: entry.lastReviewedDate,
      evidenceLevel: entry.evidenceLevel,
      explanation: `${entry.userExplanation} Select a regulatory market (EU, UK, or US) to apply market-specific classification.`
    };
  }

  const j = entry.jurisdictions[safeMarket] || { status: 'unknown', conditions: null, citation: null };
  let regulatoryBadge = 'Permitted';
  let regulatorySeverity = 'low';

  if (j.status === 'prohibited') {
    regulatoryBadge = `Prohibited (${safeMarket})`;
    regulatorySeverity = 'high';
  } else if (j.status === 'authorization_revoked_or_phaseout') {
    regulatoryBadge = `Revoked / Phase-out (${safeMarket})`;
    regulatorySeverity = 'high';
  } else if (j.status === 'permitted_with_conditions') {
    regulatoryBadge = `Permitted with Conditions (${safeMarket})`;
    regulatorySeverity = 'medium';
  } else if (j.status === 'unknown' || j.status === 'not_evaluated') {
    regulatoryBadge = `Status Unverified (${safeMarket})`;
    regulatorySeverity = 'neutral';
  }

  // Surface cross-jurisdiction prohibitions factually without claiming it's illegal in selected market
  const prohibitedElsewhere = Object.entries(entry.jurisdictions)
    .filter(([code, info]) => code !== safeMarket && (info.status === 'prohibited' || info.status === 'authorization_revoked_or_phaseout'))
    .map(([code]) => code);

  const otherJurisdictionNotice = prohibitedElsewhere.length > 0
    ? `Prohibited or revoked in: ${prohibitedElsewhere.join(', ')}`
    : null;

  return {
    market: safeMarket,
    regulatoryStatus: j.status,
    regulatoryBadge,
    regulatorySeverity,
    informationalProfile: [...entry.informationalProfile],
    informationalBadges: entry.informationalProfile.map((p) => profileLabels[p] || p),
    otherJurisdictionNotice,
    citation: j.citation || null,
    conditions: j.conditions || null,
    effectiveDate: j.effectiveDate || null,
    lastReviewedDate: j.lastReviewedDate || entry.lastReviewedDate,
    evidenceLevel: entry.evidenceLevel,
    explanation: entry.userExplanation
  };
}
