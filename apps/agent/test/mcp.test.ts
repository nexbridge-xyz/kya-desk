import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startMcpHttp } from '../src/mcp/httpServer.js';
import { buildMcpServer } from '../src/mcp/tools.js';
import { TX, listing, makeAgent } from './fakes.js';

async function connect() {
  const fakes = makeAgent();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(fakes.agent).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  return { client, ...fakes };
}

const text = (r: unknown): unknown =>
  JSON.parse((r as { content: Array<{ text: string }> }).content[0]!.text);

describe('MCP tools', () => {
  it('lists the three tools', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_fx_quote',
      'kya_status',
      'list_my_payments',
    ]);
    expect(tools.find((t) => t.name === 'kya_status')?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === 'get_fx_quote')?.annotations?.readOnlyHint).toBe(false);
  });

  it('kya_status returns tier, limits, balance and caps', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'kya_status', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatchObject({ desk: { tier: 2, canPay: true }, balance: { asset: 'CCD' } });
  });

  it('get_fx_quote pays and returns the data with the explorer link; list_my_payments shows it', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'get_fx_quote', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatchObject({ ok: true, payment: { tx: TX } });
    const list = await client.callTool({ name: 'list_my_payments', arguments: { limit: 5 } });
    expect(text(list)).toMatchObject({
      count: 1,
      chain: { ok: true },
      payments: [{ tx: TX, outcome: 'served' }],
    });
  });

  it('get_fx_quote reports a refusal as a tool error, with nothing paid', async () => {
    const { client, desk, scheme } = await connect();
    desk.answer = { reachable: true, listing: listing({ status: 'offboarded' }) };
    const r = await client.callTool({ name: 'get_fx_quote', arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatchObject({ ok: false, paid: false });
    expect(scheme.signed).toHaveLength(0);
  });

  it('list_my_payments validates its input', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'list_my_payments', arguments: { limit: 1000 } });
    expect(r.isError).toBe(true);
  });
});

function post(
  port: number,
  host: string,
  body: unknown,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/mcp',
        method: 'POST',
        headers: {
          host,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c: Buffer) => (data += c.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

describe('MCP over HTTP', () => {
  const init = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '0' },
    },
  };

  it('answers on localhost and refuses a foreign Host header', async () => {
    const { agent } = makeAgent();
    const server = await startMcpHttp(agent, '127.0.0.1', 0);
    try {
      const { port } = server.address() as AddressInfo;
      const ok = await post(port, `127.0.0.1:${port}`, init);
      expect(ok.status).toBe(200);
      expect(ok.body).toMatch(/kya-desk-buyer-agent/);
      const rebind = await post(port, `attacker.example:${port}`, init);
      expect(rebind.status).toBe(403);
    } finally {
      server.close();
    }
  });
});
