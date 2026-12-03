/**
 * Agent cards: one JSON document that is both an ERC-8004 registration file and an A2A Agent
 * Card, with the "Verified by Concordium" badge as an A2A extension
 * (docs.concordium.com, technical-reference/agent-registry/agent-card.html and
 * concordium-badge.html). The card is hosted at the agent's agent_uri, and the SHA-256 of the
 * served bytes is pinned on chain with setAgentURI.
 */
import { tokenAddressToBase58 } from '@concordium/web-sdk';
import type { ContractAddress } from '@concordium/web-sdk';
import { sha256Hex } from '../util/hash.js';

export const BADGE_EXTENSION_URI = 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1';
export const ERC8004_REGISTRATION_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

type Contract = Pick<ContractAddress.Type, 'index' | 'subindex'>;

/** CAIP-10 contract address, e.g. "ccd:4221...:12802.0". */
export const caipContract = (chainId: string, c: Contract): string =>
  `${chainId}:${c.index}.${c.subindex}`;

/** CAIP-10 account, e.g. "ccd:4221...:3p56h...". */
export const caipAccount = (chainId: string, account: string): string => `${chainId}:${account}`;

/** The badge string: the Base58Check CIS-2 token address of the agent's CIS-8004 token. */
export function badgeOf(contract: ContractAddress.Type, tokenId: string): string {
  return tokenAddressToBase58({ contract, id: tokenId });
}

export interface BadgeExtensionInput {
  chainId: string;
  badge: string;
  owner: string;
  /** The agent's payment wallet; the registry service's block carries it since late 2026. */
  agentWallet?: string;
  cis8004: Contract;
  cis8: Contract;
  serviceUrl: string;
  badgeDocsUrl: string;
}

/**
 * The capabilities.extensions entry. Follows the badge specification, plus `agentWallet` and the
 * `verify` wording that Concordium's registry service emits (GET /v1/get-badge-JSON, checked
 * 2026-12-03). The registration script compares this with the service's block and hosts the
 * service's block if they differ.
 */
export function badgeExtension(input: BadgeExtensionInput): Record<string, unknown> {
  return {
    uri: BADGE_EXTENSION_URI,
    description: 'Verified by Concordium badge — on-chain agent identity in a CIS-8004 registry',
    required: false,
    params: {
      tokenAddress: `${input.chainId}/cis-2:${input.badge}`,
      owner: { account: caipAccount(input.chainId, input.owner) },
      ...(input.agentWallet ? { agentWallet: caipAccount(input.chainId, input.agentWallet) } : {}),
      contracts: {
        cis8004: caipContract(input.chainId, input.cis8004),
        cis8: caipContract(input.chainId, input.cis8),
      },
      verify:
        'Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status=Active + card SHA-256 == metadata_hash.',
      verification: {
        service: 'Concordium Agent Registry',
        verifyUrl: `${input.serviceUrl}/v1/badge-check/${input.badge}`,
        mcp: `${input.serviceUrl}/mcp`,
        docs: input.badgeDocsUrl,
      },
    },
  };
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
}

export interface AgentCardInput {
  name: string;
  description: string;
  version: string;
  skills: AgentSkill[];
  x402Support: boolean;
  /** The CIS-8004 token id as a number (ERC-8004 registrations entry). */
  tokenNumber: bigint;
  chainId: string;
  cis8004: Contract;
  /** The badge extension, from badgeExtension() or the registry service's get-badge-JSON. */
  extension: Record<string, unknown>;
}

export function buildAgentCard(input: AgentCardInput): Record<string, unknown> {
  if (input.name.length > 128) throw new Error('agent card name is limited to 128 characters');
  if (input.description.length > 2048) throw new Error('agent card description is limited to 2048');
  return {
    type: ERC8004_REGISTRATION_TYPE,
    name: input.name,
    description: input.description,
    version: input.version,
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extensions: [input.extension],
    },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['application/json'],
    skills: input.skills,
    x402Support: input.x402Support,
    active: true,
    registrations: [
      {
        agentId: Number(input.tokenNumber),
        agentRegistry: caipContract(input.chainId, input.cis8004),
      },
    ],
  };
}

/** The exact bytes to host; their SHA-256 is what setAgentURI pins. */
export function serializeCard(card: Record<string, unknown>): { text: string; sha256: string } {
  const text = `${JSON.stringify(card, null, 2)}\n`;
  return { text, sha256: sha256Hex(text) };
}
