/**
 * The Desk's HTTP API (Fastify).
 *
 *   POST /kya/apply      {agentId, tier?, wallet?}                        -> challenge (+ proof request, mandate fields)
 *   POST /kya/complete   {applicationId, walletSignature, ownerProof?, mandate?} -> decision record
 *   GET  /kya/agents/:id                                                  -> listed agent, its balance on the Desk's rail and its last decision
 *   GET  /evidence[?agentId=]                                             -> evidence entries and chain check
 *   GET  /kya/status                                                      -> running commit, rail (fake, plt or cis2), network, evidence log
 *   GET  /kya/self-serve                                                  -> today's self-serve count: {day, timeZone, approved, max}
 *   GET  /kya/drill                                                       -> latest drill record, and transfers sent by hand after it
 *   GET  /health
 */
import path from 'node:path';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { REPO_ROOT, RegistryReader, toDecimalString } from '@kya-desk/kya-core';
import type {
  Address,
  EvidenceEntry,
  EvidenceLog,
  RailToken,
  TokenInfo,
  TokenRail,
} from '@kya-desk/kya-core';
import type { AnchorFailure } from './anchoring.js';
import type { Desk } from './desk.js';
import { drillAnswer, latestCensus } from './evidence-files.js';
import type { AgentWatch, SponsorBudget } from './watcher.js';
import { normalizeAgentId } from './desk.js';
import type { DeskStore } from './store.js';

export interface ServerDeps {
  desk: Desk;
  store: DeskStore;
  evidence: EvidenceLog;
  rail: TokenRail;
  network: string;
  logger?: boolean;
  /** The watcher's last reading of the desk-ops balance, if a watcher runs. */
  sponsorBudget?: () => SponsorBudget | undefined;
  /** The watcher's view of one agent at its last check, if a watcher runs. */
  agentView?: (agentId: string) => AgentWatch | undefined;
  /** The evidence directory for /kya/drill and /kya/census (default REPO_ROOT/evidence). */
  evidenceDir?: string;
  /** The running build, for /kya/status: git commit and whether code had local changes. */
  build?: { commit: string; dirty: boolean; startedAt: string };
  /** The evidence log's path relative to the repository, for /kya/status. */
  evidenceLog?: string;
  /** The token the rail's steps use, as the log's rail.switch names it. */
  token?: RailToken;
  /** The last failed head anchor since the last one that went through, if anchoring runs. */
  anchorFailure?: () => AnchorFailure | null;
}

const body = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export interface WalletBalance {
  /** In whole units with the token's decimals, for example "500.00". */
  amount: string;
  tokenId: string;
  rail: TokenRail['kind'];
  readAt: string;
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  // Token id and decimals never change, so the rail is asked once.
  let tokenInfo: Promise<TokenInfo> | undefined;
  const token = (): Promise<TokenInfo> =>
    (tokenInfo ??= deps.rail.info().catch((e: unknown) => {
      tokenInfo = undefined;
      throw e;
    }));
  const balanceOf = async (wallet: Address): Promise<WalletBalance | { error: string }> => {
    try {
      const [minor, info] = await Promise.all([deps.rail.balanceOf(wallet), token()]);
      return {
        amount: toDecimalString(minor, info.decimals),
        tokenId: info.tokenId,
        rail: deps.rail.kind,
        readAt: new Date().toISOString(),
      };
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      return { error: `The balance could not be read from the ${deps.rail.kind} rail: ${reason}` };
    }
  };

  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 512 * 1024 });

  app.get('/health', () => ({
    ok: true,
    network: deps.network,
    rail: deps.rail.kind,
    ...(deps.sponsorBudget ? { sponsorBudget: deps.sponsorBudget() ?? null } : {}),
  }));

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

  /** Agent number, card name and the watcher's last view, for desk-web's agent page. */
  const display = (agentId: string) => {
    const watch = deps.agentView?.(agentId);
    const name = watch?.card?.name;
    return {
      number: Number(RegistryReader.tokenIdToNumber(agentId)),
      ...(name ? { name, nameFromVerifiedCard: watch?.card?.hashMatches === true } : {}),
      watch: watch ?? null,
    };
  };

  // Read-only views for desk-web, which reads only the Desk.
  app.get('/kya/agents', async () => {
    const agents = await Promise.all(
      deps.store.agents().map(async (a) => ({
        agentId: a.agentId,
        wallet: a.agentWallet,
        ownerAccount: a.ownerAccount,
        tier: a.tier,
        status: a.status,
        balanceCap: a.limits.balanceCap,
        ...(a.limits.dailyLoad !== undefined ? { dailyLoad: a.limits.dailyLoad } : {}),
        expiresAt: a.limits.expiresAt,
        approvedAt: a.approvedAt,
        lastDecision: a.lastDecision,
        balance: await balanceOf(a.agentWallet),
        ...display(a.agentId),
      })),
    );
    return { ok: true, rail: deps.rail.kind, agents };
  });

  app.get<{ Params: { id: string } }>('/kya/agents/:id', async (request, reply) => {
    const agentId = normalizeAgentId(request.params.id);
    const listed = agentId ? deps.store.agent(agentId) : undefined;
    if (!listed) return reply.code(404).send({ ok: false, error: 'agent not listed by this Desk' });
    const decision = deps.evidence.entries().find((e) => e.seq === listed.lastDecision.seq);
    const balance = await balanceOf(listed.agentWallet);
    return reply.send({ ok: true, agent: listed, balance, decision, ...display(listed.agentId) });
  });

  // The Desk's own evidence log, entries in order (by seq). Nothing else is served: the
  // log's path is never under evidence/local/ (see paths.ts). With ?agentId=, the agent's entries,
  // every rail.switch, and every annotation about an entry already in the result.
  const evidence = (request: { query: { agentId?: string } }) => {
    const entries = [...deps.evidence.entries()].sort((a, b) => a.seq - b.seq);
    const agentId = request.query.agentId ? normalizeAgentId(request.query.agentId) : undefined;
    return {
      chain: deps.evidence.verify(),
      entries: agentId ? entriesForAgent(entries, agentId) : entries,
    };
  };
  app.get<{ Querystring: { agentId?: string } }>('/kya/evidence', evidence);

  // The latest drill record (written step by step while a drill runs), the records of transfers
  // sent by hand after that drill, and the census summary.
  const evidenceDir = deps.evidenceDir ?? path.join(REPO_ROOT, 'evidence');
  app.get('/kya/drill', () => ({ ok: true, ...drillAnswer(evidenceDir) }));
  app.get('/kya/census', () => ({ ok: true, census: latestCensus(evidenceDir) }));
  // Today's self-serve count, so the apply page shows the Desk's own number.
  // Which build runs and which rail the token steps use.
  app.get('/kya/status', () => ({
    ok: true,
    commit: deps.build?.commit ?? 'unknown',
    dirty: deps.build?.dirty ?? false,
    startedAt: deps.build?.startedAt,
    rail: deps.rail.kind,
    network: deps.network,
    evidenceLog: deps.evidenceLog,
    token: deps.token,
  }));
  // The log's head and the last head anchor: "head not anchored yet" until they match.
  app.get('/kya/anchor', () => {
    const head = deps.evidence.entries().at(-1);
    const last = deps.desk.lastHeadAnchor();
    return {
      ok: true,
      head: head ? { seq: head.seq, hash: head.hash } : null,
      lastAnchor: last ?? null,
      // Anchored when nothing but the anchor entry itself came after the anchored head.
      headAnchored: !!head && !!last && last.seq === head.seq,
      anchoring: !!deps.anchorFailure,
      lastFailure: deps.anchorFailure?.() ?? null,
    };
  });
  app.get('/kya/self-serve', () => ({ ok: true, selfServe: deps.desk.selfServeToday() }));
  app.get<{ Querystring: { agentId?: string } }>('/evidence', evidence);

  return app;
}

/**
 * The entries an agent's page shows, in seq order: its own, every rail.switch (each ends or
 * frames its listings), and every annotation whose `about` names an entry already kept, so a
 * correction of a correction comes along. An annotation only refers to earlier entries, so one
 * pass in seq order is enough.
 */
export function entriesForAgent(
  entries: readonly EvidenceEntry[],
  agentId: string,
): EvidenceEntry[] {
  const kept = new Set<number>();
  const out: EvidenceEntry[] = [];
  for (const e of entries) {
    const about = (e.payload as { about?: unknown } | undefined)?.about;
    const refersToKept =
      e.kind === 'annotation' &&
      Array.isArray(about) &&
      about.some((n) => typeof n === 'number' && kept.has(n));
    if (e.agentId === agentId || e.kind === 'rail.switch' || refersToKept) {
      kept.add(e.seq);
      out.push(e);
    }
  }
  return out;
}
