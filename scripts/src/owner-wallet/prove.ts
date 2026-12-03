/**
 * A stand-in for the owner's wallet, for tests and demos only. It answers a Verify and Access V1
 * request from a demo identity's seed phrase, the way a Concordium wallet would.
 *
 * This is the owner's side. The Desk never imports this module and never reads an owner's seed or
 * key: it receives the presentation and verifies it (packages/kya-core/src/identity/verify.ts).
 * In the video, the same request is answered in a real Concordium Browser Wallet instead.
 */
import {
  ConcordiumHdWallet,
  CredentialRegistrationId,
  VerifiablePresentationV1,
  VerificationRequestV1,
  createAccountCommitmentInputWithHdWallet,
} from '@concordium/web-sdk';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { readIssuedIdentity, seedHexOf } from '../lib/identity-file.js';

export interface OwnerWalletAccount {
  /** Demo identity name under ~/.kya-desk/keys/identities. */
  identity: string;
  /** Which account of that identity answers (its credential number). */
  credNumber: number;
}

/**
 * Builds the presentation for an anchored request, with account claims from the given account.
 * Returns the presentation as JSON, as a wallet would send it to the verifier.
 */
export async function answerProofRequest(
  client: ConcordiumGRPCClient,
  account: OwnerWalletAccount,
  requestJson: VerificationRequestV1.JSON,
): Promise<VerifiablePresentationV1.JSON> {
  const identity = readIssuedIdentity(account.identity);
  const ip = identity.identityProvider;
  const global = await client.getCryptographicParameters();
  const wallet = ConcordiumHdWallet.fromHex(seedHexOf(identity.mnemonic), 'Testnet');
  const credId = wallet
    .getCredentialId(ip, identity.identityIndex, account.credNumber, global)
    .toString('hex');
  const attributes = identity.idObject.value.attributeList;
  const request = VerificationRequestV1.fromJSON(requestJson);

  const claims: VerifiablePresentationV1.SubjectClaims[] = [];
  const inputs: VerifiablePresentationV1.CommitmentInput[] = [];
  for (const claim of request.subjectClaims) {
    if (!claim.source.includes('accountCredential')) {
      throw new Error('this stand-in wallet answers account claims only');
    }
    if (!claim.issuers.some((issuer) => issuer.index === ip)) {
      throw new Error(`the request does not accept identity provider ${ip}`);
    }
    const statement = VerifiablePresentationV1.revealRequestedStatements(
      claim.statements,
      attributes.chosenAttributes,
    );
    claims.push(
      VerifiablePresentationV1.createAccountClaims(
        'Testnet',
        CredentialRegistrationId.fromHexString(credId),
        ip,
        statement,
      ),
    );
    inputs.push(
      createAccountCommitmentInputWithHdWallet(
        claim.statements,
        ip,
        attributes,
        wallet,
        identity.identityIndex,
        account.credNumber,
      ),
    );
  }
  const presentation = await VerifiablePresentationV1.createFromAnchor(
    client,
    request,
    claims,
    inputs,
    [],
  );
  return presentation.toJSON();
}
