import { describe, expect, it } from 'vitest';
import {
  detectAllergensInText,
  generateRawToken,
  hashToken,
  normalizeAllergen,
  normalizeAllergens,
  parseBearerToken,
  resolveCity,
  SlidingWindowRateLimiter,
  TOKEN_PREFIX,
} from './index';

describe('allergen normalization', () => {
  it.each([
    ['peanuts', 'peanut'],
    ['groundnut', 'peanut'],
    ['moongphali', 'peanut'],
    ['curd', 'dairy'],
    ['paneer', 'dairy'],
    ['ghee', 'dairy'],
    ['butter', 'dairy'],
    ['milk', 'dairy'],
    ['maida', 'gluten'],
    ['atta', 'gluten'],
    ['wheat', 'gluten'],
    ['cashew', 'tree_nut'],
    ['almond', 'tree_nut'],
    ['kaju', 'tree_nut'],
    ['badam', 'tree_nut'],
    ['prawn', 'shellfish'],
    ['shrimp', 'shellfish'],
    ['crab', 'shellfish'],
    ['til', 'sesame'],
    ['soya', 'soy'],
    ['tofu', 'soy'],
    ['eggs', 'egg'],
  ])('maps %s -> %s', (raw, expected) => {
    expect(normalizeAllergen(raw)).toBe(expected);
  });

  it('deduplicates canonical names and reports unknown values', () => {
    const res = normalizeAllergens([' Groundnut ', 'PEANUTS', 'mystery_spice']);
    expect(res.canonical).toEqual(['peanut']);
    expect(res.unknown).toEqual(['mystery_spice']);
  });

  it('detects allergen synonyms in dish names', () => {
    expect(detectAllergensInText('Kaju Paneer Masala')).toEqual(['dairy', 'tree_nut']);
    expect(detectAllergensInText('Prawn Malai Curry')).toEqual(['dairy', 'shellfish']);
  });
});

describe('city resolution', () => {
  it('matches seeded cities case-insensitively', () => {
    expect(resolveCity('bengaluru')).toBe('Bengaluru');
    expect(resolveCity('  MUMBAI ')).toBe('Mumbai');
    expect(resolveCity('Atlantis')).toBeNull();
  });
});

describe('token helpers', () => {
  it('generates prefixed random tokens and stable SHA-256 hashes', () => {
    const t1 = generateRawToken();
    const t2 = generateRawToken();
    expect(t1.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(t1).not.toBe(t2);
    expect(hashToken(t1)).toHaveLength(64);
    expect(hashToken(t1)).toBe(hashToken(t1));
  });

  it('parses bearer Authorization headers strictly', () => {
    expect(parseBearerToken('Bearer twg_abc')).toBe('twg_abc');
    expect(parseBearerToken('bearer twg_abc')).toBe('twg_abc');
    expect(parseBearerToken('Basic abc')).toBeNull();
    expect(parseBearerToken('Bearer')).toBeNull();
    expect(parseBearerToken(null)).toBeNull();
  });
});

describe('SlidingWindowRateLimiter', () => {
  it('enforces limit and resets after window passes', () => {
    const limiter = new SlidingWindowRateLimiter(2, 1000);
    expect(limiter.check('ip1', 0).allowed).toBe(true);
    expect(limiter.check('ip1', 100).allowed).toBe(true);
    const blocked = limiter.check('ip1', 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(limiter.check('ip1', 1200).allowed).toBe(true);
  });
});
