import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceLog, decodeHeadAnchor, encodeHeadAnchor } from '@kya-desk/kya-core';
import { anchorDue } from '../src/anchoring.js';

const NOW = new Date('2026-12-05T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3600_000;

describe('head anchor bytes', () => {
  it('round-trips seq and hash in 45 bytes, and rejects anything else', () => {
    const hash = 'ab'.repeat(32);
    const bytes = encodeHeadAnchor(21, hash);
    expect(bytes.byteLength).toBe(45);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('KYAH');
    expect(decodeHeadAnchor(bytes)).toEqual({ version: 1, seq: 21, hash });
    expect(decodeHeadAnchor(bytes.subarray(0, 44))).toBeUndefined();
    expect(() => encodeHeadAnchor(1, 'AB'.repeat(32))).toThrow();
  });
});

describe('anchorDue: after each drill, and once a day', () => {
  const ended = { startedAt: ago(2 * HOUR), updatedAt: ago(HOUR), status: 'complete' as const };

  it('anchors a log that was never anchored, once it has entries', () => {
    expect(anchorDue({ now: NOW, head: undefined, lastAnchor: undefined, drill: null })).toBe(
      undefined,
    );
    expect(anchorDue({ now: NOW, head: { seq: 0 }, lastAnchor: undefined, drill: null })).toBe(
      'daily',
    );
  });

  it('anchors after a drill that ended after the last anchor, not while it runs', () => {
    const lastAnchor = { seq: 20, at: ago(3 * HOUR) };
    expect(anchorDue({ now: NOW, head: { seq: 30 }, lastAnchor, drill: ended })).toMatch(
      /^after the drill/,
    );
    expect(
      anchorDue({
        now: NOW,
        head: { seq: 30 },
        lastAnchor,
        drill: { ...ended, status: 'running' },
      }),
    ).toBeUndefined();
    const later = { seq: 31, at: ago(HOUR / 2) };
    expect(anchorDue({ now: NOW, head: { seq: 32 }, lastAnchor: later, drill: ended })).toBe(
      undefined,
    );
  });

  it('anchors daily only when the log grew since the last anchor', () => {
    const old = { seq: 20, at: ago(25 * HOUR) };
    expect(anchorDue({ now: NOW, head: { seq: 21 }, lastAnchor: old, drill: null })).toBe('daily');
    expect(anchorDue({ now: NOW, head: { seq: 20 }, lastAnchor: old, drill: null })).toBe(
      undefined,
    );
    const recent = { seq: 20, at: ago(23 * HOUR) };
    expect(anchorDue({ now: NOW, head: { seq: 21 }, lastAnchor: recent, drill: null })).toBe(
      undefined,
    );
  });
});

describe('the log stays verifiable with anchor entries', () => {
  it('an anchor entry is an ordinary entry in the hash chain', () => {
    const log = new EvidenceLog(path.join(mkdtempSync(path.join(tmpdir(), 'kya-anc-')), 'l.jsonl'));
    const head = log.append('decision', { n: 1 }, { at: NOW });
    log.append(
      'anchor',
      { head: { seq: head.seq, hash: head.hash }, format: 'KYAH/1' },
      { at: NOW },
    );
    expect(log.verify()).toMatchObject({ ok: true, count: 2 });
  });
});
