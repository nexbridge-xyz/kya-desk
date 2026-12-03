import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Repository root (apps/facilitator/src -> repo). */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** Loads REPO_ROOT/.env if present. It holds paths and public settings only, never keys. */
export function loadDotEnv(): void {
  const file = path.join(REPO_ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

const expandHome = (p: string): string =>
  p === '~' || p.startsWith('~/') ? path.join(homedir(), p.slice(1)) : p;

/** The key directory. Refuses anything inside the repository. */
export function keysDir(env: NodeJS.ProcessEnv = process.env): string {
  const dir = path.resolve(expandHome(env.KYA_KEYS_DIR ?? '~/.kya-desk/keys'));
  const rel = path.relative(REPO_ROOT, dir);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`Refusing to keep keys inside the repository: ${dir}`);
  }
  return dir;
}
