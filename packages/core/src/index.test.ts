import { describe, expect, it } from 'vitest';
import { APP_NAME, HIGH_VALUE_THRESHOLD_INR } from './index';

describe('@twiggy/core bootstrap', () => {
  it('exports baseline constants', () => {
    expect(APP_NAME).toBe('Twiggy Genie');
    expect(HIGH_VALUE_THRESHOLD_INR).toBe(2000);
  });
});
