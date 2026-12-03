/**
 * The Desk's HTTP API (Fastify).
 *
 *   POST /kya/apply      {agentId, tier?, wallet?}                        -> challenge (+ proof request, mandate fields)
 *   POST /kya/complete   {applicationId, walletSignature, ownerProof?, mandate?} -> decision record
 *   GET  /kya/agents/:id                                                  -> listed agent and its last decision
 *   GET  /evidence[?agentId=]                                             -> evidence entries and chain check
 *   GET  /health
 */
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { EvidenceLog, TokenRail } from '@kya-desk/kya-core';
import type { Desk } from './desk.js';
import { normalizeAgentId } from './desk.js';
import type { DeskStore } from './store.js';

export interface ServerDeps {
  desk: Desk;
  store: DeskStore;
  evidence: EvidenceLog;
  rail: TokenRail;
  network: string;
  logger?: boolean;
}

const body = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 512 * 1024 });

  app.get('/health', () => ({ ok: true, network: deps.network, rail: deps.rail.kind }));

  app.post('/kya/apply', async (request, reply) => {
    const b = body(request.body);
    const result = await deps.desk.apply({ agentId: b.agentId, tier: b.tier, wallet: b.wallet });
    return reply.code(result.ok ? 200 : result.status).send(result);
  });

  app.post('/kya/complete', async (request, reply) => {
    const b = body(request.body);
    if (typeof b.applicationId !== 'string') {
      return reply.code(400).send({ ok: false, error: 'applicationId is required' });
    }
    const result = await deps.desk.complete({
      applicationId: b.applicationId,
      walletSignature: b.walletSignature,
      ownerProof: b.ownerProof,
      mandate: b.mandate,
    });
    return reply.code(result.ok ? 200 : result.status).send(result);
  });

  app.get<{ Params: { id: string } }>('/kya/agents/:id', (request, reply) => {
    const agentId = normalizeAgentId(request.params.id);
    const listed = agentId ? deps.store.agent(agentId) : undefined;
    if (!listed) return reply.code(404).send({ ok: false, error: 'agent not listed by this Desk' });
    const decision = deps.evidence.entries().find((e) => e.seq === listed.lastDecision.seq);
    return reply.send({ ok: true, agent: listed, decision });
  });

  app.get<{ Querystring: { agentId?: string } }>('/evidence', (request) => {
    const entries = deps.evidence.entries();
    const agentId = request.query.agentId ? normalizeAgentId(request.query.agentId) : undefined;
    return {
      chain: deps.evidence.verify(),
      entries: agentId ? entries.filter((e) => e.agentId === agentId) : entries,
    };
  });

  return app;
}
