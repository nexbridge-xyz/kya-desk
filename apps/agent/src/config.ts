/**
 * Buyer agent settings. Only public values and paths are read here, never keys.
 *
 * The agent's own spending limits sit below anything the issuer allows: a per-payment cap and a
 * per-day cap (days in the issuer's zone, Asia/Tokyo), so an MCP client (an LLM) cannot be talked into paying more.
 *
 * x402 payments in this build are in CCD (0.05 CCD per quote). A KYAJPY PLT could replace CCD as
 * the x402 asset; the CIS-2 contract token cannot.
 */
import path from 'node:path';
import { REPO_ROOT, TESTNET_ACCOUNTS, yen } from '@kya-desk/kya-core';
import type { KyaConfig } from '@kya-desk/kya-core';

export const CCD = 'CCD';

export interface AgentSettings {
  network: string;
  asset: string;
  decimals: number;
  deskUrl: string;
  quoteUrl: string;
  /** Recipients the agent will pay. */
  payTo: readonly string[];
  maxPerPayment: bigint;
  maxPerDay: bigint;
  /** The zone the daily cap counts days in: kya-core dayTimeZone. */
  dayTimeZone: string;
  mcp: { host: string; port: number };
  logFile: string;
}

const LOCAL_URL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+(\/.*)?$/;
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function localUrl(name: string, value: string): string {
  if (!LOCAL_URL.test(value))
    throw new Error(`${name} must be a localhost URL for now, got ${value}`);
  return value.replace(/\/+$/, '');
}

export function loadAgentSettings(
  kya: KyaConfig,
  env: NodeJS.ProcessEnv = process.env,
): AgentSettings {
  const asset = (env.KYA_X402_ASSET ?? CCD).trim();
  const isCcd = asset.toUpperCase() === CCD;
  if (!isCcd && asset !== kya.token.id) {
    throw new Error(`KYA_X402_ASSET must be ${CCD} or ${kya.token.id}, got ${asset}`);
  }
  const host = env.KYA_AGENT_MCP_HOST ?? '127.0.0.1';
  if (!LOOPBACK.has(host)) {
    throw new Error(
      `KYA_AGENT_MCP_HOST=${host}: the MCP HTTP server has no authentication yet and listens on localhost only.`,
    );
  }
  const port = Number(env.KYA_AGENT_MCP_PORT ?? 8413);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`KYA_AGENT_MCP_PORT must be a TCP port, got ${env.KYA_AGENT_MCP_PORT}`);
  }
  const rail = isCcd ? 'ccd' : 'plt';
  return {
    network: kya.chainId,
    asset: isCcd ? CCD : asset,
    decimals: isCcd ? 6 : kya.token.decimals,
    deskUrl: localUrl('KYA_DESK_URL', env.KYA_DESK_URL ?? 'http://127.0.0.1:8410'),
    quoteUrl:
      localUrl('KYA_SELLER_URL', env.KYA_SELLER_URL ?? 'http://127.0.0.1:8411') + '/fx/usdjpy',
    // The demo seller is the only recipient this agent pays.
    payTo: [TESTNET_ACCOUNTS.seller],
    // CCD, the x402 asset in this build: 0.05 CCD a payment, 0.5 CCD a day. A KYAJPY PLT: ¥5 a
    // payment, ¥50 a day.
    maxPerPayment: isCcd ? 50_000n : yen(5, kya.token.decimals),
    maxPerDay: isCcd ? 500_000n : yen(50, kya.token.decimals),
    dayTimeZone: kya.dayTimeZone,
    mcp: { host, port },
    logFile: path.resolve(REPO_ROOT, env.KYA_AGENT_LOG ?? `evidence/agent-log.${rail}.jsonl`),
  };
}

/** How tool texts name the day the daily cap counts: "JST" for Asia/Tokyo, else the zone itself. */
export function dayName(timeZone: string): string {
  return timeZone === 'Asia/Tokyo' ? 'JST' : timeZone;
}
