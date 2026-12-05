/**
 * The live checker for "Check an agent": kya-core's own Tier 1 code, run in the browser against
 * public Concordium testnet (the registry over gRPC-web, the badge REST service). Loaded only when
 * someone runs a check. Every request goes through one spaced fetch: at most two a second (550 ms apart).
 */
import { spacedFetch } from './check-agent.js';
import type { AgentCheckRun, Checker } from './check-agent.js';

export async function liveChecker(): Promise<Checker> {
  const [{ ConcordiumGRPCWebClient, ContractAddress }, kya, { TESTNET_DEFAULTS }] =
    await Promise.all([
      import('@concordium/web-sdk'),
      import('@kya-desk/kya-core/browser'),
      import('@kya-desk/kya-core/config'),
    ]);
  const fetch = spacedFetch(globalThis.fetch.bind(globalThis), 550);
  const { host, port } = TESTNET_DEFAULTS.grpc;
  const client = new ConcordiumGRPCWebClient(`https://${host}`, port, { fetch });
  const c = TESTNET_DEFAULTS.registry.contract;
  const registry = ContractAddress.create(c.index, c.subindex);
  const reader = new kya.RegistryReader(client, registry);
  const badgeUrl = (agentId: string) =>
    `${TESTNET_DEFAULTS.registry.serviceUrl}/v1/check-badge/${encodeURIComponent(
      kya.badgeOf(registry, agentId),
    )}?network=${TESTNET_DEFAULTS.network}`;

  return {
    async check(agentId: string): Promise<AgentCheckRun> {
      const agent = await reader.agentOf(agentId);
      const r = await kya.agentTier1Checks(
        agentId,
        agent,
        {
          badgeUrl,
          // The same answer the Desk's BadgeService builds, through the spaced fetch.
          checkBadge: async (id, opts) => {
            const url = badgeUrl(id);
            const res = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000) });
            const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
            return {
              agentId: id,
              badgeValid: res.status === 200 && body?.badge_valid === true,
              checkedAt: new Date().toISOString(),
              details: body ?? { httpStatus: res.status },
              source: url,
            };
          },
        },
        { stopAtFirstFailure: true },
      );
      const checks = [...r.checks];
      const stopped = !r.checks.some((x) => x.id === 'badge.valid');
      // Tier 1 does not require a dedicated wallet; the check only notes it. No request needed.
      // Not added after a stop: a stopped run shows only the checks that ran.
      if (!stopped && r.wallet) {
        checks.push(kya.dedicatedWalletCheck(r.wallet, agent?.ownerAccount, false));
      }
      return {
        agentId,
        checks,
        stopped,
        checkedAt: new Date().toISOString(),
      };
    },
  };
}
