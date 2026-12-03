/** The agent list on the overview: which agents, in what order, and the figures shown for them. */
import { describe, expect, it } from 'vitest';
import { agentIdsIn } from '../src/api.js';
import type { EvidenceEntry, EvidenceLog } from '../src/api.js';
import { groupDigits, share, sumAmounts, tokenNumber, yen } from '../src/format.js';

const entry = (seq: number, kind: string, agentId?: string): EvidenceEntry => ({
  seq,
  at: '2026-12-03T00:00:00.000Z',
  kind,
  ...(agentId ? { agentId } : {}),
  payload: {},
  prevHash: '0'.repeat(64),
  hash: String(seq).padStart(64, '0'),
});

const log = (entries: EvidenceEntry[]): EvidenceLog => ({
  chain: { ok: true, count: entries.length, head: entries.at(-1)?.hash ?? '' },
  entries,
});

describe('agentIdsIn', () => {
  it('lists each agent once, in the order of its first entry', () => {
    const ids = agentIdsIn(
      log([
        entry(0, 'decision', '8f06000000000000'),
        entry(1, 'load', '8f06000000000000'),
        entry(2, 'decision', '9006000000000000'),
        entry(3, 'anchor'),
        entry(4, 'annotation', '8f06000000000000'),
      ]),
    );
    expect(ids).toEqual(['8f06000000000000', '9006000000000000']);
  });

  it('is empty for an empty log or one with no agent entries', () => {
    expect(agentIdsIn(log([]))).toEqual([]);
    expect(agentIdsIn(log([entry(0, 'anchor')]))).toEqual([]);
  });

  it('handles a thousand agents', () => {
    const many = Array.from({ length: 1000 }, (_, i) =>
      entry(i, 'decision', i.toString(16).padStart(4, '0').padEnd(16, '0')),
    );
    expect(agentIdsIn(log(many))).toHaveLength(1000);
  });
});

describe('figures for the list', () => {
  it('turns token ids into registry numbers', () => {
    expect(tokenNumber('8f06000000000000')).toBe('1679');
    expect(tokenNumber('9006000000000000')).toBe('1680');
    expect(tokenNumber('ffffffffffffffff')).toBe('18446744073709551615');
    expect(tokenNumber('not-an-id')).toBe('not-an-id');
  });

  it('formats and sums amounts without floating point', () => {
    expect(yen('20000.00')).toBe('¥20,000.00');
    expect(groupDigits('1234567890123.45')).toBe('1,234,567,890,123.45');
    expect(groupDigits('0.00')).toBe('0.00');
    expect(sumAmounts(['10000.00', '10000.00', '0.10', '0.20'])).toBe('20000.30');
    expect(sumAmounts([])).toBe('0.00');
    expect(sumAmounts(['90071992547409.93', '0.10'])).toBe('90071992547410.03');
    expect(() => sumAmounts(['1.5'])).toThrow();
  });

  it('gives the balance share of the cap for the meter, clamped to 0..1', () => {
    expect(share('20000.00', '30000.00')).toBeCloseTo(0.667, 3);
    expect(share('40000.00', '30000.00')).toBe(1);
    expect(share('1.00', '0.00')).toBe(0);
  });
});
