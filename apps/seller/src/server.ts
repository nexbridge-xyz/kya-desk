/**
 * Seller HTTP API:
 *   GET /fx/usdjpy   -> 402 with payment requirements (header PAYMENT-REQUIRED and JSON body),
 *                       or, with a PAYMENT-SIGNATURE header, the demo data once paid
 *   GET /sales       -> the seller's evidence log and its hash-chain check
 *   GET /health
 * No authentication yet: config.ts keeps the server on localhost.
 */
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { EvidenceLog } from '@kya-desk/kya-core';
import type { SellerSettings } from './config.js';
import { DEMO_LABEL } from './fx.js';
import { PAYMENT_HEADER, RESOURCE_PATH } from './seller.js';
import type { Seller } from './seller.js';

export interface SellerServerDeps {
  seller: Seller;
  settings: SellerSettings;
  log: EvidenceLog;
  logger?: boolean;
}

export function buildSellerServer(deps: SellerServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 16 * 1024 });

  app.get('/health', () => ({
    ok: true,
    network: deps.settings.network,
    asset: deps.settings.asset,
    price: deps.settings.priceLabel,
    payTo: deps.settings.payTo,
    resource: { path: RESOURCE_PATH, label: DEMO_LABEL },
  }));

  app.get(RESOURCE_PATH, async (request, reply) => {
    const header = request.headers[PAYMENT_HEADER];
    const result = await deps.seller.handle(typeof header === 'string' ? header : undefined);
    return reply.code(result.status).headers(result.headers).send(result.body);
  });

  app.get('/sales', () => ({ chain: deps.log.verify(), entries: deps.log.entries() }));

  return app;
}
