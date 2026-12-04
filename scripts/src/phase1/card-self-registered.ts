/**
 * The agent card for an agent that registers itself from a wallet we hold no key for (the
 * Browser Wallet agent, kya-agent-d). `register` makes the sending account both owner and agent
 * wallet, and pins the card URL and hash in the same transaction, so the card must name the
 * agent number the registry will assign next. Run it right before the owner signs:
 *
 *   pnpm --filter @kya-desk/scripts exec tsx src/phase1/card-self-registered.ts \
 *     --account <address> [--host]
 *
 * Without --host it prints the card only. With --host it puts the card in a secret gist (pinned
 * to the revision) and prints the URL and the SHA-256 of the served bytes, which the owner's
 * registration must pin. If someone registers first, the number moves: run it again.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AccountAddress } from '@concordium/web-sdk';
import {
  RegistryReader,
  badgeExtension,
  badgeOf,
  buildAgentCard,
  createGrpcClient,
  loadConfig,
  serializeCard,
  sha256Hex,
} from '@kya-desk/kya-core';
import { evidenceDir } from '../lib/env.js';

const config = loadConfig();
const FILE = 'demo-browser-wallet-agent-d.json';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const idOf = (n: bigint): string => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b.toString('hex');
};

/** The next number the registry assigns: one past the highest registered, found from `from` up. */
async function nextNumber(reader: RegistryReader, from: bigint): Promise<bigint> {
  let n = from;
  for (;;) {
    await sleep(600); // at most 2 requests a second to the public node
    if (!(await reader.agentOf(idOf(n + 1n)))) return n + 1n;
    n += 1n;
  }
}

const gh = (args: string[], input?: string): string =>
  execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();

async function main(): Promise<void> {
  const account = arg('account');
  if (!account) throw new Error('--account <address> is required');
  AccountAddress.fromBase58(account); // throws on a malformed address
  const reader = RegistryReader.fromIndex(
    createGrpcClient(config.grpc),
    config.registry.contract.index,
    config.registry.contract.subindex,
  );
  const number = await nextNumber(reader, BigInt(arg('from') ?? '1719'));
  const tokenId = idOf(number);
  const badge = badgeOf(config.registry.contract, tokenId);
  const card = buildAgentCard({
    name: 'Demo Browser Wallet Agent D',
    description:
      "Testnet demo agent whose wallet is an account in a person's Browser Wallet; it applies for a wallet and pays per call for small data services. Testnet only; not a production service.",
    skills: [
      {
        id: 'pay-per-call',
        name: 'Pay per call',
        description: 'Pays for small API calls with a testnet token.',
        tags: ['payments', 'x402', 'testnet'],
      },
    ],
    version: '0.1.0',
    x402Support: true,
    tokenNumber: number,
    chainId: config.chainId,
    cis8004: config.registry.contract,
    extension: badgeExtension({
      chainId: config.chainId,
      badge,
      owner: account,
      agentWallet: account,
      cis8004: config.registry.contract,
      cis8: config.registry.cis8,
      serviceUrl: config.registry.serviceUrl,
      badgeDocsUrl: config.registry.badgeDocsUrl,
    }),
  });
  const { text, sha256 } = serializeCard(card);
  const dir = evidenceDir('phase1', 'cards');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, FILE), text);
  console.log(`next agent number: ${number} (token id ${tokenId}, badge ${badge})`);
  console.log(`card sha256: ${sha256} -> ${path.join(dir, FILE)}`);
  if (!process.argv.includes('--host')) return;

  const created = JSON.parse(
    gh(
      ['api', '-X', 'POST', 'gists', '--input', '-'],
      JSON.stringify({
        description: 'Demo Browser Wallet Agent D: agent card (testnet demo)',
        public: false,
        files: { [FILE]: { content: text } },
      }),
    ),
  ) as { id: string };
  const gist = JSON.parse(gh(['api', `gists/${created.id}`])) as {
    public: boolean;
    files: Record<string, { raw_url: string }>;
  };
  if (gist.public) throw new Error(`gist ${created.id} is public; expected a secret gist`);
  const url = gist.files[FILE]?.raw_url;
  if (!url) throw new Error(`gist ${created.id} has no file ${FILE}`);
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  const served = sha256Hex(new Uint8Array(await res.arrayBuffer()));
  if (served !== sha256) throw new Error(`served card hash ${served} != ${sha256}`);
  console.log(`hosted: ${url}`);
  console.log(`served sha256 matches: ${served}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
