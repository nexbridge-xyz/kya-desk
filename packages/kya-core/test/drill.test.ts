import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DrillRecorder, TESTNET_ACCOUNTS, drillFilePath, freezeTime } from '../src/index.js';
import type { DrillRecord, TxRef } from '../src/index.js';

const tx = (hash: string, outcome: TxRef['outcome'], finalizedAt: string): TxRef => ({
  hash,
  outcome,
  finalizedAt,
  explorerUrl: `https://ccdexplorer.io/testnet/transaction/${hash}`,
});

describe('drill record', () => {
  it('is written after every step, so a reader can follow the drill live', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'kya-drill-')), 'drill.json');
    let t = Date.parse('2026-12-05T10:00:00Z');
    const rec = new DrillRecorder({
      network: 'testnet',
      rail: 'plt',
      agentId: '8f06000000000000',
      agentWallet: TESTNET_ACCOUNTS['agent-a'],
      file,
      now: () => new Date((t += 1000)),
    });
    const read = () => JSON.parse(readFileSync(file, 'utf8')) as DrillRecord;
    expect(read().steps.map((s) => s.status)).toEqual(Array(6).fill('pending'));

    rec.start('leak');
    expect(read().steps[0]?.status).toBe('running');
    rec.finish('leak', { note: 'key loaded by a plain SDK script' });
    rec.finish('attackerPays', { tx: tx('aa', 'success', '2026-12-05T10:00:05.000Z') });
    rec.finish('ownerRevokes', { tx: tx('bb', 'success', '2026-12-05T10:00:10.000Z') });
    expect(read().freezeTime).toBeUndefined();
    rec.finish('freeze', { tx: tx('cc', 'success', '2026-12-05T10:00:13.250Z') });
    expect(read().freezeTime).toMatchObject({
      ms: 3250,
      seconds: '3.250',
      revocation: { hash: 'bb', blockTime: '2026-12-05T10:00:10.000Z' },
      freeze: { hash: 'cc', explorerUrl: 'https://ccdexplorer.io/testnet/transaction/cc' },
    });
    expect(read().freezeLatencyMs).toBe(3250);
    rec.finish('attackerRetries', { tx: tx('dd', 'rejected', '2026-12-05T10:00:20.000Z') });
    // A transfer that should have been rejected but went through fails the step.
    expect(
      rec.finish('unlisted', { tx: tx('ee', 'success', '2026-12-05T10:00:25.000Z') }),
    ).toMatchObject({
      status: 'failed',
      passed: false,
    });
    expect(rec.end().status).toBe('failed');
    expect(read().status).toBe('failed');
  });

  it('needs both block times to measure the freeze', () => {
    const revoke = { hash: 'bb', outcome: 'success' as const, explorerUrl: 'x' };
    const freeze = { ...revoke, hash: 'cc', blockTime: '2026-12-05T10:00:13.000Z' };
    expect(() => freezeTime(revoke, freeze)).toThrow(/revocation .* no finalized block time/);
  });

  it('names the file after the start time', () => {
    expect(drillFilePath('2026-12-05T10:00:00.000Z', '/e')).toBe(
      '/e/drill-2026-12-05T10-00-00-000Z.json',
    );
  });
});

describe('drill-record module', () => {
  it('has no Node imports, so desk-web can import it', () => {
    const src = readFileSync(new URL('../src/drill-record.ts', import.meta.url), 'utf8');
    const imports = src.split('\n').filter((l) => l.startsWith('import'));
    expect(imports).toEqual([
      "import type { AgentId, Address, IsoTime, TxRef } from './types.js';",
    ]);
  });
});
