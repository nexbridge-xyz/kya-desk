/**
 * The live status panel: the Desk watcher's view of one agent. Never guesses a value: a field the
 * watcher could not read shows "cannot read", and before the first check everything is "checking".
 */
import type { Tone } from './ui/kit.js';

/** GET /kya/agents/:id → watch. Fields the watcher could not read are absent and named in errors. */
export interface AgentWatch {
  agentId: string;
  checkedAt: string;
  allowListed?: boolean;
  denyListed?: boolean;
  registryStatus?: string;
  badgeValid?: boolean;
  balance?: string;
  cap: string;
  aboveCap?: boolean;
  card?: { uri: string; name?: string; hashMatches?: boolean; detail?: string };
  errors?: string[];
}

export interface WatchRow {
  label: string;
  /** What to show; "checking" and "cannot read" are states, not values. */
  value: string;
  tone: Tone;
}

/** The watcher names a failed read by this prefix: "<read>: <message>". */
const READS = {
  allowListed: 'allow list',
  denyListed: 'deny list',
  registryStatus: 'registry',
  badgeValid: 'badge',
  balance: 'balance',
} as const;

/** The token's name in labels: the CIS-2 fallback is "Contract token"; otherwise KYAJPY. */
export function tokenLabel(rail: string | undefined): string {
  return rail === 'cis2' ? 'Contract token' : 'KYAJPY';
}

function failed(w: AgentWatch, field: keyof typeof READS): boolean {
  return (w.errors ?? []).some((e) => e.startsWith(`${READS[field]}:`));
}

export function watchRows(
  w: AgentWatch | null | undefined,
  receiveOnly: boolean,
  rail?: string,
): WatchRow[] {
  const token = tokenLabel(rail);
  const rows: Array<{
    label: string;
    field: keyof typeof READS | 'aboveCap';
    show: (w: AgentWatch) => WatchRow | undefined;
  }> = [
    {
      label: 'Registry status',
      field: 'registryStatus',
      show: (w) =>
        w.registryStatus === undefined
          ? undefined
          : {
              label: '',
              value: w.registryStatus,
              tone: w.registryStatus === 'active' ? 'ok' : 'bad',
            },
    },
    {
      label: 'Badge',
      field: 'badgeValid',
      show: (w) =>
        w.badgeValid === undefined
          ? undefined
          : {
              label: '',
              value: w.badgeValid ? 'valid' : 'not_valid',
              tone: w.badgeValid ? 'ok' : 'bad',
            },
    },
    {
      label: `${token} allow list`,
      field: 'allowListed',
      show: (w) =>
        w.allowListed === undefined
          ? undefined
          : {
              label: '',
              value: w.allowListed ? 'listed' : 'not_listed',
              // On the deny list too, "listed" must not read as allowed: a neutral dot.
              tone: w.denyListed === true ? 'none' : w.allowListed ? 'ok' : 'bad',
            },
    },
    {
      label: `${token} deny list`,
      field: 'denyListed',
      show: (w) =>
        w.denyListed === undefined
          ? undefined
          : {
              label: '',
              value: w.denyListed ? 'frozen' : 'not_frozen',
              tone: w.denyListed ? 'bad' : 'ok',
            },
    },
    {
      label: 'Balance',
      field: 'balance',
      show: (w) =>
        w.balance === undefined ? undefined : { label: '', value: w.balance, tone: 'none' },
    },
  ];
  if (!receiveOnly) {
    rows.push({
      label: 'Within cap',
      field: 'aboveCap',
      show: (w) =>
        w.aboveCap === undefined
          ? undefined
          : {
              label: '',
              value: w.aboveCap ? `above ${w.cap}` : `yes, cap ${w.cap}`,
              tone: w.aboveCap ? 'bad' : 'ok',
            },
    });
  }
  return rows.map(({ label, field, show }) => {
    if (!w) return { label, value: 'checking', tone: 'none' };
    // aboveCap is derived from the balance: if the balance could not be read, neither can this.
    const cannot = field === 'aboveCap' ? failed(w, 'balance') : failed(w, field);
    const shown = cannot ? undefined : show(w);
    return shown ? { ...shown, label } : { label, value: 'cannot read', tone: 'warn' };
  });
}

/**
 * Shown when a wallet is on both lists. Worded from contracts/kyajpy-cis2: a transfer fails if
 * the sender or the recipient is on the deny list (checked before the allow list), and only the
 * issuer may update either list. For the contract token only; other rails get no line.
 */
export function denyWinsLine(rail: string | undefined): string | undefined {
  return rail === 'cis2'
    ? 'The deny list wins: the contract rejects every KYAJPY transfer from or to this wallet while it is on it, although it stays on the allow list. Only the issuer can lift the freeze.'
    : undefined;
}
