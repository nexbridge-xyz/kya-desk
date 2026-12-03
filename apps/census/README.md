# Census

How many agents in the testnet Agent Registry (CIS-8004) would pass Tier 1 today, judged only on
what can be checked without the agent. Every check the Desk also runs comes from the same
kya-core function the Desk calls:

1. `registry.found`, `registry.active`: `registryChecks()`.
2. `wallet.registered`: `walletRegisteredCheck()`, the registry's `agentWallet`, or the owner
   account when none is set, as the Desk uses it.
3. `wallet.account`: census only. The wallet is an account on chain; it stands in for
   `wallet.challenge`, which needs the agent to sign.
4. `badge.valid`: `badgeValidCheck()` on the badge service's answer for `badgeOf()`.

Not checked: `wallet.challenge` (needs the agent), `wallet.notDenied` and `selfServe.dailyCap`
(Desk state, not properties of the agent). The summary also counts how many passing agents have a
dedicated wallet, not the owner's own account.

A badge answer with `card_fetched: false` is asked again once, 3 s later, with a 45 s timeout
instead of 15 s; the second answer counts. A card that still cannot be fetched means the badge
does not verify, as in the Desk.

```sh
pnpm --filter @kya-desk/census census
```

- Uses no keys. Reads the registry contract over gRPC and the hosted badge service over HTTPS.
- At most 2 requests a second to each public endpoint. Checks stop at the first failure.
- Caches in `evidence/local/census-cache.json` (git-ignored): revoked agents and existing accounts
  for good, everything else for 6 hours (`KYA_CENSUS_TTL_HOURS`).
- Writes `evidence/census-<JST date>.json`: the totals, the method, the registry index, the run
  time and the rows for our own agents (#1679, #1680). Rows for every other agent go to the
  git-ignored `evidence/local/census-<date>.full.json`: those agents belong to other teams.
