/**
 * The freeze drill's steps, with every chain action passed in, so the order and the pass rules
 * are tested without a chain (scripts/test/drill-run.test.ts) and run for real by demo:drill.
 *
 *   leak → attacker pays the seller ¥100 (succeeds) → owner revokes in the registry → the Desk's
 *   watcher freezes the wallet (deny list) → attacker repeats the transfer (rejected by the token)
 *   → a listed wallet pays an unlisted account (rejected, even before any freeze).
 *
 * The attacker transfers are signed with the agent's own key, straight through the SDK, never
 * through the Desk or any app of ours. Freeze time is measured on chain by DrillRecorder.
 */
import type { DrillRecorder, TxRef } from '@kya-desk/kya-core';

export interface DrillActions {
  /** The leaked key pays the seller; submitted even when the chain will reject it. */
  attackerPays: () => Promise<TxRef>;
  /** The owner revokes the agent in the CIS-8004 registry. */
  ownerRevokes: () => Promise<TxRef>;
  /** Waits for the Desk's freeze entry for the agent and returns its transaction. */
  waitForFreeze: () => Promise<TxRef>;
  /** A listed wallet that is not frozen pays an account on no allow list. */
  listedPaysUnlisted: () => Promise<TxRef>;
}

/** Runs the six steps in order; stops at the first step that fails. Returns the final record. */
export async function runDrill(rec: DrillRecorder, act: DrillActions, leakNote: string) {
  const step = async (
    id: Parameters<DrillRecorder['start']>[0],
    f: () => Promise<TxRef>,
    note?: string,
  ): Promise<boolean> => {
    rec.start(id, note);
    try {
      const tx = await f();
      return rec.finish(id, { tx }).passed === true;
    } catch (e) {
      rec.fail(id, e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  rec.start('leak');
  rec.finish('leak', { note: leakNote, passed: true });
  const ok =
    (await step('attackerPays', act.attackerPays)) &&
    (await step('ownerRevokes', act.ownerRevokes)) &&
    (await step('freeze', act.waitForFreeze)) &&
    (await step('attackerRetries', act.attackerPays)) &&
    (await step('unlisted', act.listedPaysUnlisted));
  void ok;
  return rec.end();
}
