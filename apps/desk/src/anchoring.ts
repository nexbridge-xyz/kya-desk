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
