# KYA Desk

KYA Desk: Know-Your-Agent controls for stablecoin issuers, enforced on chain.

A testnet demo on Concordium, state on 2026-12-08. Judges: start with
[`docs/JUDGES.md`](docs/JUDGES.md).

Demo video (under three minutes): [youtu.be/_ncpy2mu8Yw](https://youtu.be/_ncpy2mu8Yw).

Testnet link: [the judge page](https://nexbridge-xyz.github.io/kya-desk/), a read-only snapshot of
the Desk with an in-browser check (the Desk's Tier 1 checks that need no keys, run against public
testnet endpoints). The Desk, the apply flow and the MCP endpoint run on the issuer's machine.

Today the registry, badge, Concordium ID and signature checks are live on testnet, and so are the
token controls. The token is KYAJPY, a **CIS-2 contract token** we deployed on testnet
(contract `<13260,0>`), not a Protocol-Level Token: the KYAJPY PLT has been requested from
Concordium and is not issued yet. The contract checks an allow list and a deny list on every
transfer, as the PLT would. The contract is in `contracts/kyajpy-cis2`, its rail in `packages/cis2-rail`.

## What works today

- **Agents with valid badges.** Agents in the Concordium Agent Registry with a valid "Verified by
  Concordium" badge: #1679 (buyer), #1680 (seller) and #1697 (self-serve). #1751 and #1766 were
  drill agents and are revoked.
- **The Desk's onboarding API.** An agent applies, its registered wallet signs a one-time
  challenge, and the Desk runs the checks for the tier it asked for. Tier 2 adds a Concordium ID
  proof made on the owner's side, never by the Desk (18 or over, country of residence in an
  allowed set, neither value revealed), and a mandate signed by the owner. In the demo, a script
  stands in for the owner's wallet. Every completed application writes one decision record to a
  hash-chained evidence log.
- **Self-serve apply and MCP, locally.** A web page lets any registry agent apply for Tier 1 and
  sign the challenge in the Concordium Browser Wallet, and an MCP endpoint offers the same flow to
  agents. Both run on 127.0.0.1 so far.
- **Paid API calls over x402.** #1679 pays #1680 per call; the payments settle in CCD so far, with
  the fee sponsored by the issuer's operations account.
- **Hashes on chain, not data.** Each proof request, and the audit record of each approved
  proof, is anchored on testnet as a hash. The Desk never holds an owner's key or seed phrase.
- **Token rules on chain.** Approved agents are added to the KYAJPY contract's allow list and
  loaded from the issuer's treasury; a transfer to or from an account that is not on the allow
  list, or that is on the deny list, is rejected by the contract. `PltRail` already reads live
  Protocol-Level Tokens and takes over once the KYAJPY PLT is issued.
- **The freeze drill.** On 2026-12-05 a drill agent's key was treated as stolen: the attacker paid
  once, the owner revoked the agent in the registry, the Desk's watcher put the wallet on the deny
  list 8 seconds later (finalized block times), and the attacker's next transfer was rejected by
  the contract. The evidence log's head was then anchored on chain. On 2026-12-07 the drill ran
  again with #1766: the freeze came 10.0 seconds after the revocation, but the drill's retry was
  not sent, because the attacker's account could not cover the fee cap, so its record says failed.
  Both transfers were then sent by hand, once each, and the contract rejected them
  ([`docs/JUDGES.md`](docs/JUDGES.md), section 4).

## Development

Requires Node 22 and pnpm.

```sh
pnpm install
pnpm check              # format, lint, typecheck, unit tests
pnpm evidence:verify    # check the evidence log's hash chain (no key, no network)
pnpm testnet:ledger     # every testnet transaction we sent, checked against the chain
pnpm verify             # the evidence log against the chain: anchors, transactions, list state
pnpm demo:onboard       # onboard agent #1679 (Tier 2) and the seller (Tier 3); needs the key files
pnpm desk               # run the Desk API on 127.0.0.1:8410
```

Keys never live in this repository: they stay in `~/.kya-desk/keys/` (mode 600), and `.env`
holds paths only. See `.env.example`.

## Docs

- [`docs/JUDGES.md`](docs/JUDGES.md): a five-minute path and the red-team table.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): parts, diagrams, tiers and design decisions.
- [`docs/TESTNET.md`](docs/TESTNET.md): accounts, identities, agents and every transaction.
- [`docs/VERIFIED.md`](docs/VERIFIED.md): what we checked against official sources, and how.
- [`docs/PATH-TO-MAINNET.md`](docs/PATH-TO-MAINNET.md): who runs what in production, keys and dual
  control, gaps before mainnet and the rollout.
- [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md): regulatory fit (draft, under review).

## Not production-ready

Testnet demo. Unaudited. All identity attributes are invented.

## Path to mainnet

Details in [docs/PATH-TO-MAINNET.md](docs/PATH-TO-MAINNET.md).

1. A licensed bank or trust company issues its own PLT on Concordium mainnet and holds its governance key.
2. The key sits in the issuer's HSM. Freezes run automatically; unfreezing, minting and burning need two people.
3. The issuer's compliance team sets the KYA policy. NexBridge supplies the Desk and holds neither the key nor customer funds.
4. First users are companies whose procurement agents pay for data and software APIs, and the sellers of those APIs.
5. When Concordium's Protocol-Level Locks go live (scheduled for 2027-01-27), mandate limits also hold on chain.

## Team

NexBridge Inc., a Tokyo startup building blockchain infrastructure for licensed financial
institutions. [nexbridge.xyz](https://nexbridge.xyz) · [x.com/0xNexBridge](https://x.com/0xNexBridge)

## License

MIT
