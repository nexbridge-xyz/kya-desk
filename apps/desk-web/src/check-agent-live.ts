/**
 * The live checker for "Check an agent": kya-core's own Tier 1 code, run in the browser against
 * public Concordium testnet (the registry over gRPC-web, the badge REST service). Loaded only when
 * someone runs a check. Every request goes through one spaced fetch: at most two a second (550 ms apart).
 * Also reads the agent wallet on the contract token's allow and deny lists (one listStatus view).
 */
import { spacedFetch } from './check-agent.js';
import type { AgentCheckRun, Checker, WalletLists } from './check-agent.js';
import { CIS2_CONTRACT_NAME, decodeListStatusOne, encodeListStatusOne } from './contract-lists.js';

/**
 * `token` is the contract token whose allow and deny lists are read (from the snapshot's
 * /kya/status); without one, the lists are not read.
 */
export async function liveChecker(token?: {
  index: string | number;
  subindex: string | number;
}): Promise<Checker> {
  const [
    {
      AccountAddress,
      ConcordiumGRPCWebClient,
      ContractAddress,
      ContractName,
      EntrypointName,
      Parameter,
      ReceiveName,
      ReturnValue,
    },
    kya,
    { TESTNET_DEFAULTS },
  ] = await Promise.all([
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

  const tokenContract = token
    ? ContractAddress.create(BigInt(token.index), BigInt(token.subindex))
    : undefined;
  const contractLabel = token ? `<${token.index},${token.subindex}>` : undefined;

  /** One read-only invoke of the contract's listStatus view for the wallet. */
  async function listsOf(wallet: string): Promise<WalletLists> {
    if (!tokenContract || !contractLabel) {
      return { wallet, error: 'the snapshot names no contract token' };
    }
    try {
      const param = encodeListStatusOne(AccountAddress.fromBase58(wallet).decodedAddress);
      const result = await client.invokeContract({
        contract: tokenContract,
        method: ReceiveName.create(
          ContractName.fromString(CIS2_CONTRACT_NAME),
          EntrypointName.fromString('listStatus'),
        ),
        parameter: Parameter.fromBuffer(param.buffer.slice(0) as ArrayBuffer),
      });
      if (result.tag !== 'success' || !result.returnValue) {
        return { wallet, contract: contractLabel, error: 'the contract did not answer listStatus' };
      }
      const s = decodeListStatusOne(Uint8Array.from(ReturnValue.toBuffer(result.returnValue)));
      return { wallet, contract: contractLabel, ...s };
    } catch (err) {
      return {
        wallet,
        contract: contractLabel,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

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
      // On-chain state, read whenever the registry gives a wallet, also after a stop.
      const wallet = agent?.agentWallet;
      const lists = wallet ? await listsOf(wallet) : undefined;
      return {
        agentId,
        checks,
        stopped,
        ...(lists ? { lists } : {}),
        checkedAt: new Date().toISOString(),
      };
    },
  };
}
