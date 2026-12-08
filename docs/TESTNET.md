# Testnet: accounts, identities, agents and every transaction

Everything here is on Concordium testnet, where nothing has value. **All identity attributes are
invented.** No real person's data is in any identity, request or file in this repository. Keys are
not in this repository either: they stay in `~/.kya-desk/keys/` (mode 600).

## Identities

The scripts create identities headlessly with the **Concordium testnet IP** (identity provider 0):
an SDK identity request, the provider's test verifier, then the identity object
(`pnpm accounts:create`; how it works is in [VERIFIED.md, section 2](VERIFIED.md#2-identities-and-accounts-without-a-wallet-app)).
Each identity names three privacy guardians, and two of them are needed to decrypt it.

| Identity | Attributes (all invented) | Accounts |
| --- | --- | --- |
| owner-a | personal: a date of birth over 18 years ago, a country of residence in the Tier 2 set | owner-a (credential 0), agent-a (credential 1) |
| owner-b | personal, the same kind | owner-b (credential 0), agent-b (credential 1), agent-c (credential 2), agent-e (credential 3) |
| seller | company: legal name "Example FX Data K.K.", country, business number, registration authority | seller |
| desk-ops | company | desk-ops |

The issuer account (KYAJPY's governance account) comes from the token requester's own Browser
Wallet testnet identity, not from these scripts.

**In production, business identities come from a business identity provider such as Global
FinReg.** Its testnet verifier is a browser application, so it cannot be scripted; the demo
seller and desk-ops therefore carry invented company attributes from the Concordium testnet IP,
which accepts them ([VERIFIED.md, section 2](VERIFIED.md#2-identities-and-accounts-without-a-wallet-app)).

### Why each agent wallet sits under its owner's identity

agent-a is a second account of owner-a's identity, and agent-b, agent-c and agent-e of owner-b's. This is what makes
the lawful route from an agent wallet to its owner work. Every account credential carries the
identity's encrypted identifier. Under a court order, two of the three privacy guardians decrypt
it, and the identity provider then names the identity and can link all of its accounts
([identity disclosure](https://docs.concordium.com/en/mainnet/learn/identity/identity-disclosure-processes.html)).
So every wallet the Desk allow-lists leads, through that process, to an accountable person or
company, and the Desk itself holds no personal data.

## Accounts

| Role | Address | Identity | What it does |
| --- | --- | --- | --- |
| owner-a | [46bS4LCW…](https://ccdexplorer.io/testnet/account/46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR) | owner-a | Owns agent-a in the registry. Makes the owner proof and signs the mandate on the owner's side. In the demo a script stands in for this owner's wallet; the Desk never loads its key. |
| agent-a | [36xYP8BH…](https://ccdexplorer.io/testnet/account/36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63) | owner-a | agent-a's registered wallet. Signs the Desk's one-time challenges and pays the seller over x402 (in CCD so far). |
| owner-b | [488oswa5…](https://ccdexplorer.io/testnet/account/488oswa5zbEeYAbR74sKu8RepKum31SiV3gT8M8CMFVCkhUkVP) | owner-b | Second owner: owns agent-c (#1697) and the drill agents agent-b (#1751, revoked in the 12/5 drill) and agent-e (#1766, revoked in the 12/7 drill). |
| agent-b | [3q3U7m9L…](https://ccdexplorer.io/testnet/account/3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp) | owner-b | Registered wallet of the drill agent #1751: its key is treated as leaked in the drill. |
| agent-c | [3m92t4wJ…](https://ccdexplorer.io/testnet/account/3m92t4wJg2HPCnFCJkFMbbHVAn2DsKWQWjSPTL6wUqTwv6bhmw) | owner-b | Registered wallet of the self-serve agent #1697, for a real Tier 1 application from the apply page. Signs messages only; holds no CCD. |
| agent-e | [3Ymxpw4k…](https://ccdexplorer.io/testnet/account/3Ymxpw4kG8mYeGtwjoqVwpGQhXpn66rJDdGHtXYHhrSD2pNFnt) | owner-b | Registered wallet of #1766, the drill agent for the 2026-12-07 recording: onboarded at Tier 2, then its key is treated as leaked in the drill; on the deny list since. Its fees come from owner-b: 50 CCD at setup, and 100 CCD after the drill for the transfer sent by hand (see Freeze drills). |
| kya-agent-d | [4QNASjoe…](https://ccdexplorer.io/testnet/account/4QNASjoeGw6bXNxmeqsnRPEf135TZcfJNTYErkzPQ1pasaUgtw) | a test identity in a Browser Wallet | Owner and registered wallet of #1720, for the Browser Wallet path of the apply page. Its key stays in that wallet; no script holds it. |
| seller | [41ydFbjs…](https://ccdexplorer.io/testnet/account/41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2) | seller | The seller agent's owner and wallet. Tier 3: receives payments, holds no float. |
| desk-ops | [3p56hS1X…](https://ccdexplorer.io/testnet/account/3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o) | desk-ops | The issuer's operations account. Pays for anchors (`RegisterData`) and sponsors x402 fees, so the governance key stays out of routine use. |
| issuer | [37Ta6Zvx…](https://ccdexplorer.io/testnet/account/37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj) | token requester's wallet | KYAJPY's governance account. Used for token governance (allow list, deny list, mint, burn) and treasury transfers, nothing else. Since 2026-12-05 it is the governance account of the KYAJPY contract token `<13260,0>`. |

## Agents in the registry

CIS-8004 registry `<12802,0>`, the one the hosted badge service checks against.

| Agent | Number | Owner | Wallet | Badge check |
| --- | --- | --- | --- | --- |
| agent-a | #1679 (`8f06000000000000`) | owner-a | agent-a | [`JyP9WawYY6odg3HPwkBkW`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9WawYY6odg3HPwkBkW?network=testnet) |
| seller | #1680 (`9006000000000000`) | seller | seller | [`JyP9Wc32U8JZWAXCPbBpy`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9Wc32U8JZWAXCPbBpy?network=testnet) |
| agent-c | #1697 (`a106000000000000`) | owner-b | agent-c | [`JyP9WveDJZnLcHZTpoArz`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9WveDJZnLcHZTpoArz?network=testnet) |
| agent-b | #1751 (`d706000000000000`) | owner-b | agent-b | [`JyP9XwkDbxiTR2PgV2FFf`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XwkDbxiTR2PgV2FFf?network=testnet) |
| agent-e | #1766 (`e606000000000000`) | owner-b | agent-e | [`JyP9YEASaMCNrtxJqFeLe`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9YEASaMCNrtxJqFeLe?network=testnet) |
| kya-agent-d | #1720 (`b806000000000000`) | kya-agent-d | kya-agent-d | [`JyP9XMpHjAFghA2TF7Cak`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XMpHjAFghA2TF7Cak?network=testnet) |

#1679, #1680, #1697, #1751 and #1766 returned `badge_valid: true` (`evidence/phase1/agents.json`). Their agent
cards are in `evidence/phase1/cards/`; their SHA-256 is pinned on chain with `setAgentURI`.

#1720 was registered on 2026-12-04 through the registry dashboard by kya-agent-d, which is its
owner and agent wallet:
[d76a1c18a9a2080e4b15b35cd36ff6d1461f743e83c26decb128869d17a56adc](https://ccdexplorer.io/testnet/transaction/d76a1c18a9a2080e4b15b35cd36ff6d1461f743e83c26decb128869d17a56adc),
fee 23.182423 CCD. The `metadata_hash` written at registration,
`4483a07419be754903fecf1e86699918c74c5c952152d38f0b1613f40638c79f`, is not the SHA-256 of its card
(`evidence/phase1/cards/demo-browser-wallet-agent-d.json`),
`089c39749c8b56018cb91891ffbf648e5e225ad01c584637c774b482afc7ad32`, so its badge check fails
(`badge_valid: false`). Fix pending. On 2026-12-05 #1720 applied once from the apply page,
signed in the Concordium Browser Wallet; the Desk refused it on `badge.valid` alone and
`wallet.challenge` passed (decision 34, no chain transaction;
[sign in](screenshots/12-5/step10-1720-sign-in-browser-wallet.png),
[signature request](screenshots/12-5/step10-1720-wallet-signature-request.png),
[decision](screenshots/12-5/step10-1720-refused-1440.png)).

## KYAJPY

**KYAJPY is a CIS-2 contract token on testnet, not a Protocol-Level Token.** The KYAJPY PLT has
been requested from Concordium and is not issued yet; until it is, the Desk runs on this contract
token, which checks an allow list and a deny list on every transfer, as the PLT would.

- Contract: [`<13260,0>`](https://ccdexplorer.io/testnet/instance/13260/0), module
  `c06d6210084596ca0247f83ca2113ef3f6ffcc9adb2f500a052a5d2ecfed47c3`, code in
  [`contracts/kyajpy-cis2`](../contracts/kyajpy-cis2). The Desk's rail for it is
  [`packages/cis2-rail`](../packages/cis2-rail).
- Reproducible build: the module built from this repository's source has the same SHA-256 as the
  module deployed as `<13260,0>`,
  `c06d6210084596ca0247f83ca2113ef3f6ffcc9adb2f500a052a5d2ecfed47c3` (for a `.wasm.v1` file, its
  SHA-256 is the module reference). Checked on 2026-12-05 in a fresh clone:

  ```sh
  cd contracts/kyajpy-cis2
  cargo concordium test --out concordium-out/module.wasm.v1
  shasum -a 256 concordium-out/module.wasm.v1
  ```

  Toolchain as `rust-toolchain.toml` pins it: Rust 1.89.0, target `wasm32v1-none`; built with
  cargo-concordium 5.0.0.
- Governance account: the issuer (`37Ta6Zvx…`), fixed at `init`. Symbol KYAJPY, 2 decimals,
  allow list and deny list on, mint and burn by the issuer.
- Metadata: a CIS-2 metadata file, SHA-256
  `6fffd5091008d42bd89a20793f4fb686475528b831031fcec499339386e481d1`, which says "Testnet-only demo
  yen token. No value, not redeemable."

Evidence log entries 0 to 19 ran on `FakeRail`, an in-memory token that follows the same list
rules; its transactions have synthetic hashes and `fake://` links, so they cannot be mistaken for
chain transactions. Entry 20 records the switch to the contract token.

Every transaction for the contract token, the onboarding on it, the head anchors and the freeze
drills is in the list below, under its own heading.

## Freeze drills

| Date | Drill agent | Record | Status | Freeze after the revocation, by finalized block times |
| --- | --- | --- | --- | --- |
| 2026-12-05 | #1751 (agent-b) | [`evidence/drill-2026-12-05T05-07-55-377Z.json`](../evidence/drill-2026-12-05T05-07-55-377Z.json) | `complete` | 8.0 s |
| 2026-12-07 | #1766 (agent-e) | [`evidence/drill-2026-12-07T05-41-26-544Z.json`](../evidence/drill-2026-12-07T05-41-26-544Z.json) | `failed` | 10.0 s |

The 2026-12-07 drill did not send its retry. For an update the contract rejects in its dry run,
the CIS-2 rail sets an energy cap of 10,000 NRG, a fee cap of about 107 CCD at the time, and the
node refuses a transaction whose sender cannot cover its fee cap. agent-e held about 34 CCD, so
the retry never reached the chain, the record says `failed`, and the step after it (a listed
wallet paying an unlisted account) did not run. At 15:13 JST (06:13 UTC) owner-b sent agent-e
100 CCD, and at 15:16 JST both transfers were sent by hand, once each, through the rail functions
the drill uses (`scripts/src/oneoff/after-drill-transfers.ts`). The KYAJPY contract rejected
both: code -6, sender in deny list, and code -9, recipient not in allow list. Their record is
[`evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json`](../evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json);
the list below shows these three transactions under "Freeze drill", after the drill's own.

## Every transaction

<!-- ledger:start -->
Generated by `pnpm testnet:ledger --write` on 2026-12-08 from the evidence files, with sender, type, fee and time read from the chain. 103 transactions; all succeeded except the 4 the evidence expects the contract to reject.

### Accounts

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-02 15:35:42 | owner-a: account created (credential deployment) | — | credential deployment | none | [8d469a758b…](https://ccdexplorer.io/testnet/transaction/8d469a758be4f717dfd06a8dd53690d1d54babf08dc3dcdd12e592023c925985) |
| 2026-12-02 15:35:48 | agent-a: account created (credential deployment) | — | credential deployment | none | [d8de450c91…](https://ccdexplorer.io/testnet/transaction/d8de450c919fc0300dd17a348a0fb003e23586c449ce76df5d6762165f5d455d) |
| 2026-12-02 15:36:04 | owner-b: account created (credential deployment) | — | credential deployment | none | [c8e82bc2b1…](https://ccdexplorer.io/testnet/transaction/c8e82bc2b1f13e077def019d747e6d2551edc5d67f9e4afb42fa354f4a800856) |
| 2026-12-02 15:36:10 | agent-b: account created (credential deployment) | — | credential deployment | none | [5ec54fd412…](https://ccdexplorer.io/testnet/transaction/5ec54fd412f61a1c6a59eb0b7375fd653dfea5bfa135adfc5e871498587e7952) |
| 2026-12-02 15:36:24 | seller: account created (credential deployment) | — | credential deployment | none | [4b38bcfaf3…](https://ccdexplorer.io/testnet/transaction/4b38bcfaf3ef22a66dcfadfe135698d5da2143cdad8e9902b1ed145f8af04ed0) |
| 2026-12-02 15:37:00 | owner-a: testnet faucet drop | testnet faucet 3v1JUB1R… | transfer | 5.014504, testnet faucet 3v1JUB1R… | [4757654476…](https://ccdexplorer.io/testnet/transaction/4757654476d69d5251e5fc22ac9d3460c51b67beeeb86e0d015a025d48d1d20b) |
| 2026-12-02 15:37:08 | agent-a: testnet faucet drop | testnet faucet 3v1JUB1R… | transfer | 5.014504, testnet faucet 3v1JUB1R… | [ba06267d07…](https://ccdexplorer.io/testnet/transaction/ba06267d0751aed9fc465416b67f51fbfec8b01c1dc50c62c5908c7aeee6b53f) |
| 2026-12-02 15:37:16 | owner-b: testnet faucet drop | testnet faucet 3v1JUB1R… | transfer | 5.014504, testnet faucet 3v1JUB1R… | [c8a0ae8b64…](https://ccdexplorer.io/testnet/transaction/c8a0ae8b642ea6498ecffe7544bc1f2bbccdf1b5d24fde8e17133ec50145af03) |
| 2026-12-02 15:37:24 | agent-b: testnet faucet drop | testnet faucet 3v1JUB1R… | transfer | 5.014504, testnet faucet 3v1JUB1R… | [7b9ada52bc…](https://ccdexplorer.io/testnet/transaction/7b9ada52bc1120c7d7c42841e1b64e7272b092039f83c0420612e14347b30ddd) |
| 2026-12-02 15:37:32 | seller: testnet faucet drop | testnet faucet 3v1JUB1R… | transfer | 5.014504, testnet faucet 3v1JUB1R… | [f641f1ff2e…](https://ccdexplorer.io/testnet/transaction/f641f1ff2e9f1f5a248a3f8fbec6ca6b2c95c207fc2a0555b4a1e4e8a6304789) |
| 2026-12-03 01:18:32 | desk-ops: account created (credential deployment) | — | credential deployment | none | [500c88138a…](https://ccdexplorer.io/testnet/transaction/500c88138ac6f88d2133abc9c342937241e23b42197fb2a4580d04e5858aa483) |
| 2026-12-03 01:18:46 | desk-ops: testnet faucet drop | testnet faucet 3v1JUB1R… | transfer | 5.068127, testnet faucet 3v1JUB1R… | [fa534ead36…](https://ccdexplorer.io/testnet/transaction/fa534ead36b1882e644ab537f59a7ff4c9e3bf9b29b327fb3b1f3b49725dee3f) |
| 2026-12-03 13:31:36 | agent-c: account created (credential deployment) | — | credential deployment | none | [5d0d42a42f…](https://ccdexplorer.io/testnet/transaction/5d0d42a42f13d7fa24861275eb50a4d7da1801f0cac1f113dec867935b1f51f4) |
| 2026-12-05 10:13:06 | agent-e: account created (credential deployment) | — | credential deployment | none | [3fc3f471f7…](https://ccdexplorer.io/testnet/transaction/3fc3f471f785ef1ae1b23d3d3d7685d8b105c4b4c91a6bf3ce2bccca9d8fb553) |
| 2026-12-05 10:14:32 | agent-e: CCD from its owner for its own fees | owner-b | transfer | 4.872608, owner-b | [767afe1c9a…](https://ccdexplorer.io/testnet/transaction/767afe1c9af3d7f734d2930e5b14a7ac66c49760a448815a0e8d26cb047cdb04) |
| 2026-12-05 10:22:02 | agent-e: CCD from its owner for its own fees | owner-b | transfer | 4.872608, owner-b | [b522468d32…](https://ccdexplorer.io/testnet/transaction/b522468d32c8ab30598f9c5e679813e29afa6981f1006f62606e703ae5ab0e10) |

### Transaction checks (Phase 0)

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-02 15:52:46 | RegisterData, 28 bytes | owner-a | registerData | 4.096708, owner-a | [13fb612148…](https://ccdexplorer.io/testnet/transaction/13fb612148f894a854b84be272dc98b434def58ca1741eefa73c39c2df2a22ba) |
| 2026-12-02 15:52:52 | Sponsored RegisterData (agent-a sends, owner-a pays) | agent-a | registerData | 5.298186, owner-a | [95f9248e19…](https://ccdexplorer.io/testnet/transaction/95f9248e195e48ad907e3275e979401bad107494ee384b66a143ddd2a3f7e540) |

### Agent Registry (Phase 1)

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-03 01:25:56 | agent-a: register agent #1679 | owner-a | update | 17.791254, owner-a | [3cb9f1d4d3…](https://ccdexplorer.io/testnet/transaction/3cb9f1d4d3203672c3b2ecdbf624abd21c7b5570094d2a04772e046308b1c6c3) |
| 2026-12-03 01:27:10 | agent-a: setAgentWallet (signed by the new wallet) | owner-a | update | 17.058527, owner-a | [e4be7c5eec…](https://ccdexplorer.io/testnet/transaction/e4be7c5eecb57c3091b81f72b6e4e5a2151c2365b44922a32339ba3c5fb607d5) |
| 2026-12-03 01:27:20 | agent-a: setAgentURI (agent card hash pinned) | owner-a | update | 17.939445, owner-a | [e2c3ecf6a5…](https://ccdexplorer.io/testnet/transaction/e2c3ecf6a53da4dd0f0c7806d7d88fd5fcc2fda37784ae37230db0f123022946) |
| 2026-12-03 01:27:28 | seller: register agent #1680 | seller | update | 17.791254, seller | [b604b81b5f…](https://ccdexplorer.io/testnet/transaction/b604b81b5ffbf6f7b0822c548714ad8bf1cae6b216bf37cbe2ae65bc0db352c3) |
| 2026-12-03 01:27:38 | seller: setAgentURI (agent card hash pinned) | seller | update | 17.964144, seller | [805034633a…](https://ccdexplorer.io/testnet/transaction/805034633a394581ec6c32b05ba453fb58e217b2da77394a24af5a235a88daf6) |
| 2026-12-03 13:32:08 | agent-c: register agent #1697 | owner-b | update | 19.114537, owner-b | [342a52c34e…](https://ccdexplorer.io/testnet/transaction/342a52c34e9d74ea6632e606fcd632bbe34ea205eddfa5aa8e1fd452a1069f0d) |
| 2026-12-03 13:32:20 | agent-c: setAgentWallet (signed by the new wallet) | owner-b | update | 18.327312, owner-b | [5027cf2aa0…](https://ccdexplorer.io/testnet/transaction/5027cf2aa0338c4bf34bac762215a352073451331a05ab6e7cc477d44591350d) |
| 2026-12-03 13:32:30 | agent-c: setAgentURI (agent card hash pinned) | owner-b | update | 19.406430, owner-b | [8c2cf95290…](https://ccdexplorer.io/testnet/transaction/8c2cf95290992f94fb3896ba34ddab6c6a8a093225041e422a8ee4a5decbbdd8) |
| 2026-12-04 14:54:54 | agent-b: register agent #1751 | owner-b | update | 18.183638, owner-b | [01a0007c7e…](https://ccdexplorer.io/testnet/transaction/01a0007c7e2dcf1a59285045b42074c44b10a2bdb73aa8b9ae4c077b2744705f) |
| 2026-12-04 14:55:00 | agent-b: setAgentWallet (signed by the new wallet) | owner-b | update | 17.434752, owner-b | [4c521796b0…](https://ccdexplorer.io/testnet/transaction/4c521796b0b016d8e0e930f971f5b9cb38dad7f303a4258066dce05fe6f3e700) |
| 2026-12-04 14:55:10 | agent-b: setAgentURI (agent card hash pinned) | owner-b | update | 18.335099, owner-b | [f090fb2810…](https://ccdexplorer.io/testnet/transaction/f090fb28102e124f8cc0748f688a84a41bdf56c0dc5aa81c10ea45effa7235ba) |
| 2026-12-05 10:25:08 | agent-e: register agent #1766 | owner-b | update | 21.050809, owner-b | [56ca8c59d8…](https://ccdexplorer.io/testnet/transaction/56ca8c59d866ded248bb36862ce7b7c355a5f135cdb7928f607d0062be234a72) |
| 2026-12-05 10:25:16 | agent-e: setAgentWallet (signed by the new wallet) | owner-b | update | 20.183839, owner-b | [bb7d4fbecc…](https://ccdexplorer.io/testnet/transaction/bb7d4fbeccc7dce995c1cd68cbda31e7e3d255f44b874bd64fb37305e86cc453) |
| 2026-12-05 10:25:30 | agent-e: setAgentURI (agent card hash pinned) | owner-b | update | 21.226151, owner-b | [a990477796…](https://ccdexplorer.io/testnet/transaction/a990477796b55b17417dcd06cba60277442d091ba1cfa789f6da6be39f10ad35) |

### Owner and business proofs (Phase 1)

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-03 01:44:46 | agent-a: owner proof request anchor | desk-ops | registerData | 4.314029, desk-ops | [67e4e9e03f…](https://ccdexplorer.io/testnet/transaction/67e4e9e03f74a858d1223de3bde03c54b20717d960a0c904568c6f28ed456414) |
| 2026-12-03 01:44:54 | agent-a: audit record anchor | desk-ops | registerData | 4.314029, desk-ops | [31bd9de966…](https://ccdexplorer.io/testnet/transaction/31bd9de966339a25c056e97cbace24d6cd4f3f5259311e5b3fc1138969577ea1) |
| 2026-12-03 01:45:04 | seller: business proof request anchor | desk-ops | registerData | 4.314029, desk-ops | [772422e483…](https://ccdexplorer.io/testnet/transaction/772422e483663d1518096f5f0f01f96b5fa546b91a5af0094ee6a7854d28e8d1) |
| 2026-12-03 01:45:12 | seller: audit record anchor | desk-ops | registerData | 4.314029, desk-ops | [8c56375e01…](https://ccdexplorer.io/testnet/transaction/8c56375e01f064c3d42694889f076b49d814c14b86e4b42d120817d50cf8c015) |
| 2026-12-03 01:49:22 | agent-a (#1679): proof request anchor from a test of the owner-proof checks | desk-ops | registerData | 4.314029, desk-ops | [0d297d5c98…](https://ccdexplorer.io/testnet/transaction/0d297d5c986c46c710884e0019806a8769a3a3eadb87550a5d2a6d2a80b6ce4b) |

### Development runs of the onboarding demo (Phase 1)

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-03 02:09:20 | Run 1: agent-a (#1679), Tier 2, approved: proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [093819adf6…](https://ccdexplorer.io/testnet/transaction/093819adf6a2717116e6eccd0f3320ae63dad1df6c9bf6c6704e03e6bf38f1ce) |
| 2026-12-03 02:09:30 | Run 1: agent-a (#1679), Tier 2, approved: audit record anchor | desk-ops | registerData | 4.159426, desk-ops | [828d1a591c…](https://ccdexplorer.io/testnet/transaction/828d1a591c0f5c71ff78605133efb9a04f4196035a1079de9502c3dbdb5f2993) |
| 2026-12-03 02:09:36 | Run 1: seller (#1680), Tier 3, approved: proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [ea4e87b38d…](https://ccdexplorer.io/testnet/transaction/ea4e87b38d21b3a567b6779cf904f9cf4d40bb1e099ed5a45543f20cd7547a0c) |
| 2026-12-03 02:09:46 | Run 1: seller (#1680), Tier 3, approved: audit record anchor | desk-ops | registerData | 4.159426, desk-ops | [9d0594d460…](https://ccdexplorer.io/testnet/transaction/9d0594d4607b03e9fc26811aadfb3dad701815411a35d83dc2c71c63d418b787) |
| 2026-12-03 02:09:54 | Run 1: agent-a (#1679), Tier 2, rejected: proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [ba18079f49…](https://ccdexplorer.io/testnet/transaction/ba18079f492bb61c733001f04f38880a5ecbeb44cda02da4e115faf6b5fe5dfd) |
| 2026-12-03 02:11:08 | Run 2: agent-a (#1679), Tier 2, approved: proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [9275ea0a94…](https://ccdexplorer.io/testnet/transaction/9275ea0a940b4e68ca2050cd350de7df6a68f8403892f4301a7c7df853d7eea3) |
| 2026-12-03 02:11:18 | Run 2: agent-a (#1679), Tier 2, approved: audit record anchor | desk-ops | registerData | 4.159426, desk-ops | [f5ebbe1155…](https://ccdexplorer.io/testnet/transaction/f5ebbe1155dae5d22c6dec4dc9f23ac952aeb62c7848f4fe941fb11d55701dd1) |
| 2026-12-03 02:11:24 | Run 2: seller (#1680), Tier 3, approved: proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [4fa52adc1c…](https://ccdexplorer.io/testnet/transaction/4fa52adc1c3abb82918f09871b7108f917bbb5dbc18d8f393f22d147773400d5) |
| 2026-12-03 02:11:34 | Run 2: seller (#1680), Tier 3, approved: audit record anchor | desk-ops | registerData | 4.159426, desk-ops | [300ca0c9b5…](https://ccdexplorer.io/testnet/transaction/300ca0c9b51a8ec0550dc0ef223c18d20e6d8ee01d3537dcf25c435931ea3b0f) |
| 2026-12-03 02:11:42 | Run 2: agent-a (#1679), Tier 2, rejected: proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [74161e9665…](https://ccdexplorer.io/testnet/transaction/74161e9665ef2b167928bc29852458885ad087ef32134535fce0ab0489a563af) |

### Onboarding through the Desk (Phase 1, token on FakeRail)

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-03 02:12:38 | agent-a (#1679), Tier 2, approved (evidence #0): proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [12a78dd739…](https://ccdexplorer.io/testnet/transaction/12a78dd73959ed6ff4ae0697cc215157337cec14847000ab4b8eb1cd1e8433f7) |
| 2026-12-03 02:12:48 | agent-a (#1679), Tier 2, approved (evidence #0): audit record anchor | desk-ops | registerData | 4.159426, desk-ops | [2605001e08…](https://ccdexplorer.io/testnet/transaction/2605001e087c80b39b1e058b0395a3da41146bd0d749f4372bc4c5d69b7ec0d1) |
| 2026-12-03 02:12:54 | seller (#1680), Tier 3, approved (evidence #2): proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [5aeb1f3ee8…](https://ccdexplorer.io/testnet/transaction/5aeb1f3ee82fb725a0f0528c1e881b989d417d91645e343c959481f487dfe299) |
| 2026-12-03 02:13:04 | seller (#1680), Tier 3, approved (evidence #2): audit record anchor | desk-ops | registerData | 4.159426, desk-ops | [a35ef17e73…](https://ccdexplorer.io/testnet/transaction/a35ef17e739f0d8e19e3e0535443e463dfdbcdeef9ac1e73e4e004d7c3d47feb) |
| 2026-12-03 02:13:12 | agent-a (#1679), Tier 2, rejected (evidence #4): proof request anchor | desk-ops | registerData | 4.159426, desk-ops | [50609067fc…](https://ccdexplorer.io/testnet/transaction/50609067fc8d52de7617201d1ea7606e5e98936baf854c8d13c13c7f0a08098b) |
| 2026-12-03 02:40:02 | agent-a (#1679), Tier 2, approved (evidence #5): proof request anchor | desk-ops | registerData | 4.087572, desk-ops | [a1139595fa…](https://ccdexplorer.io/testnet/transaction/a1139595fa2f9e218c7f180bb1d52952e505b2d910276f9f16a6ee4aa0ce56e9) |
| 2026-12-03 02:40:12 | agent-a (#1679), Tier 2, approved (evidence #5): audit record anchor | desk-ops | registerData | 4.087572, desk-ops | [c89d1c97a3…](https://ccdexplorer.io/testnet/transaction/c89d1c97a37456e428363806cc2c4cd053d4d122f02b4c24fdb8621ac1a0e00c) |
| 2026-12-03 02:40:18 | seller (#1680), Tier 3, approved (evidence #7): proof request anchor | desk-ops | registerData | 4.087572, desk-ops | [fe5506f567…](https://ccdexplorer.io/testnet/transaction/fe5506f567ecafdc8f3af85fc034d3c47329ddba8b3c7883c293f6753d246b6d) |
| 2026-12-03 02:40:28 | seller (#1680), Tier 3, approved (evidence #7): audit record anchor | desk-ops | registerData | 4.087572, desk-ops | [be2ff9c40a…](https://ccdexplorer.io/testnet/transaction/be2ff9c40adc4d51aa3a0844359b20f04e808170df08cf570b5ce25f150a9f10) |
| 2026-12-03 02:40:36 | agent-a (#1679), Tier 2, rejected (evidence #9): proof request anchor | desk-ops | registerData | 4.087572, desk-ops | [c553ec75bc…](https://ccdexplorer.io/testnet/transaction/c553ec75bc01b42f629395263625efb7074e23f2553c999ffdd99f05e8498680) |

### x402 payments in CCD (Phase 2)

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-03 08:29:04 | agent-a (#1679) pays the seller 0.05 CCD over x402, fee sponsored by desk-ops (CLI) | agent-a | transferWithMemo | 6.167857, desk-ops | [0dd21dc837…](https://ccdexplorer.io/testnet/transaction/0dd21dc837f69ebb5e3a059d0fd4c20e8f6e2c97fdefaa028e22ae31a8d46c54) |
| 2026-12-03 08:29:58 | agent-a (#1679) pays the seller 0.05 CCD over x402, fee sponsored by desk-ops (MCP over HTTP) | agent-a | transferWithMemo | 6.167857, desk-ops | [71a2868865…](https://ccdexplorer.io/testnet/transaction/71a286886588932984e6e36eef1dd49ab23532ada3f5cda2dc2270bf4e76ece6) |
| 2026-12-03 09:27:16 | agent-a (#1679) pays the seller 0.05 CCD over x402, fee sponsored by desk-ops (CLI, with the Desk) | agent-a | transferWithMemo | 6.099108, desk-ops | [9af1b74594…](https://ccdexplorer.io/testnet/transaction/9af1b745941cb359164a5d56dc89b5d23f1a1d4b0dd842a549c91a651d97e6d5) |
| 2026-12-03 09:27:30 | agent-a (#1679) pays the seller 0.05 CCD over x402, fee sponsored by desk-ops (MCP over HTTP, with the Desk) | agent-a | transferWithMemo | 6.099108, desk-ops | [532faf583b…](https://ccdexplorer.io/testnet/transaction/532faf583b7f8093af4e26dfa22693fb55c865c952d1ad60be16e72643cbd6c2) |
| 2026-12-05 04:56:57 | agent-a (#1679) pays the seller 0.05 CCD over x402 (agent payment log, 2026-12-05) | agent-a | transferWithMemo | 6.525449, desk-ops | [a49c852c19…](https://ccdexplorer.io/testnet/transaction/a49c852c19eb1fd15e1b5c32d5a3a26e1a352d7b76774a6b64b0101003e378a7) |
| 2026-12-07 05:02:51 | agent-a (#1679) pays the seller 0.05 CCD over x402 (agent payment log, 2026-12-07) | agent-a | transferWithMemo | 7.138818, desk-ops | [e12c215bf4…](https://ccdexplorer.io/testnet/transaction/e12c215bf476fa3327467a1890f4c10e3029ed07ed42919ed91f20682ddec92a) |
| 2026-12-07 05:23:05 | agent-a (#1679) pays the seller 0.05 CCD over x402 (agent payment log, 2026-12-07) | agent-a | transferWithMemo | 7.138818, desk-ops | [5ea9a712d7…](https://ccdexplorer.io/testnet/transaction/5ea9a712d74fe24926fdd53beb88a61e182ce117f636998b4dc9c5749d75e53a) |

### KYAJPY contract token

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-05 02:33:55 | Deploy the KYAJPY CIS-2 module | desk-ops | deployModule | 711.221361, desk-ops | [43530b8d63…](https://ccdexplorer.io/testnet/transaction/43530b8d632bd21975e21a006acf3f1170cbb5d7ab3af02862c647efc0defdc6) |
| 2026-12-05 02:34:01 | Initialize the contract <13260,0>; the issuer is its governance account | issuer | initContract | 14.952337, issuer | [709821812b…](https://ccdexplorer.io/testnet/transaction/709821812b8fd4adac86439b5444ebd903931f734d0626a9cfcf83f52fa93db6) |
| 2026-12-05 02:34:07 | Mint the initial supply to the issuer's treasury | issuer | update | 11.334362, issuer | [03ab791ca8…](https://ccdexplorer.io/testnet/transaction/03ab791ca87310a39cee0c464defce7db05c964c6a01be34426867b65efa7f69) |
| 2026-12-05 02:34:13 | Add the issuer to its own allow list | issuer | update | 11.520653, issuer | [ad989d6ab9…](https://ccdexplorer.io/testnet/transaction/ad989d6ab94a39f2266735915e938e20ee02f012290d3de7bf33837a45c71067) |

### Evidence log head anchors

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-05 02:39:03 | Head entry 20 anchored in evidence #21, reason: daily | desk-ops | registerData | 4.980844, desk-ops | [789dda6d13…](https://ccdexplorer.io/testnet/transaction/789dda6d139a626e02ef95afb36f3929d22c4202f0ef8415ae812b4f54e7ce4a) |
| 2026-12-05 05:09:03 | Head entry 32 anchored in evidence #33, reason: after the drill that started 2026-12-05T05:07:55.377Z (complete) | desk-ops | registerData | 4.947654, desk-ops | [f703a63653…](https://ccdexplorer.io/testnet/transaction/f703a63653e88378b46667e9d3c9d4eec47003764942c7c0e456a324d5d0f7ed) |
| 2026-12-06 05:09:52 | Head entry 34 anchored in evidence #35, reason: daily | desk-ops | registerData | 5.366887, desk-ops | [7e2aaeda81…](https://ccdexplorer.io/testnet/transaction/7e2aaeda81860466ba77ad03f6961566ef8df7cb4cb095fbf7687978fdad4644) |
| 2026-12-07 05:34:55 | Head entry 37 anchored in evidence #38, reason: daily | desk-ops | registerData | 5.424818, desk-ops | [3ec1c96486…](https://ccdexplorer.io/testnet/transaction/3ec1c9648621606e28c1363eb449cf1b8b3064df8c315e4c05058f8e87fb0201) |
| 2026-12-07 05:41:55 | Head entry 39 anchored in evidence #40, reason: after the drill that started 2026-12-07T05:41:26.544Z (failed) | desk-ops | registerData | 5.424818, desk-ops | [5ac17d469b…](https://ccdexplorer.io/testnet/transaction/5ac17d469b347e0fd02830a7f8ea8e35f6ad44232ccecc30f0c3cc00c319bb46) |
| 2026-12-08 05:42:53 | Head entry 41 anchored in evidence #42, reason: daily | desk-ops | registerData | 5.596618, desk-ops | [b0a6869b17…](https://ccdexplorer.io/testnet/transaction/b0a6869b17f120297123c9216abad19bc9085d93197b7306fbea3064fdb65bff) |

### Onboarding on the KYAJPY contract token

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-05 02:39:21 | agent-a (#1679), Tier 2, approved (evidence #22): proof request anchor | desk-ops | registerData | 5.137721, desk-ops | [d41adf4e4a…](https://ccdexplorer.io/testnet/transaction/d41adf4e4a092a03caf4c9cf7df83d49de105e005df122bc6a53d4ec9352b207) |
| 2026-12-05 02:39:33 | agent-a (#1679), Tier 2, approved (evidence #22): audit record anchor | desk-ops | registerData | 5.137721, desk-ops | [5db3624b2e…](https://ccdexplorer.io/testnet/transaction/5db3624b2e74f2db2982b6fa61291900d0fcd74605f81d78ebac4413519e839c) |
| 2026-12-05 02:39:39 | agent-a (#1679), Tier 2, approved (evidence #22): added to the allow list | issuer | update | 12.275624, issuer | [2288a3b59f…](https://ccdexplorer.io/testnet/transaction/2288a3b59fd3ae3f7a356def717e2efbe13d6e0c5334832a804f439c5d3655c1) |
| 2026-12-05 02:39:45 | agent-a (#1679), Tier 2, approved (evidence #22): first load, ¥10,000.00 | issuer | update | 15.236676, issuer | [c425b8d715…](https://ccdexplorer.io/testnet/transaction/c425b8d715fe326e15581449e99dcefb506d3e0c28e4732715ac821482ad7b5d) |
| 2026-12-05 02:39:51 | seller (#1680), Tier 3, approved (evidence #24): proof request anchor | desk-ops | registerData | 5.137721, desk-ops | [0fd6f96204…](https://ccdexplorer.io/testnet/transaction/0fd6f962047941df21bf6dfd704207c8a3dd4b9e311e8df40df6dd608d0d9107) |
| 2026-12-05 02:40:01 | seller (#1680), Tier 3, approved (evidence #24): audit record anchor | desk-ops | registerData | 5.137721, desk-ops | [de28b53239…](https://ccdexplorer.io/testnet/transaction/de28b532399d15db52b8d42522527ad13b55d8cdbab2fa9ea4365613a1c2540b) |
| 2026-12-05 02:40:07 | seller (#1680), Tier 3, approved (evidence #24): added to the allow list | issuer | update | 11.844212, issuer | [702dadf0cb…](https://ccdexplorer.io/testnet/transaction/702dadf0cbe4f8d16d0e5b240c7efbf47a55c023b6ce04fdb21ae01c1f1452f0) |
| 2026-12-05 02:40:15 | agent-a (#1679), Tier 2, rejected (evidence #26): proof request anchor | desk-ops | registerData | 5.137721, desk-ops | [e1d1a3d1db…](https://ccdexplorer.io/testnet/transaction/e1d1a3d1db9e83c091c3d64e08ca0beb792bb989eb9ab07da427917d1e55b9d9) |
| 2026-12-05 02:40:49 | agent-b (#1751), Tier 2, approved (evidence #27): proof request anchor | desk-ops | registerData | 5.137721, desk-ops | [022803e6aa…](https://ccdexplorer.io/testnet/transaction/022803e6aae7abd3d85723df4f8263e9156b83376f9813e4d8decf4782196100) |
| 2026-12-05 02:40:59 | agent-b (#1751), Tier 2, approved (evidence #27): audit record anchor | desk-ops | registerData | 5.137721, desk-ops | [1e1a99346e…](https://ccdexplorer.io/testnet/transaction/1e1a99346e546c261163f01abfc27c7f128199ecc95f4188c137c26a3c874309) |
| 2026-12-05 02:41:05 | agent-b (#1751), Tier 2, approved (evidence #27): added to the allow list | issuer | update | 11.746164, issuer | [84ef3d5ae2…](https://ccdexplorer.io/testnet/transaction/84ef3d5ae2d0f1c971911931d33e617a483ff3f96a8546618e017cffa0eda940) |
| 2026-12-05 02:41:11 | agent-b (#1751), Tier 2, approved (evidence #27): first load, ¥10,000.00 | issuer | update | 15.422968, issuer | [7dc9acdbdd…](https://ccdexplorer.io/testnet/transaction/7dc9acdbdd65bd0e561c39f448b55e6aa275bff4316dfcff8deb047048d71fe1) |
| 2026-12-05 04:56:13 | agent-c (#1697), Tier 1, approved (evidence #30): added to the allow list | issuer | update | 11.755547, issuer | [b66147b293…](https://ccdexplorer.io/testnet/transaction/b66147b293da421e6b3918b083831eec7282fbbcd1dc472730e6ad69895ec105) |
| 2026-12-05 04:56:19 | agent-c (#1697), Tier 1, approved (evidence #30): first load, ¥500.00 | issuer | update | 15.407850, issuer | [d5b863a1f1…](https://ccdexplorer.io/testnet/transaction/d5b863a1f12999e1f7a5bb3a73b575fc85e772d033affb77c0fd9962699a164b) |
| 2026-12-07 05:34:19 | e606000000000000, Tier 2, approved (evidence #36): proof request anchor | desk-ops | registerData | 5.595678, desk-ops | [4bda6ad0f4…](https://ccdexplorer.io/testnet/transaction/4bda6ad0f4ad975b99e24b8153b7d9beaa55be14fbac6679ed9b855bb2d39088) |
| 2026-12-07 05:34:31 | e606000000000000, Tier 2, approved (evidence #36): audit record anchor | desk-ops | registerData | 5.595678, desk-ops | [9325a3e1a8…](https://ccdexplorer.io/testnet/transaction/9325a3e1a8d2b9d3146893b8915f8f0ca075c8ee1e817a90aeef543f9a5ed9ad) |
| 2026-12-07 05:34:37 | e606000000000000, Tier 2, approved (evidence #36): added to the allow list | issuer | update | 13.081499, issuer | [c9fd3da82c…](https://ccdexplorer.io/testnet/transaction/c9fd3da82cb6a1e9c22ae2f9464803ee66ac5c063e1a5b35f7884d946ec3927f) |
| 2026-12-07 05:34:43 | e606000000000000, Tier 2, approved (evidence #36): first load, ¥10,000.00 | issuer | update | 17.182148, issuer | [74cffd418e…](https://ccdexplorer.io/testnet/transaction/74cffd418e2400c73a7eeedd212612592725f1d934008fa18f441be64d649253) |

### Freeze drill

| Time (UTC) | What | Sent by | Type | Fee (CCD), paid by | Transaction |
| --- | --- | --- | --- | --- | --- |
| 2026-12-05 05:07:59 | Drill: Attacker pays the seller ¥100 | agent-b | update | 14.570255, agent-b | [606e8cfddc…](https://ccdexplorer.io/testnet/transaction/606e8cfddcaeb3704e4f891695815353f83b35f15926b1d43266248198bad854) |
| 2026-12-05 05:08:07 | Drill: Owner revokes the agent in the registry | owner-b | update | 18.953018, owner-b | [18ea6ca2c2…](https://ccdexplorer.io/testnet/transaction/18ea6ca2c2a12b11b3e9a0a217d0248cbf6c1189ca7f0cd4510a73cd219184ca) |
| 2026-12-05 05:08:15 | Drill: Watcher freezes the wallet | issuer | update | 11.531539, issuer | [6aa2e7b7a3…](https://ccdexplorer.io/testnet/transaction/6aa2e7b7a3899a8bb6b3e80b715e8ca337dbd0dfb44fac59a034120645b0097a) |
| 2026-12-05 05:08:21 | Drill: Attacker repeats the same transfer — **rejected** by the token contract (RejectedReceive, kyajpy_cis2.transfer, code -6: sender in deny list) | agent-b | failed | 7.207212, agent-b | [02ba26b0f9…](https://ccdexplorer.io/testnet/transaction/02ba26b0f981afa458ebd0a0df9ca171faad844e9e06bf47f6962585804b5103) |
| 2026-12-05 05:08:27 | Drill: Listed wallet pays an unlisted account — **rejected** by the token contract (RejectedReceive, kyajpy_cis2.transfer, code -9: recipient not in allow list) | agent-a | failed | 7.275388, agent-a | [070e427418…](https://ccdexplorer.io/testnet/transaction/070e42741825bdabb7c7e4990d214a8b9c2b239029bcfa8d20d5abf94eb22568) |
| 2026-12-07 05:41:29 | Drill: Attacker pays the seller ¥100 | agent-e | update | 16.146307, agent-e | [1bcf43337a…](https://ccdexplorer.io/testnet/transaction/1bcf43337a894a8b6e702787475e5ea17a10e25922dd74588dfcec71618bc27d) |
| 2026-12-07 05:41:35 | Drill: Owner revokes the agent in the registry | owner-b | update | 20.780895, owner-b | [555697815f…](https://ccdexplorer.io/testnet/transaction/555697815f3a851835aa135a461e70132f06f84be691d5188282bcf47a4d0705) |
| 2026-12-07 05:41:45 | Drill: Watcher freezes the wallet | issuer | update | 13.476614, issuer | [bd993bf98a…](https://ccdexplorer.io/testnet/transaction/bd993bf98a035b68c874bf52c9af58be26a1af90204c7205a31a82c094473cce) |
| 2026-12-07 06:13:05 | After the drill of 2026-12-07, sent by hand: CCD for the retry's sender, to cover its fee cap | owner-b | transfer | 5.352065, owner-b | [f3b8515e61…](https://ccdexplorer.io/testnet/transaction/f3b8515e612b1d626d73969ea3529d70accff17185e35fcc03c7af972daa89a4) |
| 2026-12-07 06:16:35 | After the drill of 2026-12-07, sent by hand: agent-e (on the deny list) pays the seller ¥100, memo "drill" — **rejected** by the token contract (RejectedReceive, kyajpy_cis2.transfer, code -6: sender in deny list) | agent-e | failed | 7.905245, agent-e | [b3c55a1264…](https://ccdexplorer.io/testnet/transaction/b3c55a1264ecd573498311bf04edaa09c2bf6eb37b60d2432cbeb6542353e443) |
| 2026-12-07 06:16:43 | After the drill of 2026-12-07, sent by hand: agent-a (listed) pays desk-ops (on no allow list) ¥1, memo "drill" — **rejected** by the token contract (RejectedReceive, kyajpy_cis2.transfer, code -9: recipient not in allow list) | agent-a | failed | 7.980024, agent-a | [7b71bd47a1…](https://ccdexplorer.io/testnet/transaction/7b71bd47a1143390251e513bf2c68e6c74b66e1c798fb1b5fbc457303a8e2b5d) |

### Completeness check

For each account, the transactions it sent according to the chain (next nonce minus one) and the number listed above with that sender. Credential deployments and faucet drops are not sent by our accounts and do not count.

| Account | Address | Sent (chain) | Listed | Match |
| --- | --- | --- | --- | --- |
| owner-a | [46bS4LCWy1…](https://ccdexplorer.io/testnet/account/46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR) | 4 | 4 | yes |
| agent-a | [36xYP8BHdS…](https://ccdexplorer.io/testnet/account/36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63) | 10 | 10 | yes |
| owner-b | [488oswa5zb…](https://ccdexplorer.io/testnet/account/488oswa5zbEeYAbR74sKu8RepKum31SiV3gT8M8CMFVCkhUkVP) | 14 | 14 | yes |
| agent-b | [3q3U7m9L18…](https://ccdexplorer.io/testnet/account/3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp) | 2 | 2 | yes |
| agent-c | [3m92t4wJg2…](https://ccdexplorer.io/testnet/account/3m92t4wJg2HPCnFCJkFMbbHVAn2DsKWQWjSPTL6wUqTwv6bhmw) | 0 | 0 | yes |
| agent-e | [3Ymxpw4kG8…](https://ccdexplorer.io/testnet/account/3Ymxpw4kG8mYeGtwjoqVwpGQhXpn66rJDdGHtXYHhrSD2pNFnt) | 2 | 2 | yes |
| seller | [41ydFbjscu…](https://ccdexplorer.io/testnet/account/41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2) | 2 | 2 | yes |
| desk-ops | [3p56hS1XeX…](https://ccdexplorer.io/testnet/account/3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o) | 41 | 41 | yes |
| issuer | [37Ta6Zvx7X…](https://ccdexplorer.io/testnet/account/37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj) | 14 | 14 | yes |

<!-- ledger:end -->
