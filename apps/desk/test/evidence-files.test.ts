import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DrillRecorder,
  EvidenceLog,
  FakeRail,
  REPO_ROOT,
  TESTNET_ACCOUNTS,
} from '@kya-desk/kya-core';
import type { AfterDrillTransfersFile, DrillRecord } from '@kya-desk/kya-core';
import { buildServer } from '../src/server.js';
import { DeskStore } from '../src/store.js';
import type { Desk } from '../src/desk.js';

function server(evidenceDir: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kya-files-'));
  return buildServer({
    desk: {} as Desk,
    store: new DeskStore(),
    evidence: new EvidenceLog(path.join(dir, 'log.jsonl')),
    rail: new FakeRail({ governanceAccount: TESTNET_ACCOUNTS.issuer }),
    network: 'testnet',
    evidenceDir,
  });
}

describe('GET /kya/drill and /kya/census', () => {
  it('answers null before any drill or census', async () => {
    const app = server(mkdtempSync(path.join(tmpdir(), 'kya-ev-')));
    expect((await app.inject({ url: '/kya/drill' })).json()).toEqual({
      ok: true,
      record: null,
      afterDrill: [],
    });
    expect((await app.inject({ url: '/kya/census' })).json()).toEqual({ ok: true, census: null });
  });

  it('serves the latest drill and census, and never reads evidence/local/', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kya-ev-'));
    const at = (iso: string) => () => new Date(iso);
    for (const iso of ['2026-12-05T10:00:00.000Z', '2026-12-06T09:00:00.000Z']) {
      const r = new DrillRecorder({
        network: 'testnet',
        rail: 'fake',
        agentId: '8f06000000000000',
        agentWallet: TESTNET_ACCOUNTS['agent-a'],
        file: path.join(dir, `drill-${iso.replace(/[:.]/g, '-')}.json`),
        now: at(iso),
      });
      r.start('leak');
    }
    writeFileSync(
      path.join(dir, 'census-2026-12-03.json'),
      JSON.stringify({ summary: { passTier1: 1 } }),
    );
    writeFileSync(
      path.join(dir, 'census-2026-12-04.json'),
      JSON.stringify({ summary: { passTier1: 2 } }),
    );
    mkdirSync(path.join(dir, 'local'));
    writeFileSync(
      path.join(dir, 'local', 'census-2026-12-09.json'),
      JSON.stringify({ secret: true }),
    );
    writeFileSync(
      path.join(dir, 'local', 'drill-2026-12-09T00-00-00-000Z.json'),
      '{"secret":true}',
    );

    const app = server(dir);
    const drill = (await app.inject({ url: '/kya/drill' })).json<{
      record: { startedAt: string };
    }>();
    expect(drill.record.startedAt).toBe('2026-12-06T09:00:00.000Z');
    const census = (await app.inject({ url: '/kya/census' })).json<{
      census: Record<string, unknown>;
    }>();
    expect(census.census).toEqual({
      file: 'evidence/census-2026-12-04.json',
      summary: { passTier1: 2 },
    });
  });

  it('serves the transfers sent by hand after the latest drill, and no others', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kya-ev-'));
    const real = (name: string) => readFileSync(path.join(REPO_ROOT, 'evidence', name), 'utf8');
    const drill = 'drill-2026-12-07T05-41-26-544Z.json';
    const after = 'after-drill-transfers-2026-12-07T06-16-32-226Z.json';
    const older = 'drill-2026-12-05T05-07-55-377Z.json';
    for (const name of [drill, after, older]) writeFileSync(path.join(dir, name), real(name));
    // A record that names the older drill, a file of another kind, and a copy in evidence/local/.
    const decoy = (name: string, rec: object) =>
      writeFileSync(path.join(dir, name), JSON.stringify(rec));
    decoy('after-drill-transfers-2026-12-05T06-00-00-000Z.json', {
      kind: 'after-drill-transfers',
      drill: `evidence/${older}`,
      steps: [],
    });
    decoy('after-drill-transfers-2026-12-07T07-00-00-000Z.json', {
      kind: 'notes',
      drill: `evidence/${drill}`,
      steps: [],
    });
    mkdirSync(path.join(dir, 'local'));
    writeFileSync(path.join(dir, 'local', after), real(after));

    const body = (await server(dir).inject({ url: '/kya/drill' })).json<{
      record: DrillRecord;
      afterDrill: AfterDrillTransfersFile[];
    }>();
    // The drill record as written: the 2026-12-07 drill, whose retry was not sent.
    expect(body.record.startedAt).toBe('2026-12-07T05:41:26.544Z');
    expect(body.record.status).toBe('failed');
    expect(body.afterDrill.map((a) => a.file)).toEqual([`evidence/${after}`]);
    const steps = body.afterDrill[0]!.steps;
    expect(steps.map((s) => [s.id, s.tx?.outcome, s.tx?.hash.slice(0, 8)])).toEqual([
      ['attackerRetries', 'rejected', 'b3c55a12'],
      ['unlisted', 'rejected', '7b71bd47'],
    ]);
    // Each transfer stands in for a step of the drill it names.
    const ids = new Set<string>(body.record.steps.map((s) => s.id));
    expect(steps.every((s) => ids.has(s.id))).toBe(true);
  });
});
