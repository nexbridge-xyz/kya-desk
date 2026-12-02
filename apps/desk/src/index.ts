/**
 * KYA Desk issuer API and watcher (Fastify). Built in Phase 1:
 * POST /kya/apply, POST /kya/complete, GET /kya/agents/:id, GET /evidence, GET /export/:agentId,
 * issuer actions (freeze, unfreeze, offboard), the owner's signed revoke, and the watcher.
 */
import { loadConfig } from '@kya-desk/kya-core';

export const config = loadConfig();
