# Census

How many agents in the testnet Agent Registry (CIS-8004) would pass Tier 1 today, judged only on
what can be checked without the agent:

1. `registry.active`: Active in the registry, not revoked.
2. `wallet.registered`: the registry names an `agentWallet`.
3. `wallet.account`: that wallet is an account on chain.
4. `badge.valid`: Concordium's badge service returns `badge_valid: true`.

The last Tier 1 check, the wallet signing a one-time Desk challenge, needs the agent itself, so an
agent counted here still has to sign when it applies.

```sh
pnpm --filter @kya-desk/census census
```

- Uses no keys. Reads the registry contract over gRPC and the hosted badge service over HTTPS.
- At most 2 requests a second to each public endpoint. Checks stop at the first failure.
- Caches in `evidence/local/census-cache.json` (git-ignored): revoked agents and existing accounts
  for good, everything else for 6 hours (`KYA_CENSUS_TTL_HOURS`).
- Writes `evidence/census-<JST date>.json`: the counts, the criteria, and one line per agent (token
  number, status, wallet kind, the check it stopped at). No addresses, card URLs or service
  messages. The full record, with every check's detail, goes to the git-ignored
  `evidence/local/census-<date>.full.json`, because it holds other people's agent data.
