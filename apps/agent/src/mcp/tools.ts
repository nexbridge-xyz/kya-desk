/**
 * The agent's MCP tools. The LLM is the MCP client; this server holds the agent's key and does
 * the paying, within the agent's own caps. No Anthropic API key is involved.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { BuyerAgent } from '../agent.js';

const json = (value: unknown, isError = false): CallToolResult => ({
  content: [
    {
      type: 'text',
      text: JSON.stringify(
        value,
        (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
        2,
      ),
    },
  ],
  ...(isError ? { isError: true } : {}),
});

const failure = (error: unknown): CallToolResult =>
  json({ error: error instanceof Error ? error.message : String(error) }, true);

export function buildMcpServer(agent: BuyerAgent): McpServer {
  const server = new McpServer({ name: 'kya-desk-buyer-agent', version: '0.0.0' });

  server.registerTool(
    'kya_status',
    {
      title: 'KYA status',
      description:
        "This agent's tier, limits and status as the issuer's KYA Desk lists them, its balance, and its own spending caps.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return json(await agent.status());
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'kya_apply',
    {
      title: 'Apply to the KYA Desk (Tier 1)',
      description:
        "Applies to the issuer's KYA Desk for Tier 1 (self-serve). Asks for a one-time challenge, signs it with this agent's own wallet key in this process, and completes. Returns the decision, the first failed check if any, and the allow-list and load transactions. If the Desk already lists the agent, it says so and changes nothing.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const result = await agent.apply();
        // already_listed is the Desk's answer, not a failure.
        return json(result, !result.ok && result.outcome !== 'already_listed');
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'get_fx_quote',
    {
      title: 'Buy a USD/JPY quote',
      description:
        'Pays the seller over x402 (Concordium testnet, fee sponsored) and returns USD/JPY demo data, not a market quote. Spends one payment within the per-payment and daily caps. Returns the transaction and its CCDExplorer link.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const result = await agent.quote();
        return json(result, !result.ok);
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'list_my_payments',
    {
      title: 'List my payments',
      description: "This agent's payments from its own hash-chained record, newest last.",
      inputSchema: { limit: z.number().int().min(1).max(100).optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ limit }) => {
      try {
        return json(agent.payments(limit ?? 20));
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}
