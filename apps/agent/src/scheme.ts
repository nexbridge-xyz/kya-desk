/*
 * Copyright 2026 x402 Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Modified by NexBridge Inc., 2026: added the 402 nonce as memo (CCD transferWithMemo, PLT
 * CborMemo), takes a gRPC client instead of opening its own, and refuses requirements without a
 * nonce. See apps/agent/THIRD_PARTY_NOTICES.md.
 */

/**
 * Client side of the x402 `exact` scheme on Concordium, with a memo.
 *
 * Adapted from `ExactConcordiumScheme` in `@x402/concordium` 2.33.0
 * (`src/exact/client/scheme.ts`, x402 Foundation, Apache-2.0,
 * https://github.com/x402-foundation/x402). The flow is the original's: read the sender's next
 * nonce from the node, build a CCD transfer or a PLT `tokenUpdate` with one `transfer` operation,
 * set the expiry to `maxTimeoutSeconds - 5` from now, name `extra.feePayer` as sponsor, sign as
 * sender only, and return the signed transaction as JSON (bigints as numbers when safe, as the
 * original's `toJsonSafe` does). For a PLT, the decimals come from the chain, not the server.
 *
 * Changed: the original builds a CCD `transfer` without a memo and a PLT transfer with
 * `memo: undefined`. This version requires `extra.nonce` and puts it in the memo (a CCD
 * `transferWithMemo`, or the PLT transfer's `memo`), as the CBOR encoding of the nonce as text,
 * so the seller can match the finalized transaction to its 402 answer. We could not subclass the
 * original because its transfer builders are private.
 */
import {
  AccountAddress,
  Cbor,
  CborAccountAddress,
  CborMemo,
  CcdAmount,
  DataBlob,
  TokenAmount,
  TokenId,
  TokenOperationType,
  TransactionExpiry,
  cborEncode,
} from '@concordium/web-sdk';
import type { AccountSigner, ConcordiumGRPCClient } from '@concordium/web-sdk';
import { Transaction } from '@concordium/web-sdk/transactions';
import type { PaymentPayload, PaymentRequirements, SchemeNetworkClient } from '@x402/core/types';

/** The 402 nonce the seller issues: "kya-x402:" and 22 base64url characters. */
export const NONCE_PATTERN = /^kya-x402:[A-Za-z0-9_-]{22}$/;

export interface MemoSchemeSigner {
  address: AccountAddress.Type;
  signer: AccountSigner;
}

function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)
      ? value.toString()
      : Number(value);
  }
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSafe(v)]));
  }
  return value;
}

const isCcd = (asset: string | undefined): boolean => !asset || asset.toUpperCase() === 'CCD';

export class ExactConcordiumMemoScheme implements SchemeNetworkClient {
  readonly scheme = 'exact';

  constructor(
    private readonly account: MemoSchemeSigner,
    private readonly client: ConcordiumGRPCClient,
  ) {}

  async createPaymentPayload(
    x402Version: number,
    requirements: PaymentRequirements,
  ): Promise<Pick<PaymentPayload, 'x402Version' | 'payload'>> {
    if (!requirements.payTo) throw new Error('payTo address is required');
    if (!/^\d+$/.test(requirements.amount)) throw new Error('amount must be a decimal string');
    const feePayer: unknown = requirements.extra?.feePayer;
    if (typeof feePayer !== 'string' || !feePayer) {
      throw new Error('requirements.extra.feePayer is required');
    }
    const nonce: unknown = requirements.extra?.nonce;
    if (typeof nonce !== 'string' || !NONCE_PATTERN.test(nonce)) {
      throw new Error('requirements.extra.nonce is required: the transfer must carry it as memo');
    }
    const timeout = requirements.maxTimeoutSeconds;
    if (!Number.isInteger(timeout) || timeout <= 5) {
      throw new Error('requirements.maxTimeoutSeconds must be an integer greater than 5');
    }

    const { nonce: sequence } = await this.client.getNextAccountNonce(this.account.address);
    const metadata = {
      sender: this.account.address,
      nonce: sequence,
      expiry: TransactionExpiry.fromEpochSeconds(Math.floor(Date.now() / 1000) + timeout - 5),
    };
    const sponsor = AccountAddress.fromBase58(feePayer);
    const to = AccountAddress.fromBase58(requirements.payTo);
    const amount = BigInt(requirements.amount);

    let signedJson: unknown;
    if (isCcd(requirements.asset)) {
      const memo = new DataBlob(Uint8Array.from(cborEncode(nonce)).buffer);
      const tx = Transaction.transfer(
        { toAddress: to, amount: CcdAmount.fromMicroCcd(amount) },
        memo,
      )
        .addMetadata(metadata)
        .addSponsor(sponsor)
        .build();
      signedJson = Transaction.toJSON(await Transaction.sign(tx, this.account.signer));
    } else {
      const tokenId = TokenId.fromString(requirements.asset);
      const info = await this.client.getTokenInfo(tokenId);
      const operations = [
        {
          [TokenOperationType.Transfer]: {
            amount: TokenAmount.create(amount, info.state.decimals),
            recipient: CborAccountAddress.fromAccountAddress(to),
            memo: CborMemo.fromString(nonce),
          },
        },
      ];
      const tx = Transaction.tokenUpdate({ tokenId, operations: Cbor.encode(operations) })
        .addMetadata(metadata)
        .addSponsor(sponsor)
        .build();
      signedJson = Transaction.toJSON(await Transaction.sign(tx, this.account.signer));
    }
    return { x402Version, payload: { signedTransaction: toJsonSafe(signedJson) } };
  }
}
