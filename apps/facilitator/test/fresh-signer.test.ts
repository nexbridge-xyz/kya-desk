/** The x402 signer wrapper: a new signer after an idle spell, never during a call. No keys, no node. */
import type { FacilitatorConcordiumSigner } from '@x402/concordium';
import { describe, expect, it } from 'vitest';
import { SIGNER_IDLE_MS, freshSigner } from '../src/fresh-signer.js';
import { NETWORK } from './fixtures.js';

type Call = [method: string, args: unknown[]];
type Handler = (signer: number, method: string, args: unknown[]) => Promise<unknown>;

/** A fake signer factory: each signer it makes records its calls and answers through `handler`. */
function fakeFactory(
  handler: Handler = (signer, method) => Promise.resolve(`${method} from signer ${signer}`),
) {
  const made: Call[][] = [];
  const make = (): FacilitatorConcordiumSigner => {
    const id = made.length;
    const calls: Call[] = [];
    made.push(calls);
    const method =
      (name: string) =>
      (...args: unknown[]) => {
        calls.push([name, args]);
        return handler(id, name, args);
      };
    return {
      getAddress: () => 'sponsor',
      getNetwork: () => NETWORK,
      getAccountInfo: method('getAccountInfo'),
      addSponsorSignature: method('addSponsorSignature'),
      submitTransaction: method('submitTransaction'),
      waitForFinalization: method('waitForFinalization'),
      getTokenBalance: method('getTokenBalance'),
      getTokenDecimals: method('getTokenDecimals'),
    } as unknown as FacilitatorConcordiumSigner;
  };
  return { made, make };
}

function clock() {
  let t = 1_000_000;
  return { now: () => t, set: (ms: number) => (t = 1_000_000 + ms) };
}

describe('freshSigner', () => {
  it('builds one signer at start and keeps it while calls come within 60 s of each other', async () => {
    const f = fakeFactory();
    const c = clock();
    const s = freshSigner({ make: f.make, now: c.now });
    for (const at of [0, 30_000, 90_000, 150_000]) {
      c.set(at);
      await s.getTokenDecimals('KYAJPY');
    }
    expect(SIGNER_IDLE_MS).toBe(60_000);
    expect(f.made).toHaveLength(1);
    expect(f.made[0]).toHaveLength(4);
  });

  it('builds a new signer when no call has run for more than 60 s, from the end of the last call', async () => {
    const f = fakeFactory();
    const c = clock();
    const rebuilt: number[] = [];
    const s = freshSigner({ make: f.make, now: c.now, onRebuild: (idle) => rebuilt.push(idle) });
    c.set(10_000);
    await s.getAccountInfo('sender');
    c.set(70_000); // exactly 60 s idle: same signer
    await s.getAccountInfo('sender');
    c.set(130_001); // 60.001 s idle
    expect(await s.submitTransaction({} as never)).toBe('submitTransaction from signer 1');
    expect(f.made).toHaveLength(2);
    expect(f.made[1]).toEqual([['submitTransaction', [{}]]]);
    expect(rebuilt).toEqual([60_001]);
  });

  it('counts idle time from start, so the first call after a quiet start gets a new signer', async () => {
    const f = fakeFactory();
    const c = clock();
    const s = freshSigner({ make: f.make, now: c.now });
    c.set(300_000);
    await s.getTokenBalance('sender', 'KYAJPY');
    expect(f.made.map((calls) => calls.length)).toEqual([0, 1]);
  });

  it('never builds a new signer while a call is running', async () => {
    let finish!: (v: unknown) => void;
    const f = fakeFactory((signer, method) =>
      method === 'waitForFinalization'
        ? new Promise((resolve) => (finish = resolve))
        : Promise.resolve(`${method} from signer ${signer}`),
    );
    const c = clock();
    const s = freshSigner({ make: f.make, now: c.now });
    const waiting = s.waitForFinalization('ab'.repeat(32), 120_000);
    c.set(200_000); // the wait is still running: no idle spell
    expect(await s.getAccountInfo('sender')).toBe('getAccountInfo from signer 0');
    finish({ txHash: 'ab'.repeat(32) });
    await waiting;
    expect(f.made).toHaveLength(1);
    c.set(260_000); // 60 s after the wait ended: same signer
    await s.getAccountInfo('sender');
    c.set(320_001); // more than 60 s after the last call ended
    await s.getAccountInfo('sender');
    expect(f.made).toHaveLength(2);
  });

  it('passes every argument, result and error through, and counts a failed call as a call', async () => {
    const boom = new Error('UNAVAILABLE: read ECONNRESET');
    const f = fakeFactory((_signer, method, args) =>
      method === 'submitTransaction' ? Promise.reject(boom) : Promise.resolve({ method, args }),
    );
    const c = clock();
    const s = freshSigner({ make: f.make, now: c.now });
    expect(await s.waitForFinalization('cd'.repeat(32), 5_000)).toEqual({
      method: 'waitForFinalization',
      args: ['cd'.repeat(32), 5_000],
    });
    expect(await s.waitForFinalization('cd'.repeat(32))).toEqual({
      method: 'waitForFinalization',
      args: ['cd'.repeat(32)],
    });
    await expect(s.submitTransaction({} as never)).rejects.toBe(boom);
    c.set(59_000);
    await s.getTokenDecimals('KYAJPY');
    expect(f.made).toHaveLength(1);
    expect(s.getAddress()).toBe('sponsor');
    expect(s.getNetwork()).toBe(NETWORK);
  });

  it('answers getAddress and getNetwork without building a signer, however long it was idle', () => {
    const f = fakeFactory();
    const c = clock();
    const s = freshSigner({ make: f.make, now: c.now });
    c.set(3_600_000);
    expect([s.getAddress(), s.getNetwork()]).toEqual(['sponsor', NETWORK]);
    expect(f.made).toHaveLength(1);
  });
});
