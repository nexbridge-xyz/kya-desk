import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EvidenceLog,
  ZERO_HASH,
  decodeEvidenceAnchor,
  evidenceAnchorBytes,
  nextEvidenceEntry,
  parseEvidenceLines,
  verifyEvidenceChain,
} from '../src/index.js';
import type { EvidenceEntry } from '../src/index.js';

const AT = new Date('2026-12-03T09:00:00.000Z');

function chain(n: number): EvidenceEntry[] {
  const out: EvidenceEntry[] = [];
  for (let i = 0; i < n; i++) {
    out.push(
      nextEvidenceEntry(
        out.at(-1),
        i % 2 ? 'load' : 'decision',
        { i, note: `entry ${i}` },
        { agentId: '8f06000000000000', at: AT },
      ),
    );
  }
  return out;
}

describe('evidence chain', () => {
  it('links every entry to the previous one, starting from 64 zeros', () => {
    const entries = chain(3);
    expect(entries[0]?.prevHash).toBe(ZERO_HASH);
    expect(entries[1]?.prevHash).toBe(entries[0]?.hash);
    expect(entries.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(verifyEvidenceChain(entries)).toEqual({ ok: true, count: 3, head: entries[2]?.hash });
    expect(verifyEvidenceChain([])).toEqual({ ok: true, count: 0, head: ZERO_HASH });
  });

  it('finds a tampered payload, a removed line, a reordering and a forged hash', () => {
    const entries = chain(4);
    const tampered = entries.map((e, i) =>
      i === 1 ? { ...e, payload: { i: 1, note: 'changed' } } : e,
    );
    expect(verifyEvidenceChain(tampered)).toMatchObject({
      ok: false,
      seq: 1,
      reason: /does not match its hash/,
    });
    expect(verifyEvidenceChain([entries[0]!, entries[2]!, entries[3]!])).toMatchObject({
      ok: false,
      line: 2,
    });
    expect(verifyEvidenceChain([entries[1]!, entries[0]!])).toMatchObject({ ok: false, line: 1 });
    const forged = entries.map((e, i) => (i === 2 ? { ...e, hash: 'f'.repeat(64) } : e));
    expect(verifyEvidenceChain(forged)).toMatchObject({ ok: false, seq: 2 });
    const relabelled = entries.map((e, i) => (i === 3 ? { ...e, agentId: '9006000000000000' } : e));
    expect(verifyEvidenceChain(relabelled)).toMatchObject({ ok: false, seq: 3 });
  });

  it('refuses payloads that JSON cannot carry exactly', () => {
    expect(() => nextEvidenceEntry(undefined, 'load', { amount: 1n })).toThrow(/bigint/);
    expect(() => nextEvidenceEntry(undefined, 'nope' as never, {})).toThrow(
      /unknown evidence kind/,
    );
  });
});

describe('evidence log file', () => {
  it('appends JSONL lines and refuses to extend a broken log', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'kya-evidence-')), 'log.jsonl');
    const log = new EvidenceLog(file);
    log.append('decision', { outcome: 'approved' }, { agentId: '8f06000000000000', at: AT });
    log.append('load', { amount: '500.00' }, { agentId: '8f06000000000000', at: AT });
    expect(new EvidenceLog(file).verify()).toMatchObject({ ok: true, count: 2 });
    expect(parseEvidenceLines(readFileSync(file, 'utf8'))).toHaveLength(2);
    expect(log.head()?.seq).toBe(1);

    const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
    lines[0] = lines[0]!.replace('approved', 'rejected');
    writeFileSync(file, lines.join('\n') + '\n');
    expect(new EvidenceLog(file).verify()).toMatchObject({ ok: false, line: 1 });
    expect(() => new EvidenceLog(file).append('load', {})).toThrow(/broken at line 1/);
  });
});

describe('evidence anchor', () => {
  it('holds a type tag, version, sequence number and hash only', () => {
    const head = { seq: 41, hash: 'ab'.repeat(32) };
    const bytes = evidenceAnchorBytes(head);
    expect(bytes.byteLength).toBeLessThan(100);
    expect(decodeEvidenceAnchor(bytes)).toEqual(head);
  });
});
