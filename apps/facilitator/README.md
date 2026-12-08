# Facilitator

A local x402 facilitator for Concordium testnet. It checks a buyer's signed payment, adds the
sponsor's signature, submits the transaction and waits for finalization. The sponsor is
`desk-ops`, the issuer's operations account, so buyers pay no fee.

```sh
pnpm --filter @kya-desk/facilitator start    # http://127.0.0.1:8412
```

## Why a local facilitator

No hosted Concordium testnet facilitator was available on 2026-12-03:
`x402.testnet.concordium.com` did not resolve, and no official page names one. So we run the
facilitator that ships in the official `@x402/concordium` package (2.33.0,
`./exact/facilitator`) inside `@x402/core`'s `x402Facilitator`. We do not change its checks.

## What it adds

Two hooks run before any fee is spent:

1. **Sponsor policy** (`src/policy.ts`). The sponsor pays fees only for the configured network,
   asset and recipients (the seller), never for itself as sender or recipient. In this build the
   asset is CCD, which has no lists, so the list check is reported as "not applicable". PLT case:
   with a PLT as the asset, it also reads that token's lists: sender and recipient must both be on
   the allow list, and neither on the deny list, at verify and again at settle.
2. **Per-payer settle limit** (`src/limiter.ts`). By default 10 sponsored settles per payer per
   hour. An attempt counts when it starts, because a transaction rejected on chain is still
   charged its fee.

**x402 payments in this build are in CCD.** This facilitator never moves KYAJPY, and the KYAJPY
allow and deny lists do not govern these payments. The KYA control is the KYAJPY contract token
(CIS-2): its contract rejects any KYAJPY transfer where the sender or recipient is not on the
allow list or is on the deny list, whatever app or key sends it. The drill shows it with a direct
SDK transfer that bypasses every app in this repository, this facilitator included.

PLT case: a PLT's lists are enforced by the chain itself. A transfer the chain refuses still goes
into a block and its fee is charged, to the sponsor when there is one. That is the only reason the
policy reads a PLT's lists first: it protects the sponsor's fee budget, it is not the control.

## Node connection

The x402 signer (`toConcordiumFacilitatorSigner` in `@x402/concordium` 2.33.0) opens its own gRPC
connection to the node, with no idle timeout. A node connection left idle for about 5 minutes can
stop working without the client noticing (seen on 12/6), and the next payment would then fail. So
the facilitator builds the signer again, with a new connection, when no signer call has run for
more than 60 s (`src/fresh-signer.ts`). It never does this while a call is running. The log shows
`{"signer":"rebuilt",…}` each time. The facilitator's other node reads (startup balance, PLT rail)
come from kya-core's `createGrpcClient`, which closes a connection after 60 s idle.

## API

| Method | Path | Body | Answer |
| --- | --- | --- | --- |
| GET | `/supported` | | kinds, extensions, signers (desk-ops as `feePayer`) |
| POST | `/verify` | `{x402Version: 2, paymentPayload, paymentRequirements}` | `VerifyResponse` |
| POST | `/settle` | same | `SettleResponse` |
| GET | `/health` | | network, asset, sponsor |

A refused or invalid payment is a normal answer (HTTP 200 with `isValid: false` or
`success: false`). A malformed body or x402 version 1 gets HTTP 400. The shape is what
`HTTPFacilitatorClient` in `@x402/core` sends and expects.

**No authentication yet.** The server listens on 127.0.0.1 only and refuses any other host.
Before it leaves this machine it needs authentication and approval.

## Settings

Public values only; `.env` holds paths, never keys.

| Variable | Default | Meaning |
| --- | --- | --- |
| `KYA_X402_ASSET` | `CCD` | `CCD`, or a PLT id (PLT case: a KYAJPY PLT, if Concordium issues one). The KYAJPY contract token cannot be an x402 asset. |
| `KYA_X402_PAY_TO` | the seller's account | Recipients the sponsor pays fees for (comma-separated). |
| `KYA_FACILITATOR_PORT` | `8412` | `0` picks a free port. |
| `KYA_FACILITATOR_SETTLES_PER_PAYER` | `10` | Sponsored settles per payer per window. |
| `KYA_FACILITATOR_SETTLE_WINDOW_MS` | `3600000` | The window. |
| `KYA_FACILITATOR_FINALIZATION_TIMEOUT_MS` | `60000` | How long the scheme waits for finalization. |
| `KYA_KEYS_DIR` | `~/.kya-desk/keys` | Where `desk-ops.export` is. This process loads no other key. |

## What we read in the package source (2.33.0)

- The `exact` scheme pays in CCD as well as in PLTs. For CCD it accepts a `transfer` or a
  `transferWithMemo`; for a PLT, a `tokenUpdate` with exactly one `transfer` operation.
- It does not read memos. It does not check allow or deny lists.
- Its safety rule checks that the sponsor is not the sender. It does not check that the sponsor is
  not the recipient, although the package README lists `sponsor_as_recipient`. Our policy checks
  both.
- When the submitted transaction fails on chain, `settle` returns `finalization_failed` with the
  transaction hash: the transaction is in a block and the sponsor paid its fee.
