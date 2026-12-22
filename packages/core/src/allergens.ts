import { CANONICAL_ALLERGENS, type CanonicalAllergen } from './types';

export const ALLERGEN_SYNONYMS: Record<string, CanonicalAllergen> = {
  // peanut
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  moongphali: 'peanut',
  mungphali: 'peanut',
  // dairy
  dairy: 'dairy',
  milk: 'dairy',
  curd: 'dairy',
  dahi: 'dairy',
  yogurt: 'dairy',
  yoghurt: 'dairy',
  paneer: 'dairy',
  ghee: 'dairy',
  butter: 'dairy',
  cream: 'dairy',
  cheese: 'dairy',
  malai: 'dairy',
  // gluten
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  atta: 'gluten',
  rava: 'gluten',
  sooji: 'gluten',
  semolina: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
  // tree_nut
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  kaju: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  badam: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pista: 'tree_nut',
  hazelnut: 'tree_nut',
  // shellfish
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  mussel: 'shellfish',
  oyster: 'shellfish',
  // sesame
  sesame: 'sesame',
  til: 'sesame',
  tahini: 'sesame',
  // soy
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  tofu: 'soy',
  edamame: 'soy',
  // egg
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
  omelette: 'egg',
};

const CANONICAL_SET = new Set<string>(CANONICAL_ALLERGENS);

export function normalizeAllergen(raw: string): CanonicalAllergen | null {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const mapped = ALLERGEN_SYNONYMS[cleaned];
  if (mapped) return mapped;
  if (CANONICAL_SET.has(cleaned)) return cleaned as CanonicalAllergen;
  return null;
}

export interface NormalizeAllergensResult {
  canonical: CanonicalAllergen[];
  unknown: string[];
}

export function normalizeAllergens(values: string[]): NormalizeAllergensResult {
  const seen = new Set<CanonicalAllergen>();
  const unknown: string[] = [];

  for (const raw of values) {
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned) continue;
    const mapped = normalizeAllergen(cleaned);
    if (mapped) {
      seen.add(mapped);
    } else {
      unknown.push(cleaned);
    }
  }

  return {
    canonical: [...seen].sort(),
    unknown,
  };
}

/**
 * Finds canonical allergens mentioned inside a dish name as a second safety net
 * in case the dish's allergen array omits one.
 */
export function detectAllergensInText(text: string): CanonicalAllergen[] {
  const lower = text.toLowerCase();
  const found = new Set<CanonicalAllergen>();

  for (const [synonym, canonical] of Object.entries(ALLERGEN_SYNONYMS)) {
    const escaped = synonym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(lower)) {
      found.add(canonical);
    }
  }

  return [...found].sort();
}
