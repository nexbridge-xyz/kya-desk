/**
 * CLI for scripts: `pnpm --filter @kya-desk/agent cli <command>`
 *   status          the agent's KYA status, balance and spending caps
 *   quote           buy one USD/JPY demo quote over x402 (spends one payment)
 *   payments [n]    the last n payments from the agent's own record (default 20)
 *   apply           apply to the Desk for Tier 1 and sign the challenge (as kya_apply)
 *   complete <id>   sign the challenge read from stdin and complete application <id>, for an
 *                   application started on the apply page
 * KYA_AGENT=buyer (default, #1679, agent-a) or selfServe (#1697, agent-c) picks the agent.
 * Prints JSON. Exit code 1 when a quote or an application is refused or fails.
 */
import { buildLiveAgent } from './wiring.js';

const print = (value: unknown): void =>
  console.log(
    JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2),
  );

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function main(): Promise<void> {
  const [command, arg] = process.argv.slice(2);
  if (!command || !['status', 'quote', 'payments', 'apply', 'complete'].includes(command)) {
    console.error('usage: cli status | quote | payments [n] | apply | complete <id> < challenge');
    process.exitCode = 2;
    return;
  }
  if (command === 'complete' && !/^app-[0-9a-f]+$/.test(arg ?? '')) {
    throw new Error('usage: cli complete <applicationId> < challenge');
  }
  const { agent } = buildLiveAgent();
  if (command === 'apply' || command === 'complete') {
    const result =
      command === 'apply'
        ? await agent.apply()
        : await agent.completeChallenge(arg!, await readStdin());
    print(result);
    if (result.outcome !== 'already_listed' && (!result.ok || result.outcome === 'rejected'))
      process.exitCode = 1;
    return;
  }
  if (command === 'status') return print(await agent.status());
  if (command === 'payments') {
    const n = arg === undefined ? 20 : Number(arg);
    if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('n must be between 1 and 100');
    return print(agent.payments(n));
  }
  const result = await agent.quote();
  print(result);
  if (!result.ok) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    // The gRPC channel keeps the event loop alive; a CLI run ends here.
    setTimeout(() => process.exit(), 100).unref();
  });
