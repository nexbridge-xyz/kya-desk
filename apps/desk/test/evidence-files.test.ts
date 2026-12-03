import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DrillRecorder, EvidenceLog, FakeRail, TESTNET_ACCOUNTS } from '@kya-desk/kya-core';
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
    expect((await app.inject({ url: '/kya/drill' })).json()).toEqual({ ok: true, record: null });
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
});
