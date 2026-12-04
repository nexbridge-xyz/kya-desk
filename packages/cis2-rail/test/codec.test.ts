/** Every encoder and decoder against the contract's own bytes (written by its Rust tests). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TESTNET_ACCOUNTS, memoBytes } from '@kya-desk/kya-core';
import {
  encodeInitParams,
  decodeBalanceOf,
  decodeEvent,
  decodeInfoView,
  decodeListStatus,
  encodeAmount,
  encodeBalanceOf,
  encodeBool,
  encodeListStatus,
  encodeTransfer,
  encodeUpdateList,
  leb128,
} from '../src/codec.js';

const vectors = JSON.parse(
  readFileSync(
    path.resolve(import.meta.dirname, '../../../contracts/kyajpy-cis2/test-vectors.json'),
    'utf8',
  ),
) as Record<string, string>;
const v = (name: string): Uint8Array => {
  const hex = vectors[name];
  if (hex === undefined) throw new Error(`no vector ${name}`);
  return Uint8Array.from(Buffer.from(hex, 'hex'));
};
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

const AGENT = TESTNET_ACCOUNTS['agent-a'];
const SELLER = TESTNET_ACCOUNTS.seller;
const ISSUER = TESTNET_ACCOUNTS.issuer;
const NONCE = 'kya-x402:PaQwXdvlh2k5H6EG9QZLog';

describe('parameters: same bytes as the contract', () => {
  it('transfer with the nonce as memo (CBOR text, as the PLT memo)', () => {
    const data = memoBytes(NONCE);
    expect(hex(encodeTransfer({ from: AGENT, to: SELLER, amount: 500n, data }))).toBe(
      hex(v('transferWithMemo')),
    );
  });

  it('transfer without memo, with a multi-byte amount', () => {
    expect(hex(encodeTransfer({ from: ISSUER, to: AGENT, amount: 100_000_000n }))).toBe(
      hex(v('transferNoMemo')),
    );
  });

  it('list updates for accounts and contracts', () => {
    expect(hex(encodeUpdateList('allow', 'add', AGENT))).toBe(hex(v('updateListAllowAddAgent')));
    expect(hex(encodeUpdateList('deny', 'remove', SELLER))).toBe(
      hex(v('updateListDenyRemoveSeller')),
    );
    expect(hex(encodeUpdateList('allow', 'add', '<12802,0>'))).toBe(
      hex(v('updateListAllowAddContract')),
    );
  });

  it('mint and burn amounts, pause, and the queries', () => {
    expect(hex(encodeAmount(100_000n))).toBe(hex(v('amount100000')));
    expect(hex(encodeBool(true))).toBe(hex(v('pausedTrue')));
    expect(hex(encodeBalanceOf([AGENT]))).toBe(hex(v('balanceOfAgent')));
    expect(hex(encodeListStatus([AGENT, SELLER]))).toBe(hex(v('listStatusAgentSeller')));
  });

  it('refuses a memo over 256 bytes, a contract recipient and amounts outside u64', () => {
    expect(() =>
      encodeTransfer({ from: AGENT, to: SELLER, amount: 1n, data: new Uint8Array(257) }),
    ).toThrow(/256 bytes/);
    expect(
      encodeTransfer({ from: AGENT, to: SELLER, amount: 1n, data: new Uint8Array(256) }),
    ).toBeDefined();
    expect(() => encodeTransfer({ from: AGENT, to: '<1,0>', amount: 1n })).toThrow(/accounts only/);
    expect(() => leb128(-1n)).toThrow();
    expect(() => leb128(1n << 64n)).toThrow();
    expect(hex(leb128((1n << 64n) - 1n))).toBe('ffffffffffffffffff01');
  });
});

describe('return values and events: decoded from the contract bytes', () => {
  it('balanceOf, listStatus and viewInfo', () => {
    expect(decodeBalanceOf(v('balanceOfResponse12345'))).toEqual([12_345n]);
    expect(decodeListStatus(v('listStatusResponse'))).toEqual([
      { allowed: true, denied: false },
      { allowed: false, denied: true },
    ]);
    expect(decodeInfoView(v('infoView'))).toEqual({
      issuer: ISSUER,
      decimals: 2,
      totalSupply: 100_000n,
      paused: true,
      metadataUrl: 'https://example.invalid/kyajpy.json',
      metadataHash: 'ab'.repeat(32),
    });
  });

  it('the Transfer event and the Memo event carrying the nonce', () => {
    expect(decodeEvent(v('transferEvent'))).toEqual({
      type: 'transfer',
      from: AGENT,
      to: SELLER,
      amount: 500n,
    });
    const memo = decodeEvent(v('memoEvent'));
    expect(memo).toMatchObject({ type: 'memo', from: AGENT, to: SELLER, amount: 500n });
    expect(memo.type === 'memo' && hex(memo.memo)).toBe(hex(memoBytes(NONCE)));
  });

  it('refuses short or overlong data', () => {
    expect(() => decodeBalanceOf(v('balanceOfResponse12345').subarray(0, 3))).toThrow(/end/);
    expect(() => decodeListStatus(Uint8Array.from([...v('listStatusResponse'), 0]))).toThrow(
      /left over/,
    );
  });
});

describe('init parameters', () => {
  it('encodes the metadata URL as the contract does (test-vectors.json: initParams)', () => {
    expect(
      Buffer.from(
        encodeInitParams(
          'https://raw.githubusercontent.com/nexbridge-xyz/kya-desk/main/metadata/kyajpy.json',
        ),
      ).toString('hex'),
    ).toBe(Buffer.from(v('initParams')).toString('hex'));
  });
});
