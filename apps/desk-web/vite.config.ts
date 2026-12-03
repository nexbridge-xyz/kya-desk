/**
 * Dev server for the Desk UI, on 127.0.0.1 only. It needs no auth because it never leaves
 * localhost; hosting it needs Jack's approval and auth first.
 *
 * /api/* is proxied to the Desk (KYA_DESK_URL, default http://127.0.0.1:8410). The UI talks only to
 * the Desk; its only writes are the apply page's POST /kya/apply and /kya/complete. No evidence
 * file is served from here.
 */
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const DESK = process.env.KYA_DESK_URL ?? 'http://127.0.0.1:8410';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.KYA_DESK_WEB_PORT ?? 8415),
    strictPort: true,
    proxy: {
      '/api': { target: DESK, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
