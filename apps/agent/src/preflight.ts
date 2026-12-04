/**
 * Read-only preflight for the first paid call over x402: `pnpm --filter @kya-desk/agent preflight`.
 * It answers "can the buyer pay the seller right now?" before anyone runs a paid call. It loads no
 * key, signs nothing and writes nothing. Exit code 1 when any check fails.
 *
 * Two modes, from KYA_X402_ASSET, the setting the agent, seller and facilitator read:
 * - KYAJPY (outcome 1): the Desk runs the plt rail and lists both agents (active, same wallet, not
 *   expired); the token exists on chain with the configured decimals, is not paused and has its
 *   allow list on; the buyer and seller wallets are on the allow list and off the deny list; the
 *   buyer holds one payment; the fee sponsor has CCD; the local seller and facilitator run with
 *   KYAJPY.
 * - CCD (the CIS-2 fallback route, where payments stay in CCD): the Desk runs an on-chain rail
 *   (cis2 or plt) and lists both agents; the buyer holds one payment in CCD; the sponsor has CCD;
 *   the seller and facilitator run with CCD. CCD has no lists, so there are no token checks.
 * Chain reads are spaced so the public node sees at most 2 requests a second.
 */
import type { Address, TokenInfo } from '@kya-desk/kya-core';

export interface PreflightCheck {
  id: string;
  passed: boolean;
  detail: string;
}

/** The token reads the preflight needs: kya-core's PltRail (read-only) or FakeRail in tests. */
export interface TokenReads {
  info(): Promise<TokenInfo>;
  balanceOf(account: Address): Promise<bigint>;
  isAllowed(account: Address): Promise<boolean>;
  isDenied(account: Address): Promise<boolean>;
}

export interface PreflightDeps {
  asset: string;
  decimals: number;
  /** One payment, in the token's smallest unit. */
  price: bigint;
  buyer: { number: number; agentId: string; wallet: Address };
  seller: { number: number; agentId: string; wallet: Address };
  sponsor: Address;
  /** An account's available CCD, in microCCD. */
  ccdOf(account: Address): Promise<bigint>;
  /** At least this much CCD (microCCD) for the sponsor to pass. */
  minSponsorCcd: bigint;
  token: TokenReads;
  /** GET on a local service; undefined when it does not answer. */
  getJson(url: string): Promise<unknown>;
  deskUrl: string;
  sellerUrl: string;
  facilitatorUrl: string;
  now: () => Date;
}

/** A value from a JSON answer, as text. */
const text = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? String(v)
    : (JSON.stringify(v) ?? 'none');

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

async function tryRead<T>(
  read: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  try {
    return { ok: true, value: await read() };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : text(e) };
  }
}

export async function runPreflight(
  d: PreflightDeps,
): Promise<{ ok: boolean; checks: PreflightCheck[] }> {
  const checks: PreflightCheck[] = [];
  const add = (id: string, passed: boolean, detail: string) => checks.push({ id, passed, detail });

  // 1. The Desk: rail and listings.
  const status = obj(await d.getJson(`${d.deskUrl}/kya/status`));
  const ccd = d.asset.toUpperCase() === 'CCD';
  // The paid call follows the switch: KYAJPY needs the plt rail; CCD (fallback) any chain rail.
  const rails = ccd ? ['cis2', 'plt'] : ['plt'];
  add(
    'desk.rail',
    typeof status.rail === 'string' && rails.includes(status.rail),
    status.rail === undefined
      ? `the Desk at ${d.deskUrl} did not answer /kya/status`
      : `the Desk runs the ${text(status.rail)} rail at ${text(status.commit ?? '?').slice(0, 7)}${status.dirty === false ? '' : ' (local changes)'}; the loop needs ${rails.join(' or ')}`,
  );
  for (const [role, who] of [
    ['buyer', d.buyer],
    ['seller', d.seller],
  ] as const) {
    const listing = obj(obj(await d.getJson(`${d.deskUrl}/kya/agents/${who.agentId}`)).agent);
    const expiresAt = obj(listing.limits).expiresAt;
    const expired = typeof expiresAt === 'string' && Date.parse(expiresAt) <= d.now().getTime();
    const ok = listing.status === 'active' && listing.agentWallet === who.wallet && !expired;
    add(
      `desk.lists${role === 'buyer' ? 'Buyer' : 'Seller'}`,
      ok,
      listing.status === undefined
        ? `the Desk does not list ${role} #${who.number}`
        : `${role} #${who.number}: ${text(listing.status)}, Tier ${text(listing.tier)}, wallet ${listing.agentWallet === who.wallet ? 'matches' : `is ${text(listing.agentWallet)}, expected ${who.wallet}`}${expired ? `, expired at ${expiresAt}` : typeof expiresAt === 'string' ? `, until ${expiresAt}` : ''}`,
    );
  }

  if (ccd) {
    // CCD has no allow or deny list: only the buyer's balance.
    const held = await tryRead(() => d.ccdOf(d.buyer.wallet));
    add(
      'buyer.balance',
      held.ok && held.value >= d.price,
      held.ok
        ? `the buyer holds ${Number(held.value) / 1e6} CCD; one payment is ${Number(d.price) / 1e6} CCD (the sponsor pays the fee)`
        : `could not read: ${held.reason}`,
    );
  } else {
    // 2. The token on chain.
    const info = await tryRead(() => d.token.info());
    if (!info.ok) {
      add('token.exists', false, `${d.asset} could not be read on chain: ${info.reason}`);
    } else {
      const t = info.value;
      add(
        'token.exists',
        t.decimals === d.decimals,
        `${t.tokenId} on chain, ${t.decimals} decimals${t.decimals === d.decimals ? '' : `, expected ${d.decimals}`}`,
      );
      add(
        'token.notPaused',
        !t.paused,
        t.paused ? `${t.tokenId} is paused` : `${t.tokenId} is not paused`,
      );
      add(
        'token.allowListOn',
        t.allowList,
        t.allowList
          ? 'the allow list is on'
          : 'the allow list is off: the token would not enforce listings',
      );
    }

    // 3. The two wallets on the token's lists, and the buyer's balance. Without the token, an
    // account reads as on no list, which would pass "not denied": skip these instead.
    if (!info.ok) {
      for (const id of [
        'buyer.allowed',
        'buyer.notDenied',
        'seller.allowed',
        'seller.notDenied',
        'buyer.balance',
      ]) {
        add(id, false, `skipped: ${d.asset} is not readable on chain`);
      }
    } else {
      for (const [role, who] of [
        ['buyer', d.buyer],
        ['seller', d.seller],
      ] as const) {
        const allowed = await tryRead(() => d.token.isAllowed(who.wallet));
        add(
          `${role}.allowed`,
          allowed.ok && allowed.value,
          allowed.ok
            ? `${who.wallet} is ${allowed.value ? '' : 'not '}on the ${d.asset} allow list`
            : `could not read: ${allowed.reason}`,
        );
        const denied = await tryRead(() => d.token.isDenied(who.wallet));
        add(
          `${role}.notDenied`,
          denied.ok && !denied.value,
          denied.ok
            ? `${who.wallet} is ${denied.value ? '' : 'not '}on the ${d.asset} deny list`
            : `could not read: ${denied.reason}`,
        );
      }
      const balance = await tryRead(() => d.token.balanceOf(d.buyer.wallet));
      add(
        'buyer.balance',
        balance.ok && balance.value >= d.price,
        balance.ok
          ? `the buyer holds ${balance.value} (smallest unit); one payment is ${d.price}`
          : `could not read: ${balance.reason}`,
      );
    }
  }

  // 4. The fee sponsor.
  const sponsorCcd = await tryRead(() => d.ccdOf(d.sponsor));
  add(
    'sponsor.ccd',
    sponsorCcd.ok && sponsorCcd.value >= d.minSponsorCcd,
    sponsorCcd.ok
      ? `the sponsor ${d.sponsor} has ${Number(sponsorCcd.value) / 1e6} CCD; at least ${Number(d.minSponsorCcd) / 1e6} needed`
      : `could not read: ${sponsorCcd.reason}`,
  );

  // 5. The local seller and facilitator run with the same asset.
  const seller = obj(await d.getJson(`${d.sellerUrl}/health`));
  add(
    'seller.asset',
    seller.asset === d.asset && seller.payTo === d.seller.wallet,
    seller.asset === undefined
      ? `the seller at ${d.sellerUrl} did not answer`
      : `the seller sells in ${text(seller.asset)} to ${text(seller.payTo)}`,
  );
  const facilitator = obj(await d.getJson(`${d.facilitatorUrl}/health`));
  add(
    'facilitator.asset',
    facilitator.asset === d.asset && facilitator.sponsor === d.sponsor,
    facilitator.asset === undefined
      ? `the facilitator at ${d.facilitatorUrl} did not answer`
      : `the facilitator sponsors ${text(facilitator.asset)} from ${text(facilitator.sponsor)}`,
  );

  return { ok: checks.every((c) => c.passed), checks };
}
