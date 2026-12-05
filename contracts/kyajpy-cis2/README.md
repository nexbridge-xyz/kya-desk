# KYAJPY CIS-2 fallback (not deployed)

Insurance in case the KYAJPY protocol-level token (PLT) is not issued in time. It is a CIS-2
smart contract that mirrors the PLT's controls, as FakeRail in kya-core models them. It is built
and tested locally only. It has not been deployed, and it is not audited. This branch is dropped
if KYAJPY is issued.

## What it does

- One token (the empty token id), 2 decimals. The account that deploys it is the issuer.
- Mint and burn: issuer only, to and from the issuer's own balance.
- Allow list and deny list, kept by the issuer (`updateList`). A transfer needs both parties on the
  allow list and neither on the deny list. An operator is bound by the same lists.
- Pause (`setPaused`), by the issuer: transfers, mint and burn fail; list updates still work.
- Memo: a transfer's CIS-2 `data`, up to 256 bytes (the PLT limit), logged in a `Memo` event after
  the `Transfer` event, so the seller can match a payment to its 402 nonce.
- Views: `viewInfo`, `listStatus`, and the CIS-2 `balanceOf`, `operatorOf`, `tokenMetadata`,
  `supports`.

Transfer checks run in FakeRail's order: paused, deny list (sender, then recipient), allow list
(sender, then recipient), authorisation, balance.

## Reject codes

| Code | Meaning |
| --- | --- |
| -42000001 | Unknown token id |
| -42000002 | Insufficient funds |
| -42000003 | Not the issuer, owner or operator |
| -1 | Parameter does not parse |
| -2, -3 | Event log full or malformed |
| -4 | The receiving contract's hook failed |
| -5 | Paused |
| -6 / -7 | Sender / recipient on the deny list |
| -8 / -9 | Sender / recipient not on the allow list |
| -10 | Memo over 256 bytes |
| -11 | Amount overflow |

## Build and test

Rust 1.89.0 is pinned in `rust-toolchain.toml` (the Concordium crates need 1.85 or newer).
`cargo-concordium` 5.0.0 builds for the `wasm32v1-none` target.

```sh
rustup target add wasm32v1-none --toolchain 1.89.0
cargo install --locked cargo-concordium@5.0.0
cargo concordium test --out concordium-out/module.wasm.v1
```

The tests run the built module on the local test chain of `concordium-smart-contract-testing`.

## Admin

The issuer is the account that sends `init`, fixed for the contract's life. It is the only
account that can mint, burn, change the lists and pause, as with the PLT. If we switch to this
fallback, it is deployed only with the issuer's approval: desk-ops pays to deploy the module, and
the issuer key signs `init` and every governance call. It was deployed on testnet on 2026-12-05
as `<13260,0>`.
`pnpm cis2:deploy --metadata-url <url>` prints the plan (module reference, init, mint, allow
list); `--execute` sends it.

## Rail

`packages/cis2-rail` implements kya-core's `TokenRail` on this contract. `tests/vectors.rs` writes
`test-vectors.json`, the contract's serialization of fixed values, which the rail's tests check
against. Rewrite it with `KYA_WRITE_VECTORS=1 cargo test --test vectors`.
