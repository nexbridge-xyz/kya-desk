import path from 'node:path';
import { REPO_ROOT, privateDir } from '@kya-desk/kya-core';

export { REPO_ROOT, keysDir, loadDotEnv } from '@kya-desk/kya-core';

export const deskDataDir = (env: NodeJS.ProcessEnv = process.env): string =>
  privateDir(env.KYA_DESK_DATA_DIR ?? '~/.kya-desk/desk-data', 'private Desk records');

/**
 * The public evidence log (decision records, loads, freezes): part of the repository's evidence.
 * One log per rail, so FakeRail runs never mix with the live token's record.
 */
export const evidenceLogPath = (railKind: string, env: NodeJS.ProcessEnv = process.env): string =>
  path.resolve(REPO_ROOT, env.KYA_EVIDENCE_LOG ?? `evidence/desk-log.${railKind}.jsonl`);
