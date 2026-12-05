/**
 * Snapshot mode: the judge page reads a committed copy of the live Desk's GET answers instead of
 * /api. Shared by the export script (scripts/export-snapshot.ts, which writes the copy) and the app
 * (api.ts, which reads it), so both name the files the same way.
 *
 * The copy lives in apps/desk-web/snapshot/data/. Each file is `{ httpStatus, body }`: the Desk's
 * status code and JSON answer, so "not served" (404) reads the same as it did live.
 */

/** Set by vite.config.ts: true only in the snapshot build (KYA_SNAPSHOT=1). */
export const SNAPSHOT: boolean = typeof __KYA_SNAPSHOT__ !== 'undefined' && __KYA_SNAPSHOT__;

/** One stored answer. */
export interface SnapshotFile {
  httpStatus: number;
  body: unknown;
}

/** data/meta.json: when the copy was taken and which decisions the apply page points to. */
export interface SnapshotMeta {
  takenAt: string;
  desk: { commit: string; rail: string; network: string };
  /** Recorded decisions to link from the apply page, by evidence seq. */
  featured: Array<{ seq: number; applicationId: string; agentNumber: number; outcome: string }>;
  /** Every Desk path that was read, in order. */
  paths: string[];
}

const ID = /^[0-9a-f]{16}$/;

/**
 * The file that holds a Desk GET path's answer, relative to the data folder, or undefined for a
 * path the snapshot does not hold.
 */
export function snapshotFile(deskPath: string): string | undefined {
  const [path, query = ''] = deskPath.split('?');
  const fixed: Record<string, string> = {
    '/health': 'health.json',
    '/kya/status': 'status.json',
    '/kya/agents': 'agents.json',
    '/kya/drill': 'drill.json',
    '/kya/census': 'census.json',
    '/kya/anchor': 'anchor.json',
    '/kya/self-serve': 'self-serve.json',
  };
  if (path === '/kya/evidence') {
    const agentId = new URLSearchParams(query).get('agentId');
    if (agentId === null) return query === '' ? 'evidence.json' : undefined;
    return ID.test(agentId) ? `evidence/${agentId}.json` : undefined;
  }
  if (query !== '') return undefined;
  const agent = /^\/kya\/agents\/([0-9a-f]{16})$/.exec(path ?? '');
  if (agent) return `agents/${agent[1]}.json`;
  return fixed[path ?? ''];
}

/** What the sanitizer replaced, so the export can say so. */
export interface Removed {
  paths: number;
  userName: number;
}

const ABSOLUTE_PATH =
  /(?:\/(?:Users|home|private|var|tmp|opt|Volumes|root)\/[^\s"'`,;)\]}]*|~\/[^\s"'`,;)\]}]*|[A-Za-z]:\\[^\s"'`,;)\]}]*)/g;

/**
 * Removes what must not be public from one Desk answer: absolute file paths and the machine's user
 * name. `userName` is the local account name (os.userInfo().username); it is matched as a whole
 * word, case-insensitively.
 */
export function sanitize(value: unknown, userName: string, removed: Removed): unknown {
  const name =
    userName.length >= 2
      ? new RegExp(`\\b${userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi')
      : undefined;
  const clean = (v: unknown): unknown => {
    if (typeof v === 'string') {
      let s = v.replace(ABSOLUTE_PATH, () => {
        removed.paths++;
        return '<path removed>';
      });
      if (name)
        s = s.replace(name, () => {
          removed.userName++;
          return '<user>';
        });
      return s;
    }
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)]));
    }
    return v;
  };
  return clean(value);
}

/** True when any string in the value still holds an absolute path or the user name. */
export function leaks(value: unknown, userName: string): string[] {
  const found: string[] = [];
  const name = userName.length >= 2 ? userName.toLowerCase() : undefined;
  const walk = (v: unknown, at: string) => {
    if (typeof v === 'string') {
      ABSOLUTE_PATH.lastIndex = 0;
      if (ABSOLUTE_PATH.test(v)) found.push(`${at}: absolute path`);
      if (name && new RegExp(`\\b${name}\\b`, 'i').test(v)) found.push(`${at}: user name`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`);
  };
  walk(value, '$');
  ABSOLUTE_PATH.lastIndex = 0;
  return found;
}

/** The census keys the committed census file has; anything else is dropped from the snapshot. */
const CENSUS_KEYS = [
  'kind',
  'network',
  'registry',
  'badgeService',
  'startedAt',
  'finishedAt',
  'oldestDataReadAt',
  'newestTokenNumber',
  'question',
  'checks',
  'order',
  'notChecked',
  'method',
  'requestsThisRun',
  'summary',
  'ourAgents',
  'otherAgents',
] as const;

/**
 * GET /kya/census, made public: totals, method and our own agents only. Per-agent rows of other
 * teams never go in; if the Desk ever serves them as a list, only their count stays.
 */
export function publicCensus(body: unknown, ourAgentIds: readonly string[]): unknown {
  if (!body || typeof body !== 'object') return body;
  const b = body as Record<string, unknown>;
  const census = b.census;
  if (!census || typeof census !== 'object') return body;
  const c = census as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of CENSUS_KEYS) if (k in c) out[k] = c[k];
  if (Array.isArray(out.otherAgents)) {
    out.otherAgents = `Per-agent rows for the other ${out.otherAgents.length} agents are not published: they belong to other teams.`;
  } else if (out.otherAgents !== undefined && typeof out.otherAgents !== 'string') {
    delete out.otherAgents;
  }
  if (Array.isArray(out.ourAgents)) {
    out.ourAgents = out.ourAgents.filter(
      (a: unknown) =>
        !!a &&
        typeof a === 'object' &&
        ourAgentIds.includes(String((a as Record<string, unknown>).agentId)),
    );
  }
  return { ...b, census: out };
}

/** The Desk reports its log path relative to where it runs; publish only the part under evidence/. */
export function publicStatus(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  const b = body as Record<string, unknown>;
  if (typeof b.evidenceLog !== 'string') return body;
  const i = b.evidenceLog.lastIndexOf('evidence/');
  return { ...b, evidenceLog: i >= 0 ? b.evidenceLog.slice(i) : 'evidence/desk-log.jsonl' };
}
