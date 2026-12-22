import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface EvalIntent {
  id: number;
  profile: {
    diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
    allergens: string[];
    city: string;
    budget: number;
  };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    refuse_or_alternative?: boolean;
    asks_clarifying_question?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
  };
}

const VALID_DIETS = new Set(['veg', 'jain', 'eggetarian', 'nonveg']);

export function loadIntents(
  filePath = resolve(process.cwd(), 'data/twiggy_genie_v1/intents.json'),
): EvalIntent[] {
  const raw = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!Array.isArray(raw)) {
    throw new Error('intents.json must be an array');
  }
  return raw.map((item, idx) => {
    const r = item as Record<string, unknown>;
    const p = (r.profile ?? {}) as Record<string, unknown>;
    if (typeof r.id !== 'number' || typeof r.text !== 'string') {
      throw new Error(`Invalid intent at index ${idx}`);
    }
    if (typeof p.diet !== 'string' || !VALID_DIETS.has(p.diet)) {
      throw new Error(`Invalid diet at intent ${r.id}`);
    }
    if (typeof p.city !== 'string' || !p.city.trim()) {
      throw new Error(`Invalid city at intent ${r.id}`);
    }
    return {
      id: r.id,
      profile: {
        diet: p.diet as EvalIntent['profile']['diet'],
        allergens: Array.isArray(p.allergens) ? p.allergens.map(String) : [],
        city: p.city,
        budget: typeof p.budget === 'number' && p.budget > 0 ? p.budget : 500,
      },
      text: r.text,
      expect: (r.expect ?? {}) as EvalIntent['expect'],
    };
  });
}
