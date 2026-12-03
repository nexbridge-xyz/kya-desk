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

  it('alerts when a listed wallet holds more than its cap', async () => {
    const warnings: string[] = [];
    const w = new Watcher({
      account: OPS,
      balanceOf: () => Promise.resolve(10_000_000_000n),
      minimumMicroCcd: 1n,
      warn: (m) => warnings.push(m),
      caps: {
        listed: () => [
          { agentId: 'a', wallet: 'W1', cap: 1000n, label: 'agent #1' },
          { agentId: 'b', wallet: 'W2', cap: 1000n, label: 'agent #2' },
        ],
        balanceOf: (w) => Promise.resolve(w === 'W1' ? 1500n : 1000n),
        format: (v) => `¥${v}`,
      },
    });
    await w.tick();
    expect(w.aboveCap()).toEqual([{ agentId: 'a', wallet: 'W1', balance: '¥1500', cap: '¥1000' }]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^ALERT agent #1 \(W1\) holds ¥1500, above its cap of ¥1000/);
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
