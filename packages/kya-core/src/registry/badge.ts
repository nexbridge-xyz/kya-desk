/**
 * The "Verified by Concordium" badge check through Concordium's hosted Agent Registry service
 * (GET /v1/check-badge/{badge}). Calls are rate-limited and cached briefly, to stay gentle with a
 * public endpoint. The service's own result is kept verbatim in `details`.
 *
 * The Desk does not rely on the service alone: it also reads the registry contract itself
 * (status, wallet) and re-hashes the card (see verifyCardHash).
 */
import type { BadgeCheck } from '../types.js';
import { sha256Hex } from '../util/hash.js';
import { TtlCache, createRateLimiter } from '../util/limiter.js';
import type { RateLimiter } from '../util/limiter.js';

export interface BadgeServiceOptions {
  serviceUrl: string;
  network: string;
  limiter?: RateLimiter;
  cacheMs?: number;
  fetchImpl?: typeof fetch;
}

export interface BadgeServiceBody {
  token_id?: number;
  badge_valid?: boolean;
  checks?: Record<string, unknown>;
  issues?: Array<{ severity?: string; field?: string; message?: string }>;
  on_chain?: Record<string, unknown>;
  [key: string]: unknown;
}

export class BadgeService {
  private readonly limiter: RateLimiter;
  private readonly cache: TtlCache<BadgeCheck>;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: BadgeServiceOptions) {
    this.limiter = opts.limiter ?? createRateLimiter(2);
    this.cache = new TtlCache(opts.cacheMs ?? 10_000);
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  checkUrl(badge: string): string {
    return `${this.opts.serviceUrl}/v1/check-badge/${encodeURIComponent(badge)}?network=${this.opts.network}`;
  }

  private async getJson(url: string): Promise<{ status: number; body: unknown }> {
    return this.limiter.schedule(async () => {
      const res = await this.fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // keep the text
      }
      return { status: res.status, body };
    });
  }

  /** Checks one badge. `agentId` is the CIS-8004 token id (hex) the badge belongs to. */
  async check(badge: string, agentId: string, opts: { fresh?: boolean } = {}): Promise<BadgeCheck> {
    if (!opts.fresh) {
      const hit = this.cache.get(badge);
      if (hit) return hit;
    }
    const url = this.checkUrl(badge);
    const { status, body } = await this.getJson(url);
    const parsed = typeof body === 'object' && body !== null ? (body as BadgeServiceBody) : {};
    const result: BadgeCheck = {
      agentId,
      badgeValid: status === 200 && parsed.badge_valid === true,
      checkedAt: new Date().toISOString(),
      details: typeof body === 'object' && body !== null ? parsed : { httpStatus: status, body },
      source: url,
    };
    this.cache.set(badge, result);
    return result;
  }

  /** The badge block the service would put in a card (GET /v1/get-badge-JSON/{badge}). */
  async getBadgeJson(badge: string): Promise<Record<string, unknown>> {
    const url = `${this.opts.serviceUrl}/v1/get-badge-JSON/${encodeURIComponent(badge)}?network=${this.opts.network}`;
    const { status, body } = await this.getJson(url);
    if (status !== 200 || typeof body !== 'object' || body === null) {
      throw new Error(`get-badge-JSON ${badge}: HTTP ${status} ${JSON.stringify(body)}`);
    }
    return body as Record<string, unknown>;
  }
}

/** Fetches a card URL and compares the SHA-256 of the served bytes with the pinned hash. */
export async function verifyCardHash(
  agentUri: string,
  pinnedHash: string | undefined,
  limiter: RateLimiter,
  fetchImpl: typeof fetch = fetch,
): Promise<{ match: boolean; servedSha256?: string; detail: string }> {
  if (!pinnedHash) return { match: false, detail: 'no metadata hash pinned on chain' };
  try {
    const bytes = await limiter.schedule(async () => {
      const res = await fetchImpl(agentUri, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    });
    const served = sha256Hex(bytes);
    return served === pinnedHash
      ? { match: true, servedSha256: served, detail: 'served card bytes hash to the pinned value' }
      : {
          match: false,
          servedSha256: served,
          detail: 'served card does not match the pinned hash',
        };
  } catch (err) {
    return {
      match: false,
      detail: `card not fetched: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
