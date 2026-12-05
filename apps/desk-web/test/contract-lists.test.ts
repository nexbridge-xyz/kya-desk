/**
 * wallet.notDenied in the Check panel: the browser-safe listStatus bytes match the Desk's CIS-2
 * rail codec, and the panel shows the lists as on-chain state, apart from the counted checks,
 * with the Desk's freeze linked.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccountAddress } from '@concordium/web-sdk';
import { describe, expect, it } from 'vitest';
import { decodeListStatus, encodeListStatus } from '../../../packages/cis2-rail/src/codec.js';
import { CIS2_CONTRACT_NAME as RAIL_NAME } from '../../../packages/cis2-rail/src/rail.js';
import { NOT_CHECKED } from '../src/check-agent.js';
import type { AgentCheckRun } from '../src/check-agent.js';
import {
  CIS2_CONTRACT_NAME,
  decodeListStatusOne,
  encodeListStatusOne,
} from '../src/contract-lists.js';
import { CheckResult, freezeFor } from '../src/ui/CheckAgent.js';
import type { EvidenceEntry } from '../src/api.js';
import { denyWinsLine, watchRows } from '../src/watch.js';

const WALLET = '3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp';

describe('listStatus bytes', () => {
  it('encodes one account exactly as the CIS-2 rail does', () => {
    const mine = encodeListStatusOne(AccountAddress.fromBase58(WALLET).decodedAddress);
    expect(Array.from(mine)).toEqual(Array.from(encodeListStatus([WALLET])));
    expect(CIS2_CONTRACT_NAME).toBe(RAIL_NAME);
  });

  it('decodes the answer as the rail does, and refuses anything else', () => {
    for (const bytes of [
      [1, 0, 0, 0],
      [1, 0, 1, 0],
      [1, 0, 0, 1],
      [1, 0, 1, 1],
    ]) {
      const b = Uint8Array.from(bytes);
      expect(decodeListStatusOne(b)).toEqual(decodeListStatus(b)[0]);
    }
    expect(() => decodeListStatusOne(Uint8Array.of(1, 0, 2, 0))).toThrow();
    expect(() => decodeListStatusOne(Uint8Array.of(2, 0, 0, 0, 0, 0))).toThrow();
  });
});

const freezeEntry = {
  seq: 32,
  at: '2026-12-05T05:08:18.000Z',
  kind: 'freeze',
  agentId: 'd706000000000000',
  payload: { agentWallet: WALLET },
  prevHash: 'p',
  hash: 'h',
} as EvidenceEntry;

const run: AgentCheckRun = {
  agentId: 'd706000000000000',
  checks: [
    { id: 'registry.found', passed: true, detail: 'found' },
    { id: 'registry.active', passed: false, detail: 'revoked' },
  ],
  stopped: true,
  checkedAt: '2026-12-05T08:00:00.000Z',
  lists: { wallet: WALLET, contract: '<13260,0>', allowed: false, denied: true },
};

describe('the lists in the panel', () => {
  it('shows the deny list after a stop, apart from the count, with the freeze linked', () => {
    const freeze = freezeFor([freezeEntry], WALLET);
    expect(freeze).toEqual({ seq: 32, agentId: 'd706000000000000' });
    const html = renderToStaticMarkup(createElement(CheckResult, { run, cached: false, freeze }));
    expect(html).toContain('#1751 · 1 of 2 checks that need no keys pass');
    expect(html).toContain('on the deny list');
    expect(html).toContain('href="#/agents/d706000000000000"');
    expect(html).toContain('frozen by the Desk in #32');
    expect(html).toContain('not counted');
    expect(html.replace('does not mean the Desk would approve', '')).not.toMatch(
      /approv|eligible|would pass/i,
    );
  });

  it('links no freeze for another wallet, and no longer lists wallet.notDenied as unchecked', () => {
    expect(freezeFor([freezeEntry], 'other')).toBeUndefined();
    expect(NOT_CHECKED.map((n) => n.id)).toEqual(['wallet.challenge', 'selfServe.dailyCap']);
  });
});

describe('a wallet on both lists', () => {
  it('gives "listed" a neutral dot and says the deny list wins, from what the contract checks', () => {
    const both: AgentCheckRun = {
      ...run,
      lists: { wallet: WALLET, contract: '<13260,0>', allowed: true, denied: true },
    };
    const html = renderToStaticMarkup(createElement(CheckResult, { run: both, cached: false }));
    expect(html).toContain('<span class="state ">listed</span>');
    expect(html).toContain('The deny list wins');
    expect(html).toContain('every KYAJPY transfer from or to this wallet');
    expect(html).toContain('Only the issuer can lift the freeze.');
    const allowedOnly: AgentCheckRun = {
      ...run,
      lists: { wallet: WALLET, contract: '<13260,0>', allowed: true, denied: false },
    };
    const ok = renderToStaticMarkup(
      createElement(CheckResult, { run: allowedOnly, cached: false }),
    );
    expect(ok).toContain('<span class="state ok">listed</span>');
    expect(ok).not.toContain('The deny list wins');
  });

  it('does the same in the agent page status rows, on the contract token only', () => {
    const w = {
      agentId: 'd706000000000000',
      checkedAt: '2026-12-05T08:00:00.000Z',
      allowListed: true,
      denyListed: true,
      cap: '30000.00',
    };
    const allow = watchRows(w, false, 'cis2').find((r) => r.label === 'Contract token allow list');
    expect(allow).toEqual({ label: 'Contract token allow list', value: 'listed', tone: 'none' });
    expect(denyWinsLine('cis2')).toContain('The deny list wins');
    expect(denyWinsLine('plt')).toBeUndefined();
  });
});
