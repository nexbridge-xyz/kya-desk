import { AccountAddress } from '@concordium/web-sdk';
import type { Address, AgentId, Sha256Hex } from '../types.js';
import { sha256Hex } from '../util/hash.js';

/** Domain tag, so the binding cannot collide with any other hash the Desk computes. */
export const PROOF_BINDING_TAG = 'kya-owner-proof/v1';

const AGENT_ID = /^[0-9a-f]{16}$/;
const DESK_NONCE = /^[0-9a-f]{64}$/;

/**
 * What every owner or business proof is bound to:
 * sha256("kya-owner-proof/v1|" + agentId + "|" + agentWallet + "|" + deskNonce).
 * The Desk puts it in the proof request as the context nonce, so a proof made for one agent,
 * wallet or challenge does not verify for another.
 */
export function proofBinding(agentId: AgentId, agentWallet: Address, deskNonce: string): Sha256Hex {
  if (!AGENT_ID.test(agentId)) {
    throw new Error(
      `agent id must be the registry token id in 16 lowercase hex characters, got "${agentId}"`,
    );
  }
  if (!DESK_NONCE.test(deskNonce)) {
    throw new Error('the desk nonce must be 32 random bytes in lowercase hex');
  }
  AccountAddress.fromBase58(agentWallet); // throws on anything that is not an account address
  return sha256Hex(`${PROOF_BINDING_TAG}|${agentId}|${agentWallet}|${deskNonce}`);
}
