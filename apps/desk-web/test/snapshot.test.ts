/**
 * Snapshot mode: the file each Desk path maps to, what is cleaned before the snapshot is public,
 * the FakeRail boundary and the CCDExplorer links, and the committed snapshot itself.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { EvidenceEntry } from '../src/api.js';
import { chainLinks, fakeRailBefore, realTxsOnFakeRail } from '../src/evidence.js';
import { leaks, publicCensus, publicStatus, sanitize, snapshotFile } from '../src/snapshot.js';
import type { SnapshotMeta } from '../src/snapshot.js';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../snapshot/data');
const ID = '8f06000000000000';

describe('snapshot files', () => {
  it('maps every Desk GET the app makes to one file', () => {
    expect(snapshotFile('/kya/status')).toBe('status.json');
    expect(snapshotFile('/health')).toBe('health.json');
    expect(snapshotFile('/kya/evidence')).toBe('evidence.json');
    expect(snapshotFile(`/kya/evidence?agentId=${ID}`)).toBe(`evidence/${ID}.json`);
    expect(snapshotFile(`/kya/agents/${ID}`)).toBe(`agents/${ID}.json`);
    expect(snapshotFile('/kya/self-serve')).toBe('self-serve.json');
  });

  it('holds nothing else', () => {
    expect(snapshotFile('/kya/apply')).toBeUndefined();
    expect(snapshotFile('/kya/evidence?agentId=../../x')).toBeUndefined();
    expect(snapshotFile('/kya/agents/../status')).toBeUndefined();
    expect(snapshotFile('/kya/status?x=1')).toBeUndefined();
  });
});

describe('making it public', () => {
  it('removes absolute paths and the user name, and finds any left', () => {
    const removed = { paths: 0, userName: 0 };
    const v = sanitize(
      { a: 'log at /Users/alice/code/kya-desk/evidence/x.jsonl', b: ['Alice ran it', 'C:\\x\\y'] },
      'alice',
      removed,
    );
    expect(JSON.stringify(v)).not.toMatch(/alice|\/Users|C:\\\\/i);
    expect(removed).toEqual({ paths: 2, userName: 1 });
    expect(leaks(v, 'alice')).toEqual([]);
    expect(leaks({ x: ['/home/bob/k'] }, 'alice')).toEqual(['$.x[0]: absolute path']);
    expect(leaks({ x: 'hi Alice' }, 'alice')).toEqual(['$.x: user name']);
  });

  it('keeps census totals and our agents, never other teams rows', () => {
    const body = {
      ok: true,
      census: {
        file: '/somewhere/census.json',
        summary: { registered: 3, passTier1: 2 },
        ourAgents: [{ agentId: ID }, { agentId: 'ffff000000000000' }],
        otherAgents: [{ agentId: 'aaaa000000000000' }, { agentId: 'bbbb000000000000' }],
      },
    };
    const c = (publicCensus(body, [ID]) as { census: Record<string, unknown> }).census;
    expect(c.file).toBeUndefined();
    expect(c.summary).toEqual({ registered: 3, passTier1: 2 });
    expect(c.ourAgents).toEqual([{ agentId: ID }]);
    expect(c.otherAgents).toMatch(/other 2 agents are not published/);
  });

  it('publishes only the evidence/ part of the log path', () => {
    expect(publicStatus({ evidenceLog: '../kya-desk/evidence/desk-log.jsonl' })).toEqual({
      evidenceLog: 'evidence/desk-log.jsonl',
    });
  });
});

const entry = (seq: number, kind: string, payload: Record<string, unknown>): EvidenceEntry => ({
  seq,
  at: '2026-12-05T00:00:00.000Z',
  kind,
  payload,
  prevHash: 'p',
  hash: `h${seq}`,
});
const tx = (c: string) => ({
  hash: c.repeat(64),
  explorerUrl: `https://ccdexplorer.io/testnet/transaction/${c.repeat(64)}`,
});

describe('FakeRail and CCDExplorer links', () => {
  it('marks entries before the switch away from the fake rail', () => {
    const log = [entry(0, 'load', {}), entry(1, 'rail.switch', { from: 'fake', to: 'cis2' })];
    expect(fakeRailBefore(log)).toBe(1);
    expect(fakeRailBefore([entry(0, 'load', {})])).toBeUndefined();
  });

  it('links each on-chain transaction once, never a fake one', () => {
    const d = entry(5, 'decision', { record: { txs: [tx('a'), tx('b'), tx('a')] } });
    expect(chainLinks(d).map((l) => l.hash[0])).toEqual(['a', 'b']);
    expect(
      chainLinks(entry(6, 'load', { tx: { hash: 'c', explorerUrl: 'fake://kyajpy/tx/c' } })),
    ).toEqual([]);
    expect(chainLinks(entry(7, 'anchor', { tx: tx('d') }))).toHaveLength(1);
  });
});

/** Every file under the committed snapshot. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('the committed snapshot', () => {
  it('has no absolute paths and no other teams census rows', () => {
    for (const f of files(DATA)) {
      const v: unknown = JSON.parse(readFileSync(f, 'utf8'));
      expect(leaks(v, ''), path.relative(DATA, f)).toEqual([]);
    }
    const census = JSON.parse(readFileSync(path.join(DATA, 'census.json'), 'utf8')) as {
      body: { census: { otherAgents: unknown } };
    };
    expect(typeof census.body.census.otherAgents).toBe('string');
  });

  it('names the decisions the apply page links to, and holds their evidence', () => {
    const meta = JSON.parse(readFileSync(path.join(DATA, 'meta.json'), 'utf8')) as SnapshotMeta;
    const log = JSON.parse(readFileSync(path.join(DATA, 'evidence.json'), 'utf8')) as {
      body: { entries: EvidenceEntry[] };
    };
    expect(meta.featured.length).toBeGreaterThan(0);
    for (const f of meta.featured) {
      const e = log.body.entries.find((x) => x.seq === f.seq);
      expect(e?.payload.applicationId).toBe(f.applicationId);
    }
  });
});

describe('real testnet transactions in FakeRail entries', () => {
  it('names the owner-proof anchor and the audit record; fake hashes stay unlinked', () => {
    const anchor = tx('a');
    const d = entry(0, 'decision', {
      record: {
        checks: [{ id: 'owner.proof', passed: true, detail: '', ref: anchor.explorerUrl }],
        txs: [
          anchor,
          tx('b'),
          { hash: 'c'.repeat(64), explorerUrl: `fake://kyajpy/tx/${'c'.repeat(64)}` },
        ],
      },
    });
    expect(realTxsOnFakeRail(d).map((l) => [l.hash[0], l.label])).toEqual([
      ['a', 'proof anchor (testnet tx)'],
      ['b', 'proof audit (testnet tx)'],
    ]);
  });
});
