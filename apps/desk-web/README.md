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
