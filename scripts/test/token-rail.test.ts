import { describe, expect, it } from 'vitest';
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { explorerLinks } from '@kya-desk/kya-core';
import { isChainToken, readRail, tokenLabel } from '../src/lib/token-rail.js';

const client = {} as ConcordiumGRPCClient;
const links = explorerLinks();

describe('the token a rail.switch names, as a rail the scripts read', () => {
  it('reads a PLT by id and the CIS-2 fallback by contract', () => {
    const plt = { rail: 'plt', network: 'testnet', tokenId: 'KYAJPY' } as const;
    const cis2 = {
      rail: 'cis2',
      network: 'testnet',
      contract: { index: '12900', subindex: '0' },
      tokenId: '',
    } as const;
    expect(readRail(plt, client, links).kind).toBe('plt');
    expect(readRail(cis2, client, links).kind).toBe('cis2');
    expect(tokenLabel(plt)).toBe('PLT KYAJPY');
    expect(tokenLabel(cis2)).toBe('CIS-2 <12900,0>');
  });

  it('has nothing on chain for FakeRail or a switch entry without a token', () => {
    expect(isChainToken({ rail: 'fake' })).toBe(false);
    expect(isChainToken(undefined)).toBe(false);
    expect(
      isChainToken({
        rail: 'cis2',
        network: 'testnet',
        contract: { index: '1', subindex: '0' },
        tokenId: '',
      }),
    ).toBe(true);
  });
});
