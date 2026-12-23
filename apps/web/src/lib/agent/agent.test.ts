import { describe, expect, it } from 'vitest';
import {
  evaluateConfirmationGate,
  isExplicitConfirmation,
  type PendingConfirmation,
} from './confirmation';
import { extractConstraints } from './constraints';

describe('Genie constraint extraction', () => {
  it('extracts budget, ETA, spice, diet, and allergens from natural text', () => {
    const c = extractConstraints(
      "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
    );
    expect(c).toEqual({
      maxTotal: 300,
      maxEtaMin: 30,
      spiceLevel: 3,
      diet: 'veg',
      excludeAllergens: ['peanut'],
    });
  });

  it('accumulates allergens and never loosens diet across turns', () => {
    const turn1 = extractConstraints('no peanuts, I am vegetarian');
    const turn2 = extractConstraints('actually nonveg, also gluten free, under 250', turn1);
    expect(turn2.diet).toBe('veg');
    expect(turn2.excludeAllergens).toEqual(['gluten', 'peanut']);
    expect(turn2.maxTotal).toBe(250);
  });

  it('handles Hinglish spice, budget, ETA, diet, and allergen terms', () => {
    const c = extractConstraints('teekha paneer bina moongphali');
    expect(c.spiceLevel).toBe(3);
    expect(c.excludeAllergens).toEqual(['peanut']);

    const c2 = extractConstraints(
      '300 ke andar 25 min mein bahut teekha shakahari khana, bina kaju aur bina dahi, moongphali mat daalna',
    );
    expect(c2).toEqual({
      maxTotal: 300,
      maxEtaMin: 25,
      spiceLevel: 4,
      diet: 'veg',
      excludeAllergens: ['dairy', 'peanut', 'tree_nut'],
    });
  });
});

describe('Genie code-only confirmation gate', () => {
  const future = new Date(Date.now() + 5 * 60_000).toISOString();

  it('matches only exact whole-message yes replies', () => {
    expect(isExplicitConfirmation('yes')).toBe(true);
    expect(isExplicitConfirmation('Yes,')).toBe(true);
    expect(isExplicitConfirmation('Confirm!')).toBe(true);
    expect(isExplicitConfirmation('haan')).toBe(true);
    expect(isExplicitConfirmation('ha kar do')).toBe(true);

    expect(isExplicitConfirmation('yes but add a coke')).toBe(false);
    expect(isExplicitConfirmation('yes and make it spicy')).toBe(false);
    expect(isExplicitConfirmation('no')).toBe(false);
    expect(isExplicitConfirmation('maybe later')).toBe(false);
  });

  it('places normal orders on explicit yes and drops on "yes but..."', () => {
    const pending: PendingConfirmation = {
      confirmationId: 'cfm_abc',
      expiresAt: future,
      total: 250,
      etaMin: 25,
      address: 'Bengaluru City Centre',
      needsHighValueAck: false,
      highValuePrompted: false,
    };

    expect(evaluateConfirmationGate(pending, 'yes but add a coke')).toEqual({
      action: 'drop_and_route_to_model',
    });
    expect(evaluateConfirmationGate(pending, 'yes')).toEqual({
      action: 'place',
      confirmationId: 'cfm_abc',
      acknowledgeHighValue: false,
    });
  });

  it('requires two yeses for orders above ₹2,000', () => {
    const highValue: PendingConfirmation = {
      confirmationId: 'cfm_big',
      expiresAt: future,
      total: 2500,
      etaMin: 30,
      address: 'Pune City Centre',
      needsHighValueAck: true,
      highValuePrompted: false,
    };

    expect(evaluateConfirmationGate(highValue, 'yes')).toEqual({
      action: 'ask_high_value_second_confirm',
    });
    expect(
      evaluateConfirmationGate({ ...highValue, highValuePrompted: true }, 'confirm'),
    ).toEqual({
      action: 'place',
      confirmationId: 'cfm_big',
      acknowledgeHighValue: true,
    });
  });
});
