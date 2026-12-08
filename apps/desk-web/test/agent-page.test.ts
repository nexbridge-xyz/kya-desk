/**
 * The agent page renders for every tier, with the fields each tier has and without the ones it
 * lacks (Tier 1: no daily load; Tier 3: receive only, cap 0, no loads), and with the optional
 * parts missing (no watcher check yet, no decision entry, an unreadable balance or log).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentView, EvidenceEntry, EvidenceLog } from '../src/api.js';
import { AgentBody, NotListed } from '../src/pages/Agent.js';
import type { Load } from '../src/ui/kit.js';

const AT = '2026-12-03T13:47:42.206Z';
const check = (id: string) => ({ id, passed: true, detail: `${id} ok` });

function view(tier: 1 | 2 | 3, over: Partial<AgentView> = {}): AgentView {
  const id = { 1: 'a106000000000000', 2: '8f06000000000000', 3: '9006000000000000' }[tier];
  const limits =
    tier === 1
      ? { balanceCap: '1000.00', expiresAt: '2026-12-10T13:47:42.206Z' }
      : tier === 2
        ? { balanceCap: '30000.00', dailyLoad: '10000.00', expiresAt: '2027-01-02T02:40:00.000Z' }
        : { balanceCap: '0.00', expiresAt: '2027-03-03T02:40:25.287Z' };
  const decision: EvidenceEntry = {
    seq: 5,
    at: AT,
    kind: 'decision',
    agentId: id,
    payload: {
      record: {
        outcome: 'approved',
        tier,
        checks: [check('registry.found'), check('badge.valid')],
      },
    },
    prevHash: 'p',
    hash: 'h5',
  };
  return {
    ok: true,
    number: { 1: 1697, 2: 1679, 3: 1680 }[tier],
    name: `Agent T${tier}`,
    nameFromVerifiedCard: true,
    watch: null,
    agent: {
      agentId: id,
      agentWallet: 'w'.repeat(50),
      ownerAccount: 'o'.repeat(50),
      tier,
      status: 'active',
      approvedAt: AT,
      limits,
      loads: tier === 3 ? [] : [{ at: AT, amount: '500.00', tx: 'ab'.repeat(32) }],
      lastDecision: { seq: 5, hash: 'h5' },
    },
    balance: {
      amount: tier === 3 ? '0.00' : '500.00',
      tokenId: 'KYAJPY',
      rail: 'fake',
      readAt: AT,
    },
    decision,
    ...over,
  };
}

const ready = (entries: EvidenceEntry[] = []): Load<EvidenceLog> =>
  ({
    state: 'ready',
    data: { chain: { ok: true, count: entries.length }, entries },
  }) as unknown as Load<EvidenceLog>;

const render = (data: AgentView, log: Load<EvidenceLog> = ready()) =>
  renderToStaticMarkup(createElement(AgentBody, { agentId: data.agent.agentId, data, log }));

describe('agent page', () => {
  it('renders a Tier 1 agent, which has no daily load', () => {
    const html = render(view(1));
    expect(html).toContain('Tier 1');
    expect(html).toContain('none: Tier 1 gets only the first load');
    expect(html).toContain('cap ¥1,000.00');
  });

  it('renders a Tier 2 agent with its daily load', () => {
    const html = render(view(2));
    expect(html).toContain('Tier 2');
    expect(html).toContain('¥10,000.00');
    expect(html).toContain('cap ¥30,000.00');
  });

  it('renders the Tier 3 seller as receive only, never as a ¥0 cap', () => {
    const html = render(view(3));
    expect(html).toContain('Tier 3');
    expect(html).toMatch(/receive only/i);
    expect(html).not.toMatch(/cap ¥0/);
    expect(html).not.toContain('Daily load');
  });

  it.each([1, 2, 3] as const)('renders Tier %i with every optional part missing', (tier) => {
    const bare = view(tier, {
      watch: null,
      decision: undefined,
      name: undefined,
      balance: { error: 'rail not reachable' } as AgentView['balance'],
    });
    const html = render(bare, {
      state: 'error',
      error: 'log down',
    } as unknown as Load<EvidenceLog>);
    expect(html).toContain(`Tier ${tier}`);
    expect(html).toContain('The balance could not be read.');
  });

  it('names the contract token on the cis2 rail and KYAJPY on plt; page titles stay', () => {
    const watch = {
      agentId: 'a106000000000000',
      checkedAt: AT,
      allowListed: true,
      denyListed: false,
      cap: '¥1,000.00',
    };
    const cis2 = render(
      view(1, {
        watch,
        balance: { amount: '500.00', tokenId: '', rail: 'cis2', readAt: AT },
      }),
    );
    expect(cis2).toContain('Contract token balance');
    expect(cis2).toContain('Contract token allow list');
    expect(cis2).toContain('Contract token deny list');
    expect(cis2).not.toContain('KYAJPY');

    const plt = render(
      view(1, {
        watch,
        balance: { amount: '500.00', tokenId: 'KYAJPY', rail: 'plt', readAt: AT },
      }),
    );
    expect(plt).toContain('KYAJPY balance');
    expect(plt).toContain('KYAJPY allow list');
    expect(plt).toContain('KYAJPY deny list');
    expect(plt).not.toContain('Contract token');

    // The Desk's rail from /kya/status wins, so the labels hold when the balance cannot be read.
    const unread = renderToStaticMarkup(
      createElement(AgentBody, {
        agentId: 'a106000000000000',
        data: view(1, { watch, balance: { error: 'x' } as AgentView['balance'] }),
        log: ready(),
        rail: 'cis2',
      }),
    );
    expect(unread).toContain('Contract token allow list');
  });
});

describe('an agent the Desk does not list', () => {
  it('says so and links its latest decision, without the raw HTTP error', () => {
    const id = 'b806000000000000';
    const decision: EvidenceEntry = {
      seq: 34,
      at: AT,
      kind: 'decision',
      agentId: id,
      payload: {
        applicationId: 'app-a8ca69e663e9a30e',
        record: { tier: 1, outcome: 'rejected', checks: [] },
      },
      prevHash: 'p',
      hash: 'h34',
    };
    const html = renderToStaticMarkup(
      createElement(NotListed, { agentId: id, log: ready([decision]) }),
    );
    expect(html).toContain('Not listed by this Desk');
    expect(html).toContain('Decision #34, refused at Tier 1');
    expect(html).toContain('href="#/apply/app-a8ca69e663e9a30e"');
    expect(html).not.toContain('HTTP 404');
    const none = renderToStaticMarkup(createElement(NotListed, { agentId: id, log: ready([]) }));
    expect(none).toContain('no decision for this agent');
  });
});
