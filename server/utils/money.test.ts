import { describe, it, expect } from 'vitest';
import { toPaise, toRupees, percentOf, lineAmount, toQtyMilli } from './money';
import { financialYear } from './numbering';

describe('money', () => {
  it('converts without float drift', () => {
    expect(toPaise('19.99')).toBe(1999);
    expect(toPaise(0.1 + 0.2)).toBe(30);
    expect(toRupees(10050)).toBe('100.50');
  });
  it('rounds percentages half-up', () => {
    expect(percentOf(10101, 500)).toBe(505);
    expect(percentOf(100000, 1800)).toBe(18000);
  });
  it('handles fractional quantities', () => {
    expect(lineAmount(toQtyMilli(1.5), 20000)).toBe(30000);
  });
  it('computes the Indian financial year', () => {
    expect(financialYear(new Date(2026, 3, 1))).toBe('2026-27');
    expect(financialYear(new Date(2027, 2, 31))).toBe('2026-27');
  });
});
