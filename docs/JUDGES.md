# For judges: a five-minute path

*State on 2026-12-08.*

**Testnet link:** [the judge page](https://nexbridge-xyz.github.io/kya-desk/), a read-only snapshot
of the Desk with an in-browser check (the Desk's Tier 1 checks that need no keys, run against
public testnet endpoints).

**Demo video:** [youtu.be/_ncpy2mu8Yw](https://youtu.be/_ncpy2mu8Yw), under three minutes. In its
drill scene the freeze is from 14:41 JST; the two rejected transfers were sent by hand at 15:16 JST
([section 4](#4-the-freeze-drill-on-chain-1-minute)).

**Live on Concordium testnet today:** the Agent Registry and badges, Concordium ID proofs, account
signatures, the anchors that record proof requests and audit records, and the token controls.
**The token is a contract token.** KYAJPY runs as a CIS-2 contract we deployed on testnet,
[`<13260,0>`](https://ccdexplorer.io/testnet/instance/13260/0), until the KYAJPY Protocol-Level
Token requested from Concordium is issued. The contract checks an allow list and a deny list on
every transfer, as the PLT would. Its code is in
[`contracts/kyajpy-cis2`](../contracts/kyajpy-cis2) and the Desk's rail in
[`packages/cis2-rail`](../packages/cis2-rail). Entries 0 to 19 of the evidence log ran on `FakeRail`, an in-memory stand-in whose links
start with `fake://`; entry 20 records the switch to the contract token.

## 1. Two agents with valid badges (1 minute)

| Agent | Role | Badge check (expect `"badge_valid": true`) |
| --- | --- | --- |
| #1679 | Buyer agent. Its wallet is a second account of its owner's identity, set with `setAgentWallet`. | [JyP9WawYY6odg3HPwkBkW](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9WawYY6odg3HPwkBkW?network=testnet) |
| #1680 | Seller agent on a company identity. Its wallet is its owner account, as `register` sets it. | [JyP9Wc32U8JZWAXCPbBpy](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9Wc32U8JZWAXCPbBpy?network=testnet) |

The registry transactions are in `evidence/phase1/agents.json`. The cards declare
`x402Support`: #1679 pays #1680 for an API call over x402, so far in CCD, with the fee sponsored by
the issuer's operations account (`evidence/agent-log.ccd.jsonl`, `evidence/seller-log.ccd.jsonl`;
the transactions are listed in [TESTNET.md](TESTNET.md)).

## 2. One decision record (2 minutes)

[`evidence/desk-log.jsonl`](../evidence/desk-log.jsonl), entry 22: agent #1679 applied for
Tier 2 and was approved, on the KYAJPY contract token. Entries 22 to 26 come from the latest run of
`pnpm demo:onboard` (2026-12-05); entries 0 to 19 are earlier runs on `FakeRail`. The record lists
16 checks, each with what was checked:

- registry (2): the agent exists and is active;
- badge (1): valid, checked fresh for this decision;
- wallet (4): the registered wallet, its signature on the Desk's one-time challenge, that it is
  not on the token's deny list, and that it is a dedicated account, not the owner's;
- self-serve cap (1): new agents approved today, counted from this log;
- owner proof (4): a Concordium ID proof, checked against the chain, that the owner is 18 or over
  and lives in an allowed country, without revealing either value; bound to this agent, this
  wallet and this challenge; made with the registered owner's account. The proof is made on the
  owner's side, never by the Desk. In this demo a script stands in for the owner's wallet (see
  [Not live yet](#not-live-yet));
- mandate (4): signed with the registered owner's on-chain keys; names this agent, wallet, owner
  and an unused nonce; within the tier limits; not expired.

After the checks, the Desk added the wallet to the contract's allow list and made the first load
of ¥10,000 (entry 23); both transactions are in the record.

Until 2026-12-03 this log was named `evidence/desk-log.fake.jsonl`, and older evidence files still
use that name: it is the same file with the same hashes.

The repository's history was rewritten once before it was made public, and once more on 2026-12-31,
when only commit messages changed. Evidence files cite commits by the hashes of their time;
[COMMIT-MAP.md](COMMIT-MAP.md) gives today's hash of each commit on main.

Its two anchors on CCDExplorer:
[proof request](https://ccdexplorer.io/testnet/transaction/d41adf4e4a092a03caf4c9cf7df83d49de105e005df122bc6a53d4ec9352b207)
and [audit record](https://ccdexplorer.io/testnet/transaction/5db3624b2e74f2db2982b6fa61291900d0fcd74605f81d78ebac4413519e839c).
Every Tier 2 or 3 application anchors its proof request; approved ones also anchor the hash of
their audit record. `evidence/phase1/onboarding.cis2.json` → `anchors` holds each anchor of the
run as read back from the chain: 61 bytes, with the fields `type`, `version` and `hash` and
nothing else.

The mandate the owner signed is in the same file (`steps.agentA.signedMandate`); its JCS SHA-256
is the record's `mandateHash`.

## 3. Refusals (1 minute)

Every test named below passed in [`evidence/tests/unit-tests.json`](../evidence/tests/unit-tests.json)
(commit `3c971b7`, which the file calls `ad5be40`, 442 tests). The same file holds the KYAJPY
contract's 17 Rust tests (lists, transfers, mint and burn reserved to the issuer, pause) and the
SHA-256 of the module they built, `c06d6210…`, the module deployed as `<13260,0>`.

| Attack | Test | Result |
| --- | --- | --- |
| Replayed challenge | `apps/desk/test/desk.test.ts`: "refuses a replayed challenge without writing evidence". Live: `onboarding.cis2.json` → `steps.replayedChallenge` | Refused (HTTP 409); a challenge is accepted once |
| Signature from a wallet that is not the registered agent wallet | `desk.test.ts`: "refuses a signature from a wallet that is not the registered agent wallet". Live: log entry 25 | Rejected: `wallet.challenge` |
| Proof bound to another agent | `packages/kya-core/test/identity.test.ts`: "refuses a proof made for another challenge or naming another block"; `desk.test.ts`: "refuses an owner proof bound to another agent, and a mandate outside the limits". Live: `evidence/phase1/owner-proofs.json`, six refusals (three attacks for each of the two agents) | Refused: `owner.binding` |
| Expired mandate | `packages/kya-core/test/mandate.test.ts`: "refuses another agent or wallet, a reused nonce, limits above the tier and an expired mandate". Live: log entry 26 | Rejected: `mandate.notExpired` |
| Load above the cap or the daily load | `packages/kya-core/test/rail-tiers.test.ts`: "refuses a load above the cap or the daily load" | Refused |
| Revoked agent applying | `desk.test.ts`: "refuses a revoked agent at apply, and a revocation between apply and complete" | Refused; in the 2026-12-05 drill the revoked agent's wallet went on the deny list, and the token contract rejected its next KYAJPY transfer (section 4) |
| Payee not on the allow list | `rail-tiers.test.ts`: "rejects transfers until sender and recipient are both on the allow list" | Rejected by the KYAJPY contract (section 4, last row) |
| Deny-listed sender | `rail-tiers.test.ts`: "keeps money inside the listed circle and freezes a denied wallet"; `desk.test.ts`: "refuses a deny-listed wallet, an expired challenge and the self-serve cap" | Rejected by the KYAJPY contract (section 4, fourth row) |
| Tampered evidence line | `packages/kya-core/test/evidence.test.ts`: "finds a tampered payload, a removed line, a reordering and a forged hash" | Detected at the changed line (`pnpm evidence:verify`) |

## 4. The freeze drill on chain (1 minute)

On 2026-12-05 the key of drill agent #1751 was treated as stolen. Record:
[`evidence/drill-2026-12-05T05-07-55-377Z.json`](../evidence/drill-2026-12-05T05-07-55-377Z.json).

| Step | Expected | Transaction |
| --- | --- | --- |
| The attacker signs with the leaked key and pays the seller ¥100 | Goes through | [606e8cfd…](https://ccdexplorer.io/testnet/transaction/606e8cfddcaeb3704e4f891695815353f83b35f15926b1d43266248198bad854) |
| The owner revokes #1751 in the registry | Status Revoked | [18ea6ca2…](https://ccdexplorer.io/testnet/transaction/18ea6ca2c2a12b11b3e9a0a217d0248cbf6c1189ca7f0cd4510a73cd219184ca) |
| The Desk's watcher puts the wallet on the deny list (log entry 32) | 8 s after the revocation, finalized block times | [6aa2e7b7…](https://ccdexplorer.io/testnet/transaction/6aa2e7b7a3899a8bb6b3e80b715e8ca337dbd0dfb44fac59a034120645b0097a) |
| The attacker repeats the transfer | Rejected by the contract: sender in deny list | [02ba26b0…](https://ccdexplorer.io/testnet/transaction/02ba26b0f981afa458ebd0a0df9ca171faad844e9e06bf47f6962585804b5103) |
| A listed wallet pays an account that is not listed | Rejected by the contract | [070e4274…](https://ccdexplorer.io/testnet/transaction/070e42741825bdabb7c7e4990d214a8b9c2b239029bcfa8d20d5abf94eb22568) |

The evidence log's head after the drill (entry 32) is anchored on chain in entry 33:
[f703a636…](https://ccdexplorer.io/testnet/transaction/f703a63653e88378b46667e9d3c9d4eec47003764942c7c0e456a324d5d0f7ed)
(`pnpm anchor:show f703a63653e88378b46667e9d3c9d4eec47003764942c7c0e456a324d5d0f7ed`).

On 2026-12-07 the drill ran again for the recording, with #1766 (agent-e). Record:
[`evidence/drill-2026-12-07T05-41-26-544Z.json`](../evidence/drill-2026-12-07T05-41-26-544Z.json),
status `failed`. The attacker paid once
([1bcf4333…](https://ccdexplorer.io/testnet/transaction/1bcf43337a894a8b6e702787475e5ea17a10e25922dd74588dfcec71618bc27d)),
the owner revoked #1766
([55569781…](https://ccdexplorer.io/testnet/transaction/555697815f3a851835aa135a461e70132f06f84be691d5188282bcf47a4d0705)),
and the Desk's watcher put the wallet on the deny list 10.0 s later, by finalized block times
(log entry 39,
[bd993bf9…](https://ccdexplorer.io/testnet/transaction/bd993bf98a035b68c874bf52c9af58be26a1af90204c7205a31a82c094473cce)).
The drill's retry was not sent: for an update the contract rejects in its dry run, the CIS-2 rail
sets an energy cap of 10,000 NRG, and agent-e could not cover the fee for it. So the record says
`failed`, and the step after the retry did not run. At 15:13 JST owner-b sent agent-e 100 CCD
([f3b8515e…](https://ccdexplorer.io/testnet/transaction/f3b8515e612b1d626d73969ea3529d70accff17185e35fcc03c7af972daa89a4)),
and at 15:16 JST both transfers were sent by hand, once each, through the rail functions the
drill uses ([`scripts/src/oneoff/after-drill-transfers.ts`](../scripts/src/oneoff/after-drill-transfers.ts);
record
[`evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json`](../evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json)):

| Sent by hand after the drill | Result | Transaction |
| --- | --- | --- |
| The attacker repeats the transfer | Rejected by the contract: sender in deny list (code -6) | [b3c55a12…](https://ccdexplorer.io/testnet/transaction/b3c55a1264ecd573498311bf04edaa09c2bf6eb37b60d2432cbeb6542353e443) |
| A listed wallet pays an account that is not listed | Rejected by the contract: recipient not in allow list (code -9) | [7b71bd47…](https://ccdexplorer.io/testnet/transaction/7b71bd47a1143390251e513bf2c68e6c74b66e1c798fb1b5fbc457303a8e2b5d) |

The head after the freeze (entry 39) is anchored on chain in entry 40:
[5ac17d46…](https://ccdexplorer.io/testnet/transaction/5ac17d469b347e0fd02830a7f8ea8e35f6ad44232ccecc30f0c3cc00c319bb46)
(`pnpm anchor:show 5ac17d469b347e0fd02830a7f8ea8e35f6ad44232ccecc30f0c3cc00c319bb46`). The two
transfers sent by hand are not in the evidence log; `pnpm testnet:ledger` lists them under the
drill's own transactions and checks them against the chain.

Entry 41, an annotation, notes the drill in the log as it happened (why the record says `failed`,
the 100 CCD to agent-e, and both transfers sent by hand with their transaction hashes), and
entry 42 anchors it on chain:
[b0a6869b…](https://ccdexplorer.io/testnet/transaction/b0a6869b17f120297123c9216abad19bc9085d93197b7306fbea3064fdb65bff)
(`pnpm anchor:show b0a6869b17f120297123c9216abad19bc9085d93197b7306fbea3064fdb65bff`).

Entry 29 shows the Desk failing closed when it could not reach the badge service: agent #1697's
application was refused on `badge.valid` alone, and the listings already in place were left as
they were. Its retry a few minutes later was approved (entry 30).

Entry 34 is an application from the apply page signed in the Concordium Browser Wallet. Agent
#1720 was registered through the registry dashboard, and the metadata hash on chain does not match
its card, so its badge does not verify. The Desk refused it on that check alone; `wallet.challenge`
passed with the Browser Wallet signature
([sign in](screenshots/12-5/step10-1720-sign-in-browser-wallet.png),
[signature request](screenshots/12-5/step10-1720-wallet-signature-request.png),
[decision](screenshots/12-5/step10-1720-refused-1440.png)).

## 5. Check it yourself, without keys

```sh
pnpm install
pnpm test               # unit tests, no network
pnpm evidence:verify    # the evidence log's hash chain
pnpm testnet:ledger     # every transaction we sent, read back from the chain, with a completeness check
pnpm anchor:show d41adf4e4a092a03caf4c9cf7df83d49de105e005df122bc6a53d4ec9352b207
```

### One agent's evidence pack

`pnpm evidence:export --agent <number> --out <dir>` writes everything the Desk recorded about one
agent into a folder, read-only, from the evidence log alone (no keys, no network, no personal
data): its entries with their hashes and the rail they ran on, the head anchors that cover them,
the transactions they cite, a byte-for-byte copy of the log, and a README on checking it with
`pnpm evidence:verify`, `pnpm anchor:show` and `pnpm verify`. `--attach <file>` adds an evidence
file the log does not hold, copied byte for byte; its README says that no hash chain or anchor
covers it. Two examples:

- [`docs/examples/evidence-pack-1679`](examples/evidence-pack-1679/README.md): #1679, the buyer
  agent: its decisions and loads on FakeRail and on the contract token, the annotation about
  them, and the rail switch that ended its FakeRail listing (14 entries).
- [`docs/examples/evidence-pack-1766`](examples/evidence-pack-1766/README.md): #1766, the drill
  agent of 2026-12-07: its decision, first load and freeze, and the annotation on that drill
  (4 entries), with the record of the two transfers sent by hand after it attached (section 4).

To check them:

```sh
pnpm evidence:verify docs/examples/evidence-pack-1679/desk-log.jsonl
pnpm verify --log docs/examples/evidence-pack-1679/desk-log.jsonl
pnpm evidence:verify docs/examples/evidence-pack-1766/desk-log.jsonl
pnpm verify --log docs/examples/evidence-pack-1766/desk-log.jsonl
```

## Testnet settings to know

- All identity attributes are invented.
- Tier 3 accepts company attributes from the Concordium testnet IP, because the testnet verifier
  of Global FinReg, a business identity provider, cannot be scripted. In production, Tier 3
  accepts business identity providers only.
- The Desk anchors the evidence log's head on chain after a drill, and otherwise once 24 hours have passed since the last anchor and the log has grown. A restart or a rail switch alone does not anchor.

## Not live yet

- KYAJPY as a Protocol-Level Token: requested from Concordium, not issued yet. Until then the
  contract token above stands in.
- x402 payments in KYAJPY: the paid calls so far settle in CCD.
- A hosted Desk. The judge page is a read-only snapshot with an in-browser check; the Desk, the
  apply flow (apply page and agent pages, self-serve Tier 1 for any registry agent) and the MCP
  endpoint run on the issuer's machine (127.0.0.1); the screenshots in section 4 are from them.
- A Concordium ID proof made in a real Browser Wallet: the owner proofs so far come from a script
  that stands in for the owner's wallet.

More: [ARCHITECTURE.md](ARCHITECTURE.md), [TESTNET.md](TESTNET.md) (accounts and every
transaction), [VERIFIED.md](VERIFIED.md) (what we checked against official sources, and how).
