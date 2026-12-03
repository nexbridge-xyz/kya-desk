/**
 * Repository paths shared by the Desk, the seller, the agent, the facilitator and the scripts.
 * Keys and private records always live outside the repository.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Repository root (packages/kya-core/src -> repo). */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** Loads REPO_ROOT/.env if present. It holds paths and public settings only, never keys. */
export function loadDotEnv(): void {
  const file = path.join(REPO_ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export const expandHome = (p: string): string =>
  p === '~' || p.startsWith('~/') ? path.join(homedir(), p.slice(1)) : p;

/** A directory for secrets or private records. Refuses anything inside the repository. */
export function privateDir(value: string, what: string): string {
  const dir = path.resolve(expandHome(value));
  const rel = path.relative(REPO_ROOT, dir);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`Refusing to keep ${what} inside the repository: ${dir}`);
  }
  return dir;
}

/** The key directory: `KYA_KEYS_DIR`, default `~/.kya-desk/keys`. */
export const keysDir = (env: NodeJS.ProcessEnv = process.env): string =>
  privateDir(env.KYA_KEYS_DIR ?? '~/.kya-desk/keys', 'keys');
