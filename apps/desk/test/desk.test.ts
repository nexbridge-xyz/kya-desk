import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EvidenceLog,
  REPO_ROOT,
  FakeRail,
  TESTNET_ACCOUNTS,
  TESTNET_DEFAULTS,
  decodeHeadAnchor,
  sha256Hex,
  yen,
} from '@kya-desk/kya-core';
import type {
  CheckResult,
  DecisionRecord,
  MandateExpectation,
  MandateVerification,
  ProofExpectation,
  ProofVerification,
  RailSwitchPayload,
  RailToken,
  RegistryAgent,
  TokenRail,
  TxRef,
} from '@kya-desk/kya-core';
import { Desk } from '../src/desk.js';
import type { ProofService } from '../src/desk.js';
import { evidenceLogPath } from '../src/paths.js';
import { buildServer, entriesForAgent } from '../src/server.js';
import { logMismatch, railOfLog, restoreFromEvidence } from '../src/restore.js';
import { DeskStore } from '../src/store.js';

const ISSUER = TESTNET_DEFAULTS.token.governanceAccount;
const OWNER = TESTNET_ACCOUNTS['owner-a'];
const WALLET = TESTNET_ACCOUNTS['agent-a'];
const SELLER = TESTNET_ACCOUNTS.seller;
const OTHER = TESTNET_ACCOUNTS['desk-ops'];
const AGENT_A = '8f06000000000000';
const SELLER_AGENT = '9006000000000000';
const NOW = new Date('2026-12-03T09:00:00.000Z');

/** Stand-in for an account message signature: only the named wallet can produce it. */
const fakeSign = (wallet: string, message: string) => ({ fake: `${wallet}:${sha256Hex(message)}` });

interface Setup {
  registry?: Record<string, RegistryAgent>;
  /** The badge service's answer (default valid). */
  badgeValid?: boolean;
  /** The anchor sender (default none). */
  anchorData?: (data: Uint8Array) => Promise<TxRef>;
  proofOk?: (expect: ProofExpectation, presentation: unknown) => boolean;
  mandateChecks?: (expect: MandateExpectation, signed: unknown) => CheckResult[];
  now?: () => Date;
  /** A restarted Desk: reuse this log and rebuild store and rail from it. */
  restartFrom?: EvidenceLog;
  /** Overrides config.dayTimeZone (default Asia/Tokyo). */
  dayTimeZone?: string;
  /**
   * Stands in for a chain rail: this FakeRail keeps its state across restarts, and the Desk sees
   * it as kind 'plt', so a restart does not replay the log onto it.
   */
  chain?: FakeRail;
  /** The Desk's state file (default: memory only). */
  storeFile?: string;
}

/** A chain rail for tests: the given FakeRail's state, reported as kind 'plt'. */
function asChainRail(fake: FakeRail): TokenRail {
  return {
    kind: 'plt',
    info: () => fake.info(),
    balanceOf: (a) => fake.balanceOf(a),
    isAllowed: (a) => fake.isAllowed(a),
    isDenied: (a) => fake.isDenied(a),
    allow: (a) => fake.allow(a),
    disallow: (a) => fake.disallow(a),
    deny: (a) => fake.deny(a),
    undeny: (a) => fake.undeny(a),
    mint: (n) => fake.mint(n),
    burn: (n) => fake.burn(n),
    transfer: (r) => fake.transfer(r),
  };
}

/** A FakeRail with the issuer's treasury, as setup() makes it. */
async function treasury(): Promise<FakeRail> {
  const rail = new FakeRail({ governanceAccount: ISSUER, now: () => NOW });
  await rail.mint(yen(1_000_000));
  await rail.allow(ISSUER);
  return rail;
}

async function setup(s: Setup = {}) {
  const registry: Record<string, RegistryAgent> = s.registry ?? {
    [AGENT_A]: {
      agentId: AGENT_A,
      ownerAccount: OWNER,
      agentWallet: WALLET,
      registeredAt: NOW.toISOString(),
      status: 'active',
    },
    [SELLER_AGENT]: {
      agentId: SELLER_AGENT,
      ownerAccount: SELLER,
      agentWallet: SELLER,
      registeredAt: NOW.toISOString(),
      status: 'active',
    },
  };
  const rail = s.chain ?? (await treasury());
  const deskRail: TokenRail = s.chain ? asChainRail(s.chain) : rail;
  const evidence =
    s.restartFrom ??
    new EvidenceLog(path.join(mkdtempSync(path.join(tmpdir(), 'kya-desk-')), 'log.jsonl'));
  const store = new DeskStore(s.storeFile);
  if (s.restartFrom) await restoreFromEvidence(evidence.entries(), store, deskRail, 2);
  const anchor = (n: string) => ({
    hash: sha256Hex(n),
    outcome: 'success' as const,
    explorerUrl: `fake://anchor/${n}`,
  });
  const proofs: ProofService = {
    request: (input) =>
      Promise.resolve({
        request: { binding: input.binding, kind: input.kind } as never,
        tx: anchor('request'),
      }),
    verify: (request, presentation, expect): Promise<ProofVerification> => {
      const sameBinding = (request as unknown as { binding: string }).binding === expect.binding;
      const ok = sameBinding && (s.proofOk ? s.proofOk(expect, presentation) : true);
      const ids =
        expect.kind === 'owner'
          ? (['owner.proof', 'owner.binding', 'owner.age', 'owner.residence'] as const)
          : (['owner.proof', 'owner.binding', 'business.identity', 'business.legalName'] as const);
      const revealed: Record<string, string> =
        expect.kind === 'business' ? { legalName: 'Example FX Data K.K.' } : {};
      const result: ProofVerification = {
        passed: ok,
        checks: ids.map((id) => ({ id, passed: id === 'owner.binding' ? ok : true, detail: id })),
        revealed,
        requestAnchor: { hash: 'r', explorerUrl: 'fake://r' },
      };
      return Promise.resolve(result);
    },
    audit: (id) => Promise.resolve({ tx: anchor(`audit-${id}`), recordHash: sha256Hex(id) }),
  };
  const desk = new Desk({
    config: s.dayTimeZone ? { ...TESTNET_DEFAULTS, dayTimeZone: s.dayTimeZone } : TESTNET_DEFAULTS,
    links: { tx: (h) => `fake://tx/${h}`, account: (a) => `fake://account/${a}` },
    registry: { agentOf: (id) => Promise.resolve(registry[id]) },
    badges: {
      check: (badge, agentId) =>
        Promise.resolve({
          agentId,
          badgeValid: s.badgeValid ?? true,
          checkedAt: NOW.toISOString(),
          details: {},
          source: badge,
        }),
      checkUrl: (badge) => `https://badge.example/${badge}`,
    },
    badgeOf: (id) => `badge-${id}`,
    rail: deskRail,
    verifyMessage: (address, message, signature) =>
      Promise.resolve(
        JSON.stringify(signature) === JSON.stringify(fakeSign(address, message))
          ? { ok: true as const }
          : { ok: false as const, reason: 'signature does not verify' },
      ),
    verifyMandate: (signed, expect): Promise<MandateVerification> => {
      const checks: CheckResult[] = s.mandateChecks
        ? s.mandateChecks(expect, signed)
        : (
            [
              'mandate.signature',
              'mandate.matches',
              'mandate.limits',
              'mandate.notExpired',
            ] as const
          ).map((id) => ({ id, passed: true, detail: id }));
      return Promise.resolve({
        passed: checks.every((c) => c.passed),
        checks,
        hash: 'ab'.repeat(32),
        mandate: { nonce: 'cd'.repeat(32) } as never,
        terms: {
          balanceCap: yen(30_000),
          dailyLoad: yen(10_000),
          expiresAt: new Date('2027-01-02T00:00:00.000Z'),
        },
      });
    },
    proofs,
    evidence,
    store,
    now: s.now ?? (() => NOW),
    ...(s.anchorData ? { anchorData: s.anchorData } : {}),
  });
  return { desk, rail, evidence, store, registry };
}

/** A Tier 1 approval as the Desk records it, for logs written by hand in tests. */
const tier1Record = (agentId: string, agentWallet: string, at: Date) => ({
  agentId,
  agentWallet,
  ownerAccount: agentWallet,
  tier: 1,
  outcome: 'approved',
  checks: [],
  limits: {
    balanceCap: '1000.00',
    expiresAt: new Date(at.getTime() + 7 * 86_400_000).toISOString(),
  },
  txs: [],
  decidedAt: at.toISOString(),
});

async function applyAndSign(desk: Desk, agentId: string, tier: 1 | 2 | 3, signer?: string) {
  const applied = await desk.apply({ agentId, tier });
  if (!applied.ok) throw new Error(applied.error);
  const walletSignature = fakeSign(signer ?? applied.agentWallet, applied.challenge.message);
  return { applied, walletSignature };
}

describe('Tier 1 onboarding', () => {
  it('lists the wallet, loads the first ¥500 and records the decision', async () => {
    const { desk, rail, evidence, store } = await setup();
    const { applied, walletSignature } = await applyAndSign(desk, '1679', 1);
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    if (!done.ok) throw new Error(done.error);
    expect(done.outcome).toBe('approved');
    expect(await rail.isAllowed(WALLET)).toBe(true);
    expect(await rail.balanceOf(WALLET)).toBe(yen(500));
    expect(done.record.limits).toEqual({
      balanceCap: '1000.00',
      expiresAt: '2026-12-10T09:00:00.000Z',
    });
    expect(done.record.txs.map((t) => t.outcome)).toEqual(['success', 'success']);
    const entries = evidence.entries();
    expect(entries.map((e) => e.kind)).toEqual(['decision', 'load']);
    expect(evidence.verify()).toMatchObject({ ok: true, count: 2 });
    expect(store.agent(AGENT_A)?.loads[0]?.amount).toBe('500.00');
  });

  it('refuses a replayed challenge without writing evidence', async () => {
    const { desk, evidence } = await setup();
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    await desk.complete({ applicationId: applied.applicationId, walletSignature });
    const replay = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    expect(replay).toMatchObject({ ok: false, status: 409 });
    expect(!replay.ok && replay.checks?.[0]).toMatchObject({
      id: 'wallet.challenge',
      passed: false,
    });
    expect(evidence.entries()).toHaveLength(2);
  });

  it('refuses a signature from a wallet that is not the registered agent wallet', async () => {
    const { desk, rail } = await setup();
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1, OTHER);
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    expect(done.ok && done.outcome).toBe('rejected');
    expect(done.ok && done.failed.map((c) => c.id)).toEqual(['wallet.challenge']);
    expect(await rail.isAllowed(WALLET)).toBe(false);
  });

  it('with an invalid badge: a challenge at apply, the signature still verified, a refusal naming the badge', async () => {
    const { desk, rail, evidence } = await setup({ badgeValid: false });
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    expect(done.ok && done.outcome).toBe('rejected');
    expect(done.ok && done.failed.map((c) => c.id)).toEqual(['badge.valid']);
    const record = (evidence.entries().at(-1)!.payload as { record: DecisionRecord }).record;
    expect(record.checks.find((c) => c.id === 'wallet.challenge')).toMatchObject({ passed: true });
    expect(await rail.isAllowed(WALLET)).toBe(false);
  });

  it('refuses a revoked agent at apply, and a revocation between apply and complete', async () => {
    const revoked = await setup();
    revoked.registry[AGENT_A]!.status = 'revoked';
    const refused = await revoked.desk.apply({ agentId: AGENT_A });
    expect(refused).toMatchObject({ ok: false, status: 409 });

    const { desk, registry } = await setup();
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    registry[AGENT_A]!.status = 'revoked';
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    expect(done.ok && done.failed.map((c) => c.id)).toEqual(['registry.active']);
  });

  it('refuses a deny-listed wallet, an expired challenge and the self-serve cap', async () => {
    const denied = await setup();
    await denied.rail.deny(WALLET);
    const a = await applyAndSign(denied.desk, AGENT_A, 1);
    const d1 = await denied.desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
    });
    expect(d1.ok && d1.failed.map((c) => c.id)).toEqual(['wallet.notDenied']);

    let clock = NOW;
    const late = await setup({ now: () => clock });
    const b = await applyAndSign(late.desk, AGENT_A, 1);
    clock = new Date(NOW.getTime() + 31 * 60_000);
    const d2 = await late.desk.complete({
      applicationId: b.applied.applicationId,
      walletSignature: b.walletSignature,
    });
    expect(d2).toMatchObject({
      ok: false,
      status: 409,
      error: expect.stringMatching(/expired/) as unknown,
    });

    const capped = await setup();
    for (let i = 0; i < TESTNET_DEFAULTS.selfServe.maxNewAgentsPerDay; i++) {
      const agentId = (0x1000 + i).toString(16).padStart(16, '0');
      capped.evidence.append(
        'decision',
        { record: tier1Record(agentId, `wallet-${i}`, NOW) },
        { agentId, at: NOW },
      );
    }
    const c = await applyAndSign(capped.desk, AGENT_A, 1);
    const d3 = await capped.desk.complete({
      applicationId: c.applied.applicationId,
      walletSignature: c.walletSignature,
    });
    expect(d3.ok && d3.failed.map((x) => x.id)).toEqual(['selfServe.dailyCap']);
  });

  it('counts new Tier 1 agents approved today, from the evidence log', async () => {
    const { desk, evidence } = await setup();
    const yesterday = new Date(NOW.getTime() - 86_400_000);
    const approved = (agentId: string, wallet: string, at: Date, tier: 1 | 2 = 1) =>
      evidence.append(
        'decision',
        { record: { ...tier1Record(agentId, wallet, at), tier } },
        { agentId, at },
      );
    approved(SELLER_AGENT, SELLER, yesterday); // yesterday
    evidence.append(
      'decision',
      { record: { outcome: 'rejected' } },
      { agentId: SELLER_AGENT, at: NOW },
    ); // rejected
    approved('0100000000000000', OTHER, NOW, 2); // Tier 2: not self-serve
    approved(SELLER_AGENT, SELLER, NOW); // listed since yesterday: not new
    expect(desk.selfServeToday().approved).toBe(0);
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    if (!done.ok) throw new Error(done.error);
    const cap = done.record.checks.find((c) => c.id === 'selfServe.dailyCap');
    expect(cap?.detail).toMatch(/^0 of 20/);
    expect(desk.selfServeToday().approved).toBe(1);
  });

  it('dates the decision after its checks, and each entry after the transactions it records', async () => {
    let tick = 0;
    const { desk, evidence, store } = await setup({
      now: () => new Date(NOW.getTime() + 1000 * tick++),
    });
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    const started = NOW.getTime() + 1000 * tick;
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    if (!done.ok) throw new Error(done.error);
    const decidedAt = Date.parse(done.record.decidedAt);
    const loadedAt = Date.parse(store.agent(AGENT_A)!.loads[0]!.at);
    const [decisionEntry, loadEntry] = evidence.entries().map((e) => Date.parse(e.at));
    expect(started).toBeLessThan(decidedAt);
    expect(decidedAt).toBeLessThan(loadedAt);
    expect(loadedAt).toBeLessThan(decisionEntry!);
    expect(decisionEntry).toBeLessThan(loadEntry!);
  });
});

describe('Tier 2 and Tier 3 onboarding', () => {
  it('approves a verified owner within the mandate and loads up to the daily load', async () => {
    const { desk, rail, evidence, store } = await setup();
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 2);
    expect(applied.ok && applied.proofRequest).toBeDefined();
    expect(applied.ok && applied.mandate?.bounds).toEqual({
      balanceCap: '50000.00',
      dailyLoad: '20000.00',
      latestExpiry: '2027-03-03T09:00:00.000Z',
    });
    const done = await desk.complete({
      applicationId: applied.applicationId,
      walletSignature,
      ownerProof: {},
      mandate: {},
    });
    if (!done.ok) throw new Error(done.error);
    expect(done.outcome).toBe('approved');
    const record: DecisionRecord = done.record;
    expect(record.limits).toEqual({
      balanceCap: '30000.00',
      dailyLoad: '10000.00',
      expiresAt: '2027-01-02T00:00:00.000Z',
    });
    expect(record.mandateHash).toBe('ab'.repeat(32));
    expect(record.proofBinding).toMatch(/^[0-9a-f]{64}$/);
    expect(record.txs.map((t) => t.explorerUrl)).toEqual([
      'fake://anchor/request',
      expect.stringMatching(/^fake:\/\/anchor\/audit-/) as unknown,
      expect.stringMatching(/^fake:\/\/kyajpy\/tx\//) as unknown,
      expect.stringMatching(/^fake:\/\/kyajpy\/tx\//) as unknown,
    ]);
    expect(await rail.balanceOf(WALLET)).toBe(yen(10_000));
    expect(evidence.entries()[0]?.payload).toMatchObject({
      auditRecordHash: expect.any(String) as unknown,
    });
    expect(store.mandate('ab'.repeat(32))).toEqual({});
  });

  it('refuses an owner proof bound to another agent, and a mandate outside the limits', async () => {
    const proofElsewhere = await setup({ proofOk: () => false });
    const a = await applyAndSign(proofElsewhere.desk, AGENT_A, 2);
    const d1 = await proofElsewhere.desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    expect(d1.ok && d1.failed.map((c) => c.id)).toEqual(['owner.binding']);
    expect(await proofElsewhere.rail.isAllowed(WALLET)).toBe(false);

    const overCap = await setup({
      mandateChecks: () => [
        { id: 'mandate.signature', passed: true, detail: 'ok' },
        { id: 'mandate.matches', passed: true, detail: 'ok' },
        { id: 'mandate.limits', passed: false, detail: 'balance cap above the tier limit' },
        { id: 'mandate.notExpired', passed: true, detail: 'ok' },
      ],
    });
    const b = await applyAndSign(overCap.desk, AGENT_A, 2);
    const d2 = await overCap.desk.complete({
      applicationId: b.applied.applicationId,
      walletSignature: b.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    expect(d2.ok && d2.failed.map((c) => c.id)).toEqual(['mandate.limits']);
  });

  it('refuses Tier 2 without an owner proof', async () => {
    const { desk } = await setup();
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 2);
    const done = await desk.complete({
      applicationId: applied.applicationId,
      walletSignature,
      mandate: {},
    });
    expect(done.ok && done.failed.map((c) => c.id)).toEqual([
      'owner.proof',
      'owner.binding',
      'owner.age',
      'owner.residence',
    ]);
  });

  it('approves a business for receiving only, with its legal name on record', async () => {
    const { desk, rail, evidence } = await setup();
    const { applied, walletSignature } = await applyAndSign(desk, SELLER_AGENT, 3);
    const done = await desk.complete({
      applicationId: applied.applicationId,
      walletSignature,
      ownerProof: {},
    });
    if (!done.ok) throw new Error(done.error);
    expect(done.outcome).toBe('approved');
    expect(done.record.limits?.balanceCap).toBe('0.00');
    expect(await rail.isAllowed(SELLER)).toBe(true);
    expect(await rail.balanceOf(SELLER)).toBe(0n);
    expect(evidence.entries().map((e) => e.kind)).toEqual(['decision']);
    expect(evidence.entries()[0]?.payload).toMatchObject({
      business: { legalName: 'Example FX Data K.K.' },
    });
  });
});

describe('HTTP API', () => {
  it("shows the card's name and the watcher's view when a watcher runs", async () => {
    const { desk, store, evidence, rail } = await setup();
    const a = await applyAndSign(desk, AGENT_A, 1);
    await desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
    });
    const watch = {
      agentId: AGENT_A,
      checkedAt: NOW.toISOString(),
      allowListed: true,
      denyListed: false,
      registryStatus: 'active' as const,
      badgeValid: true,
      balance: '¥500.00',
      cap: '¥1,000.00',
      aboveCap: false,
      card: { uri: 'u', name: 'FX quote buyer', hashMatches: true, detail: 'ok' },
    };
    const app = buildServer({
      desk,
      store,
      evidence,
      rail,
      network: 'testnet',
      agentView: (id) => (id === AGENT_A ? watch : undefined),
    });
    const one = (await app.inject({ url: '/kya/agents/1679' })).json<Record<string, unknown>>();
    expect(one).toMatchObject({
      number: 1679,
      name: 'FX quote buyer',
      nameFromVerifiedCard: true,
      watch,
    });
    const all = (await app.inject({ url: '/kya/agents' })).json<{
      agents: Array<Record<string, unknown>>;
    }>();
    expect(all.agents[0]).toMatchObject({ number: 1679, name: 'FX quote buyer', watch });
  });

  it('serves apply, complete, the agent and the evidence', async () => {
    const { desk, store, evidence, rail } = await setup();
    const app = buildServer({ desk, store, evidence, rail, network: 'testnet' });
    const applied = await app.inject({
      method: 'POST',
      url: '/kya/apply',
      payload: { agentId: '#1679' },
    });
    expect(applied.statusCode).toBe(200);
    const a = applied.json<{ applicationId: string; challenge: { message: string } }>();
    const done = await app.inject({
      method: 'POST',
      url: '/kya/complete',
      payload: {
        applicationId: a.applicationId,
        walletSignature: fakeSign(WALLET, a.challenge.message),
      },
    });
    expect(done.json<{ outcome: string }>().outcome).toBe('approved');
    const listed = (await app.inject({ url: '/kya/agents/1679' })).json<{
      agent: { tier: number; loads: Array<{ amount: string }>; limits: { expiresAt: string } };
      balance: { amount: string; tokenId: string; rail: string };
    }>();
    expect(listed.agent.tier).toBe(1);
    // The balance is read from the rail, and equals the first load here.
    expect(listed.balance).toMatchObject({ tokenId: 'KYAJPY', rail: 'fake' });
    expect(listed.balance.amount).toBe(listed.agent.loads[0]?.amount);
    expect(await rail.balanceOf(WALLET)).toBeGreaterThan(0n);
    const all = (await app.inject({ url: '/kya/agents' })).json<{
      agents: Array<{
        agentId: string;
        wallet: string;
        tier: number;
        status: string;
        expiresAt: string;
        balance: { amount: string };
      }>;
    }>();
    expect(all.agents).toHaveLength(1);
    expect(all.agents[0]).toMatchObject({
      agentId: AGENT_A,
      wallet: WALLET,
      tier: 1,
      status: 'active',
    });
    expect(all.agents[0]?.balance.amount).toBe(listed.balance.amount);
    // Without a watcher: the agent number, no name, and no watcher view yet.
    expect(all.agents[0]).toMatchObject({ number: 1679, watch: null });
    expect(all.agents[0]).not.toHaveProperty('name');
    expect(all.agents[0]?.expiresAt).toBe(listed.agent.limits.expiresAt);
    const log = (await app.inject({ url: '/kya/evidence' })).json<{
      entries: Array<{ seq: number }>;
    }>();
    expect(log.entries.map((e) => e.seq)).toEqual([...log.entries.keys()]);
    const ev = (await app.inject({ url: `/kya/evidence?agentId=${AGENT_A}` })).json<{
      chain: { ok: boolean };
      entries: unknown[];
    }>();
    expect(ev.chain.ok).toBe(true);
    expect(ev.entries).toHaveLength(2);
    expect(
      (await app.inject({ method: 'POST', url: '/kya/apply', payload: { agentId: 'x' } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'POST', url: '/kya/complete', payload: {} })).statusCode,
    ).toBe(400);
    await app.close();
  });
});

describe('restart', () => {
  it('rebuilds the same state from the evidence log after a restart', async () => {
    const { desk, rail, evidence, store } = await setup();
    const a = await applyAndSign(desk, AGENT_A, 2);
    const doneA = await desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    expect(doneA.ok && doneA.outcome).toBe('approved');
    const s = await applyAndSign(desk, SELLER_AGENT, 3);
    const doneS = await desk.complete({
      applicationId: s.applied.applicationId,
      walletSignature: s.walletSignature,
      ownerProof: {},
    });
    expect(doneS.ok && doneS.outcome).toBe('approved');

    // A restarted Desk: a new store and a new in-memory treasury, the same log.
    const store2 = new DeskStore();
    const rail2 = new FakeRail({ governanceAccount: ISSUER, now: () => NOW });
    await rail2.mint(yen(1_000_000));
    await rail2.allow(ISSUER);
    const summary = await restoreFromEvidence(evidence.entries(), store2, rail2, 2);

    expect(summary).toEqual({
      agents: 2,
      loads: 1,
      railReplayed: true,
      logRail: 'fake',
      droppedApplications: 0,
    });
    expect(store2.agents()).toEqual(store.agents());
    for (const wallet of [WALLET, SELLER, ISSUER]) {
      expect(await rail2.balanceOf(wallet)).toBe(await rail.balanceOf(wallet));
      expect(await rail2.isAllowed(wallet)).toBe(await rail.isAllowed(wallet));
    }
    expect(store2.mandateNonceUsed('cd'.repeat(32))).toBe(true);
  });
});

describe('red team: loads across a restart', () => {
  async function approveAgentA(desk: Desk) {
    const a = await applyAndSign(desk, AGENT_A, 2);
    const done = await desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    if (!done.ok || done.outcome !== 'approved') throw new Error('not approved');
  }

  it('refuses a second load on the same day above the daily load, after a restart', async () => {
    const first = await setup();
    await approveAgentA(first.desk);
    expect(await first.rail.balanceOf(WALLET)).toBe(yen(10_000)); // the mandate's daily load

    const { desk, rail } = await setup({ restartFrom: first.evidence });
    const refused = await desk.load(AGENT_A, yen(1), 'top-up');
    expect(refused).toEqual({
      ok: false,
      reason: "today's loads would be ¥10,001.00, above the daily load of ¥10,000.00",
    });
    expect(await rail.balanceOf(WALLET)).toBe(yen(10_000));
  });

  it('does not load again when onboarding reruns for a listed, loaded wallet', async () => {
    const first = await setup();
    await approveAgentA(first.desk);
    const { desk, rail, evidence } = await setup({ restartFrom: first.evidence });
    const before = evidence.entries().length;
    await approveAgentA(desk);
    const added = evidence.entries().slice(before);
    expect(added.map((e) => e.kind)).toEqual(['decision']);
    expect((added[0]?.payload as { firstLoad?: string }).firstLoad).toContain(
      'already listed and loaded',
    );
    expect(await rail.balanceOf(WALLET)).toBe(yen(10_000));
  });

  it('allows a top-up within the limits on the next day', async () => {
    const first = await setup();
    await approveAgentA(first.desk);
    const nextDay = new Date(NOW.getTime() + 24 * 3600 * 1000);
    const { desk, rail } = await setup({ restartFrom: first.evidence, now: () => nextDay });
    const loaded = await desk.load(AGENT_A, yen(5_000), 'top-up');
    expect(loaded.ok).toBe(true);
    expect(await rail.balanceOf(WALLET)).toBe(yen(15_000));
  });
});

describe('daily load: the day is counted in config.dayTimeZone (Asia/Tokyo)', () => {
  // 14:30 UTC is 23:30 JST on 12/3; 15:30 UTC is 00:30 JST on 12/4. Both are 12/3 in UTC.
  const beforeMidnightJst = new Date('2026-12-03T14:30:00.000Z');
  const afterMidnightJst = new Date('2026-12-03T15:30:00.000Z');

  async function loadAcrossMidnight(dayTimeZone?: string) {
    let clock = beforeMidnightJst;
    const now = () => clock;
    const first = await setup({ now, ...(dayTimeZone ? { dayTimeZone } : {}) });
    const a = await applyAndSign(first.desk, AGENT_A, 2);
    const done = await first.desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    if (!done.ok || done.outcome !== 'approved') throw new Error('not approved');
    clock = afterMidnightJst;
    const { desk, rail } = await setup({
      restartFrom: first.evidence,
      now,
      ...(dayTimeZone ? { dayTimeZone } : {}),
    });
    return { loaded: await desk.load(AGENT_A, yen(5_000), 'top-up'), rail };
  }

  it('defaults to Asia/Tokyo for KYAJPY', () => {
    expect(TESTNET_DEFAULTS.dayTimeZone).toBe('Asia/Tokyo');
  });

  it('starts a new day at midnight JST: a load at 00:30 JST counts apart from one at 23:30', async () => {
    const { loaded, rail } = await loadAcrossMidnight();
    expect(loaded.ok).toBe(true);
    expect(await rail.balanceOf(WALLET)).toBe(yen(15_000));
  });

  it('with the day in UTC, the same two loads fall on one day and the second is refused', async () => {
    const { loaded, rail } = await loadAcrossMidnight('UTC');
    expect(loaded).toEqual({
      ok: false,
      reason: "today's loads would be ¥15,000.00, above the daily load of ¥10,000.00",
    });
    expect(await rail.balanceOf(WALLET)).toBe(yen(10_000));
  });
});

describe('red team: Tier 2 needs a dedicated agent wallet', () => {
  const ownWallet = (): Record<string, RegistryAgent> => ({
    [AGENT_A]: {
      agentId: AGENT_A,
      ownerAccount: OWNER,
      agentWallet: OWNER,
      registeredAt: NOW.toISOString(),
      status: 'active',
    },
  });

  it('refuses a mandate whose agent wallet is the owner account', async () => {
    const { desk, rail } = await setup({ registry: ownWallet() });
    const a = await applyAndSign(desk, AGENT_A, 2);
    const done = await desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    if (!done.ok) throw new Error('complete failed');
    expect(done.outcome).toBe('rejected');
    const check = done.record.checks.find((c) => c.id === 'wallet.dedicated');
    expect(check?.passed).toBe(false);
    expect(check?.detail).toContain("the owner's own account");
    expect(await rail.balanceOf(OWNER)).toBe(0n);
  });

  it('still approves Tier 1 and notes that the wallet is the owner account', async () => {
    const { desk } = await setup({ registry: ownWallet() });
    const a = await applyAndSign(desk, AGENT_A, 1);
    const done = await desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
    });
    if (!done.ok) throw new Error('complete failed');
    expect(done.outcome).toBe('approved');
    const check = done.record.checks.find((c) => c.id === 'wallet.dedicated');
    expect(check).toMatchObject({ passed: true });
    expect(check?.detail).toMatch(/^Noted: .* is the owner's own account/);
  });
});

describe('red team: self-serve never changes a listing', () => {
  async function approveTier2(desk: Desk) {
    const a = await applyAndSign(desk, AGENT_A, 2);
    const done = await desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    if (!done.ok || done.outcome !== 'approved') throw new Error('not approved');
  }

  async function selfServe(desk: Desk) {
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    if (!done.ok) throw new Error(done.error);
    return done;
  }

  it('Tier 1 self-serve on #1679 at Tier 2: already_listed, tier, cap, balance and expiry unchanged', async () => {
    const { desk, rail, evidence, store } = await setup();
    await approveTier2(desk);
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    const listing = structuredClone(store.agent(AGENT_A));
    const balance = await rail.balanceOf(WALLET);
    expect(listing).toMatchObject({ tier: 2, limits: { balanceCap: '30000.00' } });
    const before = evidence.entries().length;

    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    if (!done.ok) throw new Error(done.error);
    expect(done.outcome).toBe('already_listed');
    expect(done.record).toMatchObject({
      tier: 1,
      alreadyListed: { agentId: AGENT_A, tier: 2, decision: listing?.lastDecision },
      txs: [],
    });
    expect(done.record.limits).toBeUndefined();
    expect(store.agent(AGENT_A)).toEqual(listing);
    expect(await rail.balanceOf(WALLET)).toBe(balance);
    expect(
      evidence
        .entries()
        .slice(before)
        .map((e) => e.kind),
    ).toEqual(['decision']);
    expect(desk.selfServeToday().approved).toBe(0);

    // A restart rebuilds the same listing from the log.
    const restarted = await setup({ restartFrom: evidence });
    expect(restarted.store.agent(AGENT_A)).toEqual(listing);
    expect(await restarted.rail.balanceOf(WALLET)).toBe(balance);
  });

  it('lists an agent once when two applications complete at the same time', async () => {
    const { desk, rail, evidence, store } = await setup();
    const first = await applyAndSign(desk, AGENT_A, 1);
    const second = await applyAndSign(desk, AGENT_A, 1);
    const results = await Promise.all(
      [first, second].map((a) =>
        desk.complete({
          applicationId: a.applied.applicationId,
          walletSignature: a.walletSignature,
        }),
      ),
    );
    expect(results.map((r) => (r.ok ? r.outcome : r.error)).sort()).toEqual([
      'already_listed',
      'approved',
    ]);
    expect(evidence.entries().filter((e) => e.kind === 'load')).toHaveLength(1);
    expect(store.agent(AGENT_A)?.loads).toHaveLength(1);
    expect(await rail.balanceOf(WALLET)).toBe(yen(500));
    expect(desk.selfServeToday()).toEqual({
      day: '2026-12-03',
      timeZone: 'Asia/Tokyo',
      approved: 1,
      max: 20,
    });
  });

  for (const status of ['frozen', 'offboarded'] as const) {
    for (const trigger of [
      'registry.revoked',
      'badge.invalid',
      'issuer.incident',
      undefined,
    ] as const) {
      it(`refuses a wallet ${status} for ${trigger ?? 'no recorded trigger'} and points to the issuer`, async () => {
        const { desk, rail, evidence, store } = await setup();
        await approveTier2(desk);
        const listing = store.agent(AGENT_A)!;
        store.putAgent({
          ...listing,
          status,
          ...(trigger ? { stopped: { trigger, at: NOW.toISOString() } } : {}),
        });
        const before = evidence.entries().length;
        const balance = await rail.balanceOf(WALLET);

        for (const tier of [1, 2] as const) {
          const refused = await desk.apply({ agentId: AGENT_A, tier });
          expect(refused).toMatchObject({ ok: false, status: 409 });
          expect(!refused.ok && refused.error).toMatch(
            new RegExp(
              `#1679 and its wallet ${WALLET} were ${status} by the Desk.*Contact the issuer`,
            ),
          );
        }
        expect(store.agent(AGENT_A)?.status).toBe(status);
        expect(evidence.entries()).toHaveLength(before);
        expect(await rail.balanceOf(WALLET)).toBe(balance);
      });
    }

    it(`refuses a wallet ${status} between apply and complete`, async () => {
      const { desk, rail, evidence, store } = await setup();
      const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
      await approveTier2(desk);
      store.putAgent({
        ...store.agent(AGENT_A)!,
        status,
        stopped: { trigger: 'registry.revoked', at: NOW.toISOString() },
      });
      const before = evidence.entries().length;
      const balance = await rail.balanceOf(WALLET);
      const refused = await desk.complete({
        applicationId: applied.applicationId,
        walletSignature,
      });
      expect(refused).toMatchObject({ ok: false, status: 409 });
      expect(!refused.ok && refused.error).toContain('Contact the issuer');
      expect(evidence.entries()).toHaveLength(before);
      expect(await rail.balanceOf(WALLET)).toBe(balance);
    });
  }

  it('lets a Tier 1 listing that simply expired apply again', async () => {
    let clock = NOW;
    const { desk, store } = await setup({ now: () => clock });
    expect((await selfServe(desk)).outcome).toBe('approved');
    clock = new Date(NOW.getTime() + 8 * 24 * 3600 * 1000); // past the 7-day Tier 1 expiry
    const again = await selfServe(desk);
    expect(again.outcome).toBe('approved');
    expect(store.agent(AGENT_A)?.limits.expiresAt).toBe('2026-12-18T09:00:00.000Z');

    // Also when the watcher froze it for the expiry alone.
    store.putAgent({
      ...store.agent(AGENT_A)!,
      status: 'frozen',
      stopped: { trigger: 'mandate.expired', at: clock.toISOString() },
    });
    expect((await desk.apply({ agentId: AGENT_A, tier: 1 })).ok).toBe(true);
  });

  it('counts only new Tier 1 agents toward the self-serve cap', async () => {
    const { desk } = await setup();
    await approveTier2(desk);
    expect(desk.selfServeToday().approved).toBe(0);
    const seller = await applyAndSign(desk, SELLER_AGENT, 1);
    await desk.complete({
      applicationId: seller.applied.applicationId,
      walletSignature: seller.walletSignature,
    });
    expect(desk.selfServeToday().approved).toBe(1);
  });
});

describe('the committed FakeRail log, rebuilt', () => {
  it('rebuilds #1697 as #13 and #16 left it, and counts one self-serve agent on 2026-12-03', async () => {
    const lines = readFileSync(path.join(REPO_ROOT, 'evidence/desk-log.jsonl'), 'utf8')
      .split('\n')
      .filter((l) => l && (JSON.parse(l) as { seq: number }).seq <= 16);
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'kya-desk-')), 'log.jsonl');
    writeFileSync(file, lines.join('\n') + '\n');
    const { desk, store, rail } = await setup({ restartFrom: new EvidenceLog(file) });
    const c = store.agent('a106000000000000');
    expect(c).toMatchObject({
      tier: 1,
      status: 'active',
      approvedAt: '2026-12-03T13:47:42.206Z',
      limits: { balanceCap: '1000.00', expiresAt: '2026-12-10T13:47:42.206Z' },
      lastDecision: { seq: 16 },
    });
    expect(c?.loads.map((l) => l.amount)).toEqual(['500.00']);
    expect(await rail.balanceOf(TESTNET_ACCOUNTS['agent-c'])).toBe(yen(500));
    // #1679 (Tier 2) and #1680 (Tier 3) are not self-serve; #13 and #16 re-applied a listed agent.
    expect(desk.selfServeToday()).toMatchObject({ day: '2026-12-03', approved: 1 });
  });
});

describe('restart on a chain rail: listings and loads come only from the log', () => {
  async function onboard(desk: Desk) {
    const a = await applyAndSign(desk, AGENT_A, 2);
    const done = await desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    if (!done.ok || done.outcome !== 'approved') throw new Error('not approved');
  }

  it('rebuilds the same state with the state file kept, and with it deleted', async () => {
    const chain = await treasury();
    const storeFile = path.join(mkdtempSync(path.join(tmpdir(), 'kya-desk-')), 'state.json');
    const first = await setup({ chain, storeFile });
    await onboard(first.desk);
    const listing = structuredClone(first.store.agent(AGENT_A));
    expect(listing?.loads.map((l) => l.amount)).toEqual(['10000.00']);
    expect(JSON.parse(readFileSync(storeFile, 'utf8'))).not.toHaveProperty('agents');

    // Twice with the file, then with the file deleted: the same listing, loads counted once.
    for (const deleteFile of [false, false, true]) {
      if (deleteFile) rmSync(storeFile);
      const again = await setup({ chain, storeFile, restartFrom: first.evidence });
      expect(again.store.agents()).toEqual([listing]);
      expect(await chain.balanceOf(WALLET)).toBe(yen(10_000));
      // The daily load counts the rebuilt loads once: ¥10,000 of ¥10,000, so ¥1 more is refused.
      expect(await again.desk.load(AGENT_A, yen(1), 'top-up')).toEqual({
        ok: false,
        reason: "today's loads would be ¥10,001.00, above the daily load of ¥10,000.00",
      });
    }
  });
});

describe('rail switch', () => {
  async function selfServeA(desk: Desk) {
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    if (!done.ok) throw new Error(done.error);
    return done;
  }

  it('ends every earlier listing, carries no balance and counts self-serve from the switch', async () => {
    const fakeEra = await setup();
    expect((await selfServeA(fakeEra.desk)).outcome).toBe('approved');
    const payload: RailSwitchPayload = {
      from: 'fake',
      to: 'plt',
      endedListings: [{ agentId: AGENT_A, agentWallet: WALLET, tier: 1 }],
      note: 'Every token step before this entry ran on FakeRail.',
    };
    fakeEra.evidence.append('rail.switch', payload, { at: NOW });
    expect(railOfLog(fakeEra.evidence.entries())).toBe('plt');

    const chain = await treasury();
    const live = await setup({ chain, restartFrom: fakeEra.evidence });
    expect(live.store.agents()).toEqual([]);
    expect(await chain.balanceOf(WALLET)).toBe(0n);
    expect(live.desk.selfServeToday().approved).toBe(0);

    // The same agent onboards again through self-serve: a new approval, a new first load.
    expect((await selfServeA(live.desk)).outcome).toBe('approved');
    expect(await chain.balanceOf(WALLET)).toBe(yen(500));
    expect(live.desk.selfServeToday().approved).toBe(1);

    const restarted = await setup({ chain, restartFrom: live.evidence });
    expect(restarted.store.agent(AGENT_A)?.loads).toHaveLength(1);
    expect(fakeEra.evidence.verify()).toMatchObject({ ok: true });
  });

  const switchToPlt = (evidence: EvidenceLog, at: Date) =>
    evidence.append(
      'rail.switch',
      {
        from: 'fake',
        to: 'plt',
        endedListings: [],
        note: 'Every token step before this entry ran on FakeRail.',
      } satisfies RailSwitchPayload,
      { at },
    );

  it('refuses after the switch a mandate nonce used before it, with the state file deleted', async () => {
    const fakeEra = await setup();
    const a = await applyAndSign(fakeEra.desk, AGENT_A, 2);
    const first = await fakeEra.desk.complete({
      applicationId: a.applied.applicationId,
      walletSignature: a.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    expect(first.ok && first.outcome).toBe('approved');
    switchToPlt(fakeEra.evidence, NOW);

    const storeFile = path.join(mkdtempSync(path.join(tmpdir(), 'kya-desk-')), 'state.json');
    // The verifier refuses a nonce the Desk has seen, as kya-core's verifyMandate does.
    const nonceRule = (expect: MandateExpectation): CheckResult[] => {
      const used = expect.nonceUsed('cd'.repeat(32));
      return (
        ['mandate.signature', 'mandate.matches', 'mandate.limits', 'mandate.notExpired'] as const
      ).map((id) => ({
        id,
        passed: id !== 'mandate.matches' || !used,
        detail: id === 'mandate.matches' && used ? 'nonce used' : id,
      }));
    };
    // No state file before the restart: the used nonce can only come from the log.
    expect(existsSync(storeFile)).toBe(false);
    const live = await setup({
      chain: await treasury(),
      storeFile,
      restartFrom: fakeEra.evidence,
      mandateChecks: nonceRule,
    });
    expect(live.store.mandateNonceUsed('cd'.repeat(32))).toBe(true);
    const b = await applyAndSign(live.desk, AGENT_A, 2);
    const again = await live.desk.complete({
      applicationId: b.applied.applicationId,
      walletSignature: b.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    expect(again.ok && again.outcome).toBe('rejected');
    expect(again.ok && again.failed.map((c) => c.id)).toEqual(['mandate.matches']);
  });

  it('refuses after the switch a mandate accepted before nonces were logged, by its hash', async () => {
    // As evidence #0 and #5: an approved Tier 2 decision with a mandate hash and no mandateNonce.
    const fakeEra = await setup();
    fakeEra.evidence.append(
      'decision',
      {
        record: {
          ...tier1Record(AGENT_A, WALLET, NOW),
          ownerAccount: OWNER,
          tier: 2,
          mandateHash: 'ab'.repeat(32),
        },
      },
      { agentId: AGENT_A, at: NOW },
    );
    switchToPlt(fakeEra.evidence, new Date(NOW.getTime() + 1000));
    const hashRule = (expect: MandateExpectation): CheckResult[] =>
      (
        ['mandate.signature', 'mandate.matches', 'mandate.limits', 'mandate.notExpired'] as const
      ).map((id) => ({
        id,
        passed: id !== 'mandate.matches' || !(expect.hashUsed?.('ab'.repeat(32)) ?? false),
        detail: id,
      }));
    const live = await setup({
      chain: await treasury(),
      restartFrom: fakeEra.evidence,
      mandateChecks: hashRule,
    });
    expect(live.store.mandateHashUsed('ab'.repeat(32))).toBe(true);
    const b = await applyAndSign(live.desk, AGENT_A, 2);
    const again = await live.desk.complete({
      applicationId: b.applied.applicationId,
      walletSignature: b.walletSignature,
      ownerProof: {},
      mandate: {},
    });
    expect(again.ok && again.failed.map((c) => c.id)).toEqual(['mandate.matches']);
  });

  it('drops applications opened before the switch, so a FakeRail challenge never completes on chain', async () => {
    const chain = await treasury();
    const storeFile = path.join(mkdtempSync(path.join(tmpdir(), 'kya-desk-')), 'state.json');
    const before = await setup({ chain, storeFile });
    const { applied, walletSignature } = await applyAndSign(before.desk, AGENT_A, 1);
    switchToPlt(before.evidence, new Date(NOW.getTime() + 1000));

    const after = await setup({ chain, storeFile, restartFrom: before.evidence });
    expect(after.store.application(applied.applicationId)).toBeUndefined();
    const done = await after.desk.complete({
      applicationId: applied.applicationId,
      walletSignature,
    });
    expect(done).toMatchObject({ ok: false, status: 404, error: 'unknown application' });
    expect(after.store.agents()).toEqual([]);
    expect(await chain.balanceOf(WALLET)).toBe(0n);
  });

  it('refuses a Desk whose rail or token is not the one the last switch names', async () => {
    const { evidence } = await setup();
    const plt: RailToken = { rail: 'plt', network: 'testnet', tokenId: 'KYAJPY' };
    expect(logMismatch(evidence.entries(), { rail: 'fake' })).toBeUndefined();
    expect(logMismatch(evidence.entries(), plt)).toMatch(/run on fake, and this Desk runs plt/);
    evidence.append(
      'rail.switch',
      {
        from: 'fake',
        to: 'plt',
        token: plt,
        endedListings: [],
        note: 'Every token step before this entry ran on FakeRail.',
      } satisfies RailSwitchPayload,
      { at: NOW },
    );
    expect(logMismatch(evidence.entries(), plt)).toBeUndefined();
    expect(logMismatch(evidence.entries(), { ...plt, tokenId: 'OTHER' })).toMatch(
      /names the token/,
    );
    expect(logMismatch(evidence.entries(), { rail: 'fake' })).toMatch(/run on plt/);
  });

  it('reads fake from a log without a switch', async () => {
    const { evidence } = await setup();
    expect(railOfLog(evidence.entries())).toBe('fake');
  });

  it('GET /kya/status gives the running commit and the rail', async () => {
    const { desk, store, evidence, rail } = await setup();
    const app = buildServer({
      desk,
      store,
      evidence,
      rail,
      network: 'testnet',
      build: { commit: 'abc123', dirty: false, startedAt: NOW.toISOString() },
      evidenceLog: 'evidence/desk-log.jsonl',
      token: { rail: 'fake' },
    });
    expect((await app.inject({ url: '/kya/status' })).json()).toEqual({
      ok: true,
      commit: 'abc123',
      dirty: false,
      startedAt: NOW.toISOString(),
      rail: 'fake',
      network: 'testnet',
      evidenceLog: 'evidence/desk-log.jsonl',
      token: { rail: 'fake' },
    });
  });
});

describe('evidence log path', () => {
  it('refuses a public log under evidence/local/', () => {
    expect(() => evidenceLogPath({ KYA_EVIDENCE_LOG: 'evidence/local/desk.jsonl' })).toThrow(
      /evidence\/local/,
    );
    expect(evidenceLogPath({})).toMatch(/evidence\/desk-log\.jsonl$/);
  });
});

describe('GET /kya/evidence?agentId=', () => {
  it("gives the agent's entries, every rail.switch and the annotations about them", () => {
    const log = new EvidenceLog(
      path.join(mkdtempSync(path.join(tmpdir(), 'kya-ev-')), 'log.jsonl'),
    );
    const at = { at: NOW };
    log.append('decision', { n: 0 }, { ...at, agentId: AGENT_A }); // 0
    log.append('decision', { n: 1 }, { ...at, agentId: 'other' }); // 1
    log.append('annotation', { about: [0], text: 'about A' }, at); // 2: kept
    log.append('annotation', { about: [2], text: 'corrects 2' }, at); // 3: kept, via 2
    log.append('annotation', { about: [1], text: 'about other' }, at); // 4: not kept
    log.append(
      'rail.switch',
      { from: 'fake', to: 'plt', endedListings: [], note: 'switch' } satisfies RailSwitchPayload,
      at,
    ); // 5: kept
    log.append('annotation', { about: [5], text: 'about the switch' }, at); // 6: kept
    log.append('load', { n: 7 }, { ...at, agentId: AGENT_A }); // 7
    expect(entriesForAgent(log.entries(), AGENT_A).map((e) => e.seq)).toEqual([0, 2, 3, 5, 6, 7]);
    expect(entriesForAgent(log.entries(), 'other').map((e) => e.seq)).toEqual([1, 4, 5, 6]);
  });

  it('gives #1697 its decisions and annotations 17 and 18 from the committed log', () => {
    const committed = new EvidenceLog(path.join(REPO_ROOT, 'evidence', 'desk-log.jsonl'));
    const seqs = entriesForAgent(committed.entries(), 'a106000000000000').map((e) => e.seq);
    expect(seqs).toEqual(expect.arrayContaining([11, 13, 16, 17, 18, 19]));
    expect(seqs).not.toContain(0);
  });
});

describe('watcher triggers: freeze and offboard', () => {
  async function listTier1(desk: Desk) {
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    const done = await desk.complete({ applicationId: applied.applicationId, walletSignature });
    if (!done.ok || done.outcome !== 'approved') throw new Error('not approved');
  }
  const revoked = (): RegistryAgent => ({
    agentId: AGENT_A,
    ownerAccount: OWNER,
    agentWallet: WALLET,
    registeredAt: NOW.toISOString(),
    status: 'revoked',
    revokedAt: '2026-12-03T08:59:58.000Z',
    revocationReason: 'key leaked',
  });

  it('freezes a revoked agent: deny list, a freeze entry, refused at every tier, kept across a restart', async () => {
    const { desk, rail, evidence, store } = await setup();
    await listTier1(desk);
    const r = await desk.registryInactive(AGENT_A, revoked());
    expect(r).toMatchObject({
      action: 'freeze',
      agentWallet: WALLET,
      trigger: { kind: 'registry.revoked', reason: 'key leaked' },
      triggeredAt: '2026-12-03T08:59:58.000Z',
      tx: { outcome: 'success' },
    });
    expect(r!.latencyMs).toBeGreaterThanOrEqual(0);
    expect(await rail.isDenied(WALLET)).toBe(true);
    expect(evidence.entries().at(-1)).toMatchObject({ kind: 'freeze', agentId: AGENT_A });
    expect(store.agent(AGENT_A)).toMatchObject({
      status: 'frozen',
      stopped: { trigger: 'registry.revoked' },
    });
    // Once: a second call finds it stopped and writes nothing.
    const entries = evidence.entries().length;
    expect(await desk.registryInactive(AGENT_A, revoked())).toBeUndefined();
    expect(evidence.entries()).toHaveLength(entries);
    for (const tier of [1, 2] as const) {
      expect(await desk.apply({ agentId: AGENT_A, tier })).toMatchObject({
        ok: false,
        status: 409,
      });
    }

    const after = await setup({ restartFrom: evidence });
    expect(after.store.agent(AGENT_A)).toMatchObject({
      status: 'frozen',
      stopped: { trigger: 'registry.revoked' },
    });
    expect(await after.rail.isDenied(WALLET)).toBe(true);
  });

  it('freezes an agent gone from the registry, and records no tx when the wallet is already denied', async () => {
    const { desk, rail } = await setup();
    await listTier1(desk);
    await rail.deny(WALLET);
    const r = await desk.registryInactive(AGENT_A, undefined);
    expect(r).toMatchObject({
      trigger: { kind: 'registry.revoked', reason: 'agent not found in the registry' },
    });
    expect(r?.tx).toBeUndefined();
  });

  it('offboards an expired approval: off the allow list, not denied, and it may apply again', async () => {
    let clock = NOW;
    const { desk, rail, evidence, store } = await setup({ now: () => clock });
    await listTier1(desk);
    expect(await desk.expireDue()).toEqual([]);
    clock = new Date(NOW.getTime() + 8 * 24 * 3600 * 1000);
    const [r] = await desk.expireDue();
    expect(r).toMatchObject({
      action: 'offboard',
      trigger: { kind: 'mandate.expired', expiresAt: '2026-12-10T09:00:00.000Z' },
      triggeredAt: '2026-12-10T09:00:00.000Z',
      tx: { outcome: 'success' },
    });
    expect(await rail.isAllowed(WALLET)).toBe(false);
    expect(await rail.isDenied(WALLET)).toBe(false);
    expect(evidence.entries().at(-1)?.kind).toBe('offboard');
    expect(store.agent(AGENT_A)).toMatchObject({
      status: 'offboarded',
      stopped: { trigger: 'mandate.expired' },
    });

    const restarted = await setup({ restartFrom: evidence, now: () => clock });
    expect(restarted.store.agent(AGENT_A)?.status).toBe('offboarded');
    expect(await restarted.rail.isAllowed(WALLET)).toBe(false);
    await listTier1(restarted.desk);
    expect(restarted.store.agent(AGENT_A)).toMatchObject({ status: 'active' });
    expect(restarted.store.agent(AGENT_A)?.stopped).toBeUndefined();
    expect(await restarted.rail.isAllowed(WALLET)).toBe(true);
  });
});

describe('head anchoring', () => {
  it('anchors the head it read, records an anchor entry, and /kya/anchor reports it', async () => {
    const sent: Uint8Array[] = [];
    const { desk, store, evidence, rail } = await setup({
      anchorData: (data) => {
        sent.push(data);
        return Promise.resolve({ hash: 'aa'.repeat(32), outcome: 'success', explorerUrl: 'x' });
      },
    });
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    await desk.complete({ applicationId: applied.applicationId, walletSignature });
    const head = evidence.entries().at(-1)!;
    const app = buildServer({ desk, store, evidence, rail, network: 'testnet' });
    expect((await app.inject({ url: '/kya/anchor' })).json()).toMatchObject({
      headAnchored: false,
      lastAnchor: null,
    });

    const a = await desk.anchorHead('daily');
    expect(decodeHeadAnchor(sent[0]!)).toEqual({ version: 1, seq: head.seq, hash: head.hash });
    expect(a.payload).toMatchObject({ head: { seq: head.seq, hash: head.hash }, format: 'KYAH/1' });
    expect(evidence.entries().at(-1)).toMatchObject({ kind: 'anchor', seq: head.seq + 1 });
    expect(evidence.verify()).toMatchObject({ ok: true });
    expect((await app.inject({ url: '/kya/anchor' })).json()).toMatchObject({
      headAnchored: true,
      lastAnchor: { seq: head.seq + 1 },
    });
  });

  it('refuses without an anchor account, and on a rejected anchor writes nothing', async () => {
    await expect((await setup()).desk.anchorHead('daily')).rejects.toThrow(/no anchor account/);
    const { desk, evidence } = await setup({
      anchorData: () =>
        Promise.resolve({ hash: 'bb'.repeat(32), outcome: 'rejected', explorerUrl: 'x' }),
    });
    const { applied, walletSignature } = await applyAndSign(desk, AGENT_A, 1);
    await desk.complete({ applicationId: applied.applicationId, walletSignature });
    const before = evidence.entries().length;
    await expect(desk.anchorHead('daily')).rejects.toThrow(/rejected/);
    expect(evidence.entries()).toHaveLength(before);
  });
});
