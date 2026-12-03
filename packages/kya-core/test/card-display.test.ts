import { describe, expect, it } from 'vitest';
import { createRateLimiter, readAgentCard, sha256Hex } from '../src/index.js';

const served =
  (text: string, status = 200): typeof fetch =>
  () =>
    Promise.resolve(new Response(text, { status }));

describe('agent card for display', () => {
  const limiter = createRateLimiter(100);
  const text = JSON.stringify({ name: ' FX quote buyer ', description: 'x' });
  const hash = sha256Hex(new TextEncoder().encode(text));

  it('returns the name and whether the bytes match the pinned hash', async () => {
    expect(await readAgentCard('u', hash, limiter, served(text))).toMatchObject({
      name: 'FX quote buyer',
      hashMatches: true,
    });
    expect(await readAgentCard('u', 'other', limiter, served(text))).toMatchObject({
      name: 'FX quote buyer',
      hashMatches: false,
      detail: 'served card does not match the pinned hash',
    });
  });

  it('has no name for a card without one, or one it could not fetch', async () => {
    expect(await readAgentCard('u', hash, limiter, served('{}'))).not.toHaveProperty('name');
    expect(await readAgentCard('u', hash, limiter, served('', 404))).toMatchObject({
      hashMatches: false,
      detail: 'card not fetched: HTTP 404',
    });
  });
});
