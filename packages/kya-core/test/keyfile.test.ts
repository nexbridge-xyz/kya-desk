import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadAccountKey } from '../src/keyfile.js';

// Throwaway key material generated per run; nothing secret is committed.
const dir = mkdtempSync(path.join(tmpdir(), 'kya-keyfile-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ADDRESS = '46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR'; // public demo address

function writeExport(name: string, environment: string, mode: number): string {
  const file = path.join(dir, name);
  const exportJson = {
    type: 'concordium-browser-wallet-account',
    v: 0,
    environment,
    value: {
      address: ADDRESS,
      credentials: { 0: randomBytes(48).toString('hex') },
      accountKeys: {
        threshold: 1,
        keys: {
          0: {
            threshold: 1,
            keys: {
              0: {
                signKey: randomBytes(32).toString('hex'),
                verifyKey: randomBytes(32).toString('hex'),
              },
            },
          },
        },
      },
    },
  };
  writeFileSync(file, JSON.stringify(exportJson), { mode });
  chmodSync(file, mode);
  return file;
}

describe('loadAccountKey', () => {
  it('loads a testnet Browser Wallet export with mode 600 and exposes only public data', () => {
    const key = loadAccountKey(writeExport('ok.export', 'testnet', 0o600));
    expect(key.address.address).toBe(ADDRESS);
    expect(key.environment).toBe('testnet');
    expect(key.verifyKey).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(key)).not.toContain('signKey');
    expect(JSON.stringify(key)).not.toMatch(/signKey/);
  });

  it('refuses a key file readable by group or others', () => {
    expect(() => loadAccountKey(writeExport('loose.export', 'testnet', 0o644))).toThrow(
      /chmod 600/,
    );
  });

  it('refuses a mainnet key', () => {
    expect(() => loadAccountKey(writeExport('main.export', 'mainnet', 0o600))).toThrow(
      /testnet keys only/,
    );
  });
});
