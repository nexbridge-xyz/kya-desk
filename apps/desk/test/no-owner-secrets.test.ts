import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESK_ROLES, loadDeskKey } from '../src/keys.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sources(full) : full.endsWith('.ts') ? [full] : [];
  });
}

/**
 * Owner proofs are made on the owner's side. The Desk process (apps/desk) and the library it runs
 * (packages/kya-core) must never read a seed phrase, an identity file or an owner's or agent's key.
 */
describe('the Desk never loads owner secrets', () => {
  it('loads only the issuer and desk-ops keys', () => {
    expect([...DESK_ROLES]).toEqual(['issuer', 'desk-ops']);
    for (const role of ['owner-a', 'owner-b', 'agent-a', 'agent-b', 'agent-c', 'seller']) {
      expect(() => loadDeskKey(role as never)).toThrow(/never/);
    }
  });

  const forbidden: Array<[RegExp, string]> = [
    [/ConcordiumHdWallet/, 'HD wallet (seed-derived keys)'],
    [/mnemonic|seedHex|seedAsHex|fromSeedPhrase/i, 'seed phrase'],
    [/\.identity\.json|identity-file|readIssuedIdentity/, 'identity file'],
    [/owner-wallet/, 'the stand-in owner wallet'],
    [
      /createAccountCommitmentInput|createIdentityCommitmentInput|createFromAnchor/,
      'proof creation',
    ],
    [/['"`](owner-a|owner-b|agent-a|agent-b|seller)\.export/, 'owner or agent key file'],
  ];

  for (const dir of ['apps/desk/src', 'packages/kya-core/src']) {
    it(`${dir} has no code that reads owner secrets or makes proofs`, () => {
      for (const file of sources(path.join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8');
        for (const [pattern, what] of forbidden) {
          expect({ file: path.relative(ROOT, file), what, found: pattern.test(text) }).toEqual({
            file: path.relative(ROOT, file),
            what,
            found: false,
          });
        }
      }
    });
  }

  it('loadAccountKey is called only by the restricted loader', () => {
    for (const file of sources(path.join(ROOT, 'apps/desk/src'))) {
      if (file.endsWith('keys.ts')) continue;
      expect(readFileSync(file, 'utf8')).not.toMatch(/loadAccountKey\(/);
    }
  });
});
