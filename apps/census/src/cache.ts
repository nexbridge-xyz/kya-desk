/**
 * A JSON file cache for the census, so a rerun asks the public endpoints only for what may have
 * changed. It lives in evidence/local/ (git-ignored: it holds other people's agent data).
 *
 * What may be kept for how long:
 * - a revoked agent: for good (revocation cannot be undone);
 * - an address that is an account: for good (accounts are never removed);
 * - everything else (active agents, missing accounts, badge results): `ttlMs`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface Entry {
  at: number;
  forever?: boolean;
  value: unknown;
}

export class FileCache {
  private entries: Record<string, Entry> = {};
  private dirty = 0;
  private oldestHit: number | undefined;

  constructor(
    private readonly file: string,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {
    if (existsSync(file)) {
      this.entries =
        (JSON.parse(readFileSync(file, 'utf8')) as { entries?: Record<string, Entry> }).entries ??
        {};
    }
  }

  get<T>(key: string): { value: T } | undefined {
    const e = this.entries[key];
    if (!e) return undefined;
    if (!e.forever && this.now() - e.at > this.ttlMs) return undefined;
    if (!e.forever) this.oldestHit = Math.min(this.oldestHit ?? e.at, e.at);
    return { value: e.value as T };
  }

  set(key: string, value: unknown, forever = false): void {
    this.entries[key] = { at: this.now(), value, ...(forever ? { forever } : {}) };
    if (++this.dirty >= 50) this.save();
  }

  /**
   * The oldest time any expiring entry that was used had been read. Entries kept for good
   * (revocations, existing accounts) cannot change, so they do not count.
   */
  oldestHitAt(): number | undefined {
    return this.oldestHit;
  }

  /** Writes atomically, so an interrupted run leaves the last good cache. */
  save(): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ entries: this.entries }, (_k, v: unknown) =>
        typeof v === 'bigint' ? v.toString() : v,
      ),
    );
    renameSync(tmp, this.file);
    this.dirty = 0;
  }
}

/** Wraps a lookup in the cache. `keep` decides per value: kept for good, for the TTL, or not at all. */
export function cached<A, T>(
  cache: FileCache,
  prefix: string,
  key: (a: A) => string,
  lookup: (a: A) => Promise<T>,
  keep: (value: T) => 'forever' | 'ttl' | 'no',
): (a: A) => Promise<T> {
  return async (a: A) => {
    const k = `${prefix}:${key(a)}`;
    const hit = cache.get<T>(k);
    if (hit) return hit.value;
    const value = await lookup(a);
    const how = keep(value);
    if (how !== 'no') cache.set(k, value, how === 'forever');
    return value;
  };
}
