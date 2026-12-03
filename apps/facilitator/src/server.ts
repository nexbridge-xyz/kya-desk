/**
 * HTTP API of the local facilitator, in the shape `HTTPFacilitatorClient` from `@x402/core`
 * expects:
 *   GET  /supported                                                  -> kinds, extensions, signers
 *   POST /verify  {x402Version, paymentPayload, paymentRequirements} -> VerifyResponse
 *   POST /settle  {x402Version, paymentPayload, paymentRequirements} -> SettleResponse
 *   GET  /health
 * A refused or invalid payment is a normal answer (HTTP 200 with isValid or success false).
 * A malformed request gets 400. Only x402 version 2 is accepted.
 * No authentication yet: config.ts keeps the server on localhost.
 */
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import type { x402Facilitator } from '@x402/core/facilitator';
import { isPaymentPayloadV2, isPaymentRequirementsV2 } from '@x402/core/schemas';
import type { PaymentPayload, PaymentRequirements } from '@x402/core/types';

export interface FacilitatorServerDeps {
  facilitator: x402Facilitator;
  network: string;
  asset: string;
  sponsor: string;
  logger?: boolean;
}

type Parsed =
  | { ok: true; payload: PaymentPayload; requirements: PaymentRequirements }
  | { ok: false; error: string };

function parseBody(body: unknown): Parsed {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'the body must be a JSON object' };
  }
  const b = body as Record<string, unknown>;
  if (b.x402Version !== 2) return { ok: false, error: 'only x402Version 2 is supported' };
  if (!isPaymentPayloadV2(b.paymentPayload)) {
    return { ok: false, error: 'paymentPayload is not an x402 v2 payment payload' };
  }
  if (!isPaymentRequirementsV2(b.paymentRequirements)) {
    return { ok: false, error: 'paymentRequirements are not x402 v2 payment requirements' };
  }
  return {
    ok: true,
    payload: b.paymentPayload as PaymentPayload,
    requirements: b.paymentRequirements as PaymentRequirements,
  };
}

export function buildFacilitatorServer(deps: FacilitatorServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 64 * 1024 });

  app.get('/health', () => ({
    ok: true,
    network: deps.network,
    asset: deps.asset,
    sponsor: deps.sponsor,
  }));

  app.get('/supported', () => deps.facilitator.getSupported());

  app.post('/verify', async (request, reply) => {
    const parsed = parseBody(request.body);
    if (!parsed.ok) return reply.code(400).send({ isValid: false, invalidReason: parsed.error });
    return deps.facilitator.verify(parsed.payload, parsed.requirements);
  });

  app.post('/settle', async (request, reply) => {
    const parsed = parseBody(request.body);
    if (!parsed.ok) {
      return reply.code(400).send({
        success: false,
        errorReason: parsed.error,
        transaction: '',
        network: deps.network,
      });
    }
    return deps.facilitator.settle(parsed.payload, parsed.requirements);
  });

  return app;
}
