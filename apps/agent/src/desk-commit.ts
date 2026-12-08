/**
 * May we write to the running Desk? Before any write (an application, a completion), GET
 * /kya/status must show `dirty: false` and a commit that main or fallback-cis2 contains (the Desk
 * runs fallback-cis2 on the CIS-2 fallback route) and that contains the already_listed fix
 * (b00b35f). Both are checked with `git merge-base --is-ancestor`, so a Desk restart on a newer
 * commit of either branch needs no change here.
 */
import { execFileSync } from 'node:child_process';
import { REPO_ROOT } from '@kya-desk/kya-core';

/** The first commit with the final already_listed design. */
export const ALREADY_LISTED_FIX = 'b00b35f';

export interface DeskStatusLike {
  commit?: unknown;
  dirty?: unknown;
}

/** True when `ancestor` is an ancestor of (or equal to) `descendant`; false for unknown commits. */
export type IsAncestor = (ancestor: string, descendant: string) => boolean;

export const gitIsAncestor =
  (cwd: string = REPO_ROOT): IsAncestor =>
  (ancestor, descendant) => {
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
        cwd,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  };

/** The branches a Desk may run from: main, or fallback-cis2 on the fallback route. */
export const DESK_BRANCHES = ['main', 'fallback-cis2'] as const;

export function deskWritable(
  status: DeskStatusLike,
  isAncestor: IsAncestor,
  branches: readonly string[] = DESK_BRANCHES,
): { ok: true; commit: string } | { ok: false; reason: string } {
  const commit = status.commit;
  if (typeof commit !== 'string' || !/^[0-9a-f]{7,40}$/.test(commit)) {
    return { ok: false, reason: '/kya/status names no commit' };
  }
  if (status.dirty !== false) {
    return { ok: false, reason: `the Desk at ${commit.slice(0, 7)} runs with local changes` };
  }
  if (!branches.some((b) => isAncestor(commit, b))) {
    return {
      ok: false,
      reason: `neither ${branches.join(' nor ')} contains the Desk's commit ${commit.slice(0, 7)}`,
    };
  }
  if (!isAncestor(ALREADY_LISTED_FIX, commit)) {
    return {
      ok: false,
      reason: `the Desk's commit ${commit.slice(0, 7)} predates the already_listed fix ${ALREADY_LISTED_FIX}`,
    };
  }
  return { ok: true, commit };
}

/** Reads /kya/status and throws unless the Desk may be written to. */
export async function assertDeskWritable(
  deskUrl: string,
  isAncestor = gitIsAncestor(),
): Promise<string> {
  const res = await fetch(`${deskUrl}/kya/status`, { signal: AbortSignal.timeout(5_000) });
  const verdict = deskWritable((await res.json()) as DeskStatusLike, isAncestor);
  if (!verdict.ok) throw new Error(`not writing to the Desk: ${verdict.reason}`);
  return verdict.commit;
}
