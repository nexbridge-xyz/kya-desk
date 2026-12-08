/**
 * Writes the judge page's snapshot: the live Desk's GET answers, made public, into
 * apps/desk-web/snapshot/data. Run it on the machine that runs the Desk:
 *
 *   pnpm --filter @kya-desk/desk-web snapshot:export
 *
 * - GET only, to the Desk on 127.0.0.1 (KYA_DESK_URL), one request at a time, 300 ms apart.
 * - Public only: no absolute paths, no local user name, no other teams' census rows. If anything
 *   private is left after cleaning, nothing is written.
 * - All or nothing: the new copy is written beside the old one and swapped in at the end. If the
 *   evidence log grows while the export runs, it stops; run it again.
 *
 * KYA_SNAPSHOT_FEATURED (default "30,34") names the decisions the apply page links to.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenNumber } from '../src/format.js';
import { leaks, publicCensus, publicStatus, sanitize, snapshotFile } from '../src/snapshot.js';
import type { Removed, SnapshotFile, SnapshotMeta } from '../src/snapshot.js';

const DESK = (process.env.KYA_DESK_URL ?? 'http://127.0.0.1:8410').replace(/\/$/, '');
const GAP_MS = 300;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../snapshot');
const FEATURED = (process.env.KYA_SNAPSHOT_FEATURED ?? '30,34')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n >= 0);

const host = new URL(DESK).hostname;
if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
  throw new Error(`KYA_DESK_URL must be the local Desk, got ${DESK}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let last = 0;

/** One GET to the Desk, spaced out; the answer as stored: status code and JSON body. */
async function get(deskPath: string): Promise<SnapshotFile> {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const res = await fetch(`${DESK}${deskPath}`, {
    method: 'GET',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  const body: unknown = await res.json().catch(() => null);
  return { httpStatus: res.status, body };
}

type Entry = { seq: number; kind: string; agentId?: string; payload: Record<string, unknown> };

async function main() {
  const user = userInfo().username;
  const removed: Removed = { paths: 0, userName: 0 };
  const files = new Map<string, SnapshotFile>();
  const read: string[] = [];
  const take = async (deskPath: string) => {
    const file = snapshotFile(deskPath);
    if (!file) throw new Error(`no snapshot file for ${deskPath}`);
    const answer = await get(deskPath);
    read.push(deskPath);
    files.set(file, answer);
    return answer;
  };

  const status = await take('/kya/status');
  if (status.httpStatus !== 200) throw new Error(`GET /kya/status: HTTP ${status.httpStatus}`);
  const takenAt = new Date().toISOString();
  const evidence = await take('/kya/evidence');
  const entries = (evidence.body as { entries?: Entry[] } | null)?.entries ?? [];
  if (evidence.httpStatus !== 200 || !entries.length) throw new Error('GET /kya/evidence failed');
  const head = entries.at(-1)!.seq;

  const agents = await take('/kya/agents');
  for (const p of ['/health', '/kya/drill', '/kya/census', '/kya/self-serve']) await take(p);

  // Every agent the Desk lists or the log names: its page and its evidence.
  const listed = (
    (agents.body as { agents?: Array<{ agentId: string }> } | null)?.agents ?? []
  ).map((a) => a.agentId);
  const named = entries.map((e) => e.agentId).filter((a): a is string => !!a);
  const ours = [...new Set([...listed, ...named])].filter((a) => /^[0-9a-f]{16}$/.test(a)).sort();
  for (const id of ours) {
    await take(`/kya/agents/${id}`);
    await take(`/kya/evidence?agentId=${id}`);
  }

  // Last: the anchor view, which also shows whether the log grew meanwhile.
  const anchor = await take('/kya/anchor');
  const nowHead = (anchor.body as { head?: { seq?: number } } | null)?.head?.seq;
  if (nowHead !== head) {
    throw new Error(
      `the evidence log moved from #${head} to #${nowHead} during the export; run it again`,
    );
  }

  // Make it public.
  const census = files.get('census.json');
  if (census) census.body = publicCensus(census.body, ours);
  status.body = publicStatus(status.body);
  const problems: string[] = [];
  for (const [file, answer] of files) {
    answer.body = sanitize(answer.body, user, removed);
    for (const l of leaks(answer.body, user)) problems.push(`${file} ${l}`);
  }

  const st = status.body as { commit?: string; rail?: string; network?: string };
  const featured: SnapshotMeta['featured'] = FEATURED.map((seq) => {
    const e = entries.find((x) => x.seq === seq);
    const id = e?.payload.applicationId;
    const record = e?.payload.record as { outcome?: string } | undefined;
    if (!e || e.kind !== 'decision' || typeof id !== 'string' || !e.agentId) {
      throw new Error(`KYA_SNAPSHOT_FEATURED: #${seq} is not a decision with an application id`);
    }
    return {
      seq,
      applicationId: id,
      agentNumber: Number(tokenNumber(e.agentId)),
      outcome: record?.outcome ?? 'decided',
    };
  });
  const meta: SnapshotMeta = {
    takenAt,
    desk: { commit: st.commit ?? 'unknown', rail: st.rail ?? 'unknown', network: st.network ?? '' },
    featured,
    paths: read,
  };
  for (const l of leaks(meta, user)) problems.push(`meta.json ${l}`);
  if (problems.length) {
    throw new Error(`not written: private data left after cleaning:\n  ${problems.join('\n  ')}`);
  }

  // All or nothing: write beside the old copy, then swap.
  const tmp = path.join(OUT, `.data-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  for (const [file, answer] of files) {
    const to = path.join(tmp, file);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, `${JSON.stringify(answer, null, 2)}\n`);
  }
  writeFileSync(path.join(tmp, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  const data = path.join(OUT, 'data');
  rmSync(data, { recursive: true, force: true });
  renameSync(tmp, data);

  console.log(
    `snapshot written: ${files.size + 1} files in apps/desk-web/snapshot/data, ` +
      `log head #${head}, Desk ${String(st.commit).slice(0, 7)} (${st.rail}), taken ${takenAt}. ` +
      `Removed ${removed.paths} absolute paths and ${removed.userName} user-name matches. ` +
      `${read.length} GETs, no other requests.`,
  );
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
