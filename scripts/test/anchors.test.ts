import { describe, expect, it } from 'vitest';
import { NOT_REGISTER_DATA, anchorsOf } from '../src/lib/anchors.js';
import type { AnchorOnChain } from '../src/lib/anchors.js';

const anchor = (tx: string, type: string): AnchorOnChain => ({
  tx,
  sender: '3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o',
  bytes: 45,
  anchor: { type },
  explorer: `https://ccdexplorer.io/testnet/transaction/${tx}`,
});

describe('anchorsOf', () => {
  it("counts only a decision's RegisterData transactions as anchors", () => {
    // An approved Tier 2 decision on the contract token: two anchors, the allow-list entry, the
    // first load (agent-e, 2026-12-07: the old count said 4 anchors).
    const { anchors, unread } = anchorsOf([
      { tx: 'a1', read: anchor('a1', 'CCDVRA') },
      { tx: 'a2', read: anchor('a2', 'CCDVAA') },
      { tx: 'l3', read: NOT_REGISTER_DATA },
      { tx: 'd4', read: NOT_REGISTER_DATA },
    ]);
    expect(anchors.map((a) => a.tx)).toEqual(['a1', 'a2']);
    expect(unread).toEqual([]);
  });

  it('lists a transaction it could not read as an anchor, with the reason', () => {
    expect(anchorsOf([{ tx: 'a1', read: 'received, not finalized' }]).unread).toEqual([
      { tx: 'a1', why: 'received, not finalized' },
    ]);
  });
});
