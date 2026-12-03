import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Absolute path of the repository root (scripts/src/lib -> repo). */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** Loads REPO_ROOT/.env if present. .env holds paths and public settings only. */
export function loadDotEnv(): void {
  const file = path.join(REPO_ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? path.join(homedir(), p.slice(1)) : p;
}

/** Directory with key exports and identity files. Outside the repository, mode 700. */
export function keysDir(): string {
  const dir = path.resolve(expandHome(process.env.KYA_KEYS_DIR ?? '~/.kya-desk/keys'));
  const rel = path.relative(REPO_ROOT, dir);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`Refusing to use a keys directory inside the repository: ${dir}`);
  }
  return dir;
}

export function evidenceDir(...parts: string[]): string {
  return path.join(REPO_ROOT, 'evidence', ...parts);
}

/** Small courtesy delay between calls to public endpoints (at most 2 requests a second). */
export const politePause = (ms = 600): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * The Desk's private records (full Verify and Access audit records). Outside the repository;
 * only hashes of these records go on chain and into the public evidence.
 */
export function deskDataDir(...parts: string[]): string {
  const dir = path.resolve(expandHome(process.env.KYA_DESK_DATA_DIR ?? '~/.kya-desk/desk-data'));
  const rel = path.relative(REPO_ROOT, dir);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`Refusing to keep private Desk records inside the repository: ${dir}`);
  }
  return path.join(dir, ...parts);
}
