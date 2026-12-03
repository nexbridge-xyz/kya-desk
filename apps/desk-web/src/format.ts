/** Formatting without floating point: amounts stay decimal strings, as the API sends them. */

/** CIS-8004 token id (16 hex chars, little-endian) to its number, e.g. 8f06000000000000 → 1679. */
export function tokenNumber(agentId: string): string {
  if (!/^[0-9a-f]{16}$/.test(agentId)) return agentId;
  let n = 0n;
  for (let i = 7; i >= 0; i--)
    n = (n << 8n) | BigInt(parseInt(agentId.slice(i * 2, i * 2 + 2), 16));
  return n.toString();
}

/** "20000.00" → "20,000.00". Keeps the decimals the API gave. */
export function groupDigits(amount: string): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(amount.trim());
  if (!m) return amount;
  return `${m[1]}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${m[3] ?? ''}`;
}

export const yen = (amount: string): string => `¥${groupDigits(amount)}`;

/** Share of `part` in `whole`, both decimal strings with the same scale, as 0..1 (for a bar only). */
export function share(part: string, whole: string): number {
  const toMinor = (s: string) => BigInt(s.replace('.', ''));
  try {
    const w = toMinor(whole);
    if (w <= 0n) return 0;
    const p = toMinor(part);
    return Math.min(1, Number((p * 10_000n) / w) / 10_000);
  } catch {
    return 0;
  }
}

export const short = (s: string, head = 6, tail = 4): string =>
  s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s;

const TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** "2026-12-03 11:40:15 JST". */
export function jst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = Object.fromEntries(TIME.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} JST`;
}

export const TIER_NAME: Record<number, string> = {
  1: 'Registered agent',
  2: 'Verified owner',
  3: 'Business',
};

export const explorerTx = (hash: string): string =>
  `https://ccdexplorer.io/testnet/transaction/${hash}`;

/** Sum of decimal strings with two places, without floating point. */
export function sumAmounts(amounts: readonly string[]): string {
  const minor = amounts.reduce((sum, a) => {
    const m = /^(\d+)\.(\d{2})$/.exec(a);
    if (!m) throw new Error(`not an amount with two decimals: ${a}`);
    return sum + BigInt(m[1]! + m[2]!);
  }, 0n);
  return `${minor / 100n}.${(minor % 100n).toString().padStart(2, '0')}`;
}

/** "10000.00" → "¥10,000"; keeps the decimals only when they are not zero. */
export const yenShort = (amount: string): string => yen(amount.replace(/\.0+$/, ''));

/** A CCD balance with six decimals, rounded half up to two: "19871.066675" → "19,871.07". */
export function ccd2(amount: string): string {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) return amount;
  const frac = (m[2] ?? '').padEnd(3, '0');
  let cents = BigInt(m[1]!) * 100n + BigInt(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) cents += 1n;
  return groupDigits(`${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`);
}
