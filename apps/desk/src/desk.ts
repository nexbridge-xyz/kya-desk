/**
 * The Desk's onboarding service: one-time challenges, tier checks, decisions, the allow-list
 * transaction, the first load and the decision record in the evidence log.
 *
 *   apply(agentId, tier)  -> a challenge for the registered agent wallet to sign; for Tier 2 and 3
 *                            also a proof request anchored on chain (hash only) for the owner;
 *                            for Tier 2 the mandate fields and bounds.
 *   complete(...)         -> every check for the tier, a decision, and on approval: allow list,
 *                            first load (never above the limits), audit anchor; one decision
 *                            record in the evidence log either way.
 *
 * Dependencies are injected, so tests run it on FakeRail with fake chain reads.
 */
import type { VerificationRequestV1 } from '@concordium/web-sdk';
import {
  RegistryReader,
  agentTier1Checks,
  approvedLimits,
  challengeMessage,
  dailyCapCheck,
  dayOf,
  decideTier,
  dedicatedWalletCheck,
  encodeHeadAnchor,
  identityPolicy,
  notDeniedCheck,
  parseAmount,
  planLoad,
  proofBinding,
  randomNonce,
  registeredWallet,
  registryChecks,
  toDecimalString,
  walletChallengeCheck,
  walletRegisteredCheck,
} from '@kya-desk/kya-core';
import type {
  Address,
  AgentId,
  AmountString,
  BadgeCheck,
  CheckResult,
  DecisionRecord,
  EvidenceLog,
  FreezeRecord,
  FreezeTrigger,
  ExplorerLinks,
  IsoTime,
  KyaConfig,
  Mandate,
  MandateExpectation,
  MandateVerification,
  ProofExpectation,
  ProofRequestInput,
  ProofVerification,
  RegistryAgent,
  Sha256Hex,
  SignatureCheck,
  Tier,
  TokenRail,
  TxRef,
} from '@kya-desk/kya-core';
import { lastRailSwitch } from './restore.js';
import type { Application, DeskStore, ListedAgent } from './store.js';

export interface ProofService {
  /** Builds the request and anchors it with desk-ops (hash only). */
  request(input: ProofRequestInput): Promise<{ request: VerificationRequestV1.JSON; tx: TxRef }>;
  verify(
    request: VerificationRequestV1.JSON,
    presentation: unknown,
    expect: ProofExpectation,
  ): Promise<ProofVerification>;
  /** Keeps the full audit record privately and anchors its hash with desk-ops. */
  audit(
    id: string,
    request: VerificationRequestV1.JSON,
    presentation: unknown,
  ): Promise<{ tx: TxRef; recordHash: Sha256Hex }>;
}

export interface DeskDeps {
  config: KyaConfig;
  links: ExplorerLinks;
  registry: { agentOf(agentId: AgentId): Promise<RegistryAgent | undefined> };
  badges: {
    check(
      badge: string,
      agentId: AgentId,
      opts?: { fresh?: boolean; timeoutMs?: number },
    ): Promise<BadgeCheck>;
    checkUrl(badge: string): string;
  };
  badgeOf: (agentId: AgentId) => string;
  rail: TokenRail;
  verifyMessage: (address: Address, message: string, signature: unknown) => Promise<SignatureCheck>;
  verifyMandate: (signed: unknown, expect: MandateExpectation) => Promise<MandateVerification>;
  proofs: ProofService;
  evidence: EvidenceLog;
  store: DeskStore;
  now?: () => Date;
  /** For tests: the pause before the badge is asked again. */
  sleep?: (ms: number) => Promise<void>;
  /** How long a challenge stays open. Default 30 minutes (the owner may need to open a wallet). */
  challengeTtlMs?: number;
  /** The deny list's name in wallet.notDenied. Default "the KYAJPY deny list". */
  denyListName?: string;
  /** Sends a RegisterData anchor paid by desk-ops; without it the Desk cannot anchor its head. */
  anchorData?: (data: Uint8Array) => Promise<TxRef>;
}

/** The payload of an `anchor` entry: the head it anchors (the entry before it) and the tx. */
export interface HeadAnchorPayload {
  head: { seq: number; hash: string };
  /** What the anchor holds: "KYAH", version 1, the seq (u64 BE) and the hash; 45 bytes. */
  format: 'KYAH/1';
  reason: string;
  tx: TxRef;
}

export type Refusal = {
  ok: false;
  status: 400 | 404 | 409;
  error: string;
  checks?: CheckResult[];
};

export type ApplyResult =
  | {
      ok: true;
      applicationId: string;
      agentId: AgentId;
      tier: Tier;
      agentWallet: Address;
      ownerAccount: Address;
      challenge: { message: string; expiresAt: IsoTime };
      proofRequest?: VerificationRequestV1.JSON;
      proofRequestTx?: TxRef;
      mandate?: {
        fields: Pick<Mandate, 'version' | 'agentId' | 'agentWallet' | 'ownerAccount' | 'token'>;
        bounds: { balanceCap: AmountString; dailyLoad: AmountString; latestExpiry: IsoTime };
      };
    }
  | Refusal;

export type CompleteResult =
  | {
      ok: true;
      outcome: DecisionRecord['outcome'];
      failed: CheckResult[];
      record: DecisionRecord;
      evidence: { seq: number; hash: Sha256Hex };
    }
  | Refusal;

export interface CompleteInput {
  applicationId: string;
  walletSignature: unknown;
  ownerProof?: unknown;
  mandate?: unknown;
}

const AGENT_HEX = /^[0-9a-f]{16}$/;
const AGENT_NUMBER = /^#?\d{1,19}$/;

/** Accepts the registry token id (16 hex) or its number ("1679" or "#1679"). */
export function normalizeAgentId(value: unknown): AgentId | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return RegistryReader.tokenIdFromNumber(value);
  }
  if (typeof value !== 'string') return undefined;
  if (AGENT_HEX.test(value)) return value;
  if (AGENT_NUMBER.test(value)) {
    const n = BigInt(value.replace('#', ''));
    return n < 2n ** 64n ? RegistryReader.tokenIdFromNumber(n) : undefined;
  }
  return undefined;
}

const proofKind = (tier: Tier) => (tier === 3 ? 'business' : 'owner');

export class Desk {
  private readonly now: () => Date;
  private readonly ttl: number;
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly d: DeskDeps) {
    this.now = d.now ?? (() => new Date());
    this.ttl = d.challengeTtlMs ?? 30 * 60_000;
  }

  /**
   * New agents admitted by self-serve on a day (config.dayTimeZone), from the evidence log, which
   * outlives restarts. A Tier 1 approval counts when the agent and its wallet had no current
   * listing at that moment, so re-applications (already_listed, and the two approvals recorded
   * before that outcome existed, evidence #13 and #16) do not count. Tier 2 and 3 approvals are
   * not self-serve and do not count. Only entries after the last rail.switch count.
   */
  private selfServeApprovedOn(day: string): number {
    const listedUntil = new Map<string, number>();
    const counted = new Set<string>();
    const entries = this.d.evidence.entries();
    // A rail switch ends every earlier listing: count from the last one.
    for (const e of entries.slice(lastRailSwitch(entries) + 1)) {
      if (e.kind !== 'decision') continue;
      const r = (e.payload as { record?: Partial<DecisionRecord> } | undefined)?.record;
      if (!r?.agentId || !r.agentWallet || r.outcome !== 'approved' || !r.limits) continue;
      const at = Date.parse(r.decidedAt ?? e.at);
      const listed = [r.agentId, r.agentWallet].some((k) => (listedUntil.get(k) ?? 0) > at);
      if (r.tier === 1 && !listed && this.dayOf(e.at) === day) counted.add(r.agentId);
      const until = Date.parse(r.limits.expiresAt);
      listedUntil.set(r.agentId, until);
      listedUntil.set(r.agentWallet, until);
    }
    return counted.size;
  }

  /** Today's self-serve count against the cap, for GET /kya/self-serve. */
  selfServeToday(): { day: string; timeZone: string; approved: number; max: number } {
    const day = this.dayOf(this.now());
    return {
      day,
      timeZone: this.d.config.dayTimeZone,
      approved: this.selfServeApprovedOn(day),
      max: this.d.config.selfServe.maxNewAgentsPerDay,
    };
  }

  /**
   * Anchors the log's head on chain (desk-ops pays a RegisterData of 45 bytes) and records an
   * `anchor` entry naming the head it anchored by seq and hash. Entries written while the
   * transaction is on its way land between that head and the anchor entry; the entry still names
   * exactly what was anchored. One head anchor runs at a time.
   */
  async anchorHead(reason: string): Promise<{ seq: number; payload: HeadAnchorPayload }> {
    if (!this.d.anchorData) throw new Error('this Desk has no anchor account');
    return this.exclusive(['evidence-head'], async () => {
      const check = this.d.evidence.verify();
      if (!check.ok) throw new Error(`the evidence log does not verify: ${JSON.stringify(check)}`);
      const head = this.d.evidence.entries().at(-1);
      if (!head) throw new Error('the evidence log is empty');
      const tx = await this.d.anchorData!(encodeHeadAnchor(head.seq, head.hash));
      if (tx.outcome !== 'success') {
        throw new Error(`the head anchor ${tx.hash} was rejected: ${tx.rejectReason ?? ''}`);
      }
      // Entries appended while the anchor was on its way come after it; it still names its head.
      const payload: HeadAnchorPayload = {
        head: { seq: head.seq, hash: head.hash },
        format: 'KYAH/1',
        reason,
        tx,
      };
      const entry = this.d.evidence.append('anchor', payload, { at: this.now() });
      return { seq: entry.seq, payload };
    });
  }

  /** The last head anchor in the log, if any. */
  lastHeadAnchor(): { seq: number; at: string; payload: HeadAnchorPayload } | undefined {
    const e = [...this.d.evidence.entries()]
      .reverse()
      .find((x) => x.kind === 'anchor' && (x.payload as HeadAnchorPayload).format === 'KYAH/1');
    return e ? { seq: e.seq, at: e.at, payload: e.payload as HeadAnchorPayload } : undefined;
  }

  /**
   * Stops a listing because of a trigger, and records it. An expired mandate offboards the
   * wallet (off the allow list: it may apply again); every other trigger freezes it (onto the
   * deny list: only the issuer can restore it). Returns undefined when the agent is not listed
   * or already stopped. A rejected transaction is recorded and thrown, and the listing stays
   * active, so the next round tries again.
   */
  async stop(
    agentId: AgentId,
    trigger: FreezeTrigger,
    triggeredAt: Date,
  ): Promise<FreezeRecord | undefined> {
    const listed = this.d.store.agent(agentId);
    if (!listed) return undefined;
    return this.exclusive([agentId, listed.agentWallet], async () => {
      const a = this.d.store.agent(agentId);
      if (!a || a.status !== 'active') return undefined;
      const wallet = a.agentWallet;
      const action = trigger.kind === 'mandate.expired' ? 'offboard' : 'freeze';
      const tx =
        action === 'freeze'
          ? (await this.d.rail.isDenied(wallet))
            ? undefined
            : await this.d.rail.deny(wallet)
          : (await this.d.rail.isAllowed(wallet))
            ? await this.d.rail.disallow(wallet)
            : undefined;
      const done = tx?.finalizedAt ? new Date(tx.finalizedAt) : this.now();
      const record: FreezeRecord = {
        agentId,
        agentWallet: wallet,
        action,
        trigger,
        triggeredAt: triggeredAt.toISOString(),
        ...(tx ? { tx } : {}),
        latencyMs: Math.max(0, done.getTime() - triggeredAt.getTime()),
      };
      this.d.evidence.append(action, record, { agentId, at: this.now() });
      if (tx && tx.outcome !== 'success') {
        throw new Error(`${action} of ${wallet} was rejected: ${tx.rejectReason ?? 'rejected'}`);
      }
      this.d.store.putAgent({
        ...a,
        status: action === 'freeze' ? 'frozen' : 'offboarded',
        stopped: { trigger: trigger.kind, at: record.triggeredAt },
      });
      return record;
    });
  }

  /** The watcher found a listed agent revoked or gone from the registry: freeze its wallet. */
  async registryInactive(
    agentId: AgentId,
    agent: RegistryAgent | undefined,
  ): Promise<FreezeRecord | undefined> {
    const revokedAt = agent?.revokedAt ? new Date(agent.revokedAt) : undefined;
    const trigger: FreezeTrigger = {
      kind: 'registry.revoked',
      ...(agent?.revokedAt ? { revokedAt: agent.revokedAt } : {}),
      reason: agent ? (agent.revocationReason ?? 'revoked') : 'agent not found in the registry',
    };
    const at = revokedAt && !Number.isNaN(revokedAt.getTime()) ? revokedAt : this.now();
    return this.stop(agentId, trigger, at);
  }

  /** Offboards every active listing whose approval has expired. */
  async expireDue(): Promise<FreezeRecord[]> {
    const now = this.now();
    const done: FreezeRecord[] = [];
    for (const a of this.d.store.agents()) {
      if (a.status !== 'active' || Date.parse(a.limits.expiresAt) > now.getTime()) continue;
      const r = await this.stop(
        a.agentId,
        { kind: 'mandate.expired', expiresAt: a.limits.expiresAt },
        new Date(a.limits.expiresAt),
      );
      if (r) done.push(r);
    }
    return done;
  }

  /**
   * Runs `f` after any earlier run holding one of these keys has finished, so two applications
   * for one agent or one wallet are decided one after the other, never at once.
   */
  private async exclusive<T>(keys: string[], f: () => Promise<T>): Promise<T> {
    const earlier = keys.flatMap((k) => {
      const p = this.inFlight.get(k);
      return p ? [p] : [];
    });
    const run = Promise.allSettled(earlier).then(f);
    for (const k of keys) this.inFlight.set(k, run);
    try {
      return await run;
    } finally {
      for (const k of keys) if (this.inFlight.get(k) === run) this.inFlight.delete(k);
    }
  }

  /** The day a time falls on, in the issuer's time zone; daily limits count per such day. */
  private dayOf(at: Date | string): string {
    return dayOf(at, this.d.config.dayTimeZone);
  }

  /**
   * A listing for this agent or wallet that the Desk froze or offboarded because of a trigger
   * (revocation, badge failure, owner panic, incident). Only the issuer can bring it back; the
   * Desk never does, through any application. A listing stopped only because it expired is not
   * one: it may apply again.
   */
  private stoppedListing(agentId: AgentId, wallet: Address): ListedAgent | undefined {
    return this.d.store
      .agents()
      .find(
        (a) =>
          a.status !== 'active' &&
          a.stopped?.trigger !== 'mandate.expired' &&
          (a.agentId === agentId || a.agentWallet === wallet),
      );
  }

  private stoppedRefusal(stopped: ListedAgent): Refusal {
    const why = stopped.stopped ? ` (${stopped.stopped.trigger})` : '';
    return {
      ok: false,
      status: 409,
      error: `agent #${this.agentNumber(stopped.agentId)} and its wallet ${stopped.agentWallet} were ${stopped.status} by the Desk${why}; only the issuer can restore them. Contact the issuer.`,
    };
  }

  /** A current listing for this agent or wallet: active and not expired. Self-serve leaves it. */
  private currentListing(agentId: AgentId, wallet: Address, now: Date): ListedAgent | undefined {
    const current = (a: ListedAgent | undefined) =>
      a?.status === 'active' && Date.parse(a.limits.expiresAt) > now.getTime();
    const byAgent = this.d.store.agent(agentId);
    if (current(byAgent)) return byAgent;
    return this.d.store.agents().find((a) => a.agentWallet === wallet && current(a));
  }

  private agentNumber(agentId: AgentId): string {
    return RegistryReader.tokenIdToNumber(agentId).toString();
  }

  async apply(input: { agentId: unknown; tier?: unknown; wallet?: unknown }): Promise<ApplyResult> {
    const agentId = normalizeAgentId(input.agentId);
    if (!agentId)
      return { ok: false, status: 400, error: 'agentId must be a registry token id or number' };
    const tier = (input.tier ?? 1) as Tier;
    if (![1, 2, 3].includes(tier))
      return { ok: false, status: 400, error: 'tier must be 1, 2 or 3' };
    if (input.wallet !== undefined && typeof input.wallet !== 'string') {
      return { ok: false, status: 400, error: 'wallet must be an account address' };
    }

    const agent = await this.d.registry.agentOf(agentId);
    const registry = registryChecks(agentId, agent);
    if (!agent)
      return { ok: false, status: 404, error: 'agent not found in the registry', checks: registry };
    if (agent.status !== 'active') {
      return {
        ok: false,
        status: 409,
        error: 'agent is not active in the registry',
        checks: registry,
      };
    }
    const walletCheck = walletRegisteredCheck(agent, input.wallet);
    if (!walletCheck.passed) {
      return { ok: false, status: 409, error: walletCheck.detail, checks: [walletCheck] };
    }

    const now = this.now();
    const agentWallet = registeredWallet(agent);
    if (!agentWallet) {
      return { ok: false, status: 409, error: walletCheck.detail, checks: [walletCheck] };
    }
    const stopped = this.stoppedListing(agentId, agentWallet);
    if (stopped) return this.stoppedRefusal(stopped);
    const applicationId = `app-${randomNonce(8)}`;
    const challenge = {
      agentId,
      agentWallet,
      deskNonce: randomNonce(),
      expiresAt: new Date(now.getTime() + this.ttl).toISOString(),
    };

    let proofRequest: VerificationRequestV1.JSON | undefined;
    let proofRequestTx: TxRef | undefined;
    if (tier >= 2) {
      const anchored = await this.d.proofs.request({
        kind: proofKind(tier),
        binding: proofBinding(agentId, agentWallet, challenge.deskNonce),
        applicationId,
        purpose: `${tier === 3 ? 'Business' : 'Owner'} check for agent #${this.agentNumber(agentId)} (wallet ${agentWallet})`,
        now,
      });
      proofRequest = anchored.request;
      proofRequestTx = anchored.tx;
    }

    this.d.store.addApplication({
      id: applicationId,
      agentId,
      tier,
      agentWallet,
      ownerAccount: agent.ownerAccount,
      challenge,
      createdAt: now.toISOString(),
      state: 'open',
      ...(proofRequest ? { proofRequest } : {}),
      ...(proofRequestTx ? { proofRequestTx } : {}),
    });

    const t2 = this.d.config.tiers.tier2;
    const decimals = this.d.config.token.decimals;
    return {
      ok: true,
      applicationId,
      agentId,
      tier,
      agentWallet,
      ownerAccount: agent.ownerAccount,
      challenge: { message: challengeMessage(challenge), expiresAt: challenge.expiresAt },
      ...(proofRequest ? { proofRequest, proofRequestTx } : {}),
      ...(tier === 2
        ? {
            mandate: {
              fields: {
                version: 1 as const,
                agentId,
                agentWallet,
                ownerAccount: agent.ownerAccount,
                token: 'KYAJPY' as const,
              },
              bounds: {
                balanceCap: toDecimalString(t2.balanceCap, decimals),
                dailyLoad: toDecimalString(t2.dailyLoad, decimals),
                latestExpiry: new Date(now.getTime() + t2.maxValidityMs).toISOString(),
              },
            },
          }
        : {}),
    };
  }

  async complete(input: CompleteInput): Promise<CompleteResult> {
    const app =
      typeof input.applicationId === 'string'
        ? this.d.store.application(input.applicationId)
        : undefined;
    const unsigned = { ok: true } as const;
    if (!app) {
      return {
        ok: false,
        status: 404,
        error: 'unknown application',
        checks: [walletChallengeCheck('unknown', unsigned, '')],
      };
    }
    // Consume the challenge before anything else: it is accepted at most once, even on failure.
    const before = this.d.store.consumeApplication(app.id);
    const now = this.now();
    const state =
      before === 'used'
        ? 'used'
        : now.getTime() >= Date.parse(app.challenge.expiresAt)
          ? 'expired'
          : 'open';
    if (state !== 'open') {
      const check = walletChallengeCheck(state, unsigned, app.agentWallet);
      return { ok: false, status: 409, error: check.detail, checks: [check] };
    }
    return this.exclusive([app.agentId, app.agentWallet], () => this.decide(app, input, now));
  }

  /** The checks, the decision and its effects: one at a time per agent and per wallet. */
  private async decide(app: Application, input: CompleteInput, now: Date): Promise<CompleteResult> {
    const { config } = this.d;
    const agentId = app.agentId;
    const checks: CheckResult[] = [];

    // Tier 1: registry, wallet and badge (the same function the census runs), then the
    // challenge signature, the deny list and the self-serve cap.
    const agent = await this.d.registry.agentOf(agentId);
    const tier1 = await agentTier1Checks(
      agentId,
      agent,
      {
        checkBadge: (id, o) => this.d.badges.check(this.d.badgeOf(id), id, { fresh: true, ...o }),
        badgeUrl: (id) => this.d.badges.checkUrl(this.d.badgeOf(id)),
        ...(this.d.sleep ? { sleep: this.d.sleep } : {}),
      },
      { claimedWallet: app.agentWallet },
    );
    checks.push(...tier1.checks);
    const wallet = tier1.wallet ?? app.agentWallet;
    // The listing may have been frozen or offboarded since the application was opened.
    const stopped = this.stoppedListing(agentId, wallet);
    if (stopped) return this.stoppedRefusal(stopped);
    const signature = await this.d.verifyMessage(
      wallet,
      challengeMessage(app.challenge),
      input.walletSignature,
    );
    checks.push(walletChallengeCheck('open', signature, wallet));
    checks.push(notDeniedCheck(wallet, await this.d.rail.isDenied(wallet), this.d.denyListName));
    const today = this.dayOf(now);
    checks.push(
      dailyCapCheck(
        this.selfServeApprovedOn(today),
        config.selfServe.maxNewAgentsPerDay,
        config.dayTimeZone,
      ),
    );

    // Tier 2 and 3: the owner's or business's proof, bound to this agent, wallet and challenge.
    const ownerAccount = agent?.ownerAccount ?? app.ownerAccount;
    checks.push(dedicatedWalletCheck(wallet, ownerAccount, app.tier === 2));
    const binding = proofBinding(agentId, wallet, app.challenge.deskNonce);
    let proof: ProofVerification | undefined;
    if (app.tier >= 2) {
      if (!app.proofRequest || input.ownerProof === undefined) {
        checks.push({ id: 'owner.proof', passed: false, detail: 'No owner proof was sent.' });
      } else {
        proof = await this.d.proofs.verify(app.proofRequest, input.ownerProof, {
          kind: proofKind(app.tier),
          ownerAccount,
          binding,
          policy: identityPolicy(config),
          now,
        });
        checks.push(...proof.checks);
      }
    }

    // Tier 2: the owner's signed mandate.
    let mandate: MandateVerification | undefined;
    if (app.tier === 2) {
      const t2 = config.tiers.tier2;
      mandate = await this.d.verifyMandate(input.mandate, {
        agentId,
        agentWallet: wallet,
        ownerAccount,
        limits: {
          balanceCap: t2.balanceCap,
          dailyLoad: t2.dailyLoad,
          maxValidityMs: t2.maxValidityMs,
        },
        decimals: config.token.decimals,
        now,
        nonceUsed: (nonce) => this.d.store.mandateNonceUsed(nonce),
        hashUsed: (hash) => this.d.store.mandateHashUsed(hash),
      });
      checks.push(...mandate.checks);
    }

    const decision = decideTier(app.tier, checks);
    // Self-serve never changes a listing, at any tier: an agent or wallet the Desk already lists
    // gets an already_listed decision, with no load and the same tier, cap and expiry.
    // All checks run; a listed agent or wallet that passes them gets already_listed. Checked
    // inside the per-agent lock, so two applications that run at once list the agent once.
    const listedBefore = app.tier === 1 ? this.currentListing(agentId, wallet, now) : undefined;
    const outcome: DecisionRecord['outcome'] =
      decision.outcome === 'approved' && listedBefore ? 'already_listed' : decision.outcome;
    // The checks ran against `now`; the decision is dated when it was made, and each evidence
    // entry when it is written, after the transactions it records.
    const decidedAt = this.now();
    let firstLoadSkipped: string | undefined;
    const txs: TxRef[] = app.proofRequestTx ? [app.proofRequestTx] : [];
    const decimals = config.token.decimals;
    let limits: DecisionRecord['limits'];
    let auditRecordHash: Sha256Hex | undefined;
    let load: { amount: bigint; tx: TxRef; at: Date } | undefined;

    if (outcome === 'approved') {
      const approved = approvedLimits(app.tier, config, decidedAt, mandate?.terms);
      limits = {
        balanceCap: toDecimalString(approved.balanceCap, decimals),
        ...(approved.dailyLoad !== undefined
          ? { dailyLoad: toDecimalString(approved.dailyLoad, decimals) }
          : {}),
        expiresAt: approved.expiresAt.toISOString(),
      };
      if (app.tier >= 2 && app.proofRequest) {
        const audit = await this.d.proofs.audit(
          `${agentId}-${app.id}`,
          app.proofRequest,
          input.ownerProof,
        );
        txs.push(audit.tx);
        auditRecordHash = audit.recordHash;
      }
      if (!(await this.d.rail.isAllowed(wallet))) txs.push(await this.d.rail.allow(wallet));
      // A rerun for a wallet that is already listed and loaded does not load again.
      const before = this.d.store.agent(agentId);
      const alreadyLoaded = before?.agentWallet === wallet && before.loads.length > 0;
      if (alreadyLoaded) firstLoadSkipped = 'already listed and loaded; no second first load';
      if (approved.firstLoad > 0n && !alreadyLoaded) {
        const listed = this.d.store.agent(agentId);
        const loadedToday = (listed?.loads ?? [])
          .filter((l) => this.dayOf(l.at) === today)
          .reduce((sum, l) => sum + parseAmount(l.amount, decimals), 0n);
        const headroom = approved.balanceCap - (await this.d.rail.balanceOf(wallet));
        const dailyRoom =
          approved.dailyLoad === undefined ? headroom : approved.dailyLoad - loadedToday;
        let amount = approved.firstLoad;
        if (headroom < amount) amount = headroom;
        if (dailyRoom < amount) amount = dailyRoom;
        if (amount > 0n) {
          const tx = await this.d.rail.transfer({
            to: wallet,
            amount,
            memo: `kya ${app.id} first load`,
          });
          txs.push(tx);
          if (tx.outcome === 'success') load = { amount, tx, at: this.now() };
        }
      }
      if (mandate?.mandate && mandate.hash) {
        this.d.store.useMandateNonce(mandate.mandate.nonce);
        this.d.store.useMandateHash(mandate.hash);
        this.d.store.putMandate(mandate.hash, input.mandate);
      }
    }

    const record: DecisionRecord = {
      agentId,
      agentWallet: wallet,
      ownerAccount,
      tier: app.tier,
      outcome,
      ...(outcome === 'already_listed' && listedBefore
        ? {
            alreadyListed: {
              agentId: listedBefore.agentId,
              tier: listedBefore.tier,
              decision: listedBefore.lastDecision,
            },
          }
        : {}),
      checks: decision.checks,
      ...(limits ? { limits } : {}),
      ...(mandate?.hash ? { mandateHash: mandate.hash } : {}),
      ...(app.tier >= 2 ? { proofBinding: binding } : {}),
      txs,
      decidedAt: decidedAt.toISOString(),
    };
    const entry = this.d.evidence.append(
      'decision',
      {
        applicationId: app.id,
        record,
        ...(auditRecordHash ? { auditRecordHash } : {}),
        ...(firstLoadSkipped ? { firstLoad: firstLoadSkipped } : {}),
        // Kept so that a restarted Desk still refuses a used mandate nonce.
        ...(outcome === 'approved' && mandate?.mandate
          ? { mandateNonce: mandate.mandate.nonce }
          : {}),
        ...(proof?.revealed.legalName ? { business: { legalName: proof.revealed.legalName } } : {}),
      },
      { agentId, at: this.now() },
    );
    if (load) {
      this.d.evidence.append(
        'load',
        {
          applicationId: app.id,
          wallet,
          amount: toDecimalString(load.amount, decimals),
          reason: 'first load after approval',
          tx: load.tx,
          at: load.at.toISOString(),
          decision: entry.hash,
        },
        { agentId, at: this.now() },
      );
    }

    if (outcome === 'approved' && limits) {
      const previous = this.d.store.agent(agentId);
      const listed: ListedAgent = {
        agentId,
        agentWallet: wallet,
        ownerAccount,
        tier: app.tier,
        status: 'active',
        approvedAt: decidedAt.toISOString(),
        limits,
        ...(mandate?.hash ? { mandateHash: mandate.hash } : {}),
        loads: [
          ...(previous?.loads ?? []),
          ...(load
            ? [
                {
                  at: load.at.toISOString(),
                  amount: toDecimalString(load.amount, decimals),
                  tx: load.tx.hash,
                },
              ]
            : []),
        ],
        lastDecision: { seq: entry.seq, hash: entry.hash },
      };
      this.d.store.putAgent(listed);
    }

    return {
      ok: true,
      outcome,
      failed: decision.failed,
      record,
      evidence: { seq: entry.seq, hash: entry.hash },
    };
  }

  /**
   * An issuer top-up of a listed wallet. It is never above the signed limits: the balance cap and,
   * for Tier 2, the mandate's daily load, counted from the loads on record (which survive a
   * restart, since they are rebuilt from the evidence log). No HTTP route yet: issuer actions
   * need authentication first.
   */
  async load(
    agentId: string,
    amount: bigint,
    reason: string,
  ): Promise<
    { ok: true; tx: TxRef; evidence: { seq: number; hash: string } } | { ok: false; reason: string }
  > {
    const listed = this.d.store.agent(agentId);
    if (!listed || listed.status !== 'active')
      return { ok: false, reason: 'the agent is not listed and active' };
    const decimals = this.d.config.token.decimals;
    const now = this.now();
    if (new Date(listed.limits.expiresAt) <= now)
      return { ok: false, reason: 'the listing has expired' };
    const today = this.dayOf(now);
    const plan = planLoad({
      requested: amount,
      balance: await this.d.rail.balanceOf(listed.agentWallet),
      balanceCap: parseAmount(listed.limits.balanceCap, decimals),
      loadedToday: listed.loads
        .filter((l) => this.dayOf(l.at) === today)
        .reduce((sum, l) => sum + parseAmount(l.amount, decimals), 0n),
      ...(listed.limits.dailyLoad !== undefined
        ? { dailyLoad: parseAmount(listed.limits.dailyLoad, decimals) }
        : {}),
      decimals,
    });
    if (!plan.ok) return { ok: false, reason: plan.reason };
    const tx = await this.d.rail.transfer({
      to: listed.agentWallet,
      amount: plan.amount,
      memo: `kya load ${agentId}`,
    });
    if (tx.outcome !== 'success')
      return { ok: false, reason: `the transfer failed: ${tx.rejectReason ?? 'rejected'}` };
    const at = this.now();
    const entry = this.d.evidence.append(
      'load',
      {
        wallet: listed.agentWallet,
        amount: toDecimalString(plan.amount, decimals),
        reason,
        tx,
        at: at.toISOString(),
        decision: listed.lastDecision.hash,
      },
      { agentId, at },
    );
    this.d.store.putAgent({
      ...listed,
      loads: [
        ...listed.loads,
        { at: at.toISOString(), amount: toDecimalString(plan.amount, decimals), tx: tx.hash },
      ],
    });
    return { ok: true, tx, evidence: { seq: entry.seq, hash: entry.hash } };
  }
}
