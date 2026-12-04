/**
 * kya_apply against the running Desk (KYA_DESK_URL, default 127.0.0.1:8410). Opt-in:
 * `pnpm test:int`. The Desk's evidence log is shared and read by judges, so run this only when
 * the apply path changes.
 * - an unknown agent number is refused at /kya/apply (nothing written);
 * - #1697, already listed, re-applies with agent-c's key (the only key this file loads): one
 *   already_listed decision per run, no load, no change;
 * - #1697 signed with a throwaway key is rejected at wallet.challenge: one rejected decision per
 *   run, no listing change.
 * Both writing tests first check GET /kya/status against KYA_DESK_COMMIT (clean).
 * Never #1679 on the live Desk: the Desk's own unit tests cover a Tier 2 listing.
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
import { loadAgentKey } from '../src/keys.js';
import { AGENT_WALLET, FakeScheme } from './fakes.js';

const run = process.env.KYA_INTEGRATION === '1' ? describe : describe.skip;

/**
 * The tests that write to the Desk's log run only against this Desk commit, clean, as
 * GET /kya/status reports it. Update it when Session A restarts the Desk on a new commit;
 * KYA_DESK_COMMIT overrides it for one run.
 */
const DESK_COMMIT = '71ae302';

async function expectDeskCommit(): Promise<void> {
  const want = process.env.KYA_DESK_COMMIT ?? DESK_COMMIT;
  const url = `${loadAgentSettings(TESTNET_DEFAULTS, process.env).deskUrl}/kya/status`;
  const st = (await (await fetch(url)).json()) as { commit?: string; dirty?: boolean };
  if (!st.commit?.startsWith(want) || st.dirty !== false) {
    throw new Error(
      `the Desk runs ${st.commit} (dirty ${st.dirty}), not ${want} clean; not writing`,
    );
  }
}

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

  it('#1697, already listed, re-applies with its own key: already_listed, nothing changed', async () => {
    await expectDeskCommit();
    const { number, wallet } = TESTNET_AGENTS.selfServe;
    // agent-c only, one key in this test process; KYA_AGENT picks it as in the CLI.
    const key = loadAgentKey({ ...process.env, KYA_AGENT: 'selfServe' });
    const { agent, signed } = agentFor(number, wallet, (m) =>
      signAccountMessage(key.address, m, key.signer),
    );
    const r = await agent.apply();
    expect(signed).toHaveLength(1);
    expect(r).toMatchObject({
      ok: true,
      outcome: 'already_listed',
      alreadyListed: { agentId: TESTNET_AGENTS.selfServe.agentId, tier: 1 },
      txs: [],
    });
  });

  it('a signature from the wrong key is rejected at wallet.challenge (#1697)', async () => {
    await expectDeskCommit();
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
