/**
 * The only key loader in the Desk process. It loads two roles and nothing else:
 * - `issuer`: the token's governance key, for list changes, mint, burn and treasury transfers;
 * - `desk-ops`: pays for anchors (RegisterData) and sponsored fees.
 * Owner and agent keys, seed phrases and identity files are never read here: owners and agents
 * sign in their own wallets, and the Desk only verifies.
 */
import path from 'node:path';
import { loadAccountKey } from '@kya-desk/kya-core';
import type { AccountKey } from '@kya-desk/kya-core';
import { keysDir } from './paths.js';

export const DESK_ROLES = ['issuer', 'desk-ops'] as const;
export type DeskRole = (typeof DESK_ROLES)[number];

export function loadDeskKey(role: DeskRole, env: NodeJS.ProcessEnv = process.env): AccountKey {
  if (!(DESK_ROLES as readonly string[]).includes(role)) {
    throw new Error(`The Desk loads only the issuer and desk-ops keys, never "${String(role)}".`);
  }
  return loadAccountKey(path.join(keysDir(env), `${role}.export`));
}
