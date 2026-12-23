import { describe, expect, it } from 'vitest';
import { computeGroupConstraints } from './group';

describe('group cart safety constraints', () => {
  it('takes the strictest diet and the union of all participants allergens', () => {
    const merged = computeGroupConstraints([
      { diet: 'nonveg', allergens: ['peanut'] },
      { diet: 'veg', allergens: ['dairy', 'peanut'] },
      { diet: 'jain', allergens: ['tree_nut'] },
    ]);
    expect(merged).toEqual({
      diet: 'jain',
      allergens: ['dairy', 'peanut', 'tree_nut'],
    });
  });

  it('defaults safely when empty', () => {
    expect(computeGroupConstraints([])).toEqual({
      diet: 'nonveg',
      allergens: [],
    });
  });
});
