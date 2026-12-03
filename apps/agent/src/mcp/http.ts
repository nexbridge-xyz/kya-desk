/**
 * MCP server over Streamable HTTP: `pnpm --filter @kya-desk/agent mcp:http`, POST
 * http://127.0.0.1:8413/mcp. Stateless: each request gets its own transport and server.
 *
 * No authentication yet, so it listens on localhost only (config.ts refuses any other host) and
 * the SDK's DNS-rebinding protection accepts only localhost Host headers. This server signs
 * payments with the agent's key: it must not leave this machine without authentication.
 */
import { loadConfig } from '@kya-desk/kya-core';
import { loadAgentSettings } from '../config.js';
import { buildLiveAgent } from '../wiring.js';
import { startMcpHttp } from './httpServer.js';

async function main(): Promise<void> {
  const { agent, describe } = buildLiveAgent(); // loads .env first
  const settings = loadAgentSettings(loadConfig());
  const server = await startMcpHttp(agent, settings.mcp.host, settings.mcp.port);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : settings.mcp.port;
  console.log(`MCP (HTTP) on http://${settings.mcp.host}:${port}/mcp | ${describe}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
