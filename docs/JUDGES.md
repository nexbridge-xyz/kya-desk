# For judges: a five-minute path

*Draft, updated daily. State on 2026-12-03: Phase 1 of 5.* The registry, badges, Concordium ID
proofs, signatures and anchors below are live on Concordium testnet. The token steps run on
`FakeRail`, an in-memory stand-in that follows the PLT list rules, until Concordium issues the
KYAJPY test token; their links start with `fake://`.

## 1. Two agents with valid badges (1 minute)

| Agent | Role | Badge check (expect `"badge_valid": true`) |
| --- | --- | --- |
| #1679 | buyer agent, wallet under its owner's identity | [JyP9WawYY6odg3HPwkBkW](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9WawYY6odg3HPwkBkW?network=testnet) |
| #1680 | seller agent, company identity | [JyP9Wc32U8JZWAXCPbBpy](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9Wc32U8JZWAXCPbBpy?network=testnet) |

## 2. One decision record (2 minutes)

[`evidence/desk-log.fake.jsonl`](../evidence/desk-log.fake.jsonl), entry 0: agent #1679 applied
for Tier 2 and was approved. The record lists 15 checks, each with what was checked:

- registry: the agent exists, is active, and its registered wallet signed the Desk's one-time
  challenge; the badge is valid; the wallet is not on the deny list;
- owner: a Concordium ID proof, made by the owner's wallet, that the owner is 18 or over and lives
  in an allowed country, without revealing either value. The proof is bound to this agent, this
  wallet and this challenge, and was made with the registered owner's account;
- mandate: signed by the owner's on-chain keys, within the tier limits, not expired.

On CCDExplorer, the two anchors of that application:
[proof request](https://ccdexplorer.io/testnet/transaction/12a78dd73959ed6ff4ae0697cc215157337cec14847000ab4b8eb1cd1e8433f7)
and [audit record](https://ccdexplorer.io/testnet/transaction/2605001e087c80b39b1e058b0395a3da41146bd0d749f4372bc4c5d69b7ec0d1).
Each holds 61 bytes: a type tag, a version and a hash, no personal data
(`pnpm anchor:show <tx>` decodes them).

The mandate the owner signed is in
[`evidence/phase1/onboarding.fake.json`](../evidence/phase1/onboarding.fake.json)
(`steps.agentA.signedMandate`); its JCS SHA-256 is the record's `mandateHash`.

## 3. Refusals (1 minute)

| Attack | Test | Result |
| --- | --- | --- |
| Replayed challenge | `apps/desk/test/desk.test.ts`: "refuses a replayed challenge without writing evidence". Live: `onboarding.fake.json` → `steps.replayedChallenge` | Refused (HTTP 409); a challenge is accepted once |
| Signature from a wallet that is not the registered agent wallet | `desk.test.ts`: "refuses a signature from a wallet that is not the registered agent wallet". Live: log entry 3 | Rejected: `wallet.challenge` |
| Proof bound to another agent | `packages/kya-core/test/identity.test.ts`: "refuses a proof made for another challenge or naming another block"; `desk.test.ts`: "refuses an owner proof bound to another agent, and a mandate outside the limits". Live: three refusals in `evidence/phase1/owner-proofs.json` | Refused: `owner.binding` |
| Expired mandate | `packages/kya-core/test/mandate.test.ts`: "refuses another agent or wallet, a reused nonce, limits above the tier and an expired mandate". Live: log entry 4 | Rejected: `mandate.notExpired` |
| Load above the cap or the daily load | `packages/kya-core/test/rail-tiers.test.ts`: "refuses a load above the cap or the daily load" | Refused |
| Revoked agent applying | `desk.test.ts`: "refuses a revoked agent at apply, and a revocation between apply and complete" | Refused; live in the Phase 3 drill |
| Payee not on the allow list | `rail-tiers.test.ts`: "rejects transfers until sender and recipient are both on the allow list" | Rejected on FakeRail; on chain once KYAJPY is issued |
| Deny-listed sender | `rail-tiers.test.ts`: "keeps money inside the listed circle and freezes a denied wallet"; `desk.test.ts`: "refuses a deny-listed wallet, an expired challenge and the self-serve cap" | Rejected on FakeRail; on chain once KYAJPY is issued |
| Tampered evidence line | `packages/kya-core/test/evidence.test.ts`: "finds a tampered payload, a removed line, a reordering and a forged hash" | Detected at the changed line (`pnpm evidence:verify`) |

## 4. Check it yourself, without keys

```sh
pnpm install
pnpm test               # unit tests, no network
pnpm evidence:verify    # the evidence log's hash chain
pnpm testnet:ledger     # every transaction we sent, read back from the chain, with a completeness check
pnpm anchor:show 12a78dd73959ed6ff4ae0697cc215157337cec14847000ab4b8eb1cd1e8433f7
```

## Not live yet

- KYAJPY on chain: requested from Concordium, not issued yet.
- x402 payments between the agents (Phase 2).
- The drill: a stolen agent key, revocation in the registry, the on-chain freeze and its measured
  latency (Phase 3).
- The web page, self-serve apply for any registry agent, the MCP endpoint and the video
  (Phases 4–5).

More: [ARCHITECTURE.md](ARCHITECTURE.md), [TESTNET.md](TESTNET.md) (accounts and every
transaction), [VERIFIED.md](VERIFIED.md) (what we checked against official sources, and how).
