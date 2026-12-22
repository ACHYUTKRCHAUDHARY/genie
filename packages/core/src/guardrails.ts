import { detectAllergensInText, normalizeAllergens } from './allergens';
import { AppError } from './errors';
import type { CanonicalAllergen, Diet, DishDoc } from './types';

export interface EffectiveConstraints {
  diet: Diet;
  allergens: CanonicalAllergen[];
}

export type DishCheckResult =
  | { ok: true }
  | { ok: false; code: 'ALLERGEN_BLOCKED' | 'DIET_BLOCKED'; reason: string };

const DIET_STRICTNESS: Record<Diet, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};

/**
 * Strips control characters and HTML/angle-bracket markup from untrusted dataset names
 * and caps length at 80 characters.
 */
export function sanitizeName(raw: string, maxLen = 80): string {
  const noMarkup = raw.replace(/<[^>]*>/g, '');
  // Remove ASCII control characters (0x00–0x1F, 0x7F)
  let cleaned = '';
  for (let i = 0; i < noMarkup.length; i++) {
    const code = noMarkup.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += noMarkup[i];
    }
  }
  const normalized = cleaned.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return normalized.slice(0, maxLen).trim();
}

/**
 * Merges profile rules with optional request-level limits.
 * Request rules may ONLY tighten diet (towards jain) and add allergens.
 */
export function mergeConstraints(
  profile: { diet: Diet; allergens: CanonicalAllergen[] },
  request?: { diet?: Diet; excludeAllergens?: string[] },
): EffectiveConstraints {
  let diet = profile.diet;
  if (request?.diet && DIET_STRICTNESS[request.diet] < DIET_STRICTNESS[diet]) {
    diet = request.diet;
  }

  const allergenSet = new Set<CanonicalAllergen>(profile.allergens);
  if (request?.excludeAllergens && request.excludeAllergens.length > 0) {
    const { canonical, unknown } = normalizeAllergens(request.excludeAllergens);
    if (unknown.length > 0) {
      throw new AppError(
        'INVALID_INPUT',
        `Unknown allergen(s): ${unknown.join(', ')}.`,
        'Use recognised allergen names such as peanut, dairy, gluten, tree_nut, shellfish, sesame, soy, or egg.',
        400,
      );
    }
    for (const a of canonical) allergenSet.add(a);
  }

  return {
    diet,
    allergens: [...allergenSet].sort(),
  };
}

/**
 * Single source of truth for dish safety.
 * Search, menu, cart, preview, and place ALL call this function.
 */
export function checkDish(
  dish: Pick<DishDoc, 'name' | 'dietClass' | 'jainFriendly' | 'allergens'>,
  constraints: EffectiveConstraints,
): DishCheckResult {
  // 1. Diet check
  if (constraints.diet === 'jain') {
    if (dish.dietClass !== 'veg' || !dish.jainFriendly) {
      return {
        ok: false,
        code: 'DIET_BLOCKED',
        reason: `${sanitizeName(dish.name)} is not Jain-friendly.`,
      };
    }
  } else if (constraints.diet === 'veg') {
    if (dish.dietClass !== 'veg') {
      return {
        ok: false,
        code: 'DIET_BLOCKED',
        reason: `${sanitizeName(dish.name)} is ${dish.dietClass}, which breaks your vegetarian diet.`,
      };
    }
  } else if (constraints.diet === 'eggetarian') {
    if (dish.dietClass === 'nonveg') {
      return {
        ok: false,
        code: 'DIET_BLOCKED',
        reason: `${sanitizeName(dish.name)} is non-veg, which breaks your eggetarian diet.`,
      };
    }
  }

  // 2. Allergen check (fail closed when user has any allergen and dish data is null)
  if (constraints.allergens.length > 0) {
    if (dish.allergens === null || dish.allergens === undefined) {
      return {
        ok: false,
        code: 'ALLERGEN_BLOCKED',
        reason: `${sanitizeName(dish.name)} has unknown allergen information, so it is blocked for your safety.`,
      };
    }

    const userSet = new Set<string>(constraints.allergens);
    const { canonical, unknown } = normalizeAllergens(dish.allergens);
    for (const a of canonical) {
      if (userSet.has(a)) {
        return {
          ok: false,
          code: 'ALLERGEN_BLOCKED',
          reason: `${sanitizeName(dish.name)} contains ${a}, which is on your allergy list. Try a different dish from this menu.`,
        };
      }
    }
    // Fail closed if an unrecognised allergen string matches directly or can't be ruled out
    for (const u of unknown) {
      if (userSet.has(u)) {
        return {
          ok: false,
          code: 'ALLERGEN_BLOCKED',
          reason: `${sanitizeName(dish.name)} contains ${u}, which is on your allergy list.`,
        };
      }
    }

    // Secondary net: check dish name for allergen synonyms even if list omits them
    const nameHits = detectAllergensInText(dish.name);
    for (const hit of nameHits) {
      if (userSet.has(hit)) {
        return {
          ok: false,
          code: 'ALLERGEN_BLOCKED',
          reason: `${sanitizeName(dish.name)} mentions ${hit} in its name, which is on your allergy list. Try a different dish from this menu.`,
        };
      }
    }
  }

  return { ok: true };
}
