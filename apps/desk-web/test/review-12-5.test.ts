/**
 * Jack's 12/5 review of the snapshot page: tx links named for what they did, the drill wording
 * per rail, the note state for wallet.dedicated, and a revoked agent with no name.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { drillCopy, rejectionLine } from '../src/drill.js';
import { labelledLinks, loadTxHashes, registryRevocationFreeze } from '../src/evidence.js';
import { Checks } from '../src/ui/Checks.js';

const h = (c: string) => c.repeat(64);
const tx = (c: string) => ({
  hash: h(c),
  explorerUrl: `https://ccdexplorer.io/testnet/transaction/${h(c)}`,
});
const entry = (seq: number, kind: string, payload: Record<string, unknown>, agentId?: string) => ({
  seq,
  at: '2026-12-05T00:00:00.000Z',
  kind,
  payload,
  prevHash: 'p',
  hash: `h${seq}`,
  ...(agentId ? { agentId } : {}),
});

describe('tx links name what each transaction did', () => {
  it('names a Tier 2 approval: proof anchor, proof audit, allow list, load', () => {
    const d = entry(22, 'decision', {
      record: {
        outcome: 'approved',
        checks: [{ id: 'owner.proof', passed: true, detail: '', ref: tx('a').explorerUrl }],
        txs: [tx('a'), tx('b'), tx('c'), tx('d')],
      },
    });
    const loads = loadTxHashes([d, entry(23, 'load', { tx: tx('d') })]);
    expect(labelledLinks(d, loads).map((l) => l.label)).toEqual([
      'proof anchor',
      'proof audit',
      'allow list',
      'load',
    ]);
  });

  it('names a refusal that only anchored the proof request, so no token seems to move', () => {
    const d = entry(26, 'decision', {
      record: {
        outcome: 'rejected',
        checks: [{ id: 'owner.proof', passed: false, detail: '', ref: tx('e').explorerUrl }],
        txs: [tx('e')],
      },
    });
    expect(labelledLinks(d).map((l) => l.label)).toEqual(['proof anchor']);
  });

  it('names a Tier 1 approval and the single-tx entries', () => {
    const d = entry(30, 'decision', { record: { outcome: 'approved', txs: [tx('1'), tx('2')] } });
    const loads = loadTxHashes([entry(31, 'load', { tx: tx('2') })]);
    expect(labelledLinks(d, loads).map((l) => l.label)).toEqual(['allow list', 'load']);
    expect(labelledLinks(entry(32, 'freeze', { tx: tx('3') }))[0]!.label).toBe('freeze');
    expect(labelledLinks(entry(33, 'anchor', { tx: tx('4') }))[0]!.label).toBe('log anchor');
  });
});

describe('drill wording follows the rail', () => {
  it('says the token contract rejects KYAJPY transfers on cis2, the chain on plt', () => {
    const c = drillCopy('cis2');
    expect(c.subtitle).toContain('the token contract rejects the wallet');
    expect(c.subtitle).toContain('KYAJPY transfers on chain, in any app');
    expect(c.expect.freeze).toBe("Wallet added to the contract token's deny list.");
    expect(c.expect.attackerRetries).toBe('Rejected on chain by the token contract.');
    expect(c.expect.unlisted).toBe(
      'Rejected on chain by the token contract, even before any freeze.',
    );
    const p = drillCopy('plt');
    expect(p.subtitle).toContain("the chain rejects the wallet's KYAJPY transfers, in any app.");
    expect(p.expect).toEqual({});
  });
});

describe('wallet.dedicated at Tier 1 is a note', () => {
  it('shows "passed · note" with a neutral dot; a real pass stays green', () => {
    const html = renderToStaticMarkup(
      createElement(Checks, {
        checks: [
          {
            id: 'wallet.dedicated',
            passed: true,
            detail: "Noted: the agent wallet X is the owner's own account.",
          },
          { id: 'registry.found', passed: true, detail: 'Agent #1 is in the registry.' },
        ],
      }),
    );
    expect(html).toContain('<span class="state ">passed · note</span>');
    expect(html).toContain('<span class="state ok">passed</span>');
  });
});

describe('a revoked agent without a name', () => {
  it('finds the freeze the registry revocation triggered', () => {
    const log = [
      entry(32, 'freeze', { trigger: { kind: 'registry.revoked' } }, 'd706000000000000'),
    ];
    expect(registryRevocationFreeze(log, 'd706000000000000')?.seq).toBe(32);
    expect(registryRevocationFreeze(log, '8f06000000000000')).toBeUndefined();
  });
});

describe('a rejected drill step reads from its recorded outcome', () => {
  const r = (rejectReason?: string) =>
    rejectionLine({ outcome: 'rejected', ...(rejectReason ? { rejectReason } : {}) });
  it('names the token contract and the reason for a contract rejection', () => {
    expect(
      r(
        'contract <13260,0> rejected kyajpy_cis2.transfer with code -6 (operationNotPermitted {"reason":"sender in deny list"})',
      ),
    ).toBe('Rejected by the token contract: sender in deny list.');
    expect(r('contract <13260,0> rejected kyajpy_cis2.transfer with code -9')).toBe(
      'Rejected by the token contract: recipient not in allow list.',
    );
    expect(r('contract <13260,0> rejected kyajpy_cis2.transfer with code -42')).toBe(
      'Rejected by the token contract: code -42.',
    );
  });
  it('reads "Rejected on chain" for any other rejection, and nothing for a success', () => {
    expect(r('token KYAJPY: addressNotFound {"index":0}')).toBe(
      'Rejected on chain: token KYAJPY: addressNotFound {"index":0}.',
    );
    expect(r()).toBe('Rejected on chain.');
    expect(rejectionLine({ outcome: 'success' })).toBeUndefined();
  });
});
