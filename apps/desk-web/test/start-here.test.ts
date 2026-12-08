/**
 * Snapshot overview "Start here" strip helpers, and times inside check texts shown as the page
 * shows times.
 */
import { describe, expect, it } from 'vitest';
import type { EvidenceEntry } from '../src/api.js';
import { startFreeze } from '../src/pages/Overview.js';
import { readableTimes } from '../src/ui/Checks.js';

const e = (seq: number, kind: string, agentId?: string): EvidenceEntry => ({
  seq,
  at: '2026-12-05T05:08:18.000Z',
  kind,
  payload: {},
  prevHash: 'p',
  hash: `h${seq}`,
  ...(agentId ? { agentId } : {}),
});

describe('start here', () => {
  it("links the Desk's freeze of the drill agent", () => {
    const log = [e(28, 'load', 'd706000000000000'), e(32, 'freeze', 'd706000000000000')];
    expect(startFreeze(log, 'd706000000000000')).toEqual({ seq: 32, agentId: 'd706000000000000' });
    expect(startFreeze(log, undefined)?.seq).toBe(32);
    expect(startFreeze([e(1, 'load')], 'd706000000000000')).toBeUndefined();
  });
});

describe('times in check texts', () => {
  it('shows ISO date-times as JST, like the other times on the page', () => {
    expect(
      readableTimes(
        'The agent was revoked at 2026-12-05T05:08:07.341+00:00 (drill: the agent key leaked).',
      ),
    ).toBe('The agent was revoked at 2026-12-05 14:08:07 JST (drill: the agent key leaked).');
    expect(readableTimes('badge is valid (checked 2026-12-05T02:39:26.786Z).')).toBe(
      'badge is valid (checked 2026-12-05 11:39:26 JST).',
    );
    expect(readableTimes('0 of 20 new agents approved today (Asia/Tokyo).')).toBe(
      '0 of 20 new agents approved today (Asia/Tokyo).',
    );
  });
});
