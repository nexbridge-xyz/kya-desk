import { describe, expect, it } from 'vitest';
import { RegistryReader } from '@kya-desk/kya-core';
import {
  DRILL_AGENTS,
  ONBOARD_AGENTS,
  onboardPlan,
  onboardingFileName,
} from '../src/demo/onboard-agents.js';

describe('demo:onboard agents', () => {
  it("knows agent-e as owner-b's drill agent #1766, beside agent-b #1751", () => {
    expect(ONBOARD_AGENTS).toEqual(['buyer', 'seller', 'drill', 'agent-e']);
    for (const spec of Object.values(DRILL_AGENTS)) {
      expect(spec.agentId).toBe(RegistryReader.tokenIdFromNumber(spec.number));
      expect(spec.ownerKey).toBe('owner-b');
    }
    expect(DRILL_AGENTS['agent-e']).toMatchObject({ number: 1766, walletKey: 'agent-e' });
  });

  it('never overwrites an earlier onboarding file', () => {
    const at = new Date('2026-12-07T05:00:01.234Z');
    expect(onboardingFileName('cis2', ['agent-e'], at, false)).toBe('onboarding.cis2.json');
    expect(onboardingFileName('cis2', ['agent-e'], at, true)).toBe(
      'onboarding.cis2.agent-e.2026-12-07T05-00-01-234Z.json',
    );
    expect(onboardingFileName('cis2', ['seller', 'buyer'], at, true)).toBe(
      'onboarding.cis2.buyer+seller.2026-12-07T05-00-01-234Z.json',
    );
    expect(() => onboardingFileName('../x', [], at, true)).toThrow('odd rail');
  });

  it('onboards only the listed agents, without refusal demos, when --agents is given', () => {
    expect(onboardPlan([])).toEqual({ agents: ['buyer', 'seller'], refusals: true });
    expect(onboardPlan(['--agents', 'agent-e'])).toEqual({ agents: ['agent-e'], refusals: false });
    expect(onboardPlan(['--desk', 'http://127.0.0.1:8410', '--agents', 'buyer,seller'])).toEqual({
      agents: ['buyer', 'seller'],
      refusals: false,
    });
    expect(() => onboardPlan(['--agents', 'agent-e', '--no-refusals'])).toThrow('is gone');
    expect(() => onboardPlan(['--agents'])).toThrow('needs a list');
    expect(() => onboardPlan(['--agents', 'agent-x'])).toThrow('unknown agent agent-x');
  });
});
