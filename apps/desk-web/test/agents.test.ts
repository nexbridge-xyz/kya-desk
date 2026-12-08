/** The agent list on the overview: which agents, in what order, and the figures shown for them. */
import { describe, expect, it } from 'vitest';
import { agentTitle, loadedFromLog } from '../src/api.js';
import type { EvidenceEntry, EvidenceLog } from '../src/api.js';
import { groupDigits, share, sumAmounts, tokenNumber, yen } from '../src/format.js';

const entry = (
  seq: number,
  kind: string,
  payload: Record<string, unknown> = {},
): EvidenceEntry => ({
  seq,
  at: '2026-12-03T00:00:00.000Z',
  kind,
  agentId: '8f06000000000000',
  payload,
  prevHash: '0'.repeat(64),
  hash: String(seq).padStart(64, '0'),
});

const log = (entries: EvidenceEntry[]): EvidenceLog => ({
  chain: { ok: true, count: entries.length, head: entries.at(-1)?.hash ?? '' },
  entries,
});

describe('agentTitle', () => {
  it('reads "#1679 · Demo Buyer Agent A" from a verified card', () => {
    expect(
      agentTitle({
        number: 1679,
        name: 'Demo Buyer Agent A',
        nameFromVerifiedCard: true,
        watch: null,
      }),
    ).toEqual({ number: '#1679', name: 'Demo Buyer Agent A', unverified: false });
  });

  it('marks the name unverified when the card hash did not match', () => {
    expect(
      agentTitle({ number: 1680, name: 'Seller', nameFromVerifiedCard: false, watch: null }),
    ).toEqual({
      number: '#1680',
      name: 'Seller',
      unverified: true,
    });
  });

  it('shows the number only when the card gives no name', () => {
    expect(agentTitle({ number: 12, watch: null })).toEqual({ number: '#12', unverified: false });
  });
});

describe('loadedFromLog', () => {
  it('sums load entries only, without floating point', () => {
    expect(
      loadedFromLog(
        log([
          entry(0, 'decision'),
          entry(1, 'load', { amount: '10000.00' }),
          entry(2, 'load', { amount: '0.10' }),
          entry(3, 'load', { amount: '0.20' }),
        ]),
      ),
    ).toEqual({ total: '10000.30', count: 3, earlierFake: 0 });
    expect(loadedFromLog(log([]))).toEqual({ total: '0.00', count: 0, earlierFake: 0 });
  });

  it('counts only loads after the last rail switch, so the total matches the balances', () => {
    expect(
      loadedFromLog(
        log([
          entry(0, 'load', { amount: '10000.00' }),
          entry(1, 'load', { amount: '500.00' }),
          entry(2, 'rail.switch', { from: 'fake', to: 'cis2' }),
          entry(3, 'load', { amount: '10000.00' }),
          entry(4, 'load', { amount: '500.00' }),
        ]),
      ),
    ).toEqual({ total: '10500.00', count: 2, earlierFake: 2 });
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
