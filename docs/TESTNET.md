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
| owner-b | personal, the same kind | owner-b (credential 0), agent-b (credential 1), agent-c (credential 2) |
| seller | company: legal name "Example FX Data K.K.", country, business number, registration authority | seller |
| desk-ops | company | desk-ops |

The issuer account (KYAJPY's governance account) comes from the token requester's own Browser
Wallet testnet identity, not from these scripts.

**In production, business identities come from a business identity provider such as Global
FinReg.** Its testnet verifier is a browser application, so it cannot be scripted; the demo
seller and desk-ops therefore carry invented company attributes from the Concordium testnet IP,
which accepts them ([VERIFIED.md, section 2](VERIFIED.md#2-identities-and-accounts-without-a-wallet-app)).

### Why each agent wallet sits under its owner's identity

agent-a is a second account of owner-a's identity, and agent-b and agent-c of owner-b's. This is what makes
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
| agent-a | [36xYP8BH…](https://ccdexplorer.io/testnet/account/36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63) | owner-a | agent-a's registered wallet. Signs the Desk's one-time challenges and will pay sellers in KYAJPY. |
| owner-b | [488oswa5…](https://ccdexplorer.io/testnet/account/488oswa5zbEeYAbR74sKu8RepKum31SiV3gT8M8CMFVCkhUkVP) | owner-b | Second owner: owns agent-c (#1697) and the drill agent agent-b (#1751). |
| agent-b | [3q3U7m9L…](https://ccdexplorer.io/testnet/account/3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp) | owner-b | Registered wallet of the drill agent #1751: its key is treated as leaked in the drill. |
| agent-c | [3m92t4wJ…](https://ccdexplorer.io/testnet/account/3m92t4wJg2HPCnFCJkFMbbHVAn2DsKWQWjSPTL6wUqTwv6bhmw) | owner-b | Registered wallet of the self-serve agent #1697, for a real Tier 1 application from the apply page. Signs messages only; holds no CCD. |
| kya-agent-d | [4QNASjoe…](https://ccdexplorer.io/testnet/account/4QNASjoeGw6bXNxmeqsnRPEf135TZcfJNTYErkzPQ1pasaUgtw) | a test identity in a Browser Wallet | Owner and registered wallet of #1720, for the Browser Wallet path of the apply page. Its key stays in that wallet; no script holds it. |
| seller | [41ydFbjs…](https://ccdexplorer.io/testnet/account/41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2) | seller | The seller agent's owner and wallet. Tier 3: receives payments, holds no float. |
| desk-ops | [3p56hS1X…](https://ccdexplorer.io/testnet/account/3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o) | desk-ops | The issuer's operations account. Pays for anchors (`RegisterData`) and will sponsor fees, so the governance key stays out of routine use. |
| issuer | [37Ta6Zvx…](https://ccdexplorer.io/testnet/account/37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj) | token requester's wallet | KYAJPY's governance account. Used for token governance (allow list, deny list, mint, burn) and treasury transfers, nothing else. It has sent no transaction yet. |

## Agents in the registry

CIS-8004 registry `<12802,0>`, the one the hosted badge service checks against.

| Agent | Number | Owner | Wallet | Badge check |
| --- | --- | --- | --- | --- |
| agent-a | #1679 (`8f06000000000000`) | owner-a | agent-a | [`JyP9WawYY6odg3HPwkBkW`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9WawYY6odg3HPwkBkW?network=testnet) |
| seller | #1680 (`9006000000000000`) | seller | seller | [`JyP9Wc32U8JZWAXCPbBpy`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9Wc32U8JZWAXCPbBpy?network=testnet) |
| agent-c | #1697 (`a106000000000000`) | owner-b | agent-c | [`JyP9WveDJZnLcHZTpoArz`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9WveDJZnLcHZTpoArz?network=testnet) |
| agent-b | #1751 (`d706000000000000`) | owner-b | agent-b | [`JyP9XwkDbxiTR2PgV2FFf`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XwkDbxiTR2PgV2FFf?network=testnet) |
| kya-agent-d | #1720 (`b806000000000000`) | kya-agent-d | kya-agent-d | [`JyP9XMpHjAFghA2TF7Cak`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XMpHjAFghA2TF7Cak?network=testnet) |

#1679, #1680, #1697 and #1751 returned `badge_valid: true` (`evidence/phase1/agents.json`). Their agent
cards are in `evidence/phase1/cards/`; their SHA-256 is pinned on chain with `setAgentURI`.

#1720 was registered on 2026-12-04 through the registry dashboard by kya-agent-d, which is its
owner and agent wallet:
[d76a1c18a9a2080e4b15b35cd36ff6d1461f743e83c26decb128869d17a56adc](https://ccdexplorer.io/testnet/transaction/d76a1c18a9a2080e4b15b35cd36ff6d1461f743e83c26decb128869d17a56adc),
fee 23.182423 CCD. The `metadata_hash` written at registration,
`4483a07419be754903fecf1e86699918c74c5c952152d38f0b1613f40638c79f`, is not the SHA-256 of its card
(`evidence/phase1/cards/demo-browser-wallet-agent-d.json`),
`089c39749c8b56018cb91891ffbf648e5e225ad01c584637c774b482afc7ad32`, so its badge check fails
(`badge_valid: false`). Fix pending.

## KYAJPY

Requested from Concordium, not issued yet. Until it is, the Desk runs on `FakeRail`, an in-memory
token that follows the chain's list rules; its transactions have synthetic hashes and `fake://`
links, so they cannot be mistaken for chain transactions. Once KYAJPY exists, the first
governance step is to add the issuer account to its own allow list: transfers check the lists and
minting does not.

## Every transaction

<!-- ledger:start -->
Generated by `pnpm testnet:ledger --write` on 2026-12-04 from the evidence files, with sender, type, fee and time read from the chain. 55 transactions; all succeeded.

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

### Completeness check

For each account, the transactions it sent according to the chain (next nonce minus one) and the number listed above with that sender. Credential deployments and faucet drops are not sent by our accounts and do not count.

| Account | Address | Sent (chain) | Listed | Match |
| --- | --- | --- | --- | --- |
| owner-a | [46bS4LCWy1…](https://ccdexplorer.io/testnet/account/46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR) | 4 | 4 | yes |
| agent-a | [36xYP8BHdS…](https://ccdexplorer.io/testnet/account/36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63) | 5 | 5 | yes |
| owner-b | [488oswa5zb…](https://ccdexplorer.io/testnet/account/488oswa5zbEeYAbR74sKu8RepKum31SiV3gT8M8CMFVCkhUkVP) | 6 | 6 | yes |
| agent-b | [3q3U7m9L18…](https://ccdexplorer.io/testnet/account/3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp) | 0 | 0 | yes |
| agent-c | [3m92t4wJg2…](https://ccdexplorer.io/testnet/account/3m92t4wJg2HPCnFCJkFMbbHVAn2DsKWQWjSPTL6wUqTwv6bhmw) | 0 | 0 | yes |
| seller | [41ydFbjscu…](https://ccdexplorer.io/testnet/account/41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2) | 2 | 2 | yes |
| desk-ops | [3p56hS1XeX…](https://ccdexplorer.io/testnet/account/3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o) | 25 | 25 | yes |
| issuer | [37Ta6Zvx7X…](https://ccdexplorer.io/testnet/account/37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj) | 0 | 0 | yes |

<!-- ledger:end -->
