/**
 * RFC 8785 JSON Canonicalization Scheme (JCS), for every document KYA Desk signs or hashes
 * (mandates, challenges, decision records, evidence lines).
 *
 * - Object members are sorted by name as UTF-16 code unit sequences (RFC 8785, 3.2.3).
 * - Strings and numbers are serialized as ECMAScript JSON.stringify does (3.2.2.2, 3.2.2.3).
 * - No whitespace.
 *
 * Anything JSON cannot represent exactly is rejected instead of being dropped or coerced:
 * undefined, functions, symbols, bigint, non-finite numbers, class instances (Date, Map...) and
 * strings with lone surrogates. A signed document therefore never differs from what was meant.
 * Amounts are decimal strings, so no floating point reaches a signature.
 */

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function canonicalString(value: string, at: string): string {
  if (LONE_SURROGATE.test(value)) throw new Error(`JCS: lone surrogate in string at ${at}`);
  return JSON.stringify(value);
}

function walk(value: unknown, at: string): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new Error(`JCS: non-finite number at ${at}`);
      return JSON.stringify(value);
    case 'string':
      return canonicalString(value, at);
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((v, i) => walk(v, `${at}[${i}]`)).join(',')}]`;
      }
      const proto: unknown = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        throw new Error(`JCS: only plain objects can be canonicalized (at ${at})`);
      }
      const entries = Object.entries(value as Record<string, unknown>);
      entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const members = entries.map(([k, v]) => {
        if (v === undefined) throw new Error(`JCS: undefined value at ${at}.${k}`);
        return `${canonicalString(k, at)}:${walk(v, `${at}.${k}`)}`;
      });
      return `{${members.join(',')}}`;
    }
    default:
      throw new Error(`JCS: cannot canonicalize a ${typeof value} at ${at}`);
  }
}

/** The RFC 8785 canonical JSON text of `value`. */
export function canonicalize(value: unknown): string {
  return walk(value, '$');
}

/** UTF-8 bytes of the canonical form: what gets signed and hashed. */
export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
