import { describe, expect, it } from 'vitest';
import {
  afterDrillRows,
  contractReason,
  decisionTxLabels,
  rejectedByPhrase,
} from '../src/lib/ledger-labels.js';

describe('decisionTxLabels', () => {
  const loads = new Map([['d4', '10000.00']]);

  it('labels an approved Tier 2 decision: two anchors, the allow list, the first load', () => {
    const labels = decisionTxLabels(
      {
        seq: 22,
        agentId: '8f06000000000000',
        tier: 2,
        outcome: 'approved',
        txHashes: ['a1', 'a2', 'l3', 'd4'],
      },
      loads,
    ).map((l) => l.what);
    expect(labels).toEqual([
      'agent-a (#1679), Tier 2, approved (evidence #22): proof request anchor',
      'agent-a (#1679), Tier 2, approved (evidence #22): audit record anchor',
      'agent-a (#1679), Tier 2, approved (evidence #22): added to the allow list',
      'agent-a (#1679), Tier 2, approved (evidence #22): first load, ¥10,000.00',
    ]);
  });

  it('labels a Tier 1 approval (no anchors) and a rejected Tier 2 (request anchor only)', () => {
    expect(
      decisionTxLabels(
        { seq: 30, agentId: 'a106000000000000', tier: 1, outcome: 'approved', txHashes: ['l1'] },
        loads,
      )[0]!.what,
    ).toBe('agent-c (#1697), Tier 1, approved (evidence #30): added to the allow list');
    expect(
      decisionTxLabels(
        { seq: 26, agentId: '8f06000000000000', tier: 2, outcome: 'rejected', txHashes: ['r1'] },
        loads,
      )[0]!.what,
    ).toBe('agent-a (#1679), Tier 2, rejected (evidence #26): proof request anchor');
  });
});

describe('rejectedByPhrase', () => {
  it('names the token contract for a contract rejection, and the chain otherwise', () => {
    expect(rejectedByPhrase('RejectedReceive, kyajpy_cis2.transfer, code -6')).toBe(
      'rejected by the token contract',
    );
    expect(rejectedByPhrase('TokenUpdateTransactionFailed')).toBe('rejected by the chain');
    expect(rejectedByPhrase(undefined)).toBe('rejected by the chain');
  });
});

describe('contractReason', () => {
  it("reads the contract's reason from a drill step's reject text", () => {
    expect(
      contractReason(
        'contract <13260,0> rejected kyajpy_cis2.transfer with code -6 (operationNotPermitted {"reason":"sender in deny list"})',
      ),
    ).toBe('sender in deny list');
    expect(contractReason(undefined)).toBeUndefined();
  });
});

describe('afterDrillRows', () => {
  const step = (what: string, expect: string, hash?: string, reason?: string) => ({
    what,
    expect,
    ...(hash
      ? {
          tx: {
            hash,
            ...(reason
              ? {
                  rejectReason: `contract <13260,0> rejected kyajpy_cis2.transfer with code -6 (operationNotPermitted {"reason":"${reason}"})`,
                }
              : {}),
          },
        }
      : {}),
  });

  it('lists the top-up, then each transfer sent with the outcome and reason its record expected', () => {
    expect(
      afterDrillRows({
        drill: 'evidence/drill-2026-12-07T05-41-26-544Z.json',
        topUp: { hash: 't0' },
        steps: [
          step(
            'agent-e pays the seller ¥100',
            'rejected by the KYAJPY contract, code -6',
            't1',
            'sender in deny list',
          ),
          step('agent-a pays desk-ops ¥1', 'rejected by the KYAJPY contract, code -9'),
        ],
      }),
    ).toEqual([
      {
        what: "After the drill of 2026-12-07, sent by hand: CCD for the retry's sender, to cover its fee cap",
        hash: 't0',
        expect: 'success',
      },
      {
        what: 'After the drill of 2026-12-07, sent by hand: agent-e pays the seller ¥100',
        hash: 't1',
        expect: 'rejected',
        reason: 'sender in deny list',
      },
    ]);
  });
});
