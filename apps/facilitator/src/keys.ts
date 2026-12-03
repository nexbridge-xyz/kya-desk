/**
 * The only key loader in the facilitator process. It loads `desk-ops`, the issuer's operations
 * account that pays sponsored fees, and nothing else. The governance key (`issuer`) and every
 * owner, agent and seller key stay out of this process.
 */
import path from 'node:path';
import { loadAccountKey } from '@kya-desk/kya-core';
import type { AccountKey } from '@kya-desk/kya-core';
import { keysDir } from './paths.js';

export const FACILITATOR_ROLE = 'desk-ops';

export function loadSponsorKey(env: NodeJS.ProcessEnv = process.env): AccountKey {
  return loadAccountKey(path.join(keysDir(env), `${FACILITATOR_ROLE}.export`));
}
