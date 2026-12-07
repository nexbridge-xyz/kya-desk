import { describe, expect, it } from 'vitest';
import type { RegistryAgent } from '@kya-desk/kya-core';
import {
  ccdProblems,
  drillFeeNeeds,
  feeLine,
  keyProblems,
  parseDrillArgs,
  registryProblems,
} from '../src/lib/drill-target.js';

const entry = (over: Partial<RegistryAgent> = {}): RegistryAgent => ({
  agentId: 'a106000000000000',
  ownerAccount: 'OWNER',
  agentWallet: 'WALLET',
  registeredAt: '2026-12-03T13:32:08.000Z',
  status: 'active',
  ...over,
});

describe('parseDrillArgs', () => {
  it('needs --agent: no agent is hard-coded any more', () => {
    expect(() => parseDrillArgs([])).toThrow('--agent <number>');
    expect(() => parseDrillArgs(['--agent'])).toThrow('needs a value');
    expect(() => parseDrillArgs(['--agent', 'abc'])).toThrow('agent number');
  });

  it('knows the key roles of our agents, and the default payer #1679', () => {
    const a = parseDrillArgs(['--agent', '1697']);
    expect(a.target).toEqual({
      number: 1697,
      agentId: 'a106000000000000',
      walletKey: 'agent-c',
      ownerKey: 'owner-b',
    });
    expect(a.payer).toEqual({ number: 1679, agentId: '8f06000000000000', walletKey: 'agent-a' });
    expect(a.confirm).toBe(false);
    expect(parseDrillArgs(['--agent', '1751', '--confirm']).confirm).toBe(true);
  });

  it('takes key roles for a new agent, and refuses an unknown agent without them', () => {
    expect(() => parseDrillArgs(['--agent', '1800'])).toThrow('--wallet-key and --owner-key');
    const a = parseDrillArgs([
      '--agent',
      '1800',
      '--wallet-key',
      'agent-e',
      '--owner-key',
      'owner-b',
    ]);
    expect(a.target).toMatchObject({ number: 1800, walletKey: 'agent-e', ownerKey: 'owner-b' });
    expect(a.target.agentId).toBe('0807000000000000');
  });

  it('refuses the seller as the drill agent, reserved roles, and odd role names', () => {
    expect(() => parseDrillArgs(['--agent', '1680'])).toThrow('the seller');
    expect(() => parseDrillArgs(['--agent', '1697', '--owner-key', 'issuer'])).toThrow(
      'cannot act in the drill',
    );
    expect(() => parseDrillArgs(['--agent', '1697', '--wallet-key', 'desk-ops'])).toThrow(
      'cannot act in the drill',
    );
    expect(() => parseDrillArgs(['--agent', '1697', '--wallet-key', '../x'])).toThrow(
      'not a key role name',
    );
    expect(() =>
      parseDrillArgs(['--agent', '1800', '--wallet-key', 'owner-b', '--owner-key', 'owner-b']),
    ).toThrow('must differ');
  });

  it('needs a payer that is another known agent with another wallet', () => {
    expect(() => parseDrillArgs(['--agent', '1679'])).toThrow('another agent');
    expect(parseDrillArgs(['--agent', '1679', '--payer', '1697']).payer.walletKey).toBe('agent-c');
    expect(() => parseDrillArgs(['--agent', '1697', '--payer', '1680'])).toThrow(
      'not a known agent',
    );
    expect(() =>
      parseDrillArgs(['--agent', '1800', '--wallet-key', 'agent-a', '--owner-key', 'owner-a']),
    ).toThrow('another wallet');
  });
});

describe('registryProblems', () => {
  it('needs an active registry entry with a wallet', () => {
    expect(registryProblems({ number: 1697 }, entry())).toEqual([]);
    expect(registryProblems({ number: 1697 }, undefined)).toEqual(['#1697 is not in the registry']);
    expect(registryProblems({ number: 1751 }, entry({ status: 'revoked' }))).toEqual([
      '#1751 is revoked in the registry',
    ]);
    expect(registryProblems({ number: 1697 }, entry({ agentWallet: undefined }))).toEqual([
      '#1697 has no registered wallet',
    ]);
  });
});

describe('keyProblems', () => {
  const target = {
    number: 1697,
    agentId: 'a106000000000000',
    walletKey: 'agent-c',
    ownerKey: 'owner-b',
  };

  it('accepts keys that are the registered wallet and owner, and names each mismatch', () => {
    expect(keyProblems(target, entry(), { wallet: 'WALLET', owner: 'OWNER' })).toEqual([]);
    expect(keyProblems(target, entry(), { wallet: 'OTHER', owner: 'OTHER' })).toEqual([
      "--wallet-key agent-c is not #1697's registered wallet",
      "--owner-key owner-b is not #1697's registry owner",
    ]);
  });
});

describe('drill fees', () => {
  // On 2026-12-07, 11,000 NRG cost 117.510394 CCD.
  const rate = (nrg: bigint) => (nrg * 117_510_394n) / 11_000n;
  const need = drillFeeNeeds(rate);

  it('asks the attacker for its first payment and a rejected retry, at the given rate', () => {
    expect(need).toEqual({ wallet: rate(14_000n), owner: rate(4_000n), payer: 117_510_394n });
  });

  it('stops a drill whose signers cannot pay their fees, as the 2026-12-07 wallet could not', () => {
    expect(ccdProblems(need, need)).toEqual([]);
    // agent-e had 50 CCD before the 2026-12-07 drill: its first payment went through, its retry
    // was not sent.
    const held = { wallet: 50_000_000n, owner: 19_870_000_000n, payer: 117_510_393n };
    expect(ccdProblems(held, need)).toEqual([
      `the drill wallet has 50 CCD available; at the current rate its drill fees need ${Number(rate(14_000n)) / 1e6} CCD (14000 NRG: its first payment and the retry the contract rejects)`,
      'the payer has 117.510393 CCD available; at the current rate its drill fees need 117.510394 CCD (11000 NRG: its transfer the contract rejects)',
    ]);
    expect(feeLine(held, need)).toMatch(
      /^fees at the current rate: the drill wallet needs 149\.5\d+ CCD, has 50; the owner needs 42\.7\d+ CCD, has 19870; the payer needs 117\.510394 CCD, has 117\.510393$/,
    );
  });
});
