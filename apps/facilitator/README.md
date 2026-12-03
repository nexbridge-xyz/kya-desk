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
   asset and recipients (the seller), never for itself as sender or recipient. For KYAJPY it also
   reads the token's lists: sender and recipient must both be on the allow list, and neither on
   the deny list. The lists are read at verify and again at settle.
2. **Per-payer settle limit** (`src/limiter.ts`). By default 10 sponsored settles per payer per
   hour. An attempt counts when it starts, because a transfer the chain rejects costs a fee too.

**The list check protects the sponsor's fee budget. It is not the control.** The control is the
KYAJPY token: the chain refuses a transfer if the sender or recipient is not on the allow list or
is on the deny list, whatever app or key sends it. A refused transfer still goes into a block and
its fee is charged, to the sponsor when there is one. That is the only reason we look at the lists
first. The drill shows the control itself with a direct SDK transfer that bypasses every app in
this repository, this facilitator included.

With CCD there are no lists, so the list check is reported as "not applicable".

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
| `KYA_X402_ASSET` | `CCD` | `CCD`, or `KYAJPY` once Concordium issues it. CCD is a placeholder. |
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
