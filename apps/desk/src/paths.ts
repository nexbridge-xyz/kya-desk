import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Repository root (apps/desk/src -> repo). */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** Loads REPO_ROOT/.env if present. It holds paths and public settings only, never keys. */
export function loadDotEnv(): void {
  const file = path.join(REPO_ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

const expandHome = (p: string): string =>
  p === '~' || p.startsWith('~/') ? path.join(homedir(), p.slice(1)) : p;

/** A directory for secrets or private records. Refuses anything inside the repository. */
function privateDir(value: string, what: string): string {
  const dir = path.resolve(expandHome(value));
  const rel = path.relative(REPO_ROOT, dir);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`Refusing to keep ${what} inside the repository: ${dir}`);
  }
  return dir;
}

export const keysDir = (env: NodeJS.ProcessEnv = process.env): string =>
  privateDir(env.KYA_KEYS_DIR ?? '~/.kya-desk/keys', 'keys');

export const deskDataDir = (env: NodeJS.ProcessEnv = process.env): string =>
  privateDir(env.KYA_DESK_DATA_DIR ?? '~/.kya-desk/desk-data', 'private Desk records');

/**
 * The public evidence log (decision records, loads, freezes): part of the repository's evidence.
 * One log per rail, so FakeRail runs never mix with the live token's record.
 */
export const evidenceLogPath = (railKind: string, env: NodeJS.ProcessEnv = process.env): string =>
  path.resolve(REPO_ROOT, env.KYA_EVIDENCE_LOG ?? `evidence/desk-log.${railKind}.jsonl`);
