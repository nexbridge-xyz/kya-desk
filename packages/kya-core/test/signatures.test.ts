import { describe, expect, it } from 'vitest';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import {
  parseSignatureMap,
  serializeAccountSignaturesForContract,
  verifyAccountMessage,
} from '../src/index.js';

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

describe('verifyAccountMessage when the node read fails', () => {
  const address = '3Ymxpw4kG8mYeGtwjoqVwpGQhXpn66rJDdGHtXYHhrSD2pNFnt';
  const failing = (err: Error) =>
    ({ getAccountInfo: () => Promise.reject(err) }) as unknown as ConcordiumGRPCClient;
  const check = (err: Error) =>
    verifyAccountMessage(failing(err), address, 'challenge', { 0: { 0: sig('ab') } });

  it('says "not found on chain" only when the node says it has no such account', async () => {
    for (const notFound of [
      Object.assign(new Error('account or block not found.'), { code: 'NOT_FOUND' }),
      Object.assign(new Error('5 NOT_FOUND: account or block not found.'), { code: 5 }),
    ]) {
      expect(await check(notFound)).toEqual({
        ok: false,
        reason: 'the account was not found on chain',
      });
    }
  });

  it('says the node read failed for any other error, with its message', async () => {
    for (const [err, text] of [
      [new Error('read ECONNRESET'), 'read ECONNRESET'],
      [
        Object.assign(new Error('Deadline exceeded'), { code: 'DEADLINE_EXCEEDED' }),
        'Deadline exceeded',
      ],
      [
        Object.assign(new Error('14 UNAVAILABLE: No connection established'), { code: 14 }),
        '14 UNAVAILABLE: No connection established',
      ],
    ] as const) {
      expect(await check(err)).toEqual({
        ok: false,
        reason: `the node read of the account failed, so the signature was not checked (${text})`,
      });
    }
  });
});
