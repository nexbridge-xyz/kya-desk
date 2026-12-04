/**
 * Live entry for the read-only preflight (see preflight.ts). No key is loaded. Run it with the
 * same KYA_X402_ASSET as the seller, facilitator and agent: KYAJPY, or CCD on the fallback route.
 */
import { AccountAddress } from '@concordium/web-sdk';
import {
  PltRail,
  TESTNET_ACCOUNTS,
  TESTNET_AGENTS,
  createGrpcClient,
  explorerLinks,
  loadConfig,
  loadDotEnv,
} from '@kya-desk/kya-core';
import type { TokenReads } from './preflight.js';
import { runPreflight } from './preflight.js';
import { loadAgentSettings } from './config.js';

/** Space public-node reads at least 500 ms apart: at most 2 requests a second. */
function spaced<T extends object>(target: T): T {
  let next = 0;
  const wait = async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + 500;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  };
  return new Proxy(target, {
    get(t, key, receiver) {
      const v: unknown = Reflect.get(t, key, receiver);
      if (typeof v !== 'function') return v;
      return async (...args: unknown[]) => {
        await wait();
        return (v as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
}

async function main(): Promise<void> {
  loadDotEnv();
  const kya = loadConfig();
  const settings = loadAgentSettings(kya);
  const client = createGrpcClient(kya.grpc);
  const rail = new PltRail({
    client,
    links: explorerLinks(kya.explorer.ccdExplorer),
    tokenId: kya.token.id,
  });
  // Read only in KYAJPY mode; CCD has no token lists.
  const token: TokenReads = spaced({
    info: () => rail.info(),
    balanceOf: (a: string) => rail.balanceOf(a),
    isAllowed: (a: string) => rail.isAllowed(a),
    isDenied: (a: string) => rail.isDenied(a),
  });
  const chain = spaced({
    ccdOf: async (account: string) =>
      (await client.getAccountInfo(AccountAddress.fromBase58(account))).accountAvailableBalance
        .microCcdAmount,
  });
  const local = (name: string, fallback: string) =>
    (process.env[name] ?? fallback).replace(/\/+$/, '');
  const result = await runPreflight({
    asset: settings.asset,
    decimals: settings.decimals,
    // One payment: the seller's price equals the agent's per-payment cap in both modes
    // (¥5 KYAJPY, or 0.05 CCD on the fallback route).
    price: settings.maxPerPayment,
    buyer: TESTNET_AGENTS.buyer,
    seller: TESTNET_AGENTS.seller,
    sponsor: TESTNET_ACCOUNTS['desk-ops'],
    ccdOf: (account) => chain.ccdOf(account),
    minSponsorCcd: 1_000_000n,
    token,
    getJson: async (url) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(3_000) });
        return await res.json();
      } catch {
        return undefined;
      }
    },
    deskUrl: settings.deskUrl,
    sellerUrl: local('KYA_SELLER_URL', 'http://127.0.0.1:8411'),
    facilitatorUrl: local('KYA_FACILITATOR_URL', 'http://127.0.0.1:8412'),
    now: () => new Date(),
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
