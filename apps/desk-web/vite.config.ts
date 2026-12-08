/**
 * Dev server for the Desk UI, on 127.0.0.1 only. It needs no auth because it never leaves
 * localhost; hosting it needs the issuer's approval and auth first.
 *
 * /api/* is proxied to the Desk (KYA_DESK_URL, default http://127.0.0.1:8410). The UI talks only to
 * the Desk; its only writes are the apply page's POST /kya/apply and /kya/complete. No evidence
 * file is served from here.
 */
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const DESK = process.env.KYA_DESK_URL ?? 'http://127.0.0.1:8410';
const SNAPSHOT = process.env.KYA_SNAPSHOT === '1';
const AGENT_MCP = `http://${process.env.KYA_AGENT_MCP_HOST ?? '127.0.0.1'}:${process.env.KYA_AGENT_MCP_PORT ?? 8413}/mcp`;

export default defineConfig({
  plugins: [react()],
  ...(SNAPSHOT
    ? { base: './', publicDir: 'snapshot', build: { outDir: 'dist/snapshot', emptyOutDir: true } }
    : {}),
  // The same settings the proxy, the Desk and the agent use, shown in the apply page's examples.
  define: {
    __KYA_DESK_URL__: JSON.stringify(DESK),
    __KYA_AGENT_MCP_URL__: JSON.stringify(AGENT_MCP),
    // "off" hides the Browser Wallet button (if its path is not tested with the issuer by 12/7).
    __KYA_BROWSER_WALLET__: JSON.stringify(!SNAPSHOT && process.env.KYA_BROWSER_WALLET !== 'off'),
    __KYA_SNAPSHOT__: JSON.stringify(SNAPSHOT),
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.KYA_DESK_WEB_PORT ?? 8415),
    strictPort: true,
    proxy: {
      '/api': { target: DESK, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
