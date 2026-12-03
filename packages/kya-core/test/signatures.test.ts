import { describe, expect, it } from 'vitest';
import { parseSignatureMap, serializeAccountSignaturesForContract } from '../src/index.js';

const sig = (byte: string) => byte.repeat(64);

describe('account signature maps', () => {
  it('serializes one key the way the registry service documents it: 01 00 01 00 00 || sig', () => {
    const bytes = serializeAccountSignaturesForContract({ 0: { 0: sig('ab') } });
    expect(Buffer.from(bytes.subarray(0, 5)).toString('hex')).toBe('0100010000');
    expect(bytes.length).toBe(5 + 64);
  });

  it('orders credentials and keys by index', () => {
    const bytes = serializeAccountSignaturesForContract({
      1: { 2: sig('22'), 0: sig('20') },
      0: { 0: sig('00') },
    });
    const hex = Buffer.from(bytes).toString('hex');
    expect(hex.startsWith('02' + '00' + '01' + '00' + '00' + sig('00'))).toBe(true);
    expect(hex).toContain('01' + '02' + '00' + '00' + sig('20') + '02' + '00' + sig('22'));
  });

  it('parses only well-formed maps', () => {
    expect(parseSignatureMap({ 0: { 0: sig('ab') } })).toEqual({ 0: { 0: sig('ab') } });
    expect(parseSignatureMap({})).toBeUndefined();
    expect(parseSignatureMap({ 0: { 0: 'zz' } })).toBeUndefined();
    expect(parseSignatureMap({ 0: { 0: sig('ab') + '00' } })).toBeUndefined();
    expect(parseSignatureMap({ x: { 0: sig('ab') } })).toBeUndefined();
    expect(parseSignatureMap([sig('ab')])).toBeUndefined();
    expect(parseSignatureMap('0:0')).toBeUndefined();
  });
});
