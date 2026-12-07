# Evidence pack: agent #1679

Agent #1679 (`8f06000000000000`) in the CIS-8004 registry, as the KYA Desk recorded it on
testnet. Made by `pnpm evidence:export --agent 1679` from `evidence/desk-log.jsonl` at its entry
#40 (head `0444b51b8e68db7b1c568e24f76b13a4736e82f748abd2b9a29257a8c8c811c6`). Read-only: no keys and no network were used,
and it holds no personal data (owner proofs are results, not attributes).

## Files

| File | What it is |
| --- | --- |
| `desk-log.jsonl` | The Desk's evidence log, byte for byte, entries #0 to #40. The hash chain verifies only from entry #0, so the agent's entries come with the entries before them. |
| `pack.json` | The agent's 14 entries (9 decision, 3 load, 1 annotation, 1 rail.switch): each with its hash, the previous entry's hash, the rail it ran on, the head anchor that covers it and the transactions it cites; and the 2 head anchor(s) that cover them. |

Entries #0, #1, #3, #4, #5, #6, #8, #9, #10 ran on FakeRail (`rail: "fake"`): token operations were simulated before KYAJPY was issued, and their links start with `fake://`. Registry reads, signatures, owner proofs and anchors were live on testnet.

## How to verify it

From a checkout of the KYA Desk repository (`pnpm install` first), with this folder at `<pack>`
(a path from the repository root, e.g. `docs/examples/evidence-pack-1679`):

1. The hash chain, offline:

   ```sh
   pnpm evidence:verify <pack>/desk-log.jsonl
   ```

   Expect `OK` with 41 entries and head `0444b51b8e68db7b1c568e24f76b13a4736e82f748abd2b9a29257a8c8c811c6`. Every hash in
   `pack.json` must appear in this file at the same `seq`.

2. The head anchors on chain: for each anchor in `pack.json`,

   ```sh
   pnpm anchor:show 789dda6d139a626e02ef95afb36f3929d22c4202f0ef8415ae812b4f54e7ce4a
   pnpm anchor:show f703a63653e88378b46667e9d3c9d4eec47003764942c7c0e456a324d5d0f7ed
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

Every entry in this pack is covered by a head anchor.
