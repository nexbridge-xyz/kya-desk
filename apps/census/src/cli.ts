/**
 * Runs the census against the testnet Agent Registry and writes:
 * - evidence/census-<date>.json: the counts, the criteria, and one line per agent (token number,
 *   status, wallet kind, where it stopped). No addresses, card URLs or service messages.
 * - evidence/local/census-<date>.full.json (git-ignored): every check with its detail.
 *
 * Uses no keys. Every request to a public endpoint (the gRPC node, the badge service) goes
 * through a limiter of at most 2 a second per endpoint, and results are cached in
 * evidence/local/census-cache.json, so a rerun on the same day costs few requests.
 * The date is the JST date the run started.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AccountAddress } from '@concordium/web-sdk';
import {
  BadgeService,
  REPO_ROOT,
  RegistryReader,
  TESTNET_AGENTS,
  badgeOf,
  createGrpcClient,
  createRateLimiter,
  loadConfig,
  loadDotEnv,
} from '@kya-desk/kya-core';
import type { BadgeCheck, RegistryAgent } from '@kya-desk/kya-core';
import { FileCache, cached } from './cache.js';
import { CENSUS_CHECKS, findNewest, judgeAgent, summarize } from './census.js';
import type { AgentResult, CensusSources } from './census.js';

const PER_SECOND = 2;
const TTL_HOURS = Number(process.env.KYA_CENSUS_TTL_HOURS ?? 6);

/** The node's answer for an address with no account: gRPC status NOT_FOUND. */
function isNotFound(err: unknown): boolean {
  const code = (err as { code?: unknown }).code;
  return code === 'NOT_FOUND' || code === 5;
}

/** Three tries with a pause, for a node or service that drops a request now and then. */
async function retry<T>(what: string, f: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await f();
    } catch (err) {
      if (attempt >= 3) throw err;
      console.warn(
        `${what}: attempt ${attempt} failed (${err instanceof Error ? err.message : String(err)}); retrying`,
      );
      await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
}

function jstDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(d);
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const started = new Date();
  const date = jstDate(started);
  const client = createGrpcClient(config.grpc);
  const reader = RegistryReader.fromIndex(
    client,
    config.registry.contract.index,
    config.registry.contract.subindex,
  );
  const grpcLimit = createRateLimiter(PER_SECOND);
  const badgeLimit = createRateLimiter(PER_SECOND);
  const badges = new BadgeService({
    serviceUrl: config.registry.serviceUrl,
    network: 'testnet',
    limiter: badgeLimit,
    cacheMs: 0,
  });
  const cache = new FileCache(
    path.join(REPO_ROOT, 'evidence/local/census-cache.json'),
    TTL_HOURS * 3_600_000,
  );
  let requests = 0;

  const agentOf = cached(
    cache,
    `agent:${config.registry.contract.index}`,
    (n: bigint) => n.toString(),
    (n: bigint) =>
      retry(`agentOf ${n}`, () =>
        grpcLimit.schedule(() => {
          requests++;
          return reader.agentOf(RegistryReader.tokenIdFromNumber(n));
        }),
      ),
    // A missing token number is never cached, so new registrations are always found.
    (a: RegistryAgent | undefined) => (!a ? 'no' : a.status === 'revoked' ? 'forever' : 'ttl'),
  );

  const askBadgeUncached = async (
    agent: RegistryAgent,
    opts: { timeoutMs?: number },
  ): Promise<BadgeCheck | undefined> => {
    const ask = () => {
      requests++;
      return badges.check(badgeOf(reader.contract, agent.agentId), agent.agentId, {
        fresh: true,
        ...opts,
      });
    };
    try {
      // The patient ask is a single request; the first one gets three tries for a dropped call.
      return await (opts.timeoutMs !== undefined ? ask() : retry(`badge ${agent.agentId}`, ask));
    } catch (err) {
      console.warn(
        `badge ${agent.agentId}: no answer (${err instanceof Error ? err.message : String(err)})`,
      );
      return undefined;
    }
  };
  const badgeCaches = {
    badge: cached(
      cache,
      'badge',
      (a: { agent: RegistryAgent }) => a.agent.agentId,
      (a: { agent: RegistryAgent; opts: { timeoutMs?: number } }) =>
        askBadgeUncached(a.agent, a.opts),
      (b: BadgeCheck | undefined) => (b ? 'ttl' : 'no'),
    ),
    'badge-retry': cached(
      cache,
      'badge-retry',
      (a: { agent: RegistryAgent }) => a.agent.agentId,
      (a: { agent: RegistryAgent; opts: { timeoutMs?: number } }) =>
        askBadgeUncached(a.agent, a.opts),
      (b: BadgeCheck | undefined) => (b ? 'ttl' : 'no'),
    ),
  };
  const askBadge = (
    kind: keyof typeof badgeCaches,
    agent: RegistryAgent,
    opts: { timeoutMs?: number },
  ) => badgeCaches[kind]({ agent, opts });

  const sources: CensusSources = {
    agentOf,
    accountExists: cached(
      cache,
      'account',
      (address: string) => address,
      (address: string) =>
        retry(`account ${address.slice(0, 8)}…`, () =>
          grpcLimit.schedule(async () => {
            requests++;
            try {
              await client.getAccountInfo(AccountAddress.fromBase58(address));
              return true;
            } catch (err) {
              if (isNotFound(err)) return false;
              throw err;
            }
          }),
        ),
      (exists: boolean) => (exists ? 'forever' : 'ttl'),
    ),
    // Cached as before: the first answer under 'badge', the patient second ask (CARD_FETCH_RETRY,
    // run by agentTier1Checks) under 'badge-retry'. A missing answer is never cached.
    checkBadge: async (agent: RegistryAgent, opts: { timeoutMs?: number }) => {
      const retried = opts.timeoutMs !== undefined;
      const answer = await askBadge(retried ? 'badge-retry' : 'badge', agent, opts);
      if (!answer) throw new Error('the badge service did not answer');
      return answer;
    },
  };

  // The newest token number, starting from the newest one the cache already knows.
  const known = BigInt(cache.get<string>('newest')?.value ?? '0');
  const newest = await findNewest(async (n) => (await agentOf(n)) !== undefined, known);
  cache.set('newest', newest.toString(), true);
  console.log(
    `Registry <${config.registry.contract.index},${config.registry.contract.subindex}>: token numbers 0 to ${newest}.`,
  );

  const results: AgentResult[] = [];
  try {
    for (let n = 0n; n <= newest; n++) {
      const agent = await agentOf(n);
      if (agent) results.push(await judgeAgent(n, agent, sources));
      if (n % 100n === 0n) {
        console.log(
          `  ${n}/${newest}: ${results.filter((r) => r.passed).length} pass so far, ${requests} requests`,
        );
      }
    }
  } finally {
    cache.save();
  }

  const finished = new Date();
  const summary = summarize(results);
  const ours = Object.entries(TESTNET_AGENTS).map(([role, a]) => {
    const r = results.find((x) => x.agentId === a.agentId);
    return { role, ...(r ?? { tokenNumber: String(a.number), passed: false, note: 'not found' }) };
  });
  const oldest = cache.oldestHitAt();
  const meta = {
    kind: 'census',
    network: config.chainId,
    registry: `<${config.registry.contract.index},${config.registry.contract.subindex}>`,
    badgeService: `${config.registry.serviceUrl}/v1/check-badge/<badge>?network=testnet`,
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    /** Results reused from the cache were read from the chain or the badge service at this time or later. */
    oldestDataReadAt: oldest ? new Date(oldest).toISOString() : started.toISOString(),
    newestTokenNumber: newest.toString(),
    question: 'How many agents in the testnet Agent Registry would pass Tier 1 today?',
    checks: {
      'registry.found':
        'kya-core registryChecks(), as the Desk: the token id is in the CIS-8004 registry.',
      'registry.active': 'kya-core registryChecks(), as the Desk: Active, not revoked.',
      'wallet.registered':
        'kya-core walletRegisteredCheck(), as the Desk: the registry must name an agentWallet (CIS-8004); there is no owner-account stand-in.',
      'wallet.account':
        'Census only: the wallet is an account on chain (getAccountInfo). It stands in for wallet.challenge, which needs the agent to sign and can only pass for an account.',
      'badge.valid':
        "kya-core badgeValidCheck(), as the Desk, on the badge service's answer for badgeOf(registry, token id).",
    },
    order: CENSUS_CHECKS,
    notChecked:
      'wallet.challenge (the agent must sign a one-time Desk challenge when it applies), wallet.notDenied (no agent here is on the KYAJPY deny list) and selfServe.dailyCap (a Desk quota, not a property of the agent).',
    method: [
      'Checks run in the order above and stop at the first failure, so later counts cover only agents that passed the earlier checks.',
      'Card fetch failures: when the badge answer has card_fetched false, the badge is asked again once, 3 s later, with a 45 s timeout instead of 15 s. The second answer counts. If the card still cannot be fetched, the badge does not verify and the agent counts under badge.valid, as the Desk would refuse it. summary.cardFetch gives the numbers.',
      'No answer from the badge service after three tries counts as not valid, as in the Desk (summary.badgeUnreachable).',
      `Requests: at most 2 a second per public endpoint (gRPC node, badge service). Cache: revoked agents and existing accounts for good, other results for ${TTL_HOURS} hours.`,
    ],
    requestsThisRun: requests,
  };

  mkdirSync(path.join(REPO_ROOT, 'evidence/local'), { recursive: true });
  // Committed: totals, method and our own agents. Rows for other teams' agents stay local.
  const out = path.join(REPO_ROOT, `evidence/census-${date}.json`);
  const local = path.join(REPO_ROOT, `evidence/local/census-${date}.full.json`);
  writeFileSync(
    out,
    JSON.stringify(
      {
        ...meta,
        summary,
        ourAgents: ours,
        otherAgents: `Per-agent rows for the other ${results.length - ours.length} agents are kept out of the repository (evidence/local/census-${date}.full.json): they belong to other teams.`,
      },
      null,
      2,
    ) + '\n',
  );
  writeFileSync(local, JSON.stringify({ ...meta, summary, agents: results }, null, 2) + '\n');

  console.log(
    `\n${summary.passTier1} of ${summary.registered} registered agents would pass Tier 1 today (without the wallet challenge).`,
  );
  console.log(`  active ${summary.active}, revoked ${summary.revoked}`);
  console.log(`  stopped at: ${JSON.stringify(summary.stoppedAt)}`);
  console.log(
    `  dedicated wallet among those that pass: ${summary.passWithDedicatedWallet}; card fetch retried ${summary.cardFetch.retried}, recovered ${summary.cardFetch.recovered}`,
  );
  console.log(
    `  ${requests} requests in ${Math.round((finished.getTime() - started.getTime()) / 1000)} s`,
  );
  console.log(`Written to ${path.relative(REPO_ROOT, out)}`);
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
