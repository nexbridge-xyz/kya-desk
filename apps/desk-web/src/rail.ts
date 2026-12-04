/**
 * How the page names the Desk's token rail: in the header (from GET /kya/status) and in the
 * rail.switch divider (from the entry). Only the test double is shown as a warning; an on-chain
 * rail is neutral and links to its token on CCDExplorer.
 */
import { TESTNET_DEFAULTS } from '@kya-desk/kya-core/config';

export type RailKind = 'fake' | 'plt' | 'cis2';

/**
 * The token a rail moves, as the Desk reports it (optional on /kya/status and on rail.switch).
 * A PLT has a token id; the CIS-2 fallback token lives in a contract instance.
 */
export interface RailToken {
  tokenId?: string;
  contract?: { index: string | number; subindex: string | number };
}

export interface RailView {
  kind: string;
  /** For sentences: "KYAJPY on chain", "FakeRail, a test double". */
  name: string;
  /** For the header chip. */
  label: string;
  tone: 'warn' | 'neutral';
  /** The token on CCDExplorer, when the rail is on chain and the token is known. */
  href?: string;
}

// URL formats checked on 2026-12-04: /testnet/tokens/<PLT id> (EUDemo) and
// /testnet/instance/<index>/<subindex> (the registry contract) return the token and contract pages.
const EXPLORER = TESTNET_DEFAULTS.explorer.ccdExplorer.replace(/\/+$/, '');

export function railView(kind: string, token?: RailToken): RailView {
  if (kind === 'fake') {
    return {
      kind,
      name: 'FakeRail, a test double',
      label: 'rail: fake · token steps run on a test double, not on chain',
      tone: 'warn',
    };
  }
  if (kind === 'plt') {
    const id = token?.tokenId ?? TESTNET_DEFAULTS.token.id;
    return {
      kind,
      name: `${id} on chain`,
      label: `rail: plt · ${id} on chain`,
      tone: 'neutral',
      href: `${EXPLORER}/tokens/${encodeURIComponent(id)}`,
    };
  }
  if (kind === 'cis2') {
    const c = token?.contract;
    const at = c ? ` <${c.index},${c.subindex}>` : '';
    return {
      kind,
      name: `the contract token${at} on chain`,
      label: `rail: cis2 · contract token${at} on chain`,
      tone: 'neutral',
      ...(c ? { href: `${EXPLORER}/instance/${c.index}/${c.subindex}` } : {}),
    };
  }
  return { kind, name: `the ${kind} rail`, label: `rail: ${kind}`, tone: 'warn' };
}

/** A token object from an untyped payload, if it has the expected shape. */
export function railTokenOf(value: unknown): RailToken | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as { tokenId?: unknown; contract?: { index?: unknown; subindex?: unknown } };
  const tokenId = typeof v.tokenId === 'string' ? v.tokenId : undefined;
  const ok = (x: unknown) => typeof x === 'string' || typeof x === 'number';
  const contract =
    v.contract && ok(v.contract.index) && ok(v.contract.subindex)
      ? {
          index: v.contract.index,
          subindex: v.contract.subindex,
        }
      : undefined;
  return tokenId || contract
    ? { ...(tokenId ? { tokenId } : {}), ...(contract ? { contract } : {}) }
    : undefined;
}
