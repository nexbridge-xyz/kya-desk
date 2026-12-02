import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { keysDir } from './env.js';

/**
 * Secret files (key exports, identity seeds) live under ~/.kya-desk/keys with mode 600 in a
 * mode 700 directory. Nothing here ever prints a secret.
 */

export function ensureKeysDir(): string {
  const dir = keysDir();
  for (const d of [dir, path.join(dir, 'identities')]) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    chmodSync(d, 0o700);
  }
  return dir;
}

export function keyExportPath(role: string): string {
  return path.join(keysDir(), `${role}.export`);
}

export function identityPath(name: string): string {
  return path.join(keysDir(), 'identities', `${name}.identity.json`);
}

/** Atomic write with mode 600. Replaces an existing file only when `overwrite` is set. */
export function writeSecretJson(file: string, value: unknown, overwrite = false): void {
  if (!overwrite && existsSync(file)) throw new Error(`Refusing to overwrite ${file}`);
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
  chmodSync(file, 0o600);
}

export function assertPrivateFile(file: string): void {
  const mode = statSync(file).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new Error(
      `${file} has mode ${mode.toString(8)}; secrets must be readable by the owner only (chmod 600)`,
    );
  }
}

export function readSecretJson<T>(file: string): T {
  assertPrivateFile(file);
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}
