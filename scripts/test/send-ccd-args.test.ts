import { describe, expect, it } from 'vitest';
import { IDENTITIES } from '../src/accounts/roles.js';
import { parseSendCcdArgs } from '../src/accounts/send-ccd-args.js';

const parse = (s: string) => parseSendCcdArgs(s.split(' '), IDENTITIES);

describe('parseSendCcdArgs', () => {
  it('sends from an owner to an agent wallet of the same identity', () => {
    expect(parse('--from owner-b --to agent-e --ccd 30')).toEqual({
      from: 'owner-b',
      to: 'agent-e',
      ccd: 30,
      confirm: false,
    });
    expect(parse('--from owner-a --to agent-a --ccd 0.5 --confirm').confirm).toBe(true);
  });

  it("refuses another identity's agent, a non-owner sender and the company accounts", () => {
    expect(() => parse('--from owner-a --to agent-e --ccd 30')).toThrow(
      "agent wallet of owner-a's",
    );
    expect(() => parse('--from agent-b --to agent-e --ccd 30')).toThrow('owner account');
    expect(() => parse('--from seller --to agent-e --ccd 30')).toThrow('owner account');
    expect(() => parse('--from desk-ops --to agent-a --ccd 30')).toThrow('owner account');
    expect(() => parse('--from owner-b --to owner-b --ccd 30')).toThrow('agent wallet');
  });

  it('caps the amount at 100 CCD and needs every value', () => {
    expect(() => parse('--from owner-b --to agent-e --ccd 101')).toThrow('at most 100');
    expect(() => parse('--from owner-b --to agent-e --ccd 0')).toThrow('above 0');
    expect(() => parse('--from owner-b --to agent-e --ccd 1e3')).toThrow('takes an amount');
    expect(() => parse('--from owner-b --to agent-e')).toThrow('--ccd needs a value');
  });
});
