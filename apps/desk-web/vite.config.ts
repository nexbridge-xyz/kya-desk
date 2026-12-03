/**
 * Dev server for the Desk UI, on 127.0.0.1 only. It needs no auth because it never leaves
 * localhost; hosting it needs Jack's approval and auth first.
 *
 * - /api/* is proxied to the Desk (KYA_DESK_URL, default http://127.0.0.1:8410). The UI only reads.
 * - /files/* serves evidence files read-only: the newest census and the drill records
 *   (evidence/census-*.json, evidence/drill-*.json). Nothing under evidence/local/ is served.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const EVIDENCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../evidence');
const DESK = process.env.KYA_DESK_URL ?? 'http://127.0.0.1:8410';

function newest(prefix: string): string | undefined {
  return readdirSync(EVIDENCE)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.json'))
    .sort()
    .at(-1);
}

function evidenceFiles(): Plugin {
  return {
    name: 'kya-evidence-files',
    configureServer(server) {
      server.middlewares.use('/files', (req, res) => {
        const which = req.url?.replace(/^\/+|\?.*$/g, '');
        const file =
          which === 'census' ? newest('census-') : which === 'drill' ? newest('drill-') : undefined;
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'no-store');
        if (which !== 'census' && which !== 'drill') {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: 'unknown file' }));
          return;
        }
        if (!file) {
          res.end(JSON.stringify({ file: null }));
          return;
        }
        const body = JSON.parse(readFileSync(path.join(EVIDENCE, file), 'utf8')) as unknown;
        res.end(JSON.stringify({ file: `evidence/${file}`, body }));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), evidenceFiles()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.KYA_DESK_WEB_PORT ?? 8415),
    strictPort: true,
    proxy: {
      '/api': { target: DESK, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
