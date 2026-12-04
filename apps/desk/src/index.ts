/**
 * KYA Desk issuer API. Start: `pnpm desk` (listens on 127.0.0.1:8410, or KYA_DESK_PORT; 0 picks a
 * free port and prints it).
 *
 * Keys: desk-ops always (anchors); issuer only with KYA_RAIL=plt or cis2 (governance and treasury).
 * Rail: FakeRail by default until KYAJPY is issued; KYA_RAIL=plt switches to the live token, and
 * KYA_RAIL=cis2 (with KYA_CIS2_CONTRACT="<index>,<subindex>") to the CIS-2 fallback contract.
 * The Desk never loads an owner's or agent's key or seed: see keys.ts.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { AccountAddress, ContractAddress } from '@concordium/web-sdk';
import {
  registerData,
  BadgeService,
  EvidenceLog,
  FakeRail,
  PltRail,
  RegistryReader,
  badgeOf,
  createGrpcClient,
  createRateLimiter,
  explorerLinks,
  formatYen,
  readAgentCard,
  loadConfig,
  parseAmount,
  yen,
} from '@kya-desk/kya-core';
import type { RailToken, TokenRail } from '@kya-desk/kya-core';
import { Cis2Rail } from '@kya-desk/cis2-rail';
import { anchorDue } from './anchoring.js';
import { Desk } from './desk.js';
import { latestDrill } from './evidence-files.js';
import { loadDeskKey } from './keys.js';
import { REPO_ROOT, deskDataDir, evidenceLogPath, loadDotEnv } from './paths.js';
import { buildServer } from './server.js';
import { chainProofService, chainSignatureServices } from './services.js';
import { logMismatch, restoreFromEvidence } from './restore.js';
import { Watcher } from './watcher.js';
import { DeskStore } from './store.js';

/** FakeRail with a minted treasury and the issuer on its own allow list (the first governance step). */
async function fakeTreasury(governanceAccount: string): Promise<FakeRail> {
  const rail = new FakeRail({ governanceAccount });
  await rail.mint(yen(10_000_000));
  await rail.allow(governanceAccount);
  return rail;
}

/** The commit this Desk runs, read once at startup, and whether the tree had changes. */
function buildInfo(): { commit: string; dirty: boolean; startedAt: string } {
  const git = (args: string[]) =>
    execFileSync('git', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  let commit = 'unknown';
  let dirty = false;
  try {
    commit = git(['rev-parse', 'HEAD']);
    // Code changes only: the Desk itself writes to the evidence log under evidence/.
    dirty = git(['status', '--porcelain', '--untracked-files=no', '--', '.', ':!evidence']) !== '';
  } catch {
    // Not a git checkout: the status endpoint says so.
  }
  return { commit, dirty, startedAt: new Date().toISOString() };
}

/** KYA_CIS2_CONTRACT="<index>,<subindex>": the KYAJPY CIS-2 fallback contract instance. */
function cis2Contract(value: string | undefined): ContractAddress.Type {
  const m = /^(\d+),(\d+)$/.exec(value ?? '');
  if (!m) throw new Error('KYA_RAIL=cis2 needs KYA_CIS2_CONTRACT="<index>,<subindex>"');
  return ContractAddress.create(BigInt(m[1]!), BigInt(m[2]!));
}

/** The same contract as rail.switch and /kya/status name it: decimal strings. */
function cis2ContractJson(value: string | undefined): { index: string; subindex: string } {
  const c = cis2Contract(value);
  return { index: c.index.toString(), subindex: c.subindex.toString() };
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const client = createGrpcClient(config.grpc);
  const links = explorerLinks(config.explorer.ccdExplorer);
  const deskOps = loadDeskKey('desk-ops');
  const railKind = process.env.KYA_RAIL ?? 'fake';
  if (!['fake', 'plt', 'cis2'].includes(railKind)) {
    throw new Error(`KYA_RAIL must be fake, plt or cis2, got ${railKind}`);
  }
  // The chain rails keep the Desk's state file; FakeRail lives in memory.
  const onChain = railKind !== 'fake';
  const rail: TokenRail =
    railKind === 'plt'
      ? new PltRail({ client, links, tokenId: config.token.id, account: loadDeskKey('issuer') })
      : railKind === 'cis2'
        ? new Cis2Rail({
            client,
            links,
            contract: cis2Contract(process.env.KYA_CIS2_CONTRACT),
            tokenId: config.token.id,
            account: loadDeskKey('issuer'),
          })
        : await fakeTreasury(config.token.governanceAccount);

  const reader = RegistryReader.fromIndex(
    client,
    config.registry.contract.index,
    config.registry.contract.subindex,
  );
  const registryContract = ContractAddress.create(
    config.registry.contract.index,
    config.registry.contract.subindex,
  );
  const limiter = createRateLimiter(config.publicRateLimitPerSecond);
  const badges = new BadgeService({
    serviceUrl: config.registry.serviceUrl,
    network: config.network,
    limiter,
  });
  const dataDir = deskDataDir();
  // Listed agents are rebuilt from the evidence log, which outlives restarts. On FakeRail the
  // token effects (allow list, loads) are replayed too, since that rail lives in memory.
  const store = new DeskStore(
    onChain ? path.join(dataDir, `desk-state.${railKind}.json`) : undefined,
  );
  const evidence = new EvidenceLog(evidenceLogPath());
  // One log for every rail: refuse to write this rail's steps after another rail's or token's.
  const token: RailToken =
    railKind === 'plt'
      ? { rail: 'plt', network: config.network, tokenId: config.token.id }
      : railKind === 'cis2'
        ? {
            rail: 'cis2',
            network: config.network,
            contract: cis2ContractJson(process.env.KYA_CIS2_CONTRACT),
            // The fallback contract has one token, with the empty token id.
            tokenId: '',
          }
        : { rail: 'fake' };
  const mismatch = logMismatch(evidence.entries(), token);
  if (mismatch) throw new Error(mismatch);
  const restored = await restoreFromEvidence(
    evidence.entries(),
    store,
    rail,
    config.token.decimals,
  );
  console.log(
    `Restored ${restored.agents} listed agents and ${restored.loads} loads from the evidence log` +
      (restored.railReplayed ? ' (replayed on FakeRail)' : ''),
  );

  const desk = new Desk({
    config,
    links,
    registry: reader,
    badges,
    badgeOf: (agentId) => badgeOf(registryContract, agentId),
    rail,
    ...chainSignatureServices(client),
    proofs: chainProofService(client, links, config, deskOps, path.join(dataDir, 'audit-records')),
    evidence,
    store,
    anchorData: async (data) => (await registerData(client, links, deskOps, data)).ref,
  });

  // Warn below KYA_SPONSOR_MIN_CCD (default 2,000 CCD); checked every minute.
  // A listed agent revoked or gone from the registry: the Desk freezes its wallet.
  const watcher = new Watcher({
    onRegistryInactive: async (agentId, _status, agent) => {
      const r = await desk.registryInactive(agentId, agent);
      if (r)
        console.log(
          `[watcher] froze ${r.agentWallet} (${r.trigger.kind}): ${r.tx?.hash ?? 'already denied'}`,
        );
    },
    account: deskOps.address.address,
    balanceOf: async (account) =>
      (await client.getAccountInfo(AccountAddress.fromBase58(account))).accountAmount
        .microCcdAmount,
    minimumMicroCcd: BigInt(Number(process.env.KYA_SPONSOR_MIN_CCD ?? 2000) * 1_000_000),
    warn: (m) => console.warn(`[watcher] ${m}`),
    agents: {
      listed: () =>
        store
          .agents()
          .filter((a) => a.status === 'active')
          .map((a) => ({
            agentId: a.agentId,
            wallet: a.agentWallet,
            cap: parseAmount(a.limits.balanceCap, config.token.decimals),
            label: `agent #${RegistryReader.tokenIdToNumber(a.agentId)}`,
            // Tier 3 sellers are receive-only (cap 0): being paid is their purpose.
            checkCap: a.tier !== 3,
          })),
      balanceOf: (wallet) =>
        rail.kind === 'fake'
          ? rail.balanceOf(wallet)
          : limiter.schedule(() => rail.balanceOf(wallet)),
      format: (v) => formatYen(v, config.token.decimals),
      // Chain reads go through the Desk's limiter (2 requests a second); FakeRail's are local.
      isAllowed: (wallet) =>
        rail.kind === 'fake'
          ? rail.isAllowed(wallet)
          : limiter.schedule(() => rail.isAllowed(wallet)),
      isDenied: (wallet) =>
        rail.kind === 'fake'
          ? rail.isDenied(wallet)
          : limiter.schedule(() => rail.isDenied(wallet)),
      registry: (agentId) => limiter.schedule(() => reader.agentOf(agentId)),
      badgeValid: async (agentId) =>
        (await badges.check(badgeOf(registryContract, agentId), agentId, { fresh: true }))
          .badgeValid,
      card: (uri, hash) => readAgentCard(uri, hash, limiter),
    },
  });
  // Registry status and the two lists every 5 s; badge, card, balances and desk-ops every minute.
  watcher.start();
  // Every minute: an approval past its expiry is offboarded (off the allow list, may apply again).
  const expiry = setInterval(() => {
    desk
      .expireDue()
      .then((done) => {
        for (const r of done)
          console.log(
            `[expiry] offboarded ${r.agentWallet}: ${r.tx?.hash ?? 'not on the allow list'}`,
          );
      })
      .catch((e: unknown) =>
        console.warn(`[expiry] ${e instanceof Error ? e.message : String(e)}`),
      );
  }, 60_000);
  expiry.unref();

  // The log's head goes on chain after each drill and once a day (desk-ops pays 45 bytes of
  // RegisterData). On by default on a chain rail; KYA_ANCHOR_HEAD=on|off overrides.
  const anchoring = (process.env.KYA_ANCHOR_HEAD ?? (rail.kind === 'fake' ? 'off' : 'on')) === 'on';
  if (anchoring) {
    let busy = false;
    const anchorTimer = setInterval(() => {
      if (busy) return;
      const last = desk.lastHeadAnchor();
      const reason = anchorDue({
        now: new Date(),
        head: evidence.entries().at(-1),
        lastAnchor: last,
        drill: latestDrill(path.join(REPO_ROOT, 'evidence')),
      });
      if (!reason) return;
      busy = true;
      desk
        .anchorHead(reason)
        .then((a) =>
          console.log(
            `[anchor] head seq ${a.payload.head.seq} anchored (${reason}): ${a.payload.tx.hash}`,
          ),
        )
        .catch((e: unknown) =>
          console.warn(`[anchor] ${e instanceof Error ? e.message : String(e)}`),
        )
        .finally(() => {
          busy = false;
        });
    }, 60_000);
    anchorTimer.unref();
  }

  const server = buildServer({
    sponsorBudget: () => watcher.sponsorBudget(),
    agentView: (agentId) => watcher.agentView(agentId),
    desk,
    store,
    evidence,
    rail,
    network: config.network,
    build: buildInfo(),
    evidenceLog: path.relative(REPO_ROOT, evidenceLogPath()),
    token,
    logger: process.env.KYA_DESK_LOG === '1',
  });
  const port = Number(process.env.KYA_DESK_PORT ?? 8410);
  const address = await server.listen({ host: '127.0.0.1', port });
  console.log(
    `KYA Desk on ${address} (${config.network}, ${rail.kind} rail, desk-ops ${deskOps.address.address})`,
  );
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
