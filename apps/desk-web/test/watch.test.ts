/** The live status panel never guesses: "checking" before the first check, "cannot read" on errors. */
import { describe, expect, it } from 'vitest';
import { watchRows } from '../src/watch.js';
import type { AgentWatch } from '../src/watch.js';

const full: AgentWatch = {
  agentId: '8f06000000000000',
  checkedAt: '2026-12-03T10:48:44.556Z',
  allowListed: true,
  denyListed: false,
  registryStatus: 'active',
  badgeValid: true,
  balance: '¥20,000.00',
  cap: '¥30,000.00',
  aboveCap: false,
};
const values = (rows: ReturnType<typeof watchRows>) =>
  Object.fromEntries(rows.map((r) => [r.label, r.value]));

describe('watchRows', () => {
  it('shows "checking" for every row while watch is null', () => {
    expect(new Set(watchRows(null, false).map((r) => r.value))).toEqual(new Set(['checking']));
    expect(watchRows(null, false)).toHaveLength(6);
  });

  it('shows what the watcher read', () => {
    expect(values(watchRows(full, false))).toEqual({
      'Registry status': 'active',
      Badge: 'valid',
      'KYAJPY allow list': 'listed',
      'KYAJPY deny list': 'not_frozen',
      Balance: '¥20,000.00',
      'Within cap': 'yes, cap ¥30,000.00',
    });
  });

  it('shows "cannot read" for each field named in errors, and for the cap when the balance failed', () => {
    const { balance: _b, aboveCap: _a, badgeValid: _v, ...rest } = full;
    const w: AgentWatch = { ...rest, errors: ['balance: UNAVAILABLE', 'badge: timeout'] };
    expect(values(watchRows(w, false))).toMatchObject({
      Badge: 'cannot read',
      Balance: 'cannot read',
      'Within cap': 'cannot read',
      'Registry status': 'active',
    });
  });

  it('does not show a stale value next to an error for the same field', () => {
    const w: AgentWatch = { ...full, errors: ['deny list: node busy'] };
    expect(values(watchRows(w, false))['KYAJPY deny list']).toBe('cannot read');
  });

  it('marks a revoked agent, a frozen wallet and a balance above cap', () => {
    const w: AgentWatch = { ...full, registryStatus: 'revoked', denyListed: true, aboveCap: true };
    const rows = watchRows(w, false);
    expect(rows.filter((r) => r.tone === 'bad').map((r) => r.label)).toEqual([
      'Registry status',
      'KYAJPY deny list',
      'Within cap',
    ]);
  });

  it('has no cap row for a receive-only seller', () => {
    expect(watchRows(full, true).map((r) => r.label)).not.toContain('Within cap');
  });
});
