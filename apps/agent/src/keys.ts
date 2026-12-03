/**
 * The only key loader in the agent process. It loads `agent-a`, the registered wallet of agent
 * #1679, and nothing else: not the owner's key, not the issuer's, not desk-ops.
 */
import path from 'node:path';
import { loadAccountKey } from '@kya-desk/kya-core';
import type { AccountKey } from '@kya-desk/kya-core';
import { keysDir } from './paths.js';

export const AGENT_ROLE = 'agent-a';

export function loadAgentKey(env: NodeJS.ProcessEnv = process.env): AccountKey {
  return loadAccountKey(path.join(keysDir(env), `${AGENT_ROLE}.export`));
}
