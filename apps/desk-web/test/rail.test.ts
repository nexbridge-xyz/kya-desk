/** The rail line: amber for the test double only; an on-chain rail names its token and links it. */
import { describe, expect, it } from 'vitest';
import { railTokenOf, railView } from '../src/rail.js';

describe('rail view', () => {
  it('warns only for the test double', () => {
    const v = railView('fake');
    expect(v.tone).toBe('warn');
    expect(v.label).toContain('test double, not on chain');
    expect(v.href).toBeUndefined();
  });

  it('names KYAJPY on Concordium testnet and links its CCDExplorer token page', () => {
    const v = railView('plt');
    expect(v).toMatchObject({
      tone: 'neutral',
      name: 'KYAJPY on Concordium testnet',
      label: 'KYAJPY on Concordium testnet',
    });
    expect(v.href).toBe('https://ccdexplorer.io/testnet/tokens/KYAJPY');
  });

  it('names the fallback contract token and links its contract when known', () => {
    expect(railView('cis2')).toMatchObject({
      tone: 'neutral',
      name: 'the contract token on Concordium testnet',
    });
    expect(railView('cis2').href).toBeUndefined();
    const v = railView('cis2', { contract: { index: '13001', subindex: '0' } });
    expect(v.name).toBe('the contract token <13001,0> on Concordium testnet');
    expect(v.label).toBe('Contract token <13001,0> on Concordium testnet');
    expect(v.href).toBe('https://ccdexplorer.io/testnet/instance/13001/0');
  });

  it('links only a testnet token', () => {
    expect(railView('plt', { network: 'testnet', tokenId: 'KYAJPY' }).href).toBeDefined();
    expect(railView('plt', { network: 'mainnet', tokenId: 'KYAJPY' }).href).toBeUndefined();
  });

  it('reads a token only when it has the expected shape', () => {
    expect(railTokenOf({ tokenId: 'KYAJPY' })).toEqual({ tokenId: 'KYAJPY' });
    expect(railTokenOf({ contract: { index: 1, subindex: 0 } })).toEqual({
      contract: { index: 1, subindex: 0 },
    });
    expect(railTokenOf({ contract: { index: {} } })).toBeUndefined();
    expect(railTokenOf('KYAJPY')).toBeUndefined();
    // kya-core RailToken, as a rail.switch entry carries it.
    const cis2 = {
      rail: 'cis2',
      network: 'testnet',
      contract: { index: '13001', subindex: '0' },
      tokenId: '',
    };
    expect(railTokenOf(cis2)).toEqual({
      network: 'testnet',
      contract: { index: '13001', subindex: '0' },
    });
    expect(railTokenOf({ rail: 'fake' })).toBeUndefined();
  });
});
