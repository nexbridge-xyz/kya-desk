# Seller

The seller agent (role `seller`, agent #1680, Tier 3: receives payments, holds no float). It sells
one x402 resource, `GET /fx/usdjpy`. The response is **demo data, not a market quote**: a fixed
rate, labelled as such in the response itself.

```sh
pnpm --filter @kya-desk/facilitator start   # first: http://127.0.0.1:8412
pnpm --filter @kya-desk/seller start        # http://127.0.0.1:8411
```

**The seller loads no key.** It only receives payments, and its address is public.

## Price

**0.05 CCD.** x402 payments in this build are in CCD. A KYAJPY PLT could replace CCD as the x402
asset; the CIS-2 contract token cannot. The PLT is requested from Concordium but not issued. If it
is issued, the price is ¥5 (500 in the token's smallest unit), and `KYA_X402_ASSET=KYAJPY` switches
the seller and the facilitator to it.

## How a sale works

1. A request without payment gets **402** with the payment requirements, in the
   `PAYMENT-REQUIRED` header and the JSON body: scheme `exact`, testnet, amount, asset, `payTo` =
   the seller, `extra.feePayer` = the facilitator's sponsor (desk-ops), and `extra.nonce`, a
   one-time nonce valid for 120 seconds.
2. The buyer signs a sponsored transfer that **carries the nonce as its memo** (the CBOR encoding
   of the nonce as text) and sends it in the `PAYMENT-SIGNATURE` header.
3. The seller takes the nonce from its store: unknown, used or expired nonces are refused, and a
   nonce is used up by the first attempt, whatever its outcome.
4. The seller rebuilds the requirements with that nonce and matches them to what the buyer
   accepted, so a changed price, recipient or asset is refused.
5. **Memo precheck.** The official facilitator does not read memos, so the seller reads the signed
   transaction first and refuses it unless its single transfer carries the nonce. Without this, a
   payment without the memo would settle and the buyer would pay for nothing.
6. The facilitator verifies and settles: desk-ops adds its signature, submits the transaction and
   waits for finalization.
7. **On-chain check.** The seller reads the finalized transaction itself and checks: success,
   exactly one transfer, asset, amount, recipient, sender (the verified payer), sponsor (the
   announced fee payer) and memo (the nonce).
8. Only then does it answer **200** with the data, the transaction hash and its CCDExplorer link.

The seller uses `x402ResourceServer` from `@x402/core` directly, not its route middleware. In
2.33.0 the middleware compares `extra` exactly, so a fresh nonce per 402 answer would never match,
and its default flow settles after the handler. Here the data is returned only after settlement
and the chain check.

## Evidence log

Every attempt that reached settlement writes one entry (kind `payment`) to the seller's own
hash-chained log, `evidence/seller-log.<rail>.jsonl` (`ccd` for CCD, `plt` for a KYAJPY PLT),
served or not, because money may have moved. An entry holds the nonce, payer, recipient,
asset, amount, the transaction with its explorer link, the sponsor and the fee it paid, and every
check. Attempts refused before settlement move no money and write nothing. `GET /sales` returns
the log and its hash-chain check.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `KYA_X402_ASSET` | `CCD` | `CCD`: x402 payments in this build are in CCD. `KYAJPY` for a KYAJPY PLT, which could replace CCD as the x402 asset; the CIS-2 contract token cannot. |
| `KYA_SELLER_PORT` | `8411` | `0` picks a free port. |
| `KYA_FACILITATOR_URL` | `http://127.0.0.1:8412` | Localhost only for now. |
| `KYA_SELLER_LOG` | `evidence/seller-log.<rail>.jsonl` | The evidence log. |

**No authentication yet.** The server listens on 127.0.0.1 only and refuses any other host.

## What we checked offline

- A CCD memo appears in the transaction's JSON as the serialized `DataBlob`, with a 2-byte length
  prefix; the memo bytes after it are the CBOR text. `CborMemo.fromString(x).content` and the
  SDK's `cborEncode(x)` give the same bytes, so one encoding serves both rails.
- `settlePayment` reports a failed settle either by throwing a `SettleError` or by returning
  `success: false`; both can carry the hash of a transaction that reached the chain. The seller
  records both.
