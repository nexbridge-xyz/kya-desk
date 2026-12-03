/**
 * Seller settings. The seller loads no key: it only receives payments, so it needs its address,
 * which is public. Only public values and paths are read here.
 *
 * Price: ¥5 in KYAJPY (2 decimals: 500 in the smallest unit). KYAJPY is requested from
 * Concordium but not issued yet, so until it is the price is 0.05 CCD (50,000 microCCD), a
 * placeholder that lets the x402 loop run live. `KYA_X402_ASSET=KYAJPY` switches.
 */
import { yen } from '@kya-desk/kya-core';
import type { KyaConfig } from '@kya-desk/kya-core';

/** The demo seller's account (role `seller`, agent #1680). Public; see docs/TESTNET.md. */
export const SELLER_ACCOUNT = '41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2';

export const CCD = 'CCD';
/** 0.05 CCD in microCCD. Placeholder until KYAJPY exists. */
export const CCD_PLACEHOLDER_PRICE = 50_000n;

export interface SellerSettings {
  host: string;
  port: number;
  network: string;
  asset: string;
  /** Smallest unit of the asset. */
  price: bigint;
  /** Shown to buyers and written to the evidence log. */
  priceLabel: string;
  payTo: string;
  facilitatorUrl: string;
  /** How long a 402 nonce, and the buyer's signed transaction, stay valid. */
  maxTimeoutSeconds: number;
  /** "ccd" or "plt": names the evidence log, evidence/seller-log.<rail>.jsonl. */
  rail: 'ccd' | 'plt';
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export function loadSellerSettings(
  kya: KyaConfig,
  env: NodeJS.ProcessEnv = process.env,
): SellerSettings {
  const host = env.KYA_SELLER_HOST ?? '127.0.0.1';
  if (!LOOPBACK.has(host)) {
    throw new Error(
      `KYA_SELLER_HOST=${host}: the seller has no authentication yet and listens on localhost only.`,
    );
  }
  const port = Number(env.KYA_SELLER_PORT ?? 8411);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`KYA_SELLER_PORT must be a TCP port, got ${env.KYA_SELLER_PORT}`);
  }
  const asset = (env.KYA_X402_ASSET ?? CCD).trim();
  const isCcd = asset.toUpperCase() === CCD;
  if (!isCcd && asset !== kya.token.id) {
    throw new Error(`KYA_X402_ASSET must be ${CCD} or ${kya.token.id}, got ${asset}`);
  }
  const facilitatorUrl = env.KYA_FACILITATOR_URL ?? 'http://127.0.0.1:8412';
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/.test(facilitatorUrl)) {
    throw new Error(`KYA_FACILITATOR_URL must be a localhost URL for now, got ${facilitatorUrl}`);
  }
  return {
    host,
    port,
    network: kya.chainId,
    asset: isCcd ? CCD : asset,
    price: isCcd ? CCD_PLACEHOLDER_PRICE : yen(5, kya.token.decimals),
    priceLabel: isCcd ? '0.05 CCD (placeholder until KYAJPY is issued)' : '¥5.00 KYAJPY',
    payTo: SELLER_ACCOUNT,
    facilitatorUrl,
    maxTimeoutSeconds: 120,
    rail: isCcd ? 'ccd' : 'plt',
  };
}
