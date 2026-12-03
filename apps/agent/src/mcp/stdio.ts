/**
 * MCP server over stdio: `pnpm --filter @kya-desk/agent mcp`. An MCP client (for example an LLM
 * app) starts this process and talks to it on stdin and stdout, so nothing else may be written to
 * stdout: notes go to stderr.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildLiveAgent } from '../wiring.js';
import { buildMcpServer } from './tools.js';

async function main(): Promise<void> {
  const { agent, describe } = buildLiveAgent();
  await buildMcpServer(agent).connect(new StdioServerTransport());
  console.error(`MCP (stdio) ready | ${describe}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
