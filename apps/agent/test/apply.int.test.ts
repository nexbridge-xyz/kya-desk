/**
 * kya_apply against the running Desk (KYA_DESK_URL, default 127.0.0.1:8410). Opt-in:
 * `pnpm test:int`. Loads no key from ~/.kya-desk:
 * - an unknown agent number is refused at /kya/apply (nothing written);
 * - #1679, listed at Tier 2, is refused at /kya/apply as already listed (nothing written);
 * - #1697 signed with a throwaway key is rejected at wallet.challenge. This one writes a rejected
 *   decision for #1697 to the Desk's log; a rejection does not change the listing.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  EvidenceLog,
  RegistryReader,
  TESTNET_AGENTS,
  TESTNET_DEFAULTS,
  explorerLinks,
  signAccountMessage,
} from '@kya-desk/kya-core';
import { AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import { describe, expect, it } from 'vitest';
import { BuyerAgent } from '../src/agent.js';
import { loadAgentSettings } from '../src/config.js';
import { HttpDeskReader } from '../src/desk.js';
import { AGENT_WALLET, FakeScheme } from './fakes.js';

const run = process.env.KYA_INTEGRATION === '1' ? describe : describe.skip;

function agentFor(
  number: number,
  self: string = AGENT_WALLET,
  sign?: (message: string) => Promise<unknown>,
) {
  const settings = loadAgentSettings(TESTNET_DEFAULTS, process.env);
  const signed: string[] = [];
  const agent = new BuyerAgent({
    settings,
    self,
    desk: new HttpDeskReader(settings.deskUrl),
    balance: () => Promise.resolve(0n),
    scheme: new FakeScheme(),
    log: new EvidenceLog(path.join(mkdtempSync(path.join(tmpdir(), 'apply-')), 'log.jsonl')),
    links: explorerLinks(),
    agent: { id: RegistryReader.tokenIdFromNumber(number), number },
    signMessage: (m) => {
      signed.push(m);
      return sign ? sign(m) : Promise.reject(new Error('this test loads no key'));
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

  it('#1679, listed at Tier 2, is refused at /kya/apply as already listed', async () => {
    const { agent, signed } = agentFor(1679);
    const r = await agent.apply();
    expect(r).toMatchObject({
      ok: false,
      step: 'apply',
      outcome: 'already_listed',
      listing: { tier: 2 },
    });
    expect(signed).toEqual([]);
  });

  it('a signature from the wrong key is rejected at wallet.challenge (#1697)', async () => {
    const { number, wallet } = TESTNET_AGENTS.selfServe;
    const throwaway = buildBasicAccountSigner(randomBytes(32).toString('hex'));
    const { agent, signed } = agentFor(number, wallet, (m) =>
      signAccountMessage(AccountAddress.fromBase58(wallet), m, throwaway),
    );
    const r = await agent.apply();
    expect(signed).toHaveLength(1);
    expect(r).toMatchObject({ ok: true, outcome: 'rejected', failed: { id: 'wallet.challenge' } });
  });
});
