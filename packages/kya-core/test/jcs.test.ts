import { describe, expect, it } from 'vitest';
import { canonicalize, jcsSha256 } from '../src/index.js';

// Code points are spelled out with String.fromCodePoint so the vectors survive any tooling.
const ch = (...cps: number[]): string => String.fromCodePoint(...cps);

describe('RFC 8785 canonical JSON', () => {
  it('sorts members by UTF-16 code units (RFC 8785 section 3.2.3 example)', () => {
    const input: Record<string, string> = {
      [ch(0x20ac)]: 'Euro Sign',
      [ch(0x0d)]: 'Carriage Return',
      [ch(0xfb33)]: 'Hebrew Letter Dalet With Dagesh',
      '1': 'One',
      [ch(0x1f600)]: 'Emoji: Grinning Face',
      [ch(0x80)]: 'Control',
      [ch(0xf6)]: 'Latin Small Letter O With Diaeresis',
    };
    const text = canonicalize(input);
    const order = [
      'Carriage Return',
      'One',
      'Control',
      'Latin Small Letter O With Diaeresis',
      'Euro Sign',
      'Emoji: Grinning Face',
      'Hebrew Letter Dalet With Dagesh',
    ].map((v) => text.indexOf(v));
    expect(order.every((pos) => pos > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('serializes numbers, strings and literals as in RFC 8785 section 3.2.4', () => {
    const bs = ch(0x5c); // backslash
    const q = ch(0x22); // double quote
    const input = {
      // eslint-disable-next-line no-loss-of-precision -- the RFC's own test vector
      numbers: [333333333.33333329, 1e30, 4.5, 2e-3, 0.000000000000000000000000001],
      string: `${ch(0x20ac)}$${ch(0x0f)}${ch(0x0a)}A'${ch(0x42)}${q}${bs}${bs}${q}/`,
      literals: [null, true, false],
    };
    const expected =
      '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
      `"string":"${ch(0x20ac)}$${bs}u000f${bs}nA'B${bs}${q}${bs}${bs}${bs}${bs}${bs}${q}/"}`;
    expect(canonicalize(input)).toBe(expected);
  });

  it('is independent of key order and whitespace', () => {
    const a = { b: 1, a: { d: [1, 2], c: 'x' } };
    const b = JSON.parse('{ "a": { "c": "x", "d": [1,2] }, "b": 1 }') as unknown;
    expect(canonicalize(a)).toBe(canonicalize(b));
    expect(jcsSha256(a)).toBe(jcsSha256(b));
  });

  it('refuses what JSON cannot carry exactly', () => {
    expect(() => canonicalize({ a: undefined })).toThrow(/undefined/);
    expect(() => canonicalize({ a: 1n })).toThrow(/bigint/);
    expect(() => canonicalize({ a: Number.NaN })).toThrow(/non-finite/);
    expect(() => canonicalize({ a: new Date(0) })).toThrow(/plain objects/);
    expect(() => canonicalize({ a: ch(0xd800) })).toThrow(/surrogate/);
    expect(() => canonicalize({ a: `x${ch(0xdc00)}` })).toThrow(/surrogate/);
    expect(canonicalize({ a: ch(0x1f600) })).toBe(`{"a":"${ch(0x1f600)}"}`);
  });
});
