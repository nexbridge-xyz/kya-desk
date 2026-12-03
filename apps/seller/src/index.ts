/**
 * Seller agent. Start: `pnpm --filter @kya-desk/seller start` (listens on 127.0.0.1:8411, or
 * KYA_SELLER_PORT; 0 picks a free port and prints it). Needs the facilitator running
 * (KYA_FACILITATOR_URL, default http://127.0.0.1:8412).
 *
 * The seller loads no key: it receives payments, and its address is public.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { EvidenceLog, createGrpcClient, explorerLinks, loadConfig } from '@kya-desk/kya-core';
import { ExactConcordiumScheme } from '@x402/concordium/exact/server';
import { HTTPFacilitatorClient } from '@x402/core/http';
import { x402ResourceServer } from '@x402/core/server';
import type { Network } from '@x402/core/types';
import { GrpcPaymentReader } from './chain.js';
import { loadSellerSettings } from './config.js';
import { NonceStore } from './nonces.js';
import { Seller } from './seller.js';
import { buildSellerServer } from './server.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** evidence/seller-log.<rail>.jsonl: one log per rail, so CCD placeholder sales never mix with KYAJPY. */
export const sellerLogPath = (rail: string, env: NodeJS.ProcessEnv = process.env): string =>
  path.resolve(REPO_ROOT, env.KYA_SELLER_LOG ?? `evidence/seller-log.${rail}.jsonl`);

async function main(): Promise<void> {
  const envFile = path.join(REPO_ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const kya = loadConfig();
  const settings = loadSellerSettings(kya);

  const resourceServer = new x402ResourceServer(
    new HTTPFacilitatorClient({ url: settings.facilitatorUrl }),
  ).register(settings.network as Network, new ExactConcordiumScheme());
  // Reads /supported. When both start together the facilitator may not be listening yet, so retry
  // for up to 30 seconds before giving up.
  for (let attempt = 1; ; attempt++) {
    try {
      await resourceServer.initialize();
      break;
    } catch (error) {
      if (attempt >= 15) throw error;
      console.error(
        `facilitator not ready at ${settings.facilitatorUrl}; retrying (${attempt}/15)`,
      );
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  const log = new EvidenceLog(sellerLogPath(settings.rail));
  const check = log.verify();
  if (!check.ok) throw new Error(`${log.file} is broken at line ${check.line}: ${check.reason}`);

  const seller = new Seller({
    settings,
    resourceServer,
    nonces: new NonceStore(settings.maxTimeoutSeconds * 1000),
    reader: new GrpcPaymentReader(createGrpcClient(kya.grpc), {
      perSecond: kya.publicRateLimitPerSecond,
    }),
    log,
    links: explorerLinks(kya.explorer.ccdExplorer),
  });
  const app = buildSellerServer({ seller, settings, log });
  const address = await app.listen({ host: settings.host, port: settings.port });
  console.log(
    `seller listening on ${address} | GET /fx/usdjpy for ${settings.priceLabel} | pay to ${settings.payTo}` +
      ` | facilitator ${settings.facilitatorUrl} | evidence ${path.relative(REPO_ROOT, log.file)} (${check.count} entries)`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
