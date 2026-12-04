import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DrillRecorder, FakeRail, yen } from '@kya-desk/kya-core';
import type { DrillRecord, TxRef } from '@kya-desk/kya-core';
import { runDrill } from '../src/lib/drill-run.js';

const GOV = 'issuer';
const AGENT = 'agent-b-wallet';
const SELLER = 'seller-wallet';
const BUYER = 'agent-a-wallet';
const UNLISTED = 'desk-ops-wallet';

// FakeRail gives synthetic finalizedAt times; the drill measures from those.
async function world() {
  const rail = new FakeRail({ governanceAccount: GOV });
  await rail.allow(GOV);
  await rail.mint(yen(10_000));
  for (const w of [AGENT, SELLER, BUYER]) await rail.allow(w);
  await rail.transfer({ to: AGENT, amount: yen(500) });
  await rail.transfer({ to: BUYER, amount: yen(500) });
  let revoked = false;
  let frozen: TxRef | undefined;
  return {
    rail,
    actions: {
      attackerPays: () => rail.transferFrom(AGENT, { to: SELLER, amount: yen(100) }),
      ownerRevokes: () => {
        revoked = true;
        return Promise.resolve({
          hash: 'aa'.repeat(32),
          outcome: 'success' as const,
          finalizedAt: new Date(Date.now() - 1000).toISOString(),
          explorerUrl: 'fake://tx/revoke',
        });
      },
      // Stands in for the Desk's watcher: it freezes once the owner has revoked.
      waitForFreeze: async () => {
        if (!revoked) throw new Error('not revoked');
        frozen ??= await rail.deny(AGENT);
        return frozen;
      },
      listedPaysUnlisted: () => rail.transferFrom(BUYER, { to: UNLISTED, amount: yen(1) }),
    },
  };
}

describe('the freeze drill', () => {
  it('passes all six steps: paid, revoked, frozen, retry rejected, unlisted rejected', async () => {
    const { rail, actions } = await world();
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'kya-drill-')), 'drill-x.json');
    const rec = new DrillRecorder({
      network: 'testnet',
      rail: 'fake',
      agentId: 'd706000000000000',
      agentWallet: AGENT,
      file,
    });
    const r = await runDrill(rec, actions, 'the key file is read by the attacker script');
    expect(r.status).toBe('complete');
    expect(r.steps.map((s) => [s.id, s.passed, s.tx?.outcome])).toEqual([
      ['leak', true, undefined],
      ['attackerPays', true, 'success'],
      ['ownerRevokes', true, 'success'],
      ['freeze', true, 'success'],
      ['attackerRetries', true, 'rejected'],
      ['unlisted', true, 'rejected'],
    ]);
    expect(r.freezeLatencyMs).toBeGreaterThanOrEqual(0);
    expect(await rail.balanceOf(SELLER)).toBe(yen(100));
    expect((JSON.parse(readFileSync(file, 'utf8')) as DrillRecord).status).toBe('complete');
  });

  it('fails and stops when the retry goes through (no freeze)', async () => {
    const { actions } = await world();
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'kya-drill-')), 'drill-y.json');
    const rec = new DrillRecorder({
      network: 'testnet',
      rail: 'fake',
      agentId: 'd706000000000000',
      agentWallet: AGENT,
      file,
    });
    const noFreeze = {
      ...actions,
      waitForFreeze: () => Promise.reject(new Error('no freeze entry within 120 s')),
    };
    const r = await runDrill(rec, noFreeze, 'leak');
    expect(r.status).toBe('failed');
    expect(r.steps.find((s) => s.id === 'freeze')).toMatchObject({
      status: 'failed',
      note: 'no freeze entry within 120 s',
    });
    expect(r.steps.find((s) => s.id === 'attackerRetries')?.status).toBe('pending');
  });
});
