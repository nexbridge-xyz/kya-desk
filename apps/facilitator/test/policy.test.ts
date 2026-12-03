import { describe, expect, it } from 'vitest';
import { FakeRail } from '@kya-desk/kya-core';
import { PayerSettleLimiter } from '../src/limiter.js';
import { assertPolicyOptions, checkSponsorPolicy } from '../src/policy.js';
import type { SponsorPolicyOptions } from '../src/policy.js';
import {
  AGENT_A,
  AGENT_B,
  DESK_OPS,
  ISSUER,
  NETWORK,
  SELLER,
  payload,
  requirements,
} from './fixtures.js';

const ccdPolicy: SponsorPolicyOptions = {
  network: NETWORK,
  asset: 'CCD',
  payTo: [SELLER],
  sponsor: DESK_OPS,
};

async function kyajpy(): Promise<{ rail: FakeRail; policy: SponsorPolicyOptions }> {
  const rail = new FakeRail({ governanceAccount: ISSUER });
  await rail.allow(AGENT_A);
  await rail.allow(SELLER);
  return { rail, policy: { ...ccdPolicy, asset: 'KYAJPY', rail } };
}

const kyaReq = requirements({ asset: 'KYAJPY', amount: '500' });

describe('sponsor policy, CCD', () => {
  it('passes a payment to the seller and says the list check does not apply', async () => {
    const result = await checkSponsorPolicy(ccdPolicy, payload(AGENT_A), requirements());
    expect(result).toEqual({
      ok: true,
      payer: AGENT_A,
      listCheck: 'not-applicable: CCD has no allow or deny list',
    });
  });

  it('refuses another network, another asset and an unknown recipient', async () => {
    const otherNet = requirements({ network: 'ccd:9dd9ca4d19e9393877d2c44b70f89acb' });
    expect(await checkSponsorPolicy(ccdPolicy, payload(AGENT_A, otherNet), otherNet)).toMatchObject(
      { ok: false, reason: 'network_not_sponsored' },
    );
    expect(await checkSponsorPolicy(ccdPolicy, payload(AGENT_A, kyaReq), kyaReq)).toMatchObject({
      ok: false,
      reason: 'asset_not_sponsored',
    });
    const toB = requirements({ payTo: AGENT_B });
    expect(await checkSponsorPolicy(ccdPolicy, payload(AGENT_A, toB), toB)).toMatchObject({
      ok: false,
      reason: 'recipient_not_sponsored',
    });
  });

  it('refuses a missing or malformed sender, and the sponsor as sender', async () => {
    expect(await checkSponsorPolicy(ccdPolicy, payload(''), requirements())).toMatchObject({
      ok: false,
      reason: 'missing_sender',
    });
    expect(
      await checkSponsorPolicy(ccdPolicy, payload('not-an-address'), requirements()),
    ).toMatchObject({ ok: false, reason: 'missing_sender' });
    expect(await checkSponsorPolicy(ccdPolicy, payload(DESK_OPS), requirements())).toMatchObject({
      ok: false,
      reason: 'sponsor_in_transfer',
    });
  });

  it('refuses the sponsor as recipient, which the official scheme does not check', async () => {
    const toSponsor = requirements({ payTo: DESK_OPS });
    const policy = { ...ccdPolicy, payTo: [SELLER, DESK_OPS] };
    expect(await checkSponsorPolicy(policy, payload(AGENT_A, toSponsor), toSponsor)).toMatchObject({
      ok: false,
      reason: 'sponsor_in_transfer',
    });
  });
});

describe('sponsor policy, KYAJPY on FakeRail', () => {
  it('needs a rail for a PLT', () => {
    expect(() => assertPolicyOptions({ ...ccdPolicy, asset: 'KYAJPY' })).toThrow(/needs a rail/);
  });

  it('passes when payer and recipient are both allow-listed', async () => {
    const { policy } = await kyajpy();
    expect(await checkSponsorPolicy(policy, payload(AGENT_A, kyaReq), kyaReq)).toEqual({
      ok: true,
      payer: AGENT_A,
      listCheck: 'passed',
    });
  });

  it('refuses a payer that is not on the allow list', async () => {
    const { policy } = await kyajpy();
    expect(await checkSponsorPolicy(policy, payload(AGENT_B, kyaReq), kyaReq)).toMatchObject({
      ok: false,
      reason: 'sender_not_in_allow_list',
    });
  });

  it('refuses a recipient that is not on the allow list', async () => {
    const rail = new FakeRail({ governanceAccount: ISSUER });
    await rail.allow(AGENT_A);
    const policy = { ...ccdPolicy, asset: 'KYAJPY', rail };
    expect(await checkSponsorPolicy(policy, payload(AGENT_A, kyaReq), kyaReq)).toMatchObject({
      ok: false,
      reason: 'recipient_not_in_allow_list',
    });
  });

  it('refuses a denied payer or recipient even when allow-listed', async () => {
    const { rail, policy } = await kyajpy();
    await rail.deny(AGENT_A);
    expect(await checkSponsorPolicy(policy, payload(AGENT_A, kyaReq), kyaReq)).toMatchObject({
      ok: false,
      reason: 'sender_in_deny_list',
    });
    await rail.undeny(AGENT_A);
    await rail.deny(SELLER);
    expect(await checkSponsorPolicy(policy, payload(AGENT_A, kyaReq), kyaReq)).toMatchObject({
      ok: false,
      reason: 'recipient_in_deny_list',
    });
  });

  it('agrees with the chain rule FakeRail mirrors: a refused payer could not transfer anyway', async () => {
    const { rail, policy } = await kyajpy();
    await rail.mint(100_000n);
    await rail.allow(ISSUER);
    await rail.transfer({ to: AGENT_B, amount: 1_000n }); // rejected: AGENT_B not listed
    const direct = await rail.transferFrom(AGENT_B, { to: SELLER, amount: 500n });
    expect(direct.outcome).toBe('rejected');
    expect(await checkSponsorPolicy(policy, payload(AGENT_B, kyaReq), kyaReq)).toMatchObject({
      ok: false,
    });
  });
});

describe('per-payer settle limit', () => {
  it('allows max settles per window, then tells when to retry', () => {
    let now = 1_000_000;
    const limiter = new PayerSettleLimiter({ max: 2, windowMs: 60_000, now: () => now });
    expect(limiter.take(AGENT_A)).toEqual({ ok: true });
    now += 10_000;
    expect(limiter.take(AGENT_A)).toEqual({ ok: true });
    expect(limiter.take(AGENT_A)).toEqual({ ok: false, retryAfterMs: 50_000 });
    expect(limiter.take(AGENT_B)).toEqual({ ok: true });
    now += 50_001;
    expect(limiter.take(AGENT_A)).toEqual({ ok: true });
  });

  it('rejects nonsense settings', () => {
    expect(() => new PayerSettleLimiter({ max: 0, windowMs: 1 })).toThrow();
  });
});
