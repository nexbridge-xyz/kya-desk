# Evidence pack: agent #1766

Agent #1766 (`e606000000000000`) in the CIS-8004 registry, as the KYA Desk recorded it on
testnet. Made by `pnpm evidence:export --agent 1766 --attach evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json` from `evidence/desk-log.jsonl` at its entry
#42 (head `cf2ac16be2f30ac8323591adb011dac8c3aed00b12ecac58a5862a6e909c2b80`). Read-only: no keys and no network were used,
and it holds no personal data (owner proofs are results, not attributes).

## Files

| File | What it is |
| --- | --- |
| `desk-log.jsonl` | The Desk's evidence log, byte for byte, entries #0 to #42. The hash chain verifies only from entry #0, so the agent's entries come with the entries before them. |
| `pack.json` | The agent's 4 entries (1 decision, 1 load, 1 freeze, 1 annotation): each with its hash, the previous entry's hash, the rail it ran on, the head anchor that covers it and the transactions it cites; and the 3 head anchor(s) that cover them. |
| `after-drill-transfers-2026-12-07T06-16-32-226Z.json` | Attached: a copy, byte for byte, of `evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json`, which the evidence log does not hold. No hash chain or head anchor covers it; it cites 3 transaction(s), listed in `pack.json` under `attachments`. |

Every entry ran on a chain rail.

## How to verify it

From a checkout of the KYA Desk repository (`pnpm install` first), with this folder at `<pack>`
(a path from the repository root, e.g. `docs/examples/evidence-pack-1679`):

1. The hash chain, offline:

   ```sh
   pnpm evidence:verify <pack>/desk-log.jsonl
   ```

   Expect `OK` with 43 entries and head `cf2ac16be2f30ac8323591adb011dac8c3aed00b12ecac58a5862a6e909c2b80`. Every hash in
   `pack.json` must appear in this file at the same `seq`.

2. The head anchors on chain: for each anchor in `pack.json`,

   ```sh
   pnpm anchor:show 3ec1c9648621606e28c1363eb449cf1b8b3064df8c315e4c05058f8e87fb0201
   pnpm anchor:show 5ac17d469b347e0fd02830a7f8ea8e35f6ad44232ccecc30f0c3cc00c319bb46
   pnpm anchor:show b0a6869b17f120297123c9216abad19bc9085d93197b7306fbea3064fdb65bff
   ```

   It reads the `RegisterData` transaction from testnet and decodes `KYAH/1`: the head sequence
   number and hash must equal the anchor's `head` in `pack.json` and the entry with that `seq`
   in `desk-log.jsonl`. Since each entry hashes the one before it, an anchored head fixes every
   entry up to it.

3. Everything at once, against the chain:

   ```sh
   pnpm verify --log <pack>/desk-log.jsonl
   ```

   The hash chain, every anchor, and, after the rail switch, every transaction the log records
   and the allow-list and deny-list state. Expect `verify: ok`. The list state is compared with
   the token as it is today, so on an older pack the Desk's later actions show up as
   differences: export a fresh pack for this step.

4. The attached file(s), which the steps above do not cover: compare each with the
   repository's copy, from the repository root, then open each transaction it cites; the
   outcome on CCDExplorer must be the one the file records.

   ```sh
   cmp <pack>/after-drill-transfers-2026-12-07T06-16-32-226Z.json evidence/after-drill-transfers-2026-12-07T06-16-32-226Z.json
   ```

   - `after-drill-transfers-2026-12-07T06-16-32-226Z.json` `topUp`: [f3b8515e61…](https://ccdexplorer.io/testnet/transaction/f3b8515e612b1d626d73969ea3529d70accff17185e35fcc03c7af972daa89a4)
   - `after-drill-transfers-2026-12-07T06-16-32-226Z.json` `steps[0].tx`: [b3c55a1264…](https://ccdexplorer.io/testnet/transaction/b3c55a1264ecd573498311bf04edaa09c2bf6eb37b60d2432cbeb6542353e443)
   - `after-drill-transfers-2026-12-07T06-16-32-226Z.json` `steps[1].tx`: [7b71bd47a1…](https://ccdexplorer.io/testnet/transaction/7b71bd47a1143390251e513bf2c68e6c74b66e1c798fb1b5fbc457303a8e2b5d)

Every entry in this pack is covered by a head anchor.
