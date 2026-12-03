/**
 * kya_apply against the running Desk (KYA_DESK_URL, default 127.0.0.1:8410). Opt-in:
 * `pnpm test:int`. Loads no key and writes nothing on the Desk: the refusal stops at /kya/apply,
 * and the listed agent stops before applying.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EvidenceLog, RegistryReader, TESTNET_DEFAULTS, explorerLinks } from '@kya-desk/kya-core';
import { describe, expect, it } from 'vitest';
import { BuyerAgent } from '../src/agent.js';
import { loadAgentSettings } from '../src/config.js';
import { HttpDeskReader } from '../src/desk.js';
import { AGENT_WALLET, FakeScheme } from './fakes.js';

const run = process.env.KYA_INTEGRATION === '1' ? describe : describe.skip;

function agentFor(number: number) {
  const settings = loadAgentSettings(TESTNET_DEFAULTS, process.env);
  const signed: string[] = [];
  const agent = new BuyerAgent({
    settings,
    self: AGENT_WALLET,
    desk: new HttpDeskReader(settings.deskUrl),
    balance: () => Promise.resolve(0n),
    scheme: new FakeScheme(),
    log: new EvidenceLog(path.join(mkdtempSync(path.join(tmpdir(), 'apply-')), 'log.jsonl')),
    links: explorerLinks(),
    agent: { id: RegistryReader.tokenIdFromNumber(number), number },
    signMessage: (m) => {
      signed.push(m);
      return Promise.reject(new Error('this test loads no key'));
    },
  });
  return { agent, signed };
}

run('kya_apply against the Desk', () => {
  it('a refusal at /kya/apply: an agent number the registry does not have', async () => {
    const { agent, signed } = agentFor(999_999);
    const r = await agent.apply();
    expect(r).toMatchObject({ ok: false, step: 'apply', failed: { id: 'registry.found' } });
    expect(signed).toEqual([]);
  });

  it('an agent the Desk already lists at Tier 2 (#1679) does not apply', async () => {
    const { agent, signed } = agentFor(1679);
    const r = await agent.apply();
    expect(r).toMatchObject({ ok: false, step: 'listing' });
    expect(signed).toEqual([]);
  });
});
