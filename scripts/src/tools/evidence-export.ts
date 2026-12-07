/**
 * Writes one agent's evidence pack: its entries from the Desk's evidence log, the head anchors
 * that cover them, the transactions they cite, a copy of the log, and how to verify it.
 * Read-only: no key, no network; never reads evidence/local/.
 *
 *   pnpm evidence:export --agent <number> --out <dir> [--log evidence/desk-log.jsonl]
 *     [--attach evidence/<file>.json ...]   # evidence files the log does not hold, copied as they are
 *
 * <dir> must not exist yet, or be empty: a pack is never written over another.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RegistryReader } from '@kya-desk/kya-core';
import { REPO_ROOT } from '../lib/env.js';
import { buildEvidencePack, packFiles } from '../lib/evidence-pack.js';
import { exportArgs } from '../lib/evidence-pack-args.js';

function main(): void {
  const args = exportArgs(process.argv.slice(2));
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const logFile = path.resolve(REPO_ROOT, args.log);
  const local = path.join(REPO_ROOT, 'evidence', 'local') + path.sep;
  if (logFile.startsWith(local)) throw new Error('evidence/local/ is not exported');
  const out = path.resolve(cwd, args.out);
  if (existsSync(out) && readdirSync(out).length > 0) {
    throw new Error(
      `${path.relative(cwd, out)} is not empty; a pack is never written over another`,
    );
  }
  const logText = readFileSync(logFile, 'utf8');
  const attached = args.attach.map((a) => {
    const file = path.resolve(REPO_ROOT, a);
    if (file.startsWith(local)) throw new Error('evidence/local/ is not exported');
    return { source: path.relative(REPO_ROOT, file), text: readFileSync(file, 'utf8') };
  });
  const pack = buildEvidencePack({
    logText,
    logFile: path.relative(REPO_ROOT, logFile),
    agentNumber: args.agent,
    agentId: RegistryReader.tokenIdFromNumber(args.agent),
    attachments: attached,
  });
  const files = packFiles(pack, logText, attached);
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(out, name), text);
  }
  const rel = path.relative(cwd, out) || '.';
  console.log(
    `#${args.agent}: ${pack.entries.length} entries, ${pack.anchors.length} head anchor(s), ` +
      `${pack.unanchored.length} not anchored yet, ${attached.length} attached; ` +
      `log head #${pack.log.head.seq}`,
  );
  console.log(`wrote ${rel}/${Object.keys(files).join(', ')}`);
}

try {
  main();
} catch (e: unknown) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
