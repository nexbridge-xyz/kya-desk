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
import { AccountAddress, tokenAddressToBase58 } from '@concordium/web-sdk';
import {
  BadgeService,
  REPO_ROOT,
  RegistryReader,
  TESTNET_AGENTS,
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
    (a: RegistryAgent | undefined) => (a?.status === 'revoked' ? 'forever' : 'ttl'),
  );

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
    badge: cached(
      cache,
      'badge',
      (agent: RegistryAgent) => agent.agentId,
      async (agent: RegistryAgent): Promise<BadgeCheck | undefined> => {
        const badge = tokenAddressToBase58({ contract: reader.contract, id: agent.agentId });
        try {
          return await retry(`badge ${agent.agentId}`, () => {
            requests++;
            return badges.check(badge, agent.agentId, { fresh: true });
          });
        } catch (err) {
          console.warn(
            `badge ${agent.agentId}: no answer (${err instanceof Error ? err.message : String(err)})`,
          );
          return undefined;
        }
      },
      (b: BadgeCheck | undefined) => (b ? 'ttl' : 'no'),
    ),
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
    return {
      role,
      tokenNumber: String(a.number),
      passed: r?.passed ?? false,
      ...(r?.failedAt ? { failedAt: r.failedAt } : {}),
    };
  });
  const meta = {
    kind: 'census',
    network: config.chainId,
    registry: `<${config.registry.contract.index},${config.registry.contract.subindex}>`,
    badgeService: `${config.registry.serviceUrl}/v1/check-badge/<badge>?network=testnet`,
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    newestTokenNumber: newest.toString(),
    question: 'How many agents in the testnet Agent Registry would pass Tier 1 today?',
    checks: {
      'registry.active': 'Active in the CIS-8004 registry (not revoked).',
      'wallet.registered': 'The registry names an agentWallet for the agent.',
      'wallet.account': 'That wallet is an account on chain (getAccountInfo).',
      'badge.valid': 'The hosted badge service returns badge_valid: true.',
    },
    order: CENSUS_CHECKS,
    notChecked:
      'The last Tier 1 check, the agent wallet signing a one-time Desk challenge, needs the agent itself. An agent counted as passing still has to sign when it applies.',
    method:
      'Checks run in order and stop at the first failure, so later counts cover only agents that passed the earlier checks. Requests: at most 2 a second per public endpoint. Revoked agents and existing accounts are cached for good; other results for ' +
      `${TTL_HOURS} hours.`,
    requestsThisRun: requests,
    includesOurAgents: ours,
  };

  mkdirSync(path.join(REPO_ROOT, 'evidence/local'), { recursive: true });
  const out = path.join(REPO_ROOT, `evidence/census-${date}.json`);
  writeFileSync(
    out,
    JSON.stringify(
      {
        ...meta,
        summary,
        passing: results.filter((r) => r.passed).map((r) => r.tokenNumber),
        agents: results.map((r) => ({
          n: r.tokenNumber,
          status: r.status,
          wallet: r.wallet,
          passed: r.passed,
          ...(r.failedAt ? { failedAt: r.failedAt } : {}),
          ...(r.badgeChecksFailed?.length ? { badgeChecksFailed: r.badgeChecksFailed } : {}),
        })),
      },
      null,
      2,
    ) + '\n',
  );
  writeFileSync(
    path.join(REPO_ROOT, `evidence/local/census-${date}.full.json`),
    JSON.stringify({ ...meta, summary, agents: results }, null, 2) + '\n',
  );

  console.log(
    `\n${summary.passTier1} of ${summary.registered} registered agents would pass Tier 1 today (without the wallet challenge).`,
  );
  console.log(`  active ${summary.active}, revoked ${summary.revoked}`);
  console.log(`  stopped at: ${JSON.stringify(summary.stoppedAt)}`);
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
