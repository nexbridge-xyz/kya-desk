# Desk UI

The issuer console for KYA Desk (Vite + React). It reads the Desk API and the evidence files; it
holds no keys and makes no changes.

```sh
pnpm --filter @kya-desk/desk-web dev   # http://127.0.0.1:8415, Desk at KYA_DESK_URL (default :8410)
```

- `/api/*` is proxied to the Desk. `/files/census` and `/files/drill` serve the newest
  `evidence/census-*.json` and `evidence/drill-*.json`, read-only. Nothing in `evidence/local/`.
- Bound to 127.0.0.1 with no auth. Hosting needs approval and auth first.
- Screens so far: the overview (`#/`) and the agent page (`#/agents/<token id>`).
- The drill panel shows "not run" until Phase 3 writes a drill file; `src/drill.ts` is the shape
  it expects.
- Colours, type and motion come from the NexBridge tokens (`src/tokens.css` names its source and
  md5). Fonts: Geist and Geist Mono, bundled from `@fontsource-variable`.

## Snapshot mode: the read-only judge page

The judge page is this app built against a committed copy of the live Desk's answers, so it can be
hosted as static files (GitHub Pages) with no Desk, no keys and no server behind it.

```sh
# 1. On the machine that runs the Desk (127.0.0.1:8410): copy its GET answers.
pnpm --filter @kya-desk/desk-web snapshot:export
# 2. Build the static site into apps/desk-web/dist/snapshot (relative base, hash routes).
pnpm --filter @kya-desk/desk-web build:snapshot
```

- The export sends only GETs to the local Desk (status, health, agents, evidence, drill, census,
  anchor, self-serve, and each agent's page and evidence), one at a time, 300 ms apart.
- It publishes no absolute paths, no local user name and no other teams' census rows (totals,
  method and our own agents only). If anything private is left after cleaning, it writes nothing.
  If the evidence log grows during the export, it stops; run it again.
- It writes `snapshot/data/` whole or not at all. Commit that folder to refresh the page.
- `KYA_SNAPSHOT_FEATURED` (default `30,34`) names the recorded decisions the apply page links to.
- In the snapshot build every page says when the copy was taken (JST). Nothing is polled and
  nothing is sent: the apply form is off, because applications go to the live Desk on the
  issuer's machine. Entries before the switch away from the fake rail are tagged FakeRail and get
  no on-chain links; later entries link their transactions on CCDExplorer.
