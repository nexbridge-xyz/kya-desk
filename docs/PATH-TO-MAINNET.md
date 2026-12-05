# Path to mainnet

An issuer that lets AI agents hold its stablecoin must control who holds the token, freeze misuse and trace every wallet to an accountable owner. KYA Desk shows those controls on Concordium testnet, with NexBridge playing the issuer. In production a licensed bank or trust company issues the token, holds the governance key and sets the KYA policy. NexBridge supplies the Desk.

The controls sit in the token, so no seller, wallet or agent framework has to install anything from us. With the PLT, the chain enforces the issuer's allow list and deny list for every wallet and every app. On testnet today the KYAJPY contract token enforces them: the contract rejects a KYAJPY transfer from or to a wallet outside the lists, in any app. What changes on mainnet is who holds which key, which identities are real, and who operates each part.

## Who runs what

The issuer holds the key and makes every decision that needs a person. The Desk checks, prepares and records; it never holds the governance key or customer funds.

```mermaid
flowchart TB
  owner["Agent owner<br/>(a company)"]
  compliance["Issuer's compliance team"]
  registry["Agent Registry"]
  desk["KYA Desk<br/>checks, watcher, evidence log"]
  policy["Issuer's signing policy<br/>two officers approve<br/>unfreeze, mint and burn"]
  hsm["Issuer's HSM<br/>governance key"]
  plt["Issuer's PLT<br/>allow list and deny list"]
  agent["Agent wallet"]
  seller["Seller<br/>(data or API provider)"]
  owner -->|registers or revokes the agent| registry
  owner -->|ID proof and signed mandate| desk
  compliance -->|KYA policy| desk
  registry -->|status and badge| desk
  desk -->|governance request| policy
  policy --> hsm
  hsm -->|signed governance transaction| plt
  agent -->|pays over x402| plt
  plt -->|settles only between listed, unfrozen wallets| seller
```

| Party | In production | Role |
|---|---|---|
| Issuer | A licensed bank or trust company. In the EU, a credit institution or an e-money institution. | Issues and redeems the token against reserve assets. Holds the governance key in its HSM. Its compliance team sets the KYA policy: tiers, limits, accepted identities and freeze triggers. Approves every unfreeze. |
| KYA Desk | Software from NexBridge, run in the issuer's environment or as a managed service | Runs the tier checks, prepares governance transactions for signing, watches the Agent Registry and keeps the evidence log. |
| Agent owner | A company onboarded by the issuer or its intermediary | Registers its agents, proves its identity with Concordium ID, signs one mandate per agent and revokes an agent when needed. |
| Seller | A data or software API provider | Joins the allow list with a business identity, accepts payment over x402 and redeems through the issuer or its intermediary. |
| Concordium | The chain and its identity layer | Enforces both PLT lists on every token transfer. A court order, not an app, starts its identity disclosure process, which leads from an account to a person. |

## Testnet to mainnet

The token rules, the watcher's triggers and the evidence format stay the same. Keys, identities and operations change.

| | Testnet today | Mainnet |
|---|---|---|
| Token | KYAJPY as a testnet PLT is requested from Concordium and not issued yet. Until it is, the token steps run on the KYAJPY CIS-2 contract token `<13260,0>`, which checks the same allow list and deny list on every transfer. The PLT request names NexBridge's test account as its governance account. | The issuer's own PLT, requested from Concordium by the issuer, with the allow list and deny list switched on at creation. |
| Governance key | A wallet export in a local file (mode 600), used only for governance and treasury transfers | In the issuer's HSM, behind the signing policy below. The Desk never sees it. |
| Routine fees | A separate desk-ops account pays for anchoring and the sponsored x402 fees. | The same split. The ops key has no governance rights, a fee budget and alerts. |
| Owner identity | Concordium ID proofs from the testnet identity provider, with invented attributes | Concordium ID from mainnet identity providers. Most owners are companies, so the owner proof becomes a business identity proof, the same check sellers pass. |
| Agent Registry | The canonical testnet registry | The mainnet registry. Owners register production agents and keep their agent cards current for the badge. |
| Limits | Prepaid caps: the Desk never loads more than the signed mandate allows. | The same caps, plus Protocol-Level Locks once Concordium ships them ([scheduled for 2027-01-27](https://www.concordium.com/article/agent-registry-update-october-2026)). |
| Loads | From the issuer's treasury, on testnet in the KYAJPY CIS-2 contract token until the PLT is issued | From the owner's own funds, within the signed mandate |
| Payments | x402 with fees sponsored by desk-ops, through the official package's facilitator, which we run. The paid calls on testnet so far settle in CCD. | A hosted facilitator, run by the issuer or a provider it appoints, with the same checks |
| Watcher | One process: registry status and the allow and deny lists of every listed agent every 5 seconds; badge, card and balances every minute. The freeze ran on chain in the 2026-12-05 drill: the deny-list entry followed the revocation by 8 seconds | Two independent watchers that follow finalized blocks, with alerting and a freeze-time target agreed with the issuer |
| Evidence | Hash-chained JSON lines. The Desk anchors the head hash on chain after a drill, and otherwise once 24 hours have passed since the last anchor and the log has grown. | The same format, fed into the issuer's record systems for its retention period. Still no personal data. |
| Hosting | A developer machine | The issuer's environment, or a managed service under the issuer's outsourcing controls |

## Keys and dual control

Anything that stops money runs automatically. Anything that creates money, unfreezes it or changes the rules needs two people.

A PLT has one governance account, and only that account can mint, burn, change the lists or pause the token ([CIS-7](https://proposals.concordium.com/CIS/cis-7.html)). In production its key sits in the issuer's HSM. Concordium account keys are Ed25519, so the HSM must support Ed25519 signing. A signing policy in front of the HSM decides what the Desk can get signed.

| Governance operation | Who triggers it | Why |
|---|---|---|
| Add to the deny list (freeze), remove from the allow list (offboard) | The Desk's watcher, automatically | These only stop money. After a key leaks, seconds matter. |
| Add to the allow list | The Desk, automatically, once every tier check passes and the decision is in the evidence log | The issuer's policy and the owner's mandate set the limits in advance. |
| Remove from the deny list (unfreeze), mint, burn, pause, unpause, and any policy or limit change | Two officers approve, then the HSM signs | These create money, unfreeze it or change the rules. |

Concordium accounts can also require several signatures through signature thresholds. A threshold applies to every transaction from the account, freezes included. We therefore keep dual control in the signing policy, so that freezes stay automatic. Keys can be rotated with a credential key update, and the governance account keeps its address.

The split also limits the damage from a compromised Desk. It can freeze wallets, or admit agents up to the policy's daily limit, but it cannot unfreeze, mint, burn or pause. If the Desk is down, the issuer can still freeze from its own governance tooling, because the key and the signing policy run outside the Desk.

## Regulatory fit

KYA Desk is designed to support an issuer's existing obligations, not to replace them. This section is not legal advice; each issuer confirms the fit with its own counsel. Details are in [COMPLIANCE.md](COMPLIANCE.md).

- **Japan.** The Payment Services Act treats fiat-denominated stablecoins as electronic payment instruments ([Article 2(5)](https://laws.e-gov.go.jp/law/421AC0000000059)). The FSA explains that banks and fund transfer service providers issue them, or trust companies through a trust structure ([FSA briefing material, March 2022](https://www.fsa.go.jp/common/diet/208/03/setsumei.pdf)). For agent wallets, KYA Desk gives such an issuer control over who may hold the token, a freeze that every app must respect and a record of each decision.
- **European Union.** Under MiCA, a crypto-asset that aims to keep a stable value by referencing one official currency is an e-money token ([Article 3(1)(7)](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32023R1114)). It is offered to the public or admitted to trading in the Union by its issuer, authorised as a credit institution or an electronic money institution, or by others with the issuer's written consent ([Article 48(1)](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32023R1114)). The Desk works the same way for such a token.
- **EU AI Act.** Article 12 requires high-risk AI systems to allow the automatic recording of events (logs), and Articles 19(1) and 26(6) require their providers and deployers to keep those logs ([Regulation (EU) 2024/1689](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32024R1689)). The Desk's evidence log is the issuer's own record of every decision, load and freeze, with its time and chain reference; where an agent falls in scope, it can sit alongside those logs. Payments between agents are not in it: each is a transfer on chain, and the paying agent and the seller each keep a hash-chained record of their payments.
- **A lawful route to a person.** The Desk holds proof results, never personal data. A court order starts Concordium's [identity disclosure process](https://docs.concordium.com/en/mainnet/learn/identity/identity-disclosure-processes.html); no app can.

NexBridge supplies software. It holds neither customer funds nor the governance key, and for each deployment model it confirms with counsel whether its role needs a registration.

## Gaps before mainnet

The demo proves the control path on testnet. These parts are missing, and the demo does not hide them.

- **Real identities.** Every identity attribute on testnet is invented. Mainnet needs real identity providers and, for companies, a business identity provider.
- **HSM signing.** The signing policy is a design. The demo signs with a key file.
- **Security review.** The code is unaudited. An external review of the Desk, the watcher and the signing policy comes before any mainnet pilot.
- **Hosted payments.** In the demo we run the x402 facilitator ourselves. Production needs a facilitator with a named operator and uptime commitments.
- **Frozen balances.** A freeze leaves the tokens locked in the wallet. The issuer needs a process to make the owner whole, for example by re-issuing to the verified owner while it accounts for the locked tokens.
- **Monitoring and travel rule.** Transaction monitoring beyond the KYA checks, and the exchange of sender and receiver information with intermediaries, come from the issuer's existing systems. The Desk feeds them its events; the interface is still to be designed with the issuer.

## Rollout in three stages

Each stage ends with a test that the issuer runs. The issuer decides when to move on.

| Stage | What happens | Exit test |
|---|---|---|
| 1. Issuer sandbox on testnet | The issuer's compliance team writes its KYA policy into the Desk config: tiers, limits, accepted identities and freeze triggers. Its operators run the onboarding, payment and freeze drills, and a test partition of the issuer's HSM signs the governance transactions. | The issuer accepts the policy, the evidence export and the measured freeze time. |
| 2. Closed pilot on mainnet | The issuer launches its own PLT for a few corporate customers, whose procurement agents pay a few data and API sellers under low caps. An external security review and the issuer's legal review come first. During the pilot, freeze drills run on a test agent, and on-chain balances are reconciled with the evidence log every day. | Drills pass on mainnet, review findings are closed and the issuer signs off. |
| 3. Production | Onboarding opens to the issuer's corporate customers and more sellers. When Protocol-Level Locks are live, the Desk also applies each mandate's limits on chain through them, and the prepaid caps stay as a second layer. Other issuers and currencies can use the same Desk, because token id and decimals are configuration. | Scheduled freeze drills and reviews continue under the issuer's controls. |
