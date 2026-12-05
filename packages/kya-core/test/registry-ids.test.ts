import { describe, expect, it } from 'vitest';
import { RegistryReader } from '../src/registry/reader.js';

describe('CIS-8004 token ids', () => {
  it('renders u64 little-endian hex like the spec example (10 -> 0a00000000000000)', () => {
    expect(RegistryReader.tokenIdFromNumber(10)).toBe('0a00000000000000');
    expect(RegistryReader.tokenIdFromNumber(0n)).toBe('0000000000000000');
    expect(RegistryReader.tokenIdFromNumber(1650)).toBe('7206000000000000');
  });

  it('renders the registry ids without Buffer, and reads them back', () => {
    const cases: Array<[bigint, string]> = [
      [0n, '0000000000000000'],
      [1679n, '8f06000000000000'],
      [1697n, 'a106000000000000'],
      [2n ** 64n - 1n, 'ffffffffffffffff'],
    ];
    for (const [n, hex] of cases) {
      expect(RegistryReader.tokenIdFromNumber(n)).toBe(hex);
      expect(RegistryReader.tokenIdToNumber(hex)).toBe(n);
    }
  });

  it('round-trips', () => {
    for (const n of [0n, 1n, 255n, 256n, 1650n, 2n ** 63n]) {
      expect(RegistryReader.tokenIdToNumber(RegistryReader.tokenIdFromNumber(n))).toBe(n);
    }
  });

  it('rejects anything that is not 8 bytes of lowercase hex', () => {
    expect(() => RegistryReader.tokenIdToNumber('0A00000000000000')).toThrow();
    expect(() => RegistryReader.tokenIdToNumber('0a000000')).toThrow();
    expect(() => RegistryReader.tokenIdToNumber('1650')).toThrow();
  });
});
