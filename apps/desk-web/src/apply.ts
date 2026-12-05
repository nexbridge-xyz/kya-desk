/**
 * The apply page's logic, kept apart from React so it can be tested. The page uses only the
 * Desk's POST /kya/apply and POST /kya/complete; it never asks for a private key or seed phrase.
 */
import { toDecimalString } from '@kya-desk/kya-core/amount';
import { TESTNET_DEFAULTS } from '@kya-desk/kya-core/config';
import type { DecisionRecord, EvidenceEntry, TxRef } from './api.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const C = TESTNET_DEFAULTS;

/**
 * Tier 1 self-serve limits, from kya-core's TESTNET_DEFAULTS (the Desk's defaults; never
 * loadConfig(), which reads process.env). Amounts are decimal strings like "500.00". Today's
 * count comes from the Desk itself (GET /kya/self-serve).
 */
export const SELF_SERVE = {
  firstLoad: toDecimalString(C.selfServe.firstLoad, C.token.decimals),
  maxNewAgentsPerDay: C.selfServe.maxNewAgentsPerDay,
  balanceCap: toDecimalString(C.tiers.tier1.balanceCap, C.token.decimals),
  validityDays: Math.round(C.tiers.tier1.maxValidityMs / DAY_MS),
} as const;

/** How the page names a day's zone: "JST" for Asia/Tokyo, otherwise the zone's name. */
export const zoneLabel = (timeZone: string): string =>
  timeZone === 'Asia/Tokyo' ? 'JST' : timeZone;

/** The Desk and the agent's MCP endpoint, from the same settings the proxy uses (vite.config.ts). */
export const DESK_URL: string =
  typeof __KYA_DESK_URL__ === 'string' ? __KYA_DESK_URL__ : 'http://127.0.0.1:8410';
export const AGENT_MCP_URL: string =
  typeof __KYA_AGENT_MCP_URL__ === 'string' ? __KYA_AGENT_MCP_URL__ : 'http://127.0.0.1:8413/mcp';

/**
 * Whether the page offers "Sign in Browser Wallet". KYA_BROWSER_WALLET=off at build or dev start
 * hides it, leaving the HTTP and MCP paths: the plan if the wallet path is not tested by 12/7.
 */
export const BROWSER_WALLET: boolean =
  typeof __KYA_BROWSER_WALLET__ === 'boolean' ? __KYA_BROWSER_WALLET__ : true;

/** "1679", "#1679" or the 16-hex registry token id, as the Desk accepts them. */
export function agentInputOk(value: string): boolean {
  const v = value.trim();
  return /^[0-9a-f]{16}$/.test(v) || /^#?\d{1,19}$/.test(v);
}

/** The decision the Desk logged for this application, if it has decided. */
export function decisionFor(
  entries: readonly EvidenceEntry[],
  applicationId: string,
): { seq: number; record: DecisionRecord } | undefined {
  for (const e of entries) {
    if (e.kind !== 'decision') continue;
    const p = e.payload as { applicationId?: unknown; record?: DecisionRecord };
    if (p.applicationId === applicationId && p.record) return { seq: e.seq, record: p.record };
  }
  return undefined;
}

/** The first load the Desk logged for this application: its amount and transaction. */
export function loadFor(
  entries: readonly EvidenceEntry[],
  applicationId: string,
): { amount: string; hash: string } | undefined {
  for (const e of entries) {
    if (e.kind !== 'load') continue;
    const p = e.payload as { applicationId?: unknown; amount?: unknown; tx?: { hash?: unknown } };
    if (
      p.applicationId === applicationId &&
      typeof p.amount === 'string' &&
      typeof p.tx?.hash === 'string'
    ) {
      return { amount: p.amount, hash: p.tx.hash };
    }
  }
  return undefined;
}

export interface TxRow {
  what: 'allow list' | 'first load' | 'transaction';
  amount?: string;
  tx: TxRef;
}

/**
 * Names each transaction of an approval. A Tier 1 decision makes at most two: the allow-list
 * entry and the first load (matched by hash against the load entry).
 */
export function txRows(record: DecisionRecord, load?: { amount: string; hash: string }): TxRow[] {
  return record.txs.map((tx) => {
    if (load && tx.hash === load.hash) return { what: 'first load', amount: load.amount, tx };
    return { what: record.tier === 1 ? 'allow list' : 'transaction', tx };
  });
}

/** The same flow as two curl calls. The signature is made by the agent, in its own process. */
export function curlExample(agent: string, applicationId?: string): string {
  const id = agent.trim() || '1679';
  return [
    '# 1. Ask for a challenge (Tier 1, self-serve)',
    `curl -s ${DESK_URL}/kya/apply \\`,
    "  -H 'content-type: application/json' \\",
    `  -d '{"agentId":"${id}","tier":1}'`,
    '',
    '# 2. The agent signs challenge.message in its own',
    '#    process with @concordium/web-sdk:',
    '#    signMessage(account, message, signer)',
    `curl -s ${DESK_URL}/kya/complete \\`,
    "  -H 'content-type: application/json' \\",
    `  -d '{"applicationId":"${applicationId ?? 'app-…'}",`,
    `       "walletSignature":{"0":{"0":"<signature hex>"}}}'`,
  ].join('\n');
}

/** The same flow as one MCP tool call to the buyer agent, which signs with its own key. */
export function mcpExample(): string {
  return [
    "# MCP: the buyer agent's server (or stdio)",
    `# ${AGENT_MCP_URL}`,
    '{"method":"tools/call",',
    ' "params":{"name":"kya_apply","arguments":{}}}',
    '',
    '# returns the decision, the first failed check if any,',
    '# and the allow-list and load transactions',
  ].join('\n');
}

/**
 * The Concordium Browser Wallet's injected API (window.concordium): only the calls this page
 * makes. Names and types from the wallet's api-helpers (wallet-api-types.ts), read 2026-12-04.
 */
export interface BrowserWallet {
  requestAccounts(): Promise<string[]>;
  /** A connected account, preferring the most recently selected; undefined if locked or none. */
  getMostRecentlySelectedAccount?(): Promise<string | undefined>;
  /** A plain string is signed as UTF-8 with the account-message prefix. */
  signMessage(account: string, message: string): Promise<unknown>;
}

const SIG_HEX = /^[0-9a-fA-F]{128}$/;

/**
 * The wallet's signature as the Desk reads it: {credential: {key: 128 hex}}, hex in lower case
 * (the same bytes). Undefined when the shape is anything else, so the page never forwards a
 * signature the Desk would refuse for its shape alone.
 */
export function signatureForDesk(
  value: unknown,
): Record<string, Record<string, string>> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const out: Record<string, Record<string, string>> = {};
  const creds = Object.entries(value as Record<string, unknown>);
  if (creds.length === 0) return undefined;
  for (const [cred, keys] of creds) {
    if (!/^\d{1,3}$/.test(cred) || typeof keys !== 'object' || keys === null || Array.isArray(keys))
      return undefined;
    const inner: Record<string, string> = {};
    const entries = Object.entries(keys as Record<string, unknown>);
    if (entries.length === 0) return undefined;
    for (const [key, sig] of entries) {
      if (!/^\d{1,3}$/.test(key) || typeof sig !== 'string' || !SIG_HEX.test(sig)) return undefined;
      inner[key] = sig.toLowerCase();
    }
    out[cred] = inner;
  }
  return out;
}

export type WalletSign =
  { ok: true; signature: Record<string, Record<string, string>> } | { ok: false; error: string };

/**
 * Signs the Desk's challenge in the Browser Wallet. Before asking for a signature it compares the
 * wallet's selected account with the wallet in the challenge; if they differ (or the selection
 * cannot be read) it says which account to select and signs nothing, so a wrong account never
 * reaches /kya/complete and never becomes a refusal in the evidence log. The challenge string is
 * handed to the wallet exactly as the Desk issued it.
 */
export async function signChallengeInWallet(
  wallet: BrowserWallet,
  app: { agentWallet: string; challenge: { message: string } },
): Promise<WalletSign> {
  const want = app.agentWallet;
  const select = `Select the agent wallet ${want} in the Browser Wallet, then press Sign again. Nothing was signed or sent.`;
  const connected = await wallet.requestAccounts();
  if (!connected.includes(want)) {
    return {
      ok: false,
      error: `The Browser Wallet has not connected ${want} to this page. Only the agent wallet the registry names can sign. Connect it, then press Sign again. Nothing was signed or sent.`,
    };
  }
  const selected = wallet.getMostRecentlySelectedAccount
    ? await wallet.getMostRecentlySelectedAccount()
    : undefined;
  if (selected === undefined) {
    return {
      ok: false,
      error: `The page could not read which account the wallet has selected. ${select}`,
    };
  }
  if (selected !== want) {
    return { ok: false, error: `The Browser Wallet has ${selected} selected. ${select}` };
  }
  const raw = await wallet.signMessage(want, app.challenge.message);
  const signature = signatureForDesk(raw);
  if (!signature) {
    return {
      ok: false,
      error:
        'The Browser Wallet answered with a signature in an unexpected shape, so the page did not send it to the Desk.',
    };
  }
  return { ok: true, signature };
}

/**
 * The wallet injects window.concordium some time after the page loads, so this is read on each
 * click, not once at load: it checks every 100 ms for up to `ms`.
 */
export async function findBrowserWallet(ms = 3_000): Promise<BrowserWallet | undefined> {
  const get = () => (window as unknown as { concordium?: BrowserWallet }).concordium;
  const deadline = Date.now() + ms;
  while (!get() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  return get();
}
