/**
 * Facilitator settings. Only public values and paths are read here, never keys.
 *
 * Asset: KYAJPY is requested from Concordium but not issued yet. Until it is, the x402 loop runs
 * in CCD (`KYA_X402_ASSET=CCD`, the default). Switch with `KYA_X402_ASSET=KYAJPY` once it exists.
 */
import type { KyaConfig } from '@kya-desk/kya-core';

/** The demo seller's account (role `seller`, agent #1680). Public; see docs/TESTNET.md. */
export const SELLER_ACCOUNT = '41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2';

export const CCD = 'CCD';

export interface FacilitatorSettings {
  host: string;
  port: number;
  /** CAIP-2 network id, e.g. "ccd:4221332d34e1694168c2a0c0b3fd0f27" for testnet. */
  network: string;
  /** "CCD" or a PLT token id such as "KYAJPY". */
  asset: string;
  /** Recipients the sponsor pays fees for. Anything else is refused before any fee is spent. */
  payTo: readonly string[];
  /** Sponsored settles allowed per payer in each window. */
  settleLimit: { max: number; windowMs: number };
  finalizationTimeoutMs: number;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function intFrom(env: NodeJS.ProcessEnv, name: string, fallback: number, min = 1): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${name} must be an integer of at least ${min}, got ${raw}`);
  }
  return value;
}

export function loadFacilitatorSettings(
  kya: KyaConfig,
  env: NodeJS.ProcessEnv = process.env,
): FacilitatorSettings {
  const host = env.KYA_FACILITATOR_HOST ?? '127.0.0.1';
  // No authentication yet, so the facilitator stays on this machine.
  if (!LOOPBACK.has(host)) {
    throw new Error(
      `KYA_FACILITATOR_HOST=${host}: the facilitator has no authentication yet and listens on localhost only.`,
    );
  }
  const asset = (env.KYA_X402_ASSET ?? CCD).trim();
  if (asset.toUpperCase() !== CCD && asset !== kya.token.id) {
    throw new Error(`KYA_X402_ASSET must be ${CCD} or ${kya.token.id}, got ${asset}`);
  }
  const payTo = (env.KYA_X402_PAY_TO ?? SELLER_ACCOUNT)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (payTo.length === 0) throw new Error('KYA_X402_PAY_TO names no recipient');
  return {
    host,
    port: intFrom(env, 'KYA_FACILITATOR_PORT', 8412, 0),
    network: kya.chainId,
    asset: asset.toUpperCase() === CCD ? CCD : asset,
    payTo,
    settleLimit: {
      max: intFrom(env, 'KYA_FACILITATOR_SETTLES_PER_PAYER', 10),
      windowMs: intFrom(env, 'KYA_FACILITATOR_SETTLE_WINDOW_MS', 60 * 60 * 1000),
    },
    finalizationTimeoutMs: intFrom(env, 'KYA_FACILITATOR_FINALIZATION_TIMEOUT_MS', 60_000),
  };
}
