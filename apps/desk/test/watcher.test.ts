import { describe, expect, it } from 'vitest';
import { TESTNET_ACCOUNTS } from '@kya-desk/kya-core';
import { Watcher } from '../src/watcher.js';

const OPS = TESTNET_ACCOUNTS['desk-ops'];

describe('watcher: sponsor budget', () => {
  it('warns when desk-ops falls below 2,000 CCD, and only then', async () => {
    const warnings: string[] = [];
    let balance = 2_000_000_000n;
    const w = new Watcher({
      account: OPS,
      balanceOf: () => Promise.resolve(balance),
      minimumMicroCcd: 2_000_000_000n,
      warn: (m) => warnings.push(m),
    });
    expect(await w.tick()).toMatchObject({ balance: '2000.000000', low: false });
    expect(warnings).toEqual([]);
    balance = 1_999_999_999n;
    expect(await w.tick()).toMatchObject({ balance: '1999.999999', low: true });
    expect(warnings[0]).toContain('below 2000.000000 CCD');
  });

  it('reports a failed read and keeps going', async () => {
    const warnings: string[] = [];
    const w = new Watcher({
      account: OPS,
      balanceOf: () => Promise.reject(new Error('node unreachable')),
      minimumMicroCcd: 1n,
      warn: (m) => warnings.push(m),
    });
    expect(await w.tick()).toBeUndefined();
    expect(warnings[0]).toContain('node unreachable');
  });
});
