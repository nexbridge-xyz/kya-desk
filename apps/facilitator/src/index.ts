/**
 * Local x402 facilitator for Concordium testnet. Start: `pnpm --filter @kya-desk/facilitator start`
 * (listens on 127.0.0.1:8412, or KYA_FACILITATOR_PORT; 0 picks a free port and prints it).
 *
 * Why local: no hosted Concordium testnet facilitator was available on 2026-12-03
 * (`x402.testnet.concordium.com` did not resolve, and no official page names one), so we run the
 * facilitator that ships in the official `@x402/concordium` package.
 *
 * Sponsor: `desk-ops`, the issuer's operations account (the only key this process loads).
 * Asset: CCD (KYA_X402_ASSET, see config.ts); a PLT only in the PLT case.
 */
import { CcdAmount } from '@concordium/web-sdk';
import {
  PltRail,
  createGrpcClient,
  explorerLinks,
  loadConfig,
  loadDotEnv,
} from '@kya-desk/kya-core';
import { toConcordiumFacilitatorSigner } from '@x402/concordium';
import { ExactConcordiumScheme } from '@x402/concordium/exact/facilitator';
import type { Network } from '@x402/core/types';
import { CCD, loadFacilitatorSettings } from './config.js';
import { buildFacilitator } from './facilitator.js';
import { freshSigner } from './fresh-signer.js';
import { loadSponsorKey } from './keys.js';
import { PayerSettleLimiter } from './limiter.js';
import { buildFacilitatorServer } from './server.js';

async function main(): Promise<void> {
  loadDotEnv();
  const kya = loadConfig();
  const settings = loadFacilitatorSettings(kya);
  const sponsorKey = loadSponsorKey();
  const sponsor = sponsorKey.address.address;
  const client = createGrpcClient(kya.grpc);

  const sponsorInfo = await client.getAccountInfo(sponsorKey.address);
  const ccd = CcdAmount.toCcd(sponsorInfo.accountAvailableBalance).toString();

  let rail: PltRail | undefined;
  if (settings.asset !== CCD) {
    rail = new PltRail({
      client,
      links: explorerLinks(kya.explorer.ccdExplorer),
      tokenId: settings.asset,
    });
    await rail.info(); // fails fast if the token does not exist on chain yet
  }

  // The x402 signer opens its own node connection; after more than 60 s without a signer call it
  // is built again, with a new connection (fresh-signer.ts).
  const signer = freshSigner({
    make: () =>
      toConcordiumFacilitatorSigner(sponsor, sponsorKey.signer, {
        host: kya.grpc.host,
        port: kya.grpc.port,
        useTls: kya.grpc.tls,
        network: settings.network as Network,
      }),
    onRebuild: (idleMs) =>
      console.log(
        JSON.stringify({
          at: new Date().toISOString(),
          signer: 'rebuilt',
          idleSeconds: Math.round(idleMs / 1000),
        }),
      ),
  });
  const scheme = new ExactConcordiumScheme({
    signer,
    requireFinalization: true,
    finalizationTimeoutMs: settings.finalizationTimeoutMs,
  });

  const facilitator = buildFacilitator({
    scheme,
    policy: {
      network: settings.network,
      asset: settings.asset,
      payTo: settings.payTo,
      sponsor,
      ...(rail ? { rail } : {}),
    },
    limiter: new PayerSettleLimiter(settings.settleLimit),
    onEvent: (event) => console.log(JSON.stringify(event)),
  });

  const app = buildFacilitatorServer({
    facilitator,
    network: settings.network,
    asset: settings.asset,
    sponsor,
  });
  const address = await app.listen({ host: settings.host, port: settings.port });
  console.log(
    `facilitator listening on ${address} | ${settings.network} | asset ${settings.asset}` +
      `${settings.asset === CCD ? ' (x402 payments in this build are in CCD)' : ''}` +
      ` | sponsor desk-ops ${sponsor} (${ccd} CCD available) | pays fees for ${settings.payTo.join(', ')}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
