/**
 * Checks the hash chain of the Desk's evidence logs. Read-only; needs no key and no network.
 *
 *   pnpm evidence:verify                 # every evidence/desk-log*.jsonl
 *   pnpm evidence:verify <file.jsonl>…   # the given logs
 *
 * Each line's hash covers its sequence number, time, kind, agent, payload and the previous line's
 * hash (JCS, SHA-256). A changed, removed or reordered line breaks the chain at that line.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { EvidenceLog } from '@kya-desk/kya-core';
import { REPO_ROOT, evidenceDir } from '../lib/env.js';

const files = process.argv.slice(2).length
  ? process.argv.slice(2).map((f) => path.resolve(process.env.INIT_CWD ?? process.cwd(), f))
  : readdirSync(evidenceDir())
      .filter((f) => /^desk-log(\..+)?\.jsonl$/.test(f))
      .map((f) => evidenceDir(f));

if (files.length === 0) {
  console.log('No evidence logs found.');
} else {
  let broken = 0;
  for (const file of files) {
    const result = new EvidenceLog(file).verify();
    const name = path.relative(REPO_ROOT, file);
    if (result.ok) {
      console.log(`OK     ${name}: ${result.count} entries, head ${result.head}`);
    } else {
      broken++;
      console.log(`BROKEN ${name}: line ${result.line} (seq ${result.seq}): ${result.reason}`);
    }
  }
  if (broken) process.exitCode = 1;
}
