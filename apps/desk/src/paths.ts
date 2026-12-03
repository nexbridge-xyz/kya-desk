import path from 'node:path';
import { REPO_ROOT, privateDir } from '@kya-desk/kya-core';

export { REPO_ROOT, keysDir, loadDotEnv } from '@kya-desk/kya-core';

export const deskDataDir = (env: NodeJS.ProcessEnv = process.env): string =>
  privateDir(env.KYA_DESK_DATA_DIR ?? '~/.kya-desk/desk-data', 'private Desk records');

/**
 * The public evidence log (decision records, loads, freezes): part of the repository's evidence.
 * One log and one hash chain for every rail: a rail.switch entry marks where the token steps
 * move from one rail to another.
 */
export function evidenceLogPath(env: NodeJS.ProcessEnv = process.env): string {
  const file = path.resolve(REPO_ROOT, env.KYA_EVIDENCE_LOG ?? 'evidence/desk-log.jsonl');
  const rel = path.relative(path.join(REPO_ROOT, 'evidence', 'local'), file);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error(`The Desk's public evidence log cannot live under evidence/local/: ${file}`);
  }
  return file;
}
