/**
 * Token amounts are bigints in the smallest unit. KYAJPY has 2 decimals: 100n is ¥1.00.
 * Strings are only for people and JSON; arithmetic never touches floating point.
 */

export const KYAJPY_DECIMALS = 2;

const PLAIN_DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** Parses "1000", "1,000.5" or "1000.50" into the smallest unit. Rejects negatives and excess precision. */
export function parseAmount(text: string, decimals: number = KYAJPY_DECIMALS): bigint {
  const cleaned = text.trim().replaceAll(',', '');
  const match = PLAIN_DECIMAL.exec(cleaned);
  if (!match) throw new Error(`Not a non-negative decimal amount: "${text}"`);
  const whole = match[1] ?? '0';
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) {
    throw new Error(`"${text}" has more than ${decimals} decimal places`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
}

/** Formats the smallest unit as a plain decimal string with all decimals, e.g. 100050n -> "1000.50". */
export function toDecimalString(minor: bigint, decimals: number = KYAJPY_DECIMALS): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const base = 10n ** BigInt(decimals);
  const whole = (abs / base).toString();
  const fraction = decimals > 0 ? '.' + (abs % base).toString().padStart(decimals, '0') : '';
  return `${negative ? '-' : ''}${whole}${fraction}`;
}

/** Formats for display with thousands separators, e.g. 100050n -> "¥1,000.50". */
export function formatYen(minor: bigint, decimals: number = KYAJPY_DECIMALS): string {
  const [whole = '0', fraction] = toDecimalString(minor, decimals).split('.');
  const negative = whole.startsWith('-');
  const digits = negative ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}¥${grouped}${fraction === undefined ? '' : '.' + fraction}`;
}

/** Whole yen to the smallest unit: yen(500) -> 50000n. */
export function yen(whole: number | bigint, decimals: number = KYAJPY_DECIMALS): bigint {
  if (typeof whole === 'number' && !Number.isSafeInteger(whole)) {
    throw new Error(`yen() takes whole yen as a safe integer, got ${whole}`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals);
}
