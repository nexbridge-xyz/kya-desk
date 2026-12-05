import { describe, expect, it } from 'vitest';
import { EvidenceLog } from '@kya-desk/kya-core';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  PACK_FORMAT,
  buildEvidencePack,
  packFiles,
  parseLog,
  transactionsIn,
} from '../src/lib/evidence-pack.js';
import { exportArgs } from '../src/lib/evidence-pack-args.js';

const A = '8f06000000000000';
const B = 'a106000000000000';
const tx = (n: number, url = 'https://ccdexplorer.io/testnet/transaction/') => {
  const hash = n.toString(16).padStart(64, '0');
  return { hash, blockHash: hash, explorerUrl: `${url}${hash}` };
};

/** A real hash-chained log, built with kya-core's EvidenceLog. */
function sampleLog(): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'pack-')), 'desk-log.jsonl');
  const log = new EvidenceLog(file);
  log.append(
    'decision',
    { record: { outcome: 'approved', txs: [tx(1), tx(2, 'fake://tx/')] } },
    { agentId: A },
  ); // 0
  log.append('load', { amount: '10.00', tx: tx(3, 'fake://tx/') }, { agentId: A }); // 1
  log.append('decision', { record: { outcome: 'approved', txs: [] } }, { agentId: B }); // 2
  log.append('annotation', { about: [1], text: 'a later note on entry 1' }, { agentId: B }); // 3
  log.append('rail.switch', { from: 'fake', to: 'cis2', endedListings: [{ agentId: A }] }); // 4
  const head4 = parseLog(readFileSync(file, 'utf8'))[4]!;
  log.append('anchor', {
    format: 'KYAH/1',
    reason: 'daily',
    head: { seq: 4, hash: head4.hash },
    tx: tx(5),
  }); // 5
  log.append('load', { amount: '20.00', tx: tx(6) }, { agentId: A }); // 6
  return readFileSync(file, 'utf8');
}

describe('evidence pack', () => {
  const logText = sampleLog();
  const pack = buildEvidencePack({
    logText,
    logFile: 'evidence/desk-log.jsonl',
    agentNumber: 1679,
    agentId: A,
  });

  it("picks the agent's entries, notes about them and the rail switch that ended its listing", () => {
    expect(pack.format).toBe(PACK_FORMAT);
    expect(pack.entries.map((e) => [e.seq, e.why])).toEqual([
      [0, 'agent'],
      [1, 'agent'],
      [3, 'annotation about its entries'],
      [4, 'rail switch that ended its listing'],
      [6, 'agent'],
    ]);
    expect(pack.log).toEqual({
      file: 'evidence/desk-log.jsonl',
      entries: 7,
      head: { seq: 6, hash: parseLog(logText)[6]!.hash },
    });
  });

  it('labels FakeRail entries and simulated transactions', () => {
    expect(pack.entries.map((e) => e.rail)).toEqual(['fake', 'fake', 'fake', 'cis2', 'cis2']);
    expect(pack.entries[0]!.transactions).toEqual([
      { hash: tx(1).hash, explorerUrl: tx(1).explorerUrl, path: 'record.txs[0]' },
      { hash: tx(2).hash, simulated: true, path: 'record.txs[1]' },
    ]);
  });

  it('links each entry to the first head anchor that covers it, and lists the rest as unanchored', () => {
    expect(pack.entries.map((e) => e.anchoredBy?.seq ?? null)).toEqual([5, 5, 5, 5, null]);
    expect(pack.anchors.map((a) => [a.seq, a.head.seq, a.tx.hash])).toEqual([[5, 4, tx(5).hash]]);
    expect(pack.unanchored).toEqual([6]);
  });

  it('copies the log byte for byte, and the copy still verifies', () => {
    const files = packFiles(pack, logText);
    expect(files['desk-log.jsonl']).toBe(logText);
    const copy = path.join(mkdtempSync(path.join(tmpdir(), 'pack-')), 'desk-log.jsonl');
    writeFileSync(copy, files['desk-log.jsonl']!);
    expect(new EvidenceLog(copy).verify().ok).toBe(true);
    expect(JSON.parse(files['pack.json']!)).toEqual(JSON.parse(JSON.stringify(pack)));
  });

  it('is deterministic, and its README names the checks and the FakeRail entries', () => {
    expect(packFiles(pack, logText)).toEqual(
      packFiles(
        buildEvidencePack({
          logText,
          logFile: 'evidence/desk-log.jsonl',
          agentNumber: 1679,
          agentId: A,
        }),
        logText,
      ),
    );
    const readme = packFiles(pack, logText)['README.md']!;
    expect(readme).toContain('pnpm evidence:verify <pack>/desk-log.jsonl');
    expect(readme).toContain(`pnpm anchor:show ${tx(5).hash}`);
    expect(readme).toContain('pnpm verify --log <pack>/desk-log.jsonl');
    expect(readme).toContain('export a fresh pack for this step');
    expect(readme).toContain('Entries #0, #1, #3 ran on FakeRail');
    expect(readme).toContain('Not anchored yet when the pack was made: #6');
    expect(readme).not.toMatch(/\/Users\/|@[a-z0-9-]+\.[a-z]/i);
  });

  it('refuses an agent with no entries, a log with a gap, and an anchor the log does not match', () => {
    expect(() =>
      buildEvidencePack({ logText, logFile: 'x', agentNumber: 1800, agentId: '0807000000000000' }),
    ).toThrow('no entries for #1800');
    const lines = logText.trimEnd().split('\n');
    expect(() => parseLog([lines[0], lines[2]].join('\n'))).toThrow('not whole');
    const forged = lines.map((l, i) =>
      i === 5 ? l.replace(/"hash":"[0-9a-f]{64}"/, `"hash":"${'f'.repeat(64)}"`) : l,
    );
    expect(() =>
      buildEvidencePack({
        logText: forged.join('\n') + '\n',
        logFile: 'x',
        agentNumber: 1679,
        agentId: A,
      }),
    ).toThrow('anchor #5');
  });

  it('finds transactions only where a hash comes with a link or a block', () => {
    expect(
      transactionsIn({ head: { seq: 1, hash: 'a'.repeat(64) }, note: { hash: 'b'.repeat(64) } }),
    ).toEqual([]);
  });
});

describe('exportArgs', () => {
  it('needs --agent and --out, and reads the live log by default', () => {
    expect(exportArgs(['--agent', '1679', '--out', 'x'])).toEqual({
      agent: 1679,
      out: 'x',
      log: 'evidence/desk-log.jsonl',
    });
    expect(() => exportArgs(['--agent', '1679'])).toThrow('usage');
    expect(() => exportArgs(['--agent', 'abc', '--out', 'x'])).toThrow('agent number');
    expect(() => exportArgs(['--agent', '1679', '--out'])).toThrow('needs a value');
  });
});
