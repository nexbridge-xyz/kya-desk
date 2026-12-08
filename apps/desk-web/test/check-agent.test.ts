/**
 * "Check an agent": the agent id from the input, request spacing, one check a minute per agent,
 * and wording that says which checks pass, never that the Desk would approve.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CheckQueue, agentIdFromInput, runSummary, spacedFetch } from '../src/check-agent.js';
import type { AgentCheckRun } from '../src/check-agent.js';
import { tokenNumber } from '../src/format.js';
import { CheckResult } from '../src/ui/CheckAgent.js';

const run = (agentId: string, passed: boolean[], stopped = false): AgentCheckRun => ({
  agentId,
  checks: passed.map((p, i) => ({ id: `c${i}`, passed: p, detail: 'd' })),
  stopped,
  checkedAt: new Date(0).toISOString(),
});

describe('agent id from the input', () => {
  it('reads a number, #number or token id, as the registry renders it', () => {
    for (const n of ['1697', '#1720', '1751']) {
      const id = agentIdFromInput(n)!;
      expect(id).toMatch(/^[0-9a-f]{16}$/);
      expect(tokenNumber(id)).toBe(n.replace('#', ''));
    }
    expect(agentIdFromInput('1697')).toBe('a106000000000000');
    expect(agentIdFromInput('a106000000000000')).toBe('a106000000000000');
    expect(agentIdFromInput('18446744073709551616')).toBeUndefined();
    expect(agentIdFromInput('abc')).toBeUndefined();
  });
});

describe('gentle with public endpoints', () => {
  it('starts at most one request every 500 ms', async () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.now();
      const started: number[] = [];
      const f = spacedFetch(() => {
        started.push(Date.now() - t0);
        return Promise.resolve(new Response('{}'));
      }, 500);
      const all = Promise.all([f('a'), f('b'), f('c')]);
      await vi.advanceTimersByTimeAsync(1_000);
      await all;
      expect(started).toEqual([0, 500, 1000]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('checks one agent at a time and the same agent at most once a minute', async () => {
    let calls = 0;
    let t = 0;
    const q = new CheckQueue(
      {
        check: (id) => {
          calls++;
          return Promise.resolve({ ...run(id, [true]), checkedAt: new Date(t).toISOString() });
        },
      },
      60_000,
      () => t,
    );
    expect((await q.check('a106000000000000')).cached).toBe(false);
    t = 30_000;
    expect((await q.check('a106000000000000')).cached).toBe(true);
    t = 61_000;
    expect((await q.check('a106000000000000')).cached).toBe(false);
    expect(calls).toBe(2);
  });
});

describe('the result', () => {
  it('says which checks pass and what an application also needs, never that it would pass', () => {
    const html = renderToStaticMarkup(
      createElement(CheckResult, {
        run: run('a106000000000000', [true, true, false], true),
        cached: false,
      }),
    );
    expect(runSummary(run('x', [true, true, false]))).toBe('2 of 3 checks that need no keys pass');
    expect(html).toContain('#1697 · 2 of 3 checks that need no keys pass');
    expect(html).toContain('wallet.challenge');
    expect(html).toContain('selfServe.dailyCap');
    expect(html).toContain('Stopped at the first failed check');
    expect(html).toContain('does not mean the Desk would approve');
    expect(html.replace('does not mean the Desk would approve', '')).not.toMatch(
      /approv|eligible|would pass/i,
    );
  });
});
