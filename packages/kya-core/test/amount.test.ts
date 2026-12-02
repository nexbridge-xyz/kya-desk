import { describe, expect, it } from 'vitest';
import { formatYen, parseAmount, toDecimalString, yen } from '../src/amount.js';

describe('amounts in the smallest unit', () => {
  it('parses whole and fractional yen', () => {
    expect(parseAmount('0')).toBe(0n);
    expect(parseAmount('5')).toBe(500n);
    expect(parseAmount('1,000.5')).toBe(100050n);
    expect(parseAmount(' 50000.00 ')).toBe(5_000_000n);
  });

  it('rejects negatives, junk and excess precision', () => {
    expect(() => parseAmount('-1')).toThrow();
    expect(() => parseAmount('1e3')).toThrow();
    expect(() => parseAmount('')).toThrow();
    expect(() => parseAmount('0.001')).toThrow(/decimal places/);
  });

  it('formats without losing precision', () => {
    expect(toDecimalString(100050n)).toBe('1000.50');
    expect(toDecimalString(5n)).toBe('0.05');
    expect(formatYen(100_000_000n)).toBe('¥1,000,000.00');
    expect(formatYen(-150n)).toBe('-¥1.50');
  });

  it('round-trips', () => {
    for (const minor of [0n, 1n, 99n, 100n, 123_456_789n]) {
      expect(parseAmount(toDecimalString(minor))).toBe(minor);
    }
  });

  it('converts whole yen', () => {
    expect(yen(500)).toBe(50_000n);
    expect(yen(1_000n)).toBe(100_000n);
    expect(() => yen(1.5)).toThrow();
  });
});
