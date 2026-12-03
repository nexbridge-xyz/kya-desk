/**
 * Agent numbers for people: the CIS-8004 token id is a u64 shown as 16 hex characters,
 * little-endian (#1679 is 8f06000000000000). Pure code, safe in the browser.
 */
export function agentNumberOf(tokenId: string): bigint | undefined {
  if (!/^[0-9a-f]{16}$/.test(tokenId)) return undefined;
  let n = 0n;
  for (let i = 7; i >= 0; i--)
    n = (n << 8n) | BigInt(parseInt(tokenId.slice(i * 2, i * 2 + 2), 16));
  return n;
}

/** "#1679" for a token id; the id itself when it is not one. */
export const agentLabel = (tokenId: string): string => {
  const n = agentNumberOf(tokenId);
  return n === undefined ? tokenId : `#${n}`;
};

/** A CIS-2 date attribute (YYYYMMDD) as YYYY-MM-DD; any other text unchanged. */
export const isoDate = (yyyymmdd: string): string =>
  /^\d{8}$/.test(yyyymmdd)
    ? `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`
    : yyyymmdd;
