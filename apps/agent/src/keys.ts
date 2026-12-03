/**
 * The only key loader in the agent process. It loads one key: the registered wallet of the agent
 * this process is (KYA_AGENT), and nothing else: not an owner's key, not the issuer's, not
 * desk-ops. agent-b is kept for the drill and is never loaded here.
 */
import path from 'node:path';
import { TESTNET_AGENTS, keysDir, loadAccountKey } from '@kya-desk/kya-core';
import type { AccountKey } from '@kya-desk/kya-core';

/** The agents this process can be: #1679 (agent-a) or the self-serve demo agent #1697 (agent-c). */
export const AGENT_IDENTITIES = {
  buyer: { role: 'agent-a', ...TESTNET_AGENTS.buyer },
  selfServe: { role: 'agent-c', ...TESTNET_AGENTS.selfServe },
} as const;

export type AgentName = keyof typeof AGENT_IDENTITIES;

export function agentIdentity(env: NodeJS.ProcessEnv = process.env) {
  const name = (env.KYA_AGENT ?? 'buyer') as AgentName;
  const identity = AGENT_IDENTITIES[name];
  if (!identity) throw new Error(`KYA_AGENT must be buyer or selfServe, got ${env.KYA_AGENT}`);
  return { name, ...identity };
}

export function loadAgentKey(env: NodeJS.ProcessEnv = process.env): AccountKey {
  const { role, wallet } = agentIdentity(env);
  const key = loadAccountKey(path.join(keysDir(env), `${role}.export`));
  if (key.address.address !== wallet) {
    throw new Error(`${role}.export is not the key of ${wallet}`);
  }
  return key;
}
