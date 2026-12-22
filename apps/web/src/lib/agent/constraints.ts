export interface StatedConstraints {
  maxTotal?: number;
  maxEtaMin?: number;
  excludeAllergens: string[];
  diet?: 'jain' | 'veg' | 'eggetarian' | 'nonveg';
  spiceLevel?: number;
}

const ALLERGEN_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:peanuts?|groundnuts?|moongphali)\b/i, 'peanut'],
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:dairy|milk|curd|paneer|ghee|butter|cheese)\b/i, 'dairy'],
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:gluten|wheat|maida|atta)\b/i, 'gluten'],
  [/\bgluten[\s-]?free\b/i, 'gluten'],
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:tree[\s-]?nuts?|cashews?|almonds?|kaju|badam)\b/i, 'tree_nut'],
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:shellfish|prawns?|shrimp|crab)\b/i, 'shellfish'],
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:sesame|til)\b/i, 'sesame'],
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:soy|soya|tofu)\b/i, 'soy'],
  [/\b(?:no|without|allergic to|avoid|bina)\s+(?:eggs?|anda)\b/i, 'egg'],
  [/\bdairy[\s-]?free\b/i, 'dairy'],
  [/\bpeanut[\s-]?free\b/i, 'peanut'],
  [/\bsoy[\s-]?free\b/i, 'soy'],
];

const DIET_STRICTNESS: Record<NonNullable<StatedConstraints['diet']>, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};

/**
 * Extracts explicit constraints from a user message and merges them with prior
 * conversation constraints. Allergens accumulate and are never removed by chat.
 * Diet may only tighten (towards jain).
 */
export function extractConstraints(
  text: string,
  previous: StatedConstraints = { excludeAllergens: [] },
): StatedConstraints {
  const next: StatedConstraints = {
    ...previous,
    excludeAllergens: [...previous.excludeAllergens],
  };

  // Budget: "under ₹300", "under 300", "below rs 400", "max 250"
  const budgetMatch = text.match(
    /\b(?:under|below|within|max|upto|up to|less than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b/i,
  );
  if (budgetMatch?.[1]) {
    next.maxTotal = Number(budgetMatch[1]);
  }

  // ETA: "in 30 minutes", "within 25 min"
  const etaMatch = text.match(
    /\b(?:in|within|under)\s+(\d{1,3})\s*(?:mins?|minutes?)\b/i,
  );
  if (etaMatch?.[1]) {
    next.maxEtaMin = Number(etaMatch[1]);
  }

  // Spice: "spicy" / "teekha"
  if (/\b(?:very spicy|extra spicy)\b/i.test(text)) {
    next.spiceLevel = 4;
  } else if (/\b(?:spicy|teekha|hot)\b/i.test(text)) {
    next.spiceLevel = Math.max(next.spiceLevel ?? 0, 3);
  }

  // Diet (only tighten towards jain)
  let detectedDiet: StatedConstraints['diet'];
  if (/\bjain\b/i.test(text)) detectedDiet = 'jain';
  else if (/\b(?:vegetarian|i['’]?m veg|i am veg|pure veg)\b/i.test(text)) detectedDiet = 'veg';
  else if (/\beggetarian\b/i.test(text)) detectedDiet = 'eggetarian';

  if (detectedDiet) {
    if (!next.diet || DIET_STRICTNESS[detectedDiet] < DIET_STRICTNESS[next.diet]) {
      next.diet = detectedDiet;
    }
  }

  // Allergens accumulate
  const set = new Set(next.excludeAllergens);
  for (const [regex, canonical] of ALLERGEN_PATTERNS) {
    if (regex.test(text)) set.add(canonical);
  }
  next.excludeAllergens = [...set].sort();

  return next;
}
