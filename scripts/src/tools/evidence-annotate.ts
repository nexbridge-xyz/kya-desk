/**
 * Appends an annotation to an evidence log: a later note on earlier entries. Earlier lines are
 * never changed; the annotation is one more hash-chained entry.
 *
 *   pnpm evidence:annotate <log> --agent <id> --about <seq,seq> --refs <commit,commit> --text "<note>"
 */
import path from 'node:path';
import { EvidenceLog, REPO_ROOT } from '@kya-desk/kya-core';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const file = process.argv[2];
const text = arg('text');
if (!file || !text) {
  console.error(
    'usage: evidence:annotate <log> --text "<note>" [--agent id] [--about 1,6] [--refs c1,c2]',
  );
  process.exit(2);
}
const list = (v: string | undefined) => (v ? v.split(',').map((x) => x.trim()) : []);
const log = new EvidenceLog(path.resolve(process.env.INIT_CWD ?? REPO_ROOT, file));
const before = log.verify();
if (!before.ok) throw new Error(`the log is broken before annotating: ${JSON.stringify(before)}`);
const agentId = arg('agent');
const entry = log.append(
  'annotation',
  { about: list(arg('about')).map(Number), text, refs: list(arg('refs')) },
  { ...(agentId ? { agentId } : {}), at: new Date() },
);
console.log(`appended annotation seq ${entry.seq}, hash ${entry.hash}`);
console.log(JSON.stringify(log.verify()));
