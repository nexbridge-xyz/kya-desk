/**
 * The Desk's chain-backed services: proof requests and verification (Verify and Access V1),
 * account message signatures, mandates. Anchors are paid by desk-ops. Full audit records are kept
 * in the private Desk data directory; only their hashes go on chain and into the evidence.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { VerificationRequestV1 } from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import {
  anchorAuditRecord,
  anchorProofRequest,
  auditRecordOf,
  identityPolicy,
  proofRequestParts,
  serializeAuditRecord,
  verifyAccountMessage,
  verifyProof,
  verifySignedMandate,
} from '@kya-desk/kya-core';
import type {
  AnchorAccount,
  ExplorerLinks,
  KyaConfig,
  MandateExpectation,
} from '@kya-desk/kya-core';
import type { DeskDeps, ProofService } from './desk.js';

export function chainProofService(
  client: ConcordiumGRPCClient,
  links: ExplorerLinks,
  config: KyaConfig,
  deskOps: AnchorAccount,
  auditDir: string,
): ProofService {
  const policy = identityPolicy(config);
  return {
    async request(input) {
      const { request, tx } = await anchorProofRequest(
        client,
        links,
        deskOps,
        proofRequestParts(input, policy),
      );
      return { request: request.toJSON(), tx };
    },
    verify(request, presentation, expect) {
      return verifyProof(
        client,
        links,
        VerificationRequestV1.fromJSON(request),
        presentation,
        expect,
      );
    },
    async audit(id, request, presentation) {
      const record = auditRecordOf(id, VerificationRequestV1.fromJSON(request), presentation);
      const anchored = await anchorAuditRecord(client, links, deskOps, record);
      mkdirSync(auditDir, { recursive: true, mode: 0o700 });
      writeFileSync(path.join(auditDir, `${id}.json`), serializeAuditRecord(record) + '\n', {
        mode: 0o600,
      });
      return anchored;
    },
  };
}

export function chainSignatureServices(
  client: ConcordiumGRPCClient,
): Pick<DeskDeps, 'verifyMessage' | 'verifyMandate'> {
  return {
    verifyMessage: (address, message, signature) =>
      verifyAccountMessage(client, address, message, signature),
    verifyMandate: (signed, expect: MandateExpectation) =>
      verifySignedMandate(client, signed, expect),
  };
}
