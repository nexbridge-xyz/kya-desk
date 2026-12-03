import { ContractAddress } from '@concordium/web-sdk';
import { describe, expect, it } from 'vitest';
import {
  BADGE_EXTENSION_URI,
  badgeExtension,
  badgeOf,
  buildAgentCard,
  nameCis8004Error,
  serializeCard,
  sha256Hex,
} from '../src/index.js';

const chainId = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
const registry = ContractAddress.create(12802n, 0n);

describe('agent cards and badges', () => {
  it('encodes the badge as the Base58Check CIS-2 token address', () => {
    // #1679 = 0x068f, little-endian token id bytes 8f06000000000000
    expect(badgeOf(registry, '8f06000000000000')).toBe('JyP9WawYY6odg3HPwkBkW');
  });

  it('builds the badge extension with CAIP identifiers', () => {
    const ext = badgeExtension({
      chainId,
      badge: 'JyP9WawYY6odg3HPwkBkW',
      owner: '46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR',
      agentWallet: '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63',
      cis8004: { index: 12802n, subindex: 0n },
      cis8: { index: 12801n, subindex: 0n },
      serviceUrl: 'https://agent-registry-mcp.concordium.com',
      badgeDocsUrl: 'https://docs.example/badge',
    });
    expect(ext.uri).toBe(BADGE_EXTENSION_URI);
    const params = ext.params as Record<string, unknown>;
    expect(params.tokenAddress).toBe(`${chainId}/cis-2:JyP9WawYY6odg3HPwkBkW`);
    expect(params.contracts).toEqual({
      cis8004: `${chainId}:12802.0`,
      cis8: `${chainId}:12801.0`,
    });
    expect((params.verification as Record<string, string>).verifyUrl).toBe(
      'https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9WawYY6odg3HPwkBkW',
    );
  });

  it('hashes exactly the bytes it serializes', () => {
    const card = buildAgentCard({
      name: 'Demo',
      description: 'Testnet demo',
      version: '0.1.0',
      skills: [],
      x402Support: true,
      tokenNumber: 1679n,
      chainId,
      cis8004: { index: 12802n, subindex: 0n },
      extension: { uri: BADGE_EXTENSION_URI },
    });
    const { text, sha256 } = serializeCard(card);
    expect(sha256).toBe(sha256Hex(text));
    expect(text.endsWith('\n')).toBe(true);
    expect((card.registrations as Array<{ agentId: number }>)[0]?.agentId).toBe(1679);
  });

  it('names CIS-8004 error codes from the standard', () => {
    expect(nameCis8004Error(-7201)).toBe('Unauthorized');
    expect(nameCis8004Error(-7212)).toBe('InvalidAgentWalletProof');
    expect(nameCis8004Error(-1)).toBeUndefined();
  });
});
