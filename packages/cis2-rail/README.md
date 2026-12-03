# CIS-2 rail (fallback, not in use)

`Cis2Rail` implements kya-core's `TokenRail` for the KYAJPY CIS-2 fallback contract
(`contracts/kyajpy-cis2`). It is insurance in case the KYAJPY PLT is not issued in time, and is
dropped with the `fallback-cis2` branch if it is. The contract is not deployed.

- Reads (`info`, `balanceOf`, `isAllowed`, `isDenied`) are contract views, open to anyone.
- Writes (`allow`, `disallow`, `deny`, `undeny`, `mint`, `burn`, `setPaused`, `transfer`) are
  signed by the account passed as `account`, which must be the contract's issuer. This package
  never loads a key.
- Each write is dry-run to size its energy, then sent. A write the contract will refuse is sent
  anyway, with fixed energy, so the refusal is on chain with its reason, as `PltRail` does.
- Reject codes are named in the PLT's words (for example `operationNotPermitted
  {"reason":"sender in deny list"}`), so evidence reads the same on every rail.
- `transferCis2` sends a transfer signed by any account, straight to the contract: for the drill.
- A memo is the CBOR text of the string, the same bytes as a PLT `CborMemo`, up to 256 bytes.

Parameters, return values and events are encoded by hand (`src/codec.ts`). The tests check every
encoder and decoder against the contract's own bytes in `contracts/kyajpy-cis2/test-vectors.json`,
which the contract's Rust tests write and keep up to date.

## Not covered

- **x402.** The official `@x402/concordium` `exact` scheme supports CCD and PLTs only. If we switch
  to this fallback, the seller and facilitator would need their own CIS-2 payment path; this rail
  alone does not give one.
- **Fees.** `TxRef` has no fee field. The fee of each transaction is in its finalized summary and
  differs per transaction, so whoever records evidence should read it there.
