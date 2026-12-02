# KYA Desk

KYA Desk: Know-Your-Agent controls for stablecoin issuers, enforced on chain.

A testnet demo on Concordium. Work in progress; the full README comes with v0.1.0.

## Development

Requires Node 22 and pnpm.

```sh
pnpm install
pnpm check             # format, lint, typecheck, unit tests
pnpm network:check     # read-only testnet check: gRPC, identity providers, PLTs, registry
pnpm registry:sample   # three testnet agents and their badge checks
pnpm accounts:list     # demo accounts, balances and explorer links
```

Keys never live in this repository: they stay in `~/.kya-desk/keys/` (mode 600), and `.env`
holds paths only. See `.env.example`. What was checked against official sources, and how, is in
[`docs/VERIFIED.md`](docs/VERIFIED.md).

## License

MIT
