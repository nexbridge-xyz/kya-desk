/**
 * One-off, 2026-12-07: the two transfers the drill of 2026-12-07T05:41:26.544Z did not send. Its
 * attackerRetries step never reached the chain (agent-e could not cover the 10,000 NRG the CIS-2
 * rail sets for an update its dry run rejects), so unlisted never ran. After agent-e's top-up
 * (pnpm accounts:send-ccd --from owner-b --to agent-e), this sends each transfer once, exactly as
 * demo:drill does, through the existing rail functions:
 *
 *   1. attackerRetries: agent-e (on the deny list) pays the seller ¥100, memo "drill":
 *      expected rejected by the KYAJPY contract, code -6 (sender in deny list);
 *   2. unlisted: agent-a (listed) pays desk-ops (on no allow list) ¥1, memo "drill":
 *      expected rejected, code -9 (recipient not in allow list).
 *
 * It stops at the first result that differs from the expected one and sends nothing after it.
 * The results go to evidence/after-drill-transfers-<startedAt>.json: not drill-*.json, which the
 * Desk reads as its latest drill.
 *
 *   npx tsx src/oneoff/after-drill-transfers.ts --topup <hash>             # checks only
 *   npx tsx src/oneoff/after-drill-transfers.ts --topup <hash> --confirm   # sends both, once each
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  AccountAddress,
  Energy,
  TransactionHash,
  convertEnergyToMicroCcd,
} from '@concordium/web-sdk';
import {
  REPO_ROOT,
  TESTNET_ACCOUNTS,
  TESTNET_AGENTS,
  loadAccountKey,
  waitForOutcome,
  yen,
} from '@kya-desk/kya-core';
import type { RailToken, TxRef } from '@kya-desk/kya-core';
import { scriptContext } from '../lib/context.js';
import { keyExportPath } from '../lib/keystore.js';
import { isChainToken, payer, readRail, tokenLabel } from '../lib/token-rail.js';

const DRILL = 'evidence/drill-2026-12-07T05-41-26-544Z.json';
const agentE = TESTNET_ACCOUNTS['agent-e'];
const agentA = TESTNET_ACCOUNTS['agent-a'];
const seller = TESTNET_AGENTS.seller.wallet;
const unlisted = TESTNET_ACCOUNTS['desk-ops'];
/** The rail's fixed energy for an update its dry run rejects, plus room for the header. */
const RETRY_ENERGY = 11_000n;

interface Step {
  id: 'attackerRetries' | 'unlisted';
  what: string;
  expect: string;
  tx?: TxRef;
  error?: string;
  passed: boolean;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const topupHash = argv[argv.indexOf('--topup') + 1];
  if (!argv.includes('--topup') || !topupHash || !/^[0-9a-f]{64}$/.test(topupHash)) {
    throw new Error('--topup <the top-up transaction hash> is required');
  }
  const { config, client, links, publicLimiter: L } = scriptContext();
  const status = (await (
    await fetch('http://127.0.0.1:8410/kya/status', { signal: AbortSignal.timeout(5_000) })
  ).json()) as { token?: RailToken };
  const token = status.token;
  if (!isChainToken(token) || token.rail !== 'cis2') throw new Error('the Desk is not on cis2');
  const read = readRail(token, client, links);
  const ccd = async (address: string) =>
    (await L.schedule(() => client.getAccountInfo(AccountAddress.fromBase58(address))))
      .accountAvailableBalance.microCcdAmount;
  const params = await L.schedule(() => client.getBlockChainParameters());
  const retryCost = convertEnergyToMicroCcd(Energy.create(RETRY_ENERGY), params).microCcdAmount;
  const topUp = (await waitForOutcome(client, TransactionHash.fromHexString(topupHash), links)).ref;
  const checks = {
    topUpSuccess: topUp.outcome === 'success',
    agentEDenied: await L.schedule(() => read.isDenied(agentE)),
    agentECoversRetry: (await ccd(agentE)) >= retryCost,
    agentEHasYen100: (await L.schedule(() => read.balanceOf(agentE))) >= yen(100),
    sellerAllowed: await L.schedule(() => read.isAllowed(seller)),
    agentAAllowed: await L.schedule(() => read.isAllowed(agentA)),
    agentANotDenied: !(await L.schedule(() => read.isDenied(agentA))),
    agentAHasYen1: (await L.schedule(() => read.balanceOf(agentA))) >= yen(1),
    unlistedIsUnlisted: !(await L.schedule(() => read.isAllowed(unlisted))),
  };
  console.log(`checks (${tokenLabel(token)}): ${JSON.stringify(checks)}`);
  console.log(
    `agent-e needs ${Number(retryCost) / 1e6} CCD available for ${RETRY_ENERGY} NRG; top-up ${topUp.explorerUrl}`,
  );
  if (Object.values(checks).some((ok) => !ok)) {
    console.log('STOP: a check failed; nothing was sent');
    process.exitCode = 1;
    return;
  }
  if (!argv.includes('--confirm')) {
    console.log('Checks only. Add --confirm to send both transfers, once each.');
    return;
  }
  const leaked = loadAccountKey(keyExportPath('agent-e'));
  const payerKey = loadAccountKey(keyExportPath('agent-a'));
  if (
    AccountAddress.toBase58(leaked.address) !== agentE ||
    AccountAddress.toBase58(payerKey.address) !== agentA
  ) {
    console.log('STOP: a key file does not match its account; nothing was sent');
    process.exitCode = 1;
    return;
  }
  const pay = await L.schedule(() => payer(token, client, links));
  const startedAt = new Date().toISOString();
  const file = path.join(
    REPO_ROOT,
    'evidence',
    `after-drill-transfers-${startedAt.replace(/[:.]/g, '-')}.json`,
  );
  const steps: Step[] = [];
  const record = {
    kind: 'after-drill-transfers',
    network: config.network,
    token: tokenLabel(token),
    drill: DRILL,
    why: "The drill's attackerRetries step failed before reaching the chain: agent-e could not cover the 10,000 NRG the CIS-2 rail sets for an update its dry run rejects. agent-e was topped up, then both transfers were sent by hand, once each, exactly as the drill sends them.",
    startedAt,
    topUp,
    steps,
    status: 'running' as 'running' | 'complete' | 'stopped',
  };
  const save = () => writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  save();
  console.log(`record: ${path.relative(REPO_ROOT, file)}`);
  const runs = [
    {
      id: 'attackerRetries' as const,
      what: 'agent-e (on the deny list) pays the seller ¥100, memo "drill"',
      expect: 'rejected by the KYAJPY contract, code -6 (sender in deny list)',
      code: -6,
      send: () => pay(leaked, { to: seller, amount: yen(100), memo: 'drill' }),
    },
    {
      id: 'unlisted' as const,
      what: 'agent-a (listed) pays desk-ops (on no allow list) ¥1, memo "drill"',
      expect: 'rejected by the KYAJPY contract, code -9 (recipient not in allow list)',
      code: -9,
      send: () => pay(payerKey, { to: unlisted, amount: yen(1), memo: 'drill' }),
    },
  ];
  for (const r of runs) {
    const step: Step = { id: r.id, what: r.what, expect: r.expect, passed: false };
    steps.push(step);
    try {
      step.tx = await r.send();
      step.passed =
        step.tx.outcome === 'rejected' &&
        new RegExp(`with code ${r.code}(\\D|$)`).test(step.tx.rejectReason ?? '');
    } catch (e) {
      step.error = e instanceof Error ? e.message : String(e);
    }
    const detail = step.tx
      ? `${step.tx.explorerUrl} ${step.tx.outcome}: ${step.tx.rejectReason ?? ''}`
      : (step.error ?? '');
    console.log(`${step.passed ? 'PASS' : 'FAIL'} ${r.id}: ${detail}`);
    if (!step.passed) {
      record.status = 'stopped';
      save();
      console.log('stopped: the result differs from the expected one; nothing else was sent');
      process.exitCode = 1;
      return;
    }
    save();
    await new Promise((res) => setTimeout(res, 1_000));
  }
  record.status = 'complete';
  save();
  console.log('complete');
}

main()
  .catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 100));
