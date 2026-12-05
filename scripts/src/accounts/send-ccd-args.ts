/** Arguments of accounts:send-ccd. Pure, so the limits are tested without a chain. */
import type { IdentitySpec, Role } from './roles.js';

export const SEND_CCD_MAX = 100;

export interface SendCcdArgs {
  from: Role;
  to: Role;
  ccd: number;
  confirm: boolean;
}

function value(argv: readonly string[], flag: string): string {
  const i = argv.indexOf(flag);
  const v = i === -1 ? undefined : argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  return v;
}

export function parseSendCcdArgs(
  argv: readonly string[],
  identities: readonly IdentitySpec[],
): SendCcdArgs {
  const from = value(argv, '--from');
  const to = value(argv, '--to');
  const raw = value(argv, '--ccd');
  if (!/^\d{1,3}(\.\d{1,6})?$/.test(raw)) throw new Error('--ccd takes an amount, e.g. 30');
  const ccd = Number(raw);
  if (ccd <= 0 || ccd > SEND_CCD_MAX)
    throw new Error(`--ccd must be above 0 and at most ${SEND_CCD_MAX}`);
  const identity = identities.find((i) => i.accounts[0]?.role === from);
  if (!identity || identity.kind !== 'personal') {
    throw new Error(`--from must be an owner account (a personal identity's first account)`);
  }
  const agent = identity.accounts.slice(1).find((a) => a.role === to);
  if (!agent) throw new Error(`--to must be an agent wallet of ${from}'s identity`);
  return { from: from as Role, to: agent.role, ccd, confirm: argv.includes('--confirm') };
}
