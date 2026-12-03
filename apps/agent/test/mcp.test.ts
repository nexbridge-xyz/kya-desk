import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startMcpHttp } from '../src/mcp/httpServer.js';
import { buildMcpServer } from '../src/mcp/tools.js';
import { AGENT_WALLET, TX, listing, makeAgent } from './fakes.js';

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
  it('lists the four tools', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_fx_quote',
      'kya_apply',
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

const A = '8f06000000000000';
const challengeFor = (wallet: string) =>
  JSON.stringify({ agentId: A, agentWallet: wallet, type: 'kya-desk-challenge/v1' });
const CHALLENGE = challengeFor(AGENT_WALLET);
const applied = (wallet: string = AGENT_WALLET) => ({
  ok: true,
  applicationId: 'app-1',
  agentId: A,
  tier: 1,
  agentWallet: wallet,
  ownerAccount: 'o',
  challenge: { message: challengeFor(wallet), expiresAt: '2026-12-03T10:00:00.000Z' },
});
const check = (id: string, passed = true) => ({ id, passed, detail: `${id} detail` });
const completed = (outcome: 'approved' | 'rejected', checks = [check('registry.found')]) => ({
  ok: true,
  outcome,
  failed: checks.filter((c) => !c.passed),
  record: {
    tier: 1,
    checks,
    txs: outcome === 'approved' ? [{ hash: 'aa', outcome: 'success', explorerUrl: 'x' }] : [],
    limits: outcome === 'approved' ? { balanceCap: '1000.00' } : undefined,
  },
  evidence: { seq: 12, hash: 'h' },
});

describe('kya_apply', () => {
  it('applies for Tier 1, signs the challenge itself and returns the decision', async () => {
    const { client, deskHttp, signer } = await connect();
    deskHttp.answers['/kya/apply'] = applied();
    deskHttp.answers['/kya/complete'] = completed('approved');
    const r = await client.callTool({ name: 'kya_apply', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatchObject({ ok: true, outcome: 'approved', decision: { seq: 12 } });
    expect(signer.signed).toEqual([CHALLENGE]);
    expect(deskHttp.posted.map((p) => p.route)).toEqual(['/kya/apply', '/kya/complete']);
    expect(deskHttp.posted[0]!.body).toEqual({ agentId: A, tier: 1 });
    // Only the signature leaves the process.
    expect(Object.keys(deskHttp.posted[1]!.body).sort()).toEqual([
      'applicationId',
      'walletSignature',
    ]);
  });

  it('returns a rejection with the first failed check', async () => {
    const { client, deskHttp } = await connect();
    deskHttp.answers['/kya/apply'] = applied();
    deskHttp.answers['/kya/complete'] = completed('rejected', [
      check('registry.found'),
      check('badge.valid', false),
      check('wallet.challenge'),
    ]);
    const r = await client.callTool({ name: 'kya_apply', arguments: {} });
    expect(text(r)).toMatchObject({ ok: true, outcome: 'rejected', failed: { id: 'badge.valid' } });
  });

  it('reports a refusal at /kya/apply as a tool error, without signing', async () => {
    const { client, deskHttp, signer } = await connect();
    deskHttp.answers['/kya/apply'] = {
      ok: false,
      status: 404,
      error: 'agent not found in the registry',
      checks: [check('registry.found', false)],
    };
    const r = await client.callTool({ name: 'kya_apply', arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatchObject({ ok: false, step: 'apply', failed: { id: 'registry.found' } });
    expect(signer.signed).toEqual([]);
  });

  it('does not sign a challenge for a wallet it does not hold', async () => {
    const { client, deskHttp, signer } = await connect();
    deskHttp.answers['/kya/apply'] = applied('3someoneElse');
    const r = await client.callTool({ name: 'kya_apply', arguments: {} });
    expect(text(r)).toMatchObject({ ok: false, step: 'wallet' });
    expect(signer.signed).toEqual([]);
  });

  it('reports the Desk refusing a listed agent at /kya/apply, without signing', async () => {
    const { client, deskHttp, signer } = await connect();
    const listing = {
      agentId: A,
      agentWallet: AGENT_WALLET,
      tier: 2,
      expiresAt: '2027-03-03T02:40:15.544Z',
      decision: { seq: 5, hash: 'h5' },
    };
    deskHttp.answers['/kya/apply'] = {
      ok: false,
      status: 409,
      outcome: 'already_listed',
      error: 'agent #1679 is already listed at Tier 2 until 2027-03-03T02:40:15.544Z',
      listing,
    };
    const r = await client.callTool({ name: 'kya_apply', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatchObject({ ok: false, step: 'apply', outcome: 'already_listed', listing });
    expect(JSON.stringify(text(r))).not.toMatch(/would replace/);
    expect(signer.signed).toEqual([]);
  });

  it("reports the Desk's already_listed decision, with no transactions", async () => {
    const { client, deskHttp } = await connect();
    const listedAs = { agentId: A, tier: 1, decision: { seq: 11, hash: 'h11' } };
    deskHttp.answers['/kya/apply'] = applied();
    const base = completed('approved');
    deskHttp.answers['/kya/complete'] = {
      ...base,
      outcome: 'already_listed',
      record: { ...base.record, txs: [], alreadyListed: listedAs },
    };
    const r = await client.callTool({ name: 'kya_apply', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatchObject({
      ok: true,
      outcome: 'already_listed',
      alreadyListed: listedAs,
      txs: [],
    });
  });

  it('signs only a KYA Desk challenge for this agent and its own wallet', async () => {
    const { agent, deskHttp, signer } = makeAgent();
    const other = JSON.stringify({
      agentId: 'a106000000000000',
      agentWallet: AGENT_WALLET,
      type: 'kya-desk-challenge/v1',
    });
    for (const message of ['not json', '{"type":"something-else"}', other]) {
      expect(await agent.completeChallenge('app-1', message)).toMatchObject({
        ok: false,
        step: 'wallet',
      });
    }
    expect(signer.signed).toEqual([]);
    expect(deskHttp.posted).toEqual([]);
  });
});
