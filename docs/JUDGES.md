# For judges: a five-minute path

*Draft, updated daily. State on 2026-12-03: Phase 1 of 5.*

**Live on Concordium testnet today:** the Agent Registry and badges, Concordium ID proofs, account
signatures, and the anchors that record proof requests and audit records. **Not on chain yet:**
the token controls. The KYAJPY test token has been requested from Concordium and is not issued
yet, so allow-list, deny-list and load steps run on `FakeRail`, an in-memory stand-in that follows
the same list rules. Their links start with `fake://`.

## 1. Two agents with valid badges (1 minute)

| Agent | Role | Badge check (expect `"badge_valid": true`) |
| --- | --- | --- |
| #1679 | Buyer agent. Its wallet is a second account of its owner's identity, set with `setAgentWallet`. | [JyP9WawYY6odg3HPwkBkW](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9WawYY6odg3HPwkBkW?network=testnet) |
| #1680 | Seller agent on a company identity. Its wallet is its owner account, as `register` sets it. | [JyP9Wc32U8JZWAXCPbBpy](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9Wc32U8JZWAXCPbBpy?network=testnet) |

The registry transactions are in `evidence/phase1/agents.json`. The cards declare
`x402Support`; the x402 endpoints arrive in Phase 2.

## 2. One decision record (2 minutes)

[`evidence/desk-log.jsonl`](../evidence/desk-log.jsonl), entry 5: agent #1679 applied for
Tier 2 and was approved. Entries 5 to 9 come from the latest run of `pnpm demo:onboard`; entries
0 to 4 from the run before it. The record lists 15 checks, each with what was checked:

- registry (2): the agent exists and is active;
- badge (1): valid, checked fresh for this decision;
- wallet (3): the registered wallet, its signature on the Desk's one-time challenge, and that it
  is not on the token's deny list (FakeRail until KYAJPY is issued);
- self-serve cap (1): new agents approved today, counted from this log;
- owner proof (4): a Concordium ID proof, checked against the chain, that the owner is 18 or over
  and lives in an allowed country, without revealing either value; bound to this agent, this
  wallet and this challenge; made with the registered owner's account. The proof is made on the
  owner's side, never by the Desk. In this demo a script stands in for the owner's wallet; one
  proof from a real Browser Wallet is planned before the video;
- mandate (4): signed with the registered owner's on-chain keys; names this agent, wallet, owner
  and an unused nonce; within the tier limits; not expired.

Until 2026-12-03 this log was named `evidence/desk-log.fake.jsonl`, and older evidence files still
use that name: it is the same file with the same hashes.

Its two anchors on CCDExplorer:
[proof request](https://ccdexplorer.io/testnet/transaction/a1139595fa2f9e218c7f180bb1d52952e505b2d910276f9f16a6ee4aa0ce56e9)
and [audit record](https://ccdexplorer.io/testnet/transaction/c89d1c97a37456e428363806cc2c4cd053d4d122f02b4c24fdb8621ac1a0e00c).
Every Tier 2 or 3 application anchors its proof request; approved ones also anchor the hash of
their audit record. `evidence/phase1/onboarding.fake.json` → `anchors` holds each anchor of the
run as read back from the chain: 61 bytes, with the fields `type`, `version` and `hash` and
nothing else.

The mandate the owner signed is in the same file (`steps.agentA.signedMandate`); its JCS SHA-256
is the record's `mandateHash`.

## 3. Refusals (1 minute)

Every test named below passed in [`evidence/tests/unit-tests.json`](../evidence/tests/unit-tests.json)
(commit `32b5fc9`).

| Attack | Test | Result |
| --- | --- | --- |
| Replayed challenge | `apps/desk/test/desk.test.ts`: "refuses a replayed challenge without writing evidence". Live: `onboarding.fake.json` → `steps.replayedChallenge` | Refused (HTTP 409); a challenge is accepted once |
| Signature from a wallet that is not the registered agent wallet | `desk.test.ts`: "refuses a signature from a wallet that is not the registered agent wallet". Live: log entry 8 | Rejected: `wallet.challenge` |
| Proof bound to another agent | `packages/kya-core/test/identity.test.ts`: "refuses a proof made for another challenge or naming another block"; `desk.test.ts`: "refuses an owner proof bound to another agent, and a mandate outside the limits". Live: `evidence/phase1/owner-proofs.json`, six refusals (three attacks for each of the two agents) | Refused: `owner.binding` |
| Expired mandate | `packages/kya-core/test/mandate.test.ts`: "refuses another agent or wallet, a reused nonce, limits above the tier and an expired mandate". Live: log entry 9 | Rejected: `mandate.notExpired` |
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
pnpm anchor:show a1139595fa2f9e218c7f180bb1d52952e505b2d910276f9f16a6ee4aa0ce56e9
```

## Testnet settings to know

- All identity attributes are invented.
- Tier 3 accepts company attributes from the Concordium testnet IP, because the testnet verifier
  of Global FinReg, a business identity provider, cannot be scripted. In production, Tier 3
  accepts business identity providers only.
- Anchoring the evidence log's head on chain is planned for the Phase 3 drill.

## Not live yet

- KYAJPY on chain: requested from Concordium, not issued yet.
- x402 payments between the agents (Phase 2).
- The drill: a stolen agent key, revocation in the registry, the on-chain freeze and its measured
  latency (Phase 3).
- The web page, self-serve apply for any registry agent, the MCP endpoint and the video
  (Phases 4–5).

More: [ARCHITECTURE.md](ARCHITECTURE.md), [TESTNET.md](TESTNET.md) (accounts and every
transaction), [VERIFIED.md](VERIFIED.md) (what we checked against official sources, and how).
