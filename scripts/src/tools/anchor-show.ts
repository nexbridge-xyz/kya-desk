/**
 * Decodes RegisterData anchors from their transactions and prints what is stored on chain.
 *
 *   pnpm anchor:show <transaction hash> [...]
 *
 * See lib/anchors.ts: a type tag, a version and a 32-byte hash, nothing about who was checked.
 */
import { scriptContext } from '../lib/context.js';
import { readAnchor } from '../lib/anchors.js';

async function main(): Promise<void> {
  const hashes = process.argv.slice(2);
  if (hashes.length === 0) throw new Error('usage: pnpm anchor:show <transaction hash> [...]');
  const { client, links } = scriptContext();
  for (const hex of hashes) {
    const anchor = await readAnchor(client, links, hex);
    console.log(typeof anchor === 'string' ? `${hex}: ${anchor}` : JSON.stringify(anchor, null, 2));
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
