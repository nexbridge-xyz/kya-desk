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
