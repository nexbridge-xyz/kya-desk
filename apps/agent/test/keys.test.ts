/** Which agent this process is, and so which one key it may load. */
import { describe, expect, it } from 'vitest';
import { agentIdentity } from '../src/keys.js';

describe('agent identity', () => {
  it('is #1679 with agent-a by default, or #1697 with agent-c', () => {
    expect(agentIdentity({})).toMatchObject({ role: 'agent-a', number: 1679 });
    expect(agentIdentity({ KYA_AGENT: 'selfServe' })).toMatchObject({
      role: 'agent-c',
      number: 1697,
      agentId: 'a106000000000000',
    });
  });

  it('never names agent-b or any other role', () => {
    for (const name of ['agent-b', 'drill', 'issuer', 'desk-ops'])
      expect(() => agentIdentity({ KYA_AGENT: name })).toThrow(/buyer or selfServe/);
  });
});
