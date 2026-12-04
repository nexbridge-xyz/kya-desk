/**
 * When the Desk anchors its evidence log's head: after each drill, and once a day.
 *
 * - After a drill: the latest drill record has ended (complete or failed) after the last head
 *   anchor.
 * - Daily: no head anchor in the last 24 hours, and the log has grown since the last one.
 *
 * A pure rule, so it is tested without a chain; the Desk checks it every minute.
 */
import type { DrillRecord } from '@kya-desk/kya-core';

export const DAY_MS = 24 * 60 * 60 * 1000;

export interface AnchorState {
  now: Date;
  /** The log's last entry. */
  head: { seq: number } | undefined;
  /** The last `anchor` entry of format KYAH/1: its own seq and time. */
  lastAnchor: { seq: number; at: string } | undefined;
  drill: Pick<DrillRecord, 'startedAt' | 'updatedAt' | 'status'> | null;
}

/** Why the head should be anchored now, or undefined. */
export function anchorDue(s: AnchorState): string | undefined {
  if (!s.head) return undefined;
  const grown = !s.lastAnchor || s.head.seq > s.lastAnchor.seq;
  if (!grown) return undefined;
  const lastAt = s.lastAnchor ? Date.parse(s.lastAnchor.at) : -Infinity;
  if (s.drill && s.drill.status !== 'running' && Date.parse(s.drill.updatedAt) > lastAt) {
    return `after the drill that started ${s.drill.startedAt} (${s.drill.status})`;
  }
  if (s.now.getTime() - lastAt >= DAY_MS) return 'daily';
  return undefined;
}

/** The last failed head anchor, as GET /kya/anchor shows it. */
export interface AnchorFailure {
  at: string;
  reason: string;
  error: string;
  /** Failures in a row since the last anchor that went through. */
  failures: number;
  /** No new attempt before this time. */
  retryAfter: string;
}

/** Wait after the n-th failure in a row: 1, 2, 4 … minutes, at most 30. */
export const anchorBackoffMs = (failures: number): number =>
  Math.min(30, 2 ** Math.max(0, failures - 1)) * 60_000;

/**
 * Runs the anchor rule once a minute (the Desk calls tick). One attempt at a time. A failure,
 * whether the node is unreachable or the chain rejects the RegisterData, never stops the Desk:
 * it is printed, kept for GET /kya/anchor, and tried again after a backoff, so a rejection does
 * not cost a fee every minute. The next anchor that goes through clears it.
 */
export class AnchorScheduler {
  private busy = false;
  private failure: AnchorFailure | undefined;

  constructor(
    private readonly o: {
      state: () => Omit<AnchorState, 'now'>;
      anchor: (
        reason: string,
      ) => Promise<{ payload: { head: { seq: number }; tx: { hash: string } } }>;
      now?: () => Date;
      log?: (line: string) => void;
      warn?: (line: string) => void;
    },
  ) {}

  lastFailure(): AnchorFailure | null {
    return this.failure ?? null;
  }

  /** Resolves once this tick's attempt, if any, has finished. */
  async tick(): Promise<void> {
    if (this.busy) return;
    const now = (this.o.now ?? (() => new Date()))();
    if (this.failure && now.getTime() < Date.parse(this.failure.retryAfter)) return;
    const reason = anchorDue({ ...this.o.state(), now });
    if (!reason) return;
    this.busy = true;
    try {
      const a = await this.o.anchor(reason);
      this.failure = undefined;
      (this.o.log ?? console.log)(
        `[anchor] head seq ${a.payload.head.seq} anchored (${reason}): ${a.payload.tx.hash}`,
      );
    } catch (e) {
      const failures = (this.failure?.failures ?? 0) + 1;
      this.failure = {
        at: now.toISOString(),
        reason,
        error: e instanceof Error ? e.message : String(e),
        failures,
        retryAfter: new Date(now.getTime() + anchorBackoffMs(failures)).toISOString(),
      };
      (this.o.warn ?? console.warn)(
        `[anchor] failed (${failures} in a row), next try after ${this.failure.retryAfter}: ${this.failure.error}`,
      );
    } finally {
      this.busy = false;
    }
  }
}
