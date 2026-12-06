# Buyer agent

Agent #1679 in the Concordium Agent Registry. Its registered wallet is `agent-a`, a second account
of its owner's identity. It buys USD/JPY demo data from the seller over x402, with fees sponsored
by the issuer's `desk-ops` account.

There is no Anthropic API key here. The LLM is the MCP client: it calls this agent's tools, and
this process holds the agent's key and does the paying, within the agent's own caps.

```sh
pnpm --filter @kya-desk/agent mcp             # MCP over stdio
pnpm --filter @kya-desk/agent mcp:http        # MCP over HTTP: POST http://127.0.0.1:8413/mcp
pnpm --filter @kya-desk/agent cli status      # the same operations from a script, as JSON
pnpm --filter @kya-desk/agent cli quote
pnpm --filter @kya-desk/agent cli payments 10
```

It needs the Desk (127.0.0.1:8410), the seller (8411) and the facilitator (8412) running.
**This process loads one key: `agent-a`.**

## Tools

| Tool | What it does |
| --- | --- |
| `kya_status` | Tier, limits and status as the Desk lists them (`GET /kya/agents/:id`), the wallet's balance, and the agent's own spending caps. |
| `get_fx_quote` | Buys one USD/JPY quote (demo data, not a market quote) over x402. Returns the data, the transaction and its CCDExplorer link. |
| `list_my_payments` | The agent's payments from its own hash-chained record. |

## Before it pays

1. **The Desk lists it.** The agent pays only while the Desk lists it as `active`, with this
   wallet, and the approval has not expired. If the Desk is not reachable, it does not pay.
2. **The offer passes its own rules** (`src/guard.ts`): scheme `exact` on testnet, the configured
   asset, the known seller as recipient, a separate fee payer, a nonce for the memo, and an amount
   within the caps: 0.05 CCD a payment and 0.5 CCD a day (JST, the issuer's day). x402 payments
   in this build are in CCD; with a KYAJPY PLT as the asset, the caps would be ¥5 and ¥50.
3. Payments run one at a time, so two calls never race for the account's next nonce.

These are the agent's own limits. The issuer's controls are elsewhere: the Desk decides who is
listed, and the KYAJPY token enforces its allow and deny lists: the contract token on testnet
today, the chain itself for the PLT.

## The memo

The seller issues a one-time nonce in each 402 answer and checks that the finalized transfer
carries it as its memo. The official `@x402/concordium` client cannot add a memo: its CCD transfer
has none and its PLT transfer sets `memo: undefined`, and its builders are private, so they cannot
be overridden. So `src/scheme.ts` is adapted from the official client: the same flow, plus the
nonce as memo (a CCD `transferWithMemo`, or the PLT transfer's `CborMemo`). That file stays under
Apache-2.0. It carries the original notice and a line on what changed; see
`THIRD_PARTY_NOTICES.md`.

## Its record

Every payment where money may have moved (served, or paid but not served) is one entry in
`evidence/agent-log.<rail>.jsonl`, a hash-chained kya-core `EvidenceLog`. The daily cap counts
both kinds. A request the seller refused before settling moved no money and is not recorded.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `KYA_X402_ASSET` | `CCD` | `CCD`: x402 payments in this build are in CCD. `KYAJPY` for a KYAJPY PLT, which could replace CCD as the x402 asset; the CIS-2 contract token cannot. |
| `KYA_DESK_URL` | `http://127.0.0.1:8410` | Localhost only for now. |
| `KYA_SELLER_URL` | `http://127.0.0.1:8411` | Localhost only for now. |
| `KYA_AGENT_MCP_PORT` | `8413` | MCP over HTTP. |
| `KYA_AGENT_LOG` | `evidence/agent-log.<rail>.jsonl` | The agent's record. |
| `KYA_KEYS_DIR` | `~/.kya-desk/keys` | Where `agent-a.export` is. |

**No authentication yet.** The MCP HTTP server signs payments with the agent's key, so it listens
on 127.0.0.1 only, refuses any other host, and the MCP SDK's DNS-rebinding protection accepts only
localhost `Host` headers.

## Switching to a KYAJPY PLT

A KYAJPY PLT could replace CCD as the x402 asset; the CIS-2 contract token cannot. If Concordium
issues the PLT, the switch is one setting: `KYA_X402_ASSET=KYAJPY` in `.env`. The agent, the
seller and the facilitator all read it. Before the first paid call:

1. The issuer allow-lists `agent-a` and `seller` on KYAJPY (through the Desk).
2. `agent-a` holds at least ¥5 KYAJPY, loaded through the Desk.
3. Start the facilitator and the seller with `KYA_X402_ASSET=KYAJPY`, then run the preflight:
   `KYA_X402_ASSET=KYAJPY pnpm --filter @kya-desk/agent preflight`. It loads no key and writes
   nothing; it checks that the Desk runs the plt rail and lists both agents, that KYAJPY exists
   and is not paused, that both wallets are on its allow list and off its deny list, that
   `agent-a` holds one payment, that the sponsor has CCD, and that the seller and the
   facilitator run with KYAJPY. Exit code 0 means every check passed.
4. Run the loop once: `cli quote`. Records go to `evidence/*-log.plt.jsonl`.

On the CIS-2 fallback route, payments stay in CCD over x402 (there is no CIS-2 x402 path). The
same preflight runs in CCD mode with `KYA_X402_ASSET=CCD`: the Desk must run an on-chain rail
(cis2 or plt) and list both agents, `agent-a` must hold one payment in CCD, the sponsor must have
CCD, and the seller and facilitator must run with CCD. Records go to `evidence/*-log.ccd.jsonl`.

`test/kyajpy-loop.test.ts` runs this payment through the real code of all three apps, with FakeRail
as the chain: the nonce as `CborMemo`, the facilitator's list pre-check, and the seller's chain
check. It also covers a denied payer, a payer taken off the allow list, and a token paused after
the pre-check.
