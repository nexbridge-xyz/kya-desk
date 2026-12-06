/**
 * Streamable HTTP transport for the agent's MCP server. Stateless: each request gets its own
 * transport and server. DNS-rebinding protection accepts only localhost Host headers.
 *
 * Every response says `Connection: close`, so no idle connection is left open. With Node's
 * default keep-alive the server closed an idle connection after 5 s, and an MCP client that sent
 * its next call on it a minute later got ECONNRESET (2026-12-06 preflight).
 */
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { BuyerAgent } from '../agent.js';
import { buildMcpServer } from './tools.js';

const MAX_BODY = 256 * 1024;

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined);
      } catch {
        reject(new Error('body is not JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function startMcpHttp(agent: BuyerAgent, host: string, port: number) {
  const server = createServer((req, res) => {
    res.setHeader('connection', 'close');
    const address = server.address();
    const bound = typeof address === 'object' && address ? address.port : port;
    const allowedHosts = [`127.0.0.1:${bound}`, `localhost:${bound}`, `[::1]:${bound}`];
    const reply = (status: number, message: string) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
    };
    if (req.url !== '/mcp') return reply(404, 'not found: use /mcp');
    if (req.method !== 'POST') return reply(405, 'method not allowed: stateless server, POST only');
    readJson(req)
      .then(async (body) => {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
          enableDnsRebindingProtection: true,
          allowedHosts,
        });
        const mcp = buildMcpServer(agent);
        res.on('close', () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        await transport.handleRequest(req, res, body);
      })
      .catch((error: unknown) => {
        if (!res.headersSent) reply(400, error instanceof Error ? error.message : String(error));
      });
  });
  return new Promise<typeof server>((resolve) => server.listen(port, host, () => resolve(server)));
}
