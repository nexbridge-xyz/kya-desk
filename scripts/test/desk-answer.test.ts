import { describe, expect, it } from 'vitest';
import { deskAnswer } from '../src/lib/desk-answer.js';

describe('deskAnswer', () => {
  it('returns a decision and a refusal (4xx) with their JSON bodies', () => {
    expect(deskAnswer('POST', '/kya/complete', 200, '{"ok":true}')).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(
      deskAnswer('POST', '/kya/complete', 409, '{"ok":false,"error":"challenge already used"}'),
    ).toEqual({ status: 409, body: { ok: false, error: 'challenge already used' } });
  });

  it("throws on a 5xx, with the Desk's message, instead of passing it on as a refusal", () => {
    expect(() =>
      deskAnswer(
        'POST',
        '/kya/complete',
        500,
        '{"statusCode":500,"error":"Internal Server Error","message":"read ECONNRESET"}',
      ),
    ).toThrow(
      'the Desk failed: POST /kya/complete answered HTTP 500 (Internal Server Error: read ECONNRESET)',
    );
    expect(() => deskAnswer('POST', '/kya/apply', 502, 'Bad Gateway')).toThrow(
      'answered HTTP 502 (Bad Gateway)',
    );
    expect(() => deskAnswer('GET', '/evidence', 503, '')).toThrow('HTTP 503 (no body)');
  });

  it('throws when a 2xx or 4xx answer is not JSON', () => {
    expect(() => deskAnswer('GET', '/kya/health', 200, '<html>')).toThrow('no JSON');
  });
});
