/**
 * Byte encoding for the kyajpy_cis2 contract's parameters, return values and events, by hand so
 * the rail needs no schema from the chain. Concordium serialization: little-endian integers, u16
 * length prefixes for lists and byte strings, LEB128 for CIS-2 amounts, and a one-byte tag for
 * addresses. The tests check every function against the contract's own bytes
 * (contracts/kyajpy-cis2/test-vectors.json, written by the contract's Rust tests).
 */
import { AccountAddress } from '@concordium/web-sdk';

/** An account in base58, or a contract as `<index,subindex>`. */
export type Cis2Address = string;

/** CIS-2 data and the PLT memo share this limit. */
export const MEMO_MAX_BYTES = 256;
const U64_MAX = (1n << 64n) - 1n;
const CONTRACT = /^<(\d+),(\d+)>$/;

const u8 = (n: number) => Uint8Array.of(n);

function u16(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Error(`does not fit in u16: ${n}`);
  return Uint8Array.of(n & 0xff, n >> 8);
}

function u64(n: bigint): Uint8Array {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
}

const concat = (...parts: Uint8Array[]): Uint8Array => Buffer.concat(parts);

/** Unsigned LEB128, as `TokenAmountU64` serializes (at most u64). */
export function leb128(value: bigint): Uint8Array {
  if (value < 0n || value > U64_MAX) throw new Error(`token amount out of range: ${value}`);
  const out: number[] = [];
  let v = value;
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) byte |= 0x80;
    out.push(byte);
  } while (v !== 0n);
  return Uint8Array.from(out);
}

export function encodeAddress(address: Cis2Address): Uint8Array {
  const contract = CONTRACT.exec(address);
  if (contract) return concat(u8(1), u64(BigInt(contract[1]!)), u64(BigInt(contract[2]!)));
  return concat(u8(0), AccountAddress.fromBase58(address).decodedAddress);
}

/** The only token: the empty id. */
const TOKEN_ID = u8(0);

function lengthPrefixed(bytes: Uint8Array): Uint8Array {
  return concat(u16(bytes.length), bytes);
}

export interface TransferParams {
  from: string;
  /** An account; the rail pays accounts only. */
  to: string;
  amount: bigint;
  /** The CIS-2 `data`: the memo bytes, empty for none. */
  data?: Uint8Array;
}

/** `transfer` with one transfer to an account. */
export function encodeTransfer({
  from,
  to,
  amount,
  data = new Uint8Array(),
}: TransferParams): Uint8Array {
  if (data.length > MEMO_MAX_BYTES) throw new Error(`memo is longer than ${MEMO_MAX_BYTES} bytes`);
  if (CONTRACT.test(to)) throw new Error('the rail transfers to accounts only');
  return concat(
    u16(1),
    TOKEN_ID,
    leb128(amount),
    encodeAddress(from),
    encodeAddress(to),
    lengthPrefixed(data),
  );
}

export type ListName = 'allow' | 'deny';
export type ListAction = 'add' | 'remove';

export function encodeUpdateList(
  list: ListName,
  action: ListAction,
  address: Cis2Address,
): Uint8Array {
  return concat(u8(list === 'allow' ? 0 : 1), u8(action === 'add' ? 0 : 1), encodeAddress(address));
}

/** `mint` and `burn` take a bare amount. */
export const encodeAmount = (amount: bigint): Uint8Array => leb128(amount);

export const encodeBool = (value: boolean): Uint8Array => u8(value ? 1 : 0);

export function encodeBalanceOf(addresses: Cis2Address[]): Uint8Array {
  return concat(u16(addresses.length), ...addresses.map((a) => concat(TOKEN_ID, encodeAddress(a))));
}

export function encodeListStatus(addresses: Cis2Address[]): Uint8Array {
  return concat(u16(addresses.length), ...addresses.map(encodeAddress));
}

/** Reads the contract's bytes, failing on anything short or left over. */
class Reader {
  private at = 0;
  constructor(private readonly b: Uint8Array) {}

  take(n: number): Uint8Array {
    if (this.at + n > this.b.length) throw new Error('unexpected end of contract data');
    const out = this.b.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }
  u8(): number {
    return this.take(1)[0]!;
  }
  u16(): number {
    const [lo, hi] = this.take(2);
    return lo! | (hi! << 8);
  }
  u64(): bigint {
    return Buffer.from(this.take(8)).readBigUInt64LE();
  }
  bool(): boolean {
    const v = this.u8();
    if (v > 1) throw new Error(`not a bool: ${v}`);
    return v === 1;
  }
  leb128(): bigint {
    let result = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = this.u8();
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        if (result > U64_MAX) throw new Error('token amount out of range');
        return result;
      }
    }
    throw new Error('LEB128 amount too long');
  }
  account(): string {
    return AccountAddress.toBase58(
      AccountAddress.fromBuffer(Uint8Array.from(this.take(32)).buffer),
    );
  }
  address(): Cis2Address {
    const tag = this.u8();
    if (tag === 0) return this.account();
    if (tag === 1) return `<${this.u64()},${this.u64()}>`;
    throw new Error(`not an address tag: ${tag}`);
  }
  bytes16(): Uint8Array {
    return this.take(this.u16());
  }
  tokenId(): Uint8Array {
    return this.take(this.u8());
  }
  skipRest(): void {
    this.at = this.b.length;
  }
  end(): void {
    if (this.at !== this.b.length) throw new Error(`${this.b.length - this.at} bytes left over`);
  }
}

function read<T>(bytes: Uint8Array, f: (r: Reader) => T): T {
  const r = new Reader(bytes);
  const out = f(r);
  r.end();
  return out;
}

export function decodeBalanceOf(bytes: Uint8Array): bigint[] {
  return read(bytes, (r) => Array.from({ length: r.u16() }, () => r.leb128()));
}

export interface ListStatus {
  allowed: boolean;
  denied: boolean;
}

export function decodeListStatus(bytes: Uint8Array): ListStatus[] {
  return read(bytes, (r) =>
    Array.from({ length: r.u16() }, () => ({ allowed: r.bool(), denied: r.bool() })),
  );
}

export interface InfoView {
  issuer: string;
  decimals: number;
  totalSupply: bigint;
  paused: boolean;
  metadataUrl: string;
  metadataHash?: string;
}

export function decodeInfoView(bytes: Uint8Array): InfoView {
  return read(bytes, (r) => {
    const issuer = r.account();
    const decimals = r.u8();
    const totalSupply = r.leb128();
    const paused = r.bool();
    const metadataUrl = Buffer.from(r.bytes16()).toString('utf8');
    const hasHash = r.u8();
    const hash = hasHash === 1 ? Buffer.from(r.take(32)).toString('hex') : undefined;
    if (hasHash > 1) throw new Error(`not an option tag: ${hasHash}`);
    return {
      issuer,
      decimals,
      totalSupply,
      paused,
      metadataUrl,
      ...(hash ? { metadataHash: hash } : {}),
    };
  });
}

export type Cis2Event =
  | { type: 'transfer'; from: Cis2Address; to: Cis2Address; amount: bigint }
  | { type: 'mint'; owner: Cis2Address; amount: bigint }
  | { type: 'burn'; owner: Cis2Address; amount: bigint }
  | { type: 'memo'; from: Cis2Address; to: Cis2Address; amount: bigint; memo: Uint8Array }
  | { type: 'listUpdate'; list: ListName; address: Cis2Address; member: boolean }
  | { type: 'pause'; paused: boolean }
  | { type: 'other'; tag: number };

/** One logged event of the contract. */
export function decodeEvent(bytes: Uint8Array): Cis2Event {
  return read(bytes, (r): Cis2Event => {
    const tag = r.u8();
    switch (tag) {
      case 255: {
        r.tokenId();
        const amount = r.leb128();
        return { type: 'transfer', amount, from: r.address(), to: r.address() };
      }
      case 254:
      case 253: {
        r.tokenId();
        const amount = r.leb128();
        return { type: tag === 254 ? 'mint' : 'burn', amount, owner: r.address() };
      }
      case 2: {
        const from = r.address();
        const to = r.address();
        const amount = r.leb128();
        return { type: 'memo', from, to, amount, memo: Uint8Array.from(r.bytes16()) };
      }
      case 0: {
        const list = r.u8();
        if (list > 1) throw new Error(`not a list: ${list}`);
        return {
          type: 'listUpdate',
          list: list === 0 ? 'allow' : 'deny',
          address: r.address(),
          member: r.bool(),
        };
      }
      case 1:
        return { type: 'pause', paused: r.bool() };
      default:
        // CIS-2 operator (252) and metadata (251) events: not needed by the rail.
        r.skipRest();
        return { type: 'other', tag };
    }
  });
}

/** InitParams { metadata_url: MetadataUrl { url (u16 length), hash: Option<[u8; 32]> } }. */
export function encodeInitParams(url: string): Uint8Array {
  const bytes = Buffer.from(url, 'utf8');
  if (bytes.length > 0xffff) throw new Error('metadata URL too long');
  const len = Buffer.alloc(2);
  len.writeUInt16LE(bytes.length);
  return Uint8Array.from(Buffer.concat([len, bytes, Buffer.from([0])]));
}
