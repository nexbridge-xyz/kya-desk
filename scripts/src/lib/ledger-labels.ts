/**
 * Labels for the testnet ledger: what each transaction a Desk decision names was for. Pure, so
 * the labelling is tested without a chain.
 *
 * A decision record lists its transactions in the Desk's order: the proof request anchor (Tier 2
 * and 3), the audit record anchor (approved Tier 2 and 3), the allow-list entry, then the first
 * load. A load is also logged as its own `load` entry, which names the amount.
 */

export const AGENT_LABELS: Record<string, string> = {
  '8f06000000000000': 'agent-a (#1679)',
  '9006000000000000': 'seller (#1680)',
  a106000000000000: 'agent-c (#1697)',
  d706000000000000: 'agent-b (#1751)',
  b806000000000000: 'kya-agent-d (#1720)',
};

export const agentLabel = (agentId: string): string => AGENT_LABELS[agentId] ?? agentId;

export interface DecisionForLabels {
  seq: number;
  agentId: string;
  tier: number;
  outcome: string;
  txHashes: string[];
}

/** Labels each transaction of one decision; `loads` maps a load's tx hash to its amount. */
export function decisionTxLabels(
  d: DecisionForLabels,
  loads: ReadonlyMap<string, string>,
): Array<{ hash: string; what: string }> {
  const head = `${agentLabel(d.agentId)}, Tier ${d.tier}, ${d.outcome} (evidence #${d.seq})`;
  const anchors = d.tier >= 2 ? (d.outcome === 'approved' ? 2 : 1) : 0;
  return d.txHashes.map((hash, i) => {
    const amount = loads.get(hash);
    const what =
      amount !== undefined
        ? `first load, ¥${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
        : i < anchors
          ? i === 0
            ? 'proof request anchor'
            : 'audit record anchor'
          : 'added to the allow list';
    return { hash, what: `${head}: ${what}` };
  });
}

/**
 * Who rejected a failed transaction, from its reject reason's tag: a smart contract's receive or
 * init function (the KYAJPY contract token), or the chain itself (for example a PLT's list check).
 */
export function rejectedByPhrase(rejectedBy: string | undefined): string {
  return /^Rejected(Receive|Init)\b/.test(rejectedBy ?? '')
    ? 'rejected by the token contract'
    : 'rejected by the chain';
}

/** The contract's own reason in a drill step's reject text, e.g. "sender in deny list". */
export function contractReason(rejectText: string | undefined): string | undefined {
  return rejectText?.match(/"reason":"([^"]+)"/)?.[1];
}

/** A record of transfers sent by hand after a drill (evidence/after-drill-transfers-*.json). */
export interface AfterDrillRecord {
  /** The drill record they follow, e.g. evidence/drill-2026-12-07T05-41-26-544Z.json. */
  drill: string;
  /** The CCD that let the retry's sender cover its fee cap, if one was needed. */
  topUp?: { hash: string };
  steps: Array<{ what: string; expect: string; tx?: { hash: string; rejectReason?: string } }>;
}

/**
 * Ledger rows for transfers sent by hand after a drill whose own steps did not reach the chain:
 * the top-up first, then each transfer with the outcome the record expected and, for a
 * rejection, the contract's reason. A step that sent nothing has no row.
 */
export function afterDrillRows(rec: AfterDrillRecord): Array<{
  what: string;
  hash: string;
  expect: 'success' | 'rejected';
  reason?: string;
}> {
  const day = /drill-(\d{4}-\d{2}-\d{2})T/.exec(rec.drill)?.[1] ?? rec.drill;
  const by = `After the drill of ${day}, sent by hand`;
  const rows: ReturnType<typeof afterDrillRows> = [];
  if (rec.topUp) {
    rows.push({
      what: `${by}: CCD for the retry's sender, to cover its fee cap`,
      hash: rec.topUp.hash,
      expect: 'success',
    });
  }
  for (const s of rec.steps) {
    if (!s.tx) continue;
    const reason = contractReason(s.tx.rejectReason);
    rows.push({
      what: `${by}: ${s.what}`,
      hash: s.tx.hash,
      expect: /^rejected\b/.test(s.expect) ? 'rejected' : 'success',
      ...(reason ? { reason } : {}),
    });
  }
  return rows;
}
