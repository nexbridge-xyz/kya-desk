/**
 * Registers the demo agents in the testnet Agent Registry (CIS-8004 <12802,0>) and makes their
 * "Verified by Concordium" badges valid:
 *
 *   1. register            the owner mints the agent token (the registry sets wallet = owner)
 *   2. setAgentWallet      agent-a and agent-c: the owner points the agent at the agent-a wallet; the
 *                          wallet proves control by signing the CIS-8004 162-byte message
 *   3. card                ERC-8004 registration file + A2A card with the badge extension, taken
 *                          from the registry service's get-badge-JSON and compared with ours
 *   4. host                a secret GitHub gist (the chosen host until the public repo opens),
 *                          URL pinned to the gist revision
 *   5. setAgentURI         the owner pins the URL and the SHA-256 of the served bytes
 *   6. check-badge         badge_valid must be true
 *
 * `--role <role>` processes one agent only. agent-c is the self-serve demo agent (owner-b's),
 * for a real Tier 1 application from the apply page; agent-b (also owner-b's) is the drill
 * agent, onboarded at Tier 2 and revoked in the drill of 2026-12-05. agent-e (owner-b's) is the
 * drill agent for the 2026-12-07 recording: registered here, onboarded and drilled on camera.
 *
 * Idempotent: progress is kept in evidence/phase1/agents.json and every step is skipped when
 * the chain already shows it. Card text is neutral on purpose until 2026-12-08.
 * Signing happens here because this script plays the owners and the agent; the Desk never
 * loads these keys.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  RegistryReader,
  RegistryWriteError,
  badgeExtension,
  badgeOf,
  buildAgentCard,
  canonicalize,
  loadAccountKey,
  nameCis8004Error,
  serializeCard,
  sha256Hex,
  signAgentWalletProof,
} from '@kya-desk/kya-core';
import type { AccountKey, AgentSkill, BadgeCheck, TxRef } from '@kya-desk/kya-core';
import { evidenceDir } from '../lib/env.js';
import { keyExportPath } from '../lib/keystore.js';
import { scriptContext } from '../lib/context.js';

const { config, writer, reader, badges, publicLimiter } = scriptContext();

interface AgentSpec {
  role: 'agent-a' | 'seller' | 'agent-c' | 'agent-b' | 'agent-e';
  owner: string;
  wallet: string;
  file: string;
  card: { name: string; description: string; skills: AgentSkill[] };
}

const SPECS: AgentSpec[] = [
  {
    role: 'agent-a',
    owner: 'owner-a',
    wallet: 'agent-a',
    file: 'demo-buyer-agent-a.json',
    card: {
      name: 'Demo Buyer Agent A',
      description:
        'Testnet demo agent that pays per call for small data services. Testnet only; not a production service.',
      skills: [
        {
          id: 'pay-per-call',
          name: 'Pay per call',
          description: 'Pays for small API calls with a testnet token.',
          tags: ['payments', 'x402', 'testnet'],
        },
      ],
    },
  },
  {
    role: 'seller',
    owner: 'seller',
    wallet: 'seller',
    file: 'demo-fx-data-seller.json',
    card: {
      name: 'Demo FX Data Seller',
      description:
        'Testnet demo seller of labelled sample FX quotes, paid per call over x402. Demo data, not for trading. Testnet only.',
      skills: [
        {
          id: 'fx-quote',
          name: 'FX quote',
          description: 'Returns a labelled demo USD/JPY quote.',
          tags: ['fx', 'data', 'x402', 'testnet'],
        },
      ],
    },
  },
  {
    role: 'agent-c',
    owner: 'owner-b',
    wallet: 'agent-c',
    file: 'demo-self-serve-agent-c.json',
    card: {
      name: 'Demo Self-Serve Agent C',
      description:
        'Testnet demo agent that applies for a wallet on its own and pays per call for small data services. Testnet only; not a production service.',
      skills: [
        {
          id: 'pay-per-call',
          name: 'Pay per call',
          description: 'Pays for small API calls with a testnet token.',
          tags: ['payments', 'x402', 'testnet'],
        },
      ],
    },
  },
  {
    role: 'agent-b',
    owner: 'owner-b',
    wallet: 'agent-b',
    file: 'demo-drill-agent-b.json',
    card: {
      name: 'Demo Drill Agent B',
      description:
        'Testnet demo agent used for a security drill: its key is treated as leaked, its owner revokes it, and its wallet is frozen. Testnet only; not a production service.',
      skills: [
        {
          id: 'pay-per-call',
          name: 'Pay per call',
          description: 'Pays for small API calls with a testnet token.',
          tags: ['payments', 'testnet'],
        },
      ],
    },
  },
  {
    role: 'agent-e',
    owner: 'owner-b',
    wallet: 'agent-e',
    file: 'demo-drill-agent-e.json',
    card: {
      name: 'Demo Drill Agent E',
      description:
        'Testnet demo agent used for a security drill: its key is treated as leaked, its owner revokes it, and its wallet is frozen. Testnet only; not a production service.',
      skills: [
        {
          id: 'pay-per-call',
          name: 'Pay per call',
          description: 'Pays for small API calls with a testnet token.',
          tags: ['payments', 'testnet'],
        },
      ],
    },
  },
];

interface AgentState {
  role: string;
  ownerAccount: string;
  agentWallet?: string;
  tokenId?: string;
  tokenNumber?: string;
  badge?: string;
  registerTx?: TxRef;
  setWalletTx?: TxRef;
  card?: { gistId: string; url: string; sha256: string; file: string };
  setUriTx?: TxRef;
  badgeCheck?: BadgeCheck;
  ownCardCheck?: { match: boolean; servedSha256?: string };
}

const STATE_FILE = evidenceDir('phase1', 'agents.json');
const CARD_DIR = evidenceDir('phase1', 'cards');

function loadState(): Record<string, AgentState> {
  if (!existsSync(STATE_FILE)) return {};
  const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { agents: AgentState[] };
  return Object.fromEntries(parsed.agents.map((a) => [a.role, a]));
}

function saveState(state: Record<string, AgentState>): void {
  mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const out = {
    network: config.network,
    registry: `<${config.registry.contract.index},${config.registry.contract.subindex}>`,
    updatedAt: new Date().toISOString(),
    note: 'Demo agents registered by scripts/src/phase1/register-agents.ts. Card text stays neutral until the public repository opens.',
    agents: Object.values(state),
  };
  writeFileSync(STATE_FILE, `${JSON.stringify(out, null, 2)}\n`);
}

const gh = (args: string[], input?: string): string =>
  execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();

/** Creates or updates a secret gist holding exactly `text`; returns the revision-pinned raw URL. */
function hostOnGist(file: string, text: string, description: string, gistId?: string) {
  let id = gistId;
  if (!id) {
    const created = gh(
      ['api', '-X', 'POST', 'gists', '--input', '-'],
      JSON.stringify({
        description,
        public: false,
        files: { [file]: { content: text } },
      }),
    );
    id = (JSON.parse(created) as { id: string }).id;
  } else {
    gh(
      ['api', '-X', 'PATCH', `gists/${id}`, '--input', '-'],
      JSON.stringify({
        description,
        files: { [file]: { content: text } },
      }),
    );
  }
  const gist = JSON.parse(gh(['api', `gists/${id}`])) as {
    public: boolean;
    files: Record<string, { raw_url: string }>;
  };
  if (gist.public) throw new Error(`gist ${id} is public; expected a secret gist`);
  const url = gist.files[file]?.raw_url;
  if (!url) throw new Error(`gist ${id} has no file ${file}`);
  return { gistId: id, url };
}

async function fetchSha256(url: string): Promise<string> {
  return publicLimiter.schedule(async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
    return sha256Hex(new Uint8Array(await res.arrayBuffer()));
  });
}

/** Live check that CIS-8004 error codes map to names as nameCis8004Error assumes. */
async function checkErrorMapping(tokenId: string, stranger: AccountKey): Promise<string> {
  const dry = await writer.dryRun(stranger.address, 'setAgentURI', {
    token_id: tokenId,
    agent_uri: { None: [] },
    metadata_hash: { None: [] },
  });
  if (dry.ok) throw new Error('a stranger could update the agent URI');
  const byCode = dry.code !== undefined ? nameCis8004Error(dry.code) : undefined;
  if (byCode !== 'Unauthorized') {
    throw new Error(`error mapping mismatch: code ${dry.code} -> ${byCode} (${dry.error})`);
  }
  return `setAgentURI by a non-owner is rejected with code ${dry.code} (Unauthorized)`;
}

async function processAgent(spec: AgentSpec, state: Record<string, AgentState>) {
  const owner = loadAccountKey(keyExportPath(spec.owner));
  const wallet = loadAccountKey(keyExportPath(spec.wallet));
  const s: AgentState = (state[spec.role] ??= {
    role: spec.role,
    ownerAccount: owner.address.address,
  });

  // 1. register
  if (!s.tokenId) {
    const { tokenId, tx } = await writer.register(owner);
    s.tokenId = tokenId;
    s.tokenNumber = RegistryReader.tokenIdToNumber(tokenId).toString();
    s.registerTx = tx;
    saveState(state);
    console.log(`[${spec.role}] registered as #${s.tokenNumber}: ${tx.explorerUrl}`);
  }
  const tokenId = s.tokenId;
  s.badge = badgeOf(reader.contract, tokenId);

  // 2. setAgentWallet (only when the wallet is a separate account)
  let onChain = await reader.agentOf(tokenId);
  if (!onChain) throw new Error(`[${spec.role}] agent ${tokenId} not found on chain`);
  if (onChain.status !== 'active') throw new Error(`[${spec.role}] agent is ${onChain.status}`);
  if (onChain.agentWallet !== wallet.address.address) {
    const deadline = new Date(Math.floor(Date.now() / 1000) * 1000 + 10 * 60_000);
    const message = await writer.setAgentWalletMessage(
      tokenId,
      owner.address.address,
      wallet.address.address,
      deadline,
    );
    // The agent wallet signs in its own process; here the script plays the agent.
    const signature = await signAgentWalletProof(message, wallet.signer);
    s.setWalletTx = await writer.setAgentWallet(
      owner,
      tokenId,
      wallet.address.address,
      deadline,
      signature,
    );
    saveState(state);
    console.log(`[${spec.role}] agent wallet set to ${spec.wallet}: ${s.setWalletTx.explorerUrl}`);
    onChain = await reader.agentOf(tokenId);
  }
  s.agentWallet = onChain?.agentWallet;

  // 3. card with the badge extension
  const ours = badgeExtension({
    chainId: config.chainId,
    badge: s.badge,
    owner: owner.address.address,
    agentWallet: wallet.address.address,
    cis8004: config.registry.contract,
    cis8: config.registry.cis8,
    serviceUrl: config.registry.serviceUrl,
    badgeDocsUrl: config.registry.badgeDocsUrl,
  });
  const official = await badges.getBadgeJson(s.badge);
  const officialExt = official.extension as Record<string, unknown> | undefined;
  if (!officialExt) throw new Error(`[${spec.role}] get-badge-JSON returned no extension`);
  if (canonicalize(officialExt) !== canonicalize(ours)) {
    console.log(
      `[${spec.role}] note: the service's badge block differs from ours; using the service's.`,
    );
    console.log(`  ours:    ${canonicalize(ours)}`);
    console.log(`  service: ${canonicalize(officialExt)}`);
  } else {
    console.log(`[${spec.role}] our badge block equals the registry service's get-badge-JSON`);
  }
  const card = buildAgentCard({
    ...spec.card,
    version: '0.1.0',
    x402Support: true,
    tokenNumber: RegistryReader.tokenIdToNumber(tokenId),
    chainId: config.chainId,
    cis8004: config.registry.contract,
    extension: officialExt,
  });
  const { text, sha256 } = serializeCard(card);
  mkdirSync(CARD_DIR, { recursive: true });
  writeFileSync(path.join(CARD_DIR, spec.file), text);

  // 4. host (secret gist), and hash what is actually served
  if (!s.card || s.card.sha256 !== sha256) {
    const hosted = hostOnGist(
      spec.file,
      text,
      `${spec.card.name}: agent card (testnet demo)`,
      s.card?.gistId,
    );
    s.card = { ...hosted, sha256, file: spec.file };
    saveState(state);
    console.log(`[${spec.role}] card hosted: ${hosted.url}`);
  }
  const served = await fetchSha256(s.card.url);
  if (served !== sha256) throw new Error(`[${spec.role}] served card hash ${served} != ${sha256}`);

  // 5. pin URL + hash on chain
  if (onChain?.agentUri !== s.card.url || onChain.metadataHash !== sha256) {
    s.setUriTx = await writer.setAgentUri(owner, tokenId, s.card.url, sha256);
    saveState(state);
    console.log(`[${spec.role}] card pinned on chain: ${s.setUriTx.explorerUrl}`);
  }

  // 6. badge check
  s.badgeCheck = await badges.check(s.badge, tokenId, { fresh: true });
  s.ownCardCheck = { match: served === sha256, servedSha256: served };
  saveState(state);
  console.log(
    `[${spec.role}] #${s.tokenNumber} badge ${s.badge}: badge_valid=${s.badgeCheck.badgeValid}  ${s.badgeCheck.source}`,
  );
  return s;
}

async function main(): Promise<void> {
  const state = loadState();
  const roleArg = process.argv.indexOf('--role');
  const only = roleArg > 0 ? process.argv[roleArg + 1] : undefined;
  const specs = only ? SPECS.filter((s) => s.role === only) : SPECS;
  if (only && specs.length === 0) throw new Error(`no agent spec for role ${only}`);
  for (const spec of specs) {
    try {
      await processAgent(spec, state);
    } catch (err) {
      if (err instanceof RegistryWriteError) console.error(`[${spec.role}] ${err.message}`);
      throw err;
    }
  }
  const first = state['agent-a']?.tokenId;
  if (first && !only) {
    const stranger = loadAccountKey(keyExportPath('desk-ops'));
    console.log(`error-code check: ${await checkErrorMapping(first, stranger)}`);
  }
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
