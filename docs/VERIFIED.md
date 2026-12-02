# What we verified, and how

Checked on 2026-12-03 (JST) on Concordium testnet with `@concordium/web-sdk` 12.1.0. Every row
says how it was checked:

- **Live**: observed on testnet or on Concordium's hosted services. The script that did it is named.
- **Source**: read in official source code (`github.com/Concordium/...`, the x402 Foundation's
  `@x402/concordium` package) or in the published SDK's type definitions.
- **Docs**: stated in official Concordium documentation or Concordium Improvement Proposals.
- **Open**: not verified yet. Section 8 lists these and when they will be checked.

Scripts that repeat the live checks without any key: `pnpm network:check`, `pnpm registry:schema`,
`pnpm registry:sample`, `pnpm accounts:list`. With the local key files: `pnpm keys:check` (sends
nothing) and `pnpm tx:check` (sends two small testnet transactions).

## 1. Network and tools

| Fact | Status | How |
| --- | --- | --- |
| Testnet gRPC v2 is `grpc.testnet.concordium.com:20000` with TLS. The node runs protocol version 10. | Live + Docs | `pnpm network:check` connects with `ConcordiumGRPCNodeClient(host, 20000, credentials.createSsl())`. Docs: [concordium-client transactions](https://docs.concordium.com/en/mainnet/technical-reference/concordium-client/transactions.html) (port 20000, TLS). |
| Explorer pages: `https://ccdexplorer.io/testnet/account/<address>` and `https://ccdexplorer.io/testnet/transaction/<hash>`. | Live | Both return HTTP 200 for our accounts and transactions. |
| Testnet faucet: `PUT https://wallet-proxy.testnet.concordium.com/v0/testnetGTUDrop/<address>` returns `{"submissionId": <tx hash>}`. One drop per account; HTTP 404 until the account is finalized. | Live + Source | [concordium-wallet-proxy README](https://github.com/Concordium/concordium-wallet-proxy): "The operation is idempotent: only one drop will be issued per account". `pnpm accounts:fund` received **20,000 CCD** for each of the five demo accounts. |
| The docs disagree on the faucet amount: 2,000 CCD in [Set up the environment](https://docs.concordium.com/en/mainnet/tutorials/setup-env.html), 20,000 CCD in [Request CCD](https://docs.concordium.com/en/mainnet/tutorials/plt/request-ccd.html). The live amount on 2026-12-03 was 20,000. | Live + Docs | — |
| SDK: `@concordium/web-sdk` **12.1.0** (npm `latest`, tag `sdk/12.1.0` of 2026-11-25), pinned exactly. The PLT tutorials still name 11.0.0; the sponsored-transaction tutorials use 12.0.0. 12.x has the `plt` module, sponsored transactions and `VerifiablePresentationV1`. `13.0.0-alpha.3` exists and is not used. | Source + Docs | npm registry, the package's `.d.ts` files, [SDK changelog](https://github.com/Concordium/concordium-node-sdk-js/blob/main/packages/sdk/CHANGELOG.md). |

## 2. Identities and accounts without a wallet app

| Fact | Status | How |
| --- | --- | --- |
| Identity providers on testnet: 0 Concordium testnet IP, 1 Notabene (Staging), 3 Digital Trust Solutions TestNet, **4 Global FinReg Testnet**, 5 Dataspike. Anonymity revokers (privacy guardians): 3. | Live | `pnpm network:check` (`getIdentityProviders`, `getAnonymityRevokers`). |
| The wallet proxy lists providers 0, 3 and 5 at `/v1/ip_info`. `/v2/ip_info` adds company identity providers and shows Global FinReg Testnet as "Global FinReg (Business ID)". | Live + Source | Wallet-proxy README and live responses. |
| Identity issuance works headlessly with the Concordium testnet IP: SDK `createIdentityRequest` (version 1, from a seed; anonymity-revoker threshold 2 of 3) → the provider's `issuanceStart` (`https://id-service.testnet.concordium.com/api/v1/identity`) → its test verifier form (no login) → poll `code_uri` until the identity object is `done`. | Live + Source | The flow of [identity-provider-service](https://github.com/Concordium/concordium-base/tree/main/identity-provider-service) (`README.md`, `src/bin/identity_verifier.rs`) and of the SDK's [wallet example](https://github.com/Concordium/concordium-node-sdk-js/tree/main/examples/wallet). `pnpm accounts:create` issued three identities (valid to 2027-12, up to 200 accounts each). All attributes are invented. |
| Accounts: `createCredentialPayload` → `signCredentialTransaction` → `serializeCredentialDeploymentPayload` → `sendCredentialDeploymentTransaction`; address = `getAccountAddress(credId)`. Creating an account costs no CCD. The how-to pages still use the names from before SDK 11.0.0 (`createCredentialTransaction...`). | Live + Source | Five accounts created; transactions in `evidence/phase0/accounts.json`. Renames listed under 11.0.0 in the SDK changelog. |
| Each agent wallet is a second account (credential 1) of its owner's identity, so the lawful-disclosure route from the wallet leads to the owner (section 7). | Live | Design choice; owner-a / agent-a and owner-b / agent-b each come from one identity. |
| The testnet IP's test verifier accepts company attributes (`legalName`, `legalCountry`, `businessNumber`, `registrationAuth`) although its form shows personal fields. | Live + Source | The seller identity carries these attributes. `identity_verifier.rs` does not restrict which attributes are submitted. |
| Global FinReg Testnet accepts an SDK-built identity request, but its verifier is a browser application (`concordium-testnet.web.app`), so a business identity from it cannot be created headlessly. The docs describe creating one through a wallet ([company identities](https://docs.concordium.com/en/mainnet/tutorials/company-identity/company-identities.html)). | Live + Docs | `pnpm accounts:create --explore --ip 4` (throwaway seed; nothing submitted, nothing stored). |
| Browser Wallet key export: `{ type: "concordium-browser-wallet-account", v: 0, environment, value: { accountKeys: { keys: { "0": { keys: { "0": { signKey, verifyKey } }, threshold: 1 } }, threshold: 1 }, credentials: { "0": credId }, address } }`. The SDK's `parseWallet` checks that `type` and `environment` are strings and `v` a number (not their values), then validates `value`; `buildAccountSigner` signs with it. Our loader adds the checks the SDK leaves out: file mode 600 and `environment: "testnet"`. | Source + Live | [concordium-browser-wallet](https://github.com/Concordium/concordium-browser-wallet) `packages/browser-wallet/src/popup/popupX/pages/PrivateKey/PrivateKey.tsx`; SDK `signHelpers.js`. `pnpm keys:check` proves each key against the chain: the public key equals on-chain credential 0, and a `signMessage` signature verifies with `verifyMessageSignature`. |

## 3. Transactions: RegisterData and sponsored fees

| Fact | Status | How |
| --- | --- | --- |
| `RegisterData` holds at most 256 bytes. The SDK refuses a 257-byte `DataBlob` before sending ("A data blob's size cannot exceed 256 bytes"). | Live + Docs | `pnpm tx:check`; [Transactions](https://docs.concordium.com/en/mainnet/learn/transactions/index.html) (`MAX_REGISTERED_DATA_SIZE = 256 bytes`). |
| SDK 12 call: `Transaction.registerData({ data: new DataBlob(bytes) }).addMetadata({ sender, nonce, expiry }).build()`, then `Transaction.signAndFinalize(tx, signer)` and `client.sendTransaction(tx)`. (`sendAccountTransaction` is deprecated in 12.0.0.) A 28-byte registration from owner-a cost 4.096708 CCD. | Live | `pnpm tx:check`: [13fb6121…](https://ccdexplorer.io/testnet/transaction/13fb612148f894a854b84be272dc98b434def58ca1741eefa73c39c2df2a22ba). |
| Sponsored transactions work on testnet: build with `.addSponsor(sponsor)`, sign with `Transaction.sponsor(tx, sponsorSigner)`, then `Transaction.signAndFinalize(tx, senderSigner)`. The summary shows the sender's `cost: 0` and `sponsor: { sponsor, cost }`. agent-a sent, owner-a paid 5.298186 CCD, agent-a's balance did not change. | Live + Docs | `pnpm tx:check`: [95f9248e…](https://ccdexplorer.io/testnet/transaction/95f9248e195e48ad907e3275e979401bad107494ee384b66a143ddd2a3f7e540). [Sponsored transactions](https://docs.concordium.com/en/mainnet/learn/transactions/sponsored-transactions.html); [P10](https://proposals.concordium.com/updates/P10.html) allows any account transaction to be sponsored, PLT operations included. |

## 4. Protocol-Level Tokens

Main sources: [CIS-7](https://proposals.concordium.com/CIS/cis-7.html), [P9](https://proposals.concordium.com/updates/P9.html), the [PLT tutorials](https://docs.concordium.com/en/mainnet/tutorials/plt/index.html), the SDK's `plt` module, and the node's token module ([`Module.hs`](https://github.com/Concordium/concordium-node/blob/main/concordium-consensus/src/Concordium/Scheduler/ProtocolLevelTokens/Module.hs), `main` branch, which may differ from what testnet runs).

| Fact | Status | How |
| --- | --- | --- |
| KYAJPY is not on chain yet (32 PLTs on testnet at 00:54 JST on 2026-12-03). Testnet PLTs are issued by hand by the Concordium team to the nominated account; no turnaround is stated. | Live + Docs | `pnpm network:check`; [Request a PLT](https://docs.concordium.com/en/mainnet/tutorials/plt/request-plt.html). |
| The metadata URL `https://raw.githubusercontent.com/nexbridge-xyz/kya-desk/main/metadata/kyajpy.json` serves `metadata/kyajpy.json` byte for byte (HTTP 200, SHA-256 `016cd25461b21c8d2ffed96f6274b3c091c774b0333b80a7b6c37af6af0f2df9`). | Live | — |
| Allow list: a transfer fails unless **both** sender and recipient are on the list. Deny list: a transfer fails if **either** is on it. An account with no token state is on neither list. | Docs | CIS-7, P9, [PLT operations](https://docs.concordium.com/en/mainnet/tutorials/plt/operations.html). |
| Mint, burn, pause and list updates are reserved for the governance account. The SDK has no operation that changes the governance account. | Docs + Source | CIS-7; SDK `plt/TokenOperation` (transfer, mint, burn, add/remove allow list, add/remove deny list, pause, unpause). |
| The initial supply and newly minted tokens go to the governance account. The node checks the lists on transfers, not on mint, so the issuer must add itself to the allow list before it can send tokens to anyone. | Docs + Source | P9 and CIS-7; `Module.hs`. Live with KYAJPY in Phase 2. |
| One `TokenUpdate` transaction can carry several operations (`Token.sendOperations`). They run in order, and if one fails none takes effect. | Docs + Source | CIS-7, P9; SDK `plt/Token.d.ts`. |
| A failed token operation is still included in a block: the transaction is rejected, the fee is paid (energy up to and including the first failing operation), and the reject reason is `TokenUpdateTransactionFailed` with the token id, a type and optional CBOR details. Types: `addressNotFound`, `tokenBalanceInsufficient`, `deserializationFailure`, `unsupportedOperation`, `operationNotPermitted`, `mintWouldOverflow`. Decode with `parseTokenModuleRejectReason`. | Docs + Source | CIS-7, [gRPC API reference](https://docs.concordium.com/concordium-grpc-api/); SDK `types/rejectReason.d.ts`, `plt/TokenModuleRejectReason.d.ts`. |
| List and pause failures are `operationNotPermitted` with the reasons "sender not in allow list", "recipient not in allow list", "sender in deny list", "recipient in deny list", or "token operation … is paused". | Source | `Module.hs`. Live with KYAJPY in Phase 3. |
| `Token.transfer` defaults to `{ autoScale: true, validate: false }`, so a forbidden transfer is still submitted and the chain rejects it. The drill sets `validate: false` explicitly. | Source | SDK `plt/Token.d.ts`. |
| Memo: CIS-7 and the SDK allow up to 256 bytes (CBOR-encoded string or raw bytes); P9 says 255. We keep memos at 255 bytes or fewer. | Docs + Source | CIS-7, P9; SDK `plt/CborMemo`. |
| Neither CIS-7 nor the gRPC API defines a query that returns a whole allow or deny list. Membership is per account (`accountTokens[].state.moduleState`), and list changes emit `addAllowList`, `removeAllowList`, `addDenyList` and `removeDenyList` events. The Desk therefore keeps its own index of the accounts it listed. | Docs + Source | CIS-7, gRPC API reference; SDK `plt/module` (`TokenModuleState`: `allowList`, `denyList`, `paused`; `TokenModuleAccountState`: `allowList`, `denyList`). |
| EUDemo on testnet: allow list on, deny list off, mintable, burnable, 6 decimals. How an account joins its allow list is not stated in official sources. KYA Desk does not depend on EUDemo. | Live | `getTokenInfo("EUDemo")`. |
| Docs caveats: some PLT examples point at `grpc.devnet-plt-beta.concordium.com`, and the wallet-mode pause example does not match the SDK. We call the SDK's `Token.pause` and `Token.unpause`. | Docs + Source | [PLT web-sdk tutorial](https://docs.concordium.com/en/mainnet/tutorials/plt/web-sdk.html); SDK `plt/Token`. |

## 5. Agent Registry (CIS-8004)

| Fact | Status | How |
| --- | --- | --- |
| The testnet registry the hosted badge service checks against is **`<12802,0>`** (`init_CIS-8004`); its CIS-8 key registry is `<12801,0>`. Mainnet is `<10082,0>`. | Live + Docs | `getInstanceInfo(<12802,0>)`. The badge service returns `"expected": {"chain": "ccd:4221332d34e1694168c2a0c0b3fd0f27", "contracts": {"cis8004": "12802,0", "cis8": "12801,0"}}`. Mainnet: [Agent Registry docs](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/index.html). |
| Entrypoints: `register`, `setAgentURI`, `setAgentWallet`, `setExternalReference`, `setMetadata`, `revoke`, `transfer`, `updateOperator`; views `agentOf`, `getAgentWallet`, `getAgentWalletNonce`, `getMetadata`, `agentByExternalReference`, `balanceOf`, `operatorOf`, `tokenMetadata`, `supports`; admin `transferAdmin`, `setExternalRegistries`, `upgrade`, `migrate`, `getAdmin`. | Live | Embedded schema: `pnpm registry:schema` → `evidence/phase0/cis8004-schema.json`. |
| Agent record (`agentOf`): `token_id`, `owner_account`, `agent_uri`, `metadata_hash`, `agent_wallet`, `external_reference`, `on_chain_metadata`, `status` (`Active` or `Revoked`), `registered_at`, `revoked_at`, `revocation_reason`. | Live | Schema and live reads. |
| Token ids are u64 numbers assigned in sequence; the schema shows them as 16 lowercase hex characters, little-endian (10 → `0a00000000000000`). The newest id at 00:44 JST on 2026-12-03 was 1650. | Live + Docs | `pnpm registry:sample` (search over `agentOf`); [CIS-8004](https://proposals.concordium.com/CIS/cis-8004.html). |
| `register` mints the agent token to the sender and sets the agent wallet to the sender. Pointing it at another wallet takes `setAgentWallet` with a signature by the new wallet over the CIS-8004 signing data (nonce from `getAgentWalletNonce`, a deadline, the contract address and the genesis hash). | Docs | CIS-8004. Built and tested in Phase 1. |
| Revocation: the owner calls `revoke(token_id, reason)`. It cannot be undone; later updates fail with `AgentRevoked`. `agentOf` still returns the agent, with `status: Revoked` and `revoked_at`. | Live + Docs | Schema (error `AgentRevoked`, event `Revoked`), CIS-8004, live reads of revoked agents. |
| Badge check: `GET https://agent-registry-mcp.concordium.com/v1/check-badge/<badge>?network=testnet`, where `<badge>` is the Base58Check CIS-2 token address (`tokenAddressToBase58({ contract: <12802,0>, id })`), not the number. The response has `badge_valid`, `network`, `on_chain`, `checks` and `issues`. | Live + Docs | `pnpm registry:sample`; [badge docs](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/concordium-badge.html). |
| A revoked agent's badge check returns HTTP 200 with `on_chain.status: "Revoked"`, `checks.status_active: false`, the issue "agent is not Active on chain", and `badge_valid: false`. | Live | Agent #1647, revoked on 2026-12-02. |
| Badge results for three agents: #1650 `badge_valid: true` (card hash matches; badge embedded as the A2A extension); #1632 `false` (active and hash matches, but the card carries no badge); #1647 `false` (revoked). | Live | `pnpm registry:sample`. The raw output stays in the git-ignored `evidence/local/` because it holds other people's agent data. |
| Protocol-Level Locks are planned for 27 January 2027. | Docs | Concordium, [Agent Registry update](https://www.concordium.com/article/agent-registry-update-october-2026) (2026-10-20). |

## 6. x402

| Fact | Status | How |
| --- | --- | --- |
| Packages: `@x402/concordium` 2.33.0 (npm `latest`, published 2026-12-01; repository [x402-foundation/x402](https://github.com/x402-foundation/x402)), exporting `./exact/client`, `./exact/server` and `./exact/facilitator`. It depends on `@x402/core ~2.33.0` and `@concordium/web-sdk ^12.0.0`, which our pin satisfies. `@x402/fetch` and `@x402/express` are at 2.33.0 too. | Source | npm registry; the package's `package.json`. |
| Scheme `exact`. Testnet network id `ccd:4221332d34e1694168c2a0c0b3fd0f27`, the same chain id the badge service expects. | Source + Live | Package README; badge responses; [CAIP identifiers](https://docs.concordium.com/en/mainnet/technical-reference/caip-identifiers.html). |
| Fees are sponsored: the client builds and signs a V1 sponsored transaction that names the facilitator as sponsor and never submits it; the facilitator checks it, adds the sponsor signature, submits it and waits for finalization. | Source | Package README and `dist/esm/exact/facilitator`. Sponsored transactions themselves are verified live in section 3. |
| PLT payments: the facilitator requires a `TokenUpdate` with the expected token id and exactly one `transfer` operation, and the sponsor may be neither sender nor recipient. It does not inspect a memo, so a transfer that carries one passes its checks. It does not check allow lists; the chain does. A payment between accounts that are not both listed should therefore be rejected on chain, with the fee charged to the sponsor (inferred, not yet observed). | Source | `dist/esm/exact/facilitator/index.mjs` (`decodeTokenUpdatePayload`). Live with KYAJPY in Phase 2. |
| `https://x402.testnet.concordium.com` does not resolve (DNS lookup failed on 2026-12-03), and no official page names a hosted Concordium testnet facilitator. The package ships a facilitator, so we can run one ourselves with a testnet sponsor account. | Live + Docs | `curl`; [x402 integration](https://docs.concordium.com/en/mainnet/how-to/integrations/x402-integration.html). |

## 7. Concordium ID: Verify and Access

| Fact | Status | How |
| --- | --- | --- |
| The current product is **Verify and Access**. Its proofs use the SDK's V1 types (`VerificationRequestV1`, `VerifiablePresentationV1`, `VerificationAuditRecordV1`). The older Web3 ID presentation path is still documented, with no deprecation notice, and has a hosted verifier at `https://web3id-verifier.testnet.concordium.com/v0/verify`, which means trusting Concordium to verify. | Docs + Source | [Verify and Access](https://docs.concordium.com/en/mainnet/how-to/concordium-id/verify-and-access/index.html); [Web3 ID proofs](https://docs.concordium.com/en/mainnet/how-to/web3-id/create-proofs.html); SDK 12.1.0 `.d.ts` files. |
| Concordium's reference set-up is a self-hosted [credential-verification-service](https://github.com/Concordium/concordium-misc-tools/tree/main/credential-verification-service) (`POST /verifiable-presentations/create-verification-request` and `POST /verifiable-presentations/verify`). It anchors the request and the audit record on chain with `RegisterData`. `@concordium/verification-web-ui` (npm 0.2.1) connects the wallet and sends the request; it does not verify, the backend does. | Docs + Source | [Integrate the verification flow](https://docs.concordium.com/en/mainnet/how-to/concordium-id/verify-and-access/integrate-verification-flow.html); the service's README. |
| Server-side verification without that service, in SDK 12.1.0: `VerificationRequestV1.createSimpleContext`, `claimsBuilder` (`addIdentityClaims`, `addAccountClaims`, `addAccountOrIdentityClaims`, each limited to chosen identity providers), `createAndAnchor`, `verifyAnchor`; `VerifiablePresentationV1.verify` and `verifyWithNode`; `VerificationAuditRecordV1.create`, `createAnchor` and `computeAnchorHash`. Statements: `addRange` (age from `dob`), `addMembership` / `addNonMembership` (country of residence in a set), `revealAttribute`. | Source | `wasm/VerifiablePresentationV1/{request,proof,audit-record}.d.ts`, `commonProofTypes.d.ts`. |
| A presentation can be built without a wallet app from the identity's seed: `createIdentityCommitmentInputWithHdWallet` (or `createAccountCommitmentInputWithHdWallet`), then `VerifiablePresentationV1.create` or `createFromAnchor`. Our demo owners have no wallet app, so their proofs are built this way. | Source | `web3-id/proofs.d.ts`, `wasm/VerifiablePresentationV1/proof.d.ts`. Live in Phase 1. |
| Company attributes in the SDK: `lei`, `legalName`, `legalCountry`, `businessNumber` and `registrationAuth`. Whether a proof can reveal `legalName` is not stated anywhere; it is tested in Phase 1. | Source + Docs | SDK `types.d.ts` (`AttributesKeys`); [identity attributes](https://docs.concordium.com/en/mainnet/technical-reference/id-attributes-reference.html). |
| Lawful disclosure needs a court order. The authority takes the encrypted identifier from the account's on-chain credential to the privacy guardians; two of the three must decrypt their shares; the identity provider then hands over the identity record, which can be linked to all accounts of that identity. Testnet identities list three privacy guardians, and ours use threshold 2. | Docs + Live | [Identity disclosure processes](https://docs.concordium.com/en/mainnet/learn/identity/identity-disclosure-processes.html); `arThreshold` of our identity requests. |

## 8. Still open

| Item | When |
| --- | --- |
| KYAJPY live: issuer self-listing, list and deny-list effects, the rejected transfer as it appears on chain, memo, several operations in one transaction, a sponsored PLT transfer between listed accounts. Until KYAJPY exists, the Desk runs on `FakeRail`. | When Concordium issues KYAJPY (Phase 2–3) |
| x402 facilitator: run `@x402/concordium/exact/facilitator` locally with a testnet sponsor account; confirm a PLT payment with a memo end to end. | Phase 2 |
| Owner ID proof live: build, anchor and verify a V1 presentation (age range, residence in a set) for owner-a. | Phase 1 |
| Business identity proof (Tier 3): reveal `legalName` from the seller identity. The demo seller identity comes from the Concordium testnet IP with invented company attributes, because Global FinReg cannot be automated. | Phase 1–2 |
| `setAgentWallet` with the new wallet's signature, our own agent card, and `badge_valid` for our agents. | Phase 1 |
| How fast the badge check reports our own revocation. | Phase 3 drill |
| Explorer URL of a PLT token page. | When KYAJPY exists |
| The metadata URL typed into the PLT request form. | Confirm with the token requester |
