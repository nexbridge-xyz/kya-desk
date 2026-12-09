# Architecture

KYA Desk is the issuer's side of Know-Your-Agent: it decides which agent wallets may hold the
issuer's stablecoin, sets their limits, and keeps a record of every decision. The control sits in
the token itself. A wallet the Desk has not listed cannot send or receive KYAJPY, whatever app or
key is used.

This page describes the design and the state after Phase 1 (2026-12-03); for what runs today, see
[What works today](../README.md#what-works-today) in the README. Parts marked *planned* come in
later phases.

## Parts

| Part | What it does | Where |
| --- | --- | --- |
| `kya-core` | Rules and chain access: tier checks, mandates, owner-proof requests and verification, the evidence log, the registry reader and writer, badge checks, token rails. | `packages/kya-core` |
| Desk | The issuer's HTTP API: `/kya/apply`, `/kya/complete`, `/kya/agents/:id`, `/kya/self-serve`, `/evidence`. Holds the issuer's two keys (below) and nothing else. | `apps/desk` |
| Owner and agent wallets | Sign challenges and mandates, answer proof requests. In the demo, scripts stand in for these wallets in a separate process. | `scripts/src/owner-wallet`, `scripts/src/demo` |
| Seller and buyer agents | x402 payments: live in CCD, with the fee sponsored by the issuer's operations account; in KYAJPY *planned*. | `apps/seller`, `apps/agent` |
| Watcher | Every 5 seconds: each listed agent's registry status and whether its wallet is on the allow list and the deny list. Every minute: badge, agent card, balance against the cap, and the desk-ops balance. A listed agent revoked or gone from the registry: the Desk puts its wallet on the deny list and records a `freeze` entry with the trigger and the latency; an approval past its expiry: the Desk takes the wallet off the allow list and records an `offboard` entry (`mandate.expired`), and the agent may apply again. A failed badge does not freeze: it blocks new applications and shows in the watch view, because a badge can fail for reasons outside the agent's control (its card host is down), while a freeze is a deny-list entry only the issuer lifts; freezes stay tied to revocation in the registry. Run on chain in the 2026-12-05 drill on the KYAJPY contract token: the freeze followed the revocation by 8 seconds ([JUDGES.md, section 4](JUDGES.md#4-the-freeze-drill-on-chain-1-minute)). | `apps/desk` |

## How the pieces connect

```mermaid
flowchart LR
  subgraph owner_side["Owner side"]
    OW["Owner wallet<br/>proof, signed mandate"]
    AW["Agent wallet<br/>signs challenges, pays"]
  end
  subgraph issuer_side["Issuer side"]
    DESK["KYA Desk<br/>tier checks, decisions"]
    LOG[("Evidence log<br/>hash chain")]
    OPS["desk-ops account<br/>anchors and fees"]
    GOV["issuer account<br/>governance key"]
  end
  subgraph chain["Concordium testnet"]
    REG["Agent Registry CIS-8004<br/>and badge service"]
    VA["Verify and Access<br/>anchored requests"]
    PLT["KYAJPY PLT<br/>allow list, deny list"]
  end
  SELLER["Seller agent<br/>checks the memo"]
  FAC["x402 facilitator<br/>local, sponsors fees"]

  AW -- "apply, signed challenge" --> DESK
  OW -- "proof, mandate" --> DESK
  DESK -- "agent, owner, wallet, status" --> REG
  DESK -- "verifies proofs" --> VA
  OPS -- "RegisterData: hashes only" --> VA
  DESK -- "decision records" --> LOG
  GOV -- "allow, deny, mint, load" --> PLT
  AW -- "pays (planned)" --> FAC
  FAC -- "submits transfer" --> PLT
  FAC -. "settled" .-> SELLER
  SELLER -- "memo check (planned)" --> PLT
```

## Onboarding

```mermaid
sequenceDiagram
  participant A as Agent wallet
  participant O as Owner wallet
  participant D as Desk
  participant C as Concordium testnet
  A->>D: POST /kya/apply {agentId, tier}
  D->>C: agentOf: active? owner? registered wallet?
  D->>C: RegisterData: hash of the proof request (Tier 2 and 3, paid by desk-ops)
  D-->>A: one-time challenge, proof request, mandate fields
  A->>A: sign the challenge with the registered wallet
  O->>O: make the proof bound to agent, wallet and challenge; sign the mandate
  A->>D: POST /kya/complete {signature, proof, mandate}
  D->>C: badge, keys, deny list, proof and anchor checks
  D->>D: decide: every check for the tier must pass
  D->>C: allow-list the wallet and make the first load (issuer key)
  D->>C: RegisterData: hash of the audit record (desk-ops)
  D->>D: append the decision record to the evidence log
```

The Desk consumes the challenge before it runs any check, so a challenge is accepted once, even
when the checks fail. Refusals before a decision (unknown, used or expired challenge) are answered
with an error and write no record; every completed application writes one decision record:
approved, rejected or already_listed.

**Self-serve never changes a listing.** A Tier 1 application for an agent or wallet with a
current listing (active and not expired), at any tier, runs every check like any other; if they
pass, the decision is `already_listed`, naming the listing and its tier: no load, and the tier,
cap and expiry stay as they are. `/kya/complete` decides one application at a time per agent and
per wallet, so of two applications that run at once one is approved and the other is
`already_listed`. **The self-serve cap counts new Tier 1 agents.** A
Tier 1 approval counts toward the 20 a day when the agent and its wallet had no current listing
at that moment; re-applications and Tier 2 and 3 approvals do not count. `GET /kya/self-serve`
gives today's count. **A wallet stopped for a trigger does not come back through the Desk.** An
agent or wallet the Desk froze or offboarded because of a revocation, a badge failure, an owner's
panic or an incident is refused at apply and again at complete (409, no record), with a pointer
to the issuer, who alone can restore it. A listing that simply expired may apply again.

## Tiers

| Tier | Who | Checks | Limits (testnet defaults in `packages/kya-core/src/config.ts`) |
| --- | --- | --- | --- |
| 1 | Any agent in the registry with a wallet | Agent found and active in the registry; badge valid; the registered wallet signed the one-time challenge; wallet not on the deny list; self-serve cap (20 new agents a day) | Balance cap ¥1,000, first load ¥500, 7 days |
| 2 | Agents whose owner proves attributes | Tier 1, plus the owner's Concordium ID proof (18 or over; country of residence in JP, SG, DE, FR, NL, CH or GB) bound to this agent, wallet and challenge and made with the registered owner's account; plus a mandate signed by the owner; plus a dedicated agent wallet (not the owner's own account) | Set by the mandate, up to a ¥50,000 balance cap, ¥20,000 daily load and 90 days |
| 3 | Business sellers | Tier 1, plus a business identity proof that reveals the legal name | Receive only (balance cap 0), 90 days |

**Every tier needs a registered agent wallet.** CIS-8004 sets the agent wallet to the sender at
`register` and clears it when the agent token is transferred, until the new owner calls
`setAgentWallet`; it names no stand-in. So an agent without one fails `wallet.registered`, and the
Desk never falls back to the owner account.

**A day is a day in Japan time.** The daily load and the self-serve cap of new agents a day count
per calendar day in `dayTimeZone` (`packages/kya-core/src/config.ts`; `KYA_DAY_TIME_ZONE` overrides
it). The default is Asia/Tokyo, since a yen issuer counts its days in Japan time and the UI shows
JST: a day runs from 00:00 to 24:00 JST (15:00 to 15:00 UTC). Times in the evidence log stay in
UTC.

**Watcher intervals.** Registry status and the two lists: every 5 seconds. Badge, card and
balances: every minute. Chain reads go through the Desk's limit of 2 requests a second, so with
many listed agents a round takes longer than 5 seconds; a round never overlaps the one before it.
After the watcher acts on a revoked agent, it reads that agent again at once.

The caps bound what the Desk loads, not what a wallet holds: other allow-listed wallets can
still send KYAJPY to an agent wallet. Tier 2 therefore needs a dedicated agent wallet, so that it
holds only what the Desk loads and what others pay it; Tier 1 allows the owner's own account and
the decision record notes it. A stolen agent key can spend the wallet's whole balance, and only
until the freeze. The watcher alerts when a balance is above its cap.

The residence set, the minimum age and the accepted identity providers are configuration: on
mainnet the issuer's compliance team owns them.

## Decisions

1. **Owner proofs are made on the owner's side.** The Desk builds and anchors the request and
   verifies the answer; it never creates a proof and never loads an owner's or agent's seed phrase,
   identity file or key. `apps/desk/test/no-owner-secrets.test.ts` scans `apps/desk` and
   `kya-core` for such code, and the key loader refuses every role except `issuer` and `desk-ops`.
   The demo runs the Desk as its own process, and the scripts that stand in for wallets run in
   another.
2. **Only hashes go on chain.** Proof requests and audit records are anchored with `RegisterData`
   as CBOR `{type, version, hash}`. Statements, attribute values and nonces stay off chain; the
   full audit record stays in the Desk's private data folder.
3. **Two issuer keys.** The `issuer` account is KYAJPY's governance account and is used for token
   governance (allow list, deny list, mint, burn) and treasury transfers, nothing else. A separate
   `desk-ops` account pays for anchors and sponsored fees, so the governance key stays out of
   routine use. On mainnet the governance key sits in an HSM with dual control.
4. **Each agent wallet is an account of its owner's identity.** That keeps a lawful route from any
   allow-listed wallet to an accountable owner, through Concordium's identity disclosure process,
   without the Desk holding personal data ([TESTNET.md](TESTNET.md#why-each-agent-wallet-sits-under-its-owners-identity)).
5. **Business identities.** In production, sellers prove a business identity from a business
   identity provider such as Global FinReg. On testnet the demo seller uses invented company
   attributes from the Concordium testnet IP, because Global FinReg's verifier cannot be scripted.
6. **x402 with a local facilitator** (live with payments in CCD; in KYAJPY *planned*). No hosted
   Concordium testnet facilitator was available on 2026-12-03, so we run the facilitator from the
   official `@x402/concordium` package with a testnet sponsor account. The facilitator does not
   inspect the memo, so the seller checks it.
7. **The Desk runs its own proof checks.** It runs each verification step from the SDK itself
   (the request anchor, the proof, the credential's status) and checks that the proof is bound to
   this agent, wallet and challenge, so every check appears by name in the decision record.
8. **One token interface, three rails.** `PltRail` is for the KYAJPY PLT once it is issued;
   `Cis2Rail` uses the KYAJPY CIS-2 contract token on testnet today; `FakeRail` applies the same
   list rules in memory, for tests and local runs. A freeze means different things per rail: on
   the PLT the chain rejects the wallet's token transfers; on the contract token the KYAJPY
   contract rejects them, in any app, and the wallet can still move CCD. FakeRail's transactions carry synthetic hashes
   and `fake://` links. Every rail writes to one evidence log, `evidence/desk-log.jsonl`, in one
   hash chain: a `rail.switch` entry (`pnpm evidence:switch-rail`) records where the token steps
   move to another rail, names the token exactly (the PLT's token id, or the CIS-2 contract and
   token id, and the network), ends every listing before it, carries no balance over and drops
   applications opened before it. A Desk refuses to start on a rail or token other than the one
   the log's last switch names, and the switch tool refuses to write while a Desk on the port
   writes that log, or when it cannot tell. Listings and loads are rebuilt only from the log;
   used mandate nonces and accepted mandate hashes count from the whole log. The Desk's state file
   keeps open applications and signed mandates. `GET /kya/evidence?agentId=` gives the agent's
   entries, every `rail.switch` and every annotation about an entry it returns.
9. **Evidence log.** JSONL, one entry per line; each entry's hash covers the previous entry's hash
   (JCS, SHA-256), so a changed, removed or reordered line is detected
   (`pnpm evidence:verify`). On a chain rail the Desk anchors the log's head after a drill, and otherwise once 24 hours have passed since the last anchor and the log has grown. A restart or a rail switch alone does not anchor: desk-ops sends 45 bytes of RegisterData (`KYAH`, a version, the head's seq and
   hash) and the Desk records an `anchor` entry naming that head. `GET /kya/anchor` tells the UI
   whether the current head is anchored; until the first anchor it shows "head not anchored yet".
   A failed anchor never stops the Desk: it is printed, shown at `GET /kya/anchor`
   (`lastFailure`) and tried again after 1, 2, 4 … minutes, at most 30. On testnet the head has been
   anchored since 2026-12-05 (log entries 21 and 33).

   **Known gap: a decision is written after its chain actions.** The Desk appends the decision
   record only once the allow-list entry and the first load have finished, so a crash between
   them would leave a listed or loaded wallet with no evidence entry. `pnpm verify` compares the
   chain with the log (the hash chain, every head anchor, every transaction since the last
   `rail.switch`, and the allow-list and deny-list state of every account the project knows) and
   reports any such wallet. A PLT's lists cannot be enumerated, so an account the project does
   not know is not seen. If it is cheap after Phase 3, the Desk will write the decision first and
   a result entry after each chain action.
