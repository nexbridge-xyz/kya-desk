/**
 * FakeRail: an in-memory KYAJPY that follows the chain's rules, for unit tests and for running the
 * Desk before KYAJPY is issued. Every operation returns a TxRef like the real rail; the hashes are
 * synthetic and the explorer links start with `fake://`, so nothing here can be mistaken for a
 * chain transaction.
 *
 * Rules mirrored from the PLT token module (docs/VERIFIED.md, section 2):
 * - a transfer needs sender and recipient on the allow list and neither on the deny list;
 * - mint and burn act on the governance account and do not check the lists;
 * - list updates, mint and burn are for the governance account only;
 * - a failed operation is still a transaction: outcome "rejected", with the reject reason.
 */
import { randomBytes } from 'node:crypto';
import type { Address, TokenInfo, TokenRail, TransferRequest, TxRef } from '../types.js';
import { sha256Hex } from '../util/hash.js';

export interface FakeRailOptions {
  governanceAccount: Address;
  tokenId?: string;
  decimals?: number;
  allowList?: boolean;
  denyList?: boolean;
  mintable?: boolean;
  burnable?: boolean;
  now?: () => Date;
}

/** One FakeRail transaction, with what it asked for, whether or not it succeeded. */
export interface FakeTransaction {
  seq: number;
  sender: Address;
  operation: string;
  /** Transfers: the recipient. */
  to?: Address;
  /** Transfers, mint and burn, in the smallest unit. */
  amount?: bigint;
  /** Transfers: the memo as sent. */
  memo?: string;
  /** List updates: the account added to or removed from the list. */
  target?: Address;
  ref: TxRef;
}

type TxDetails = Pick<FakeTransaction, 'to' | 'amount' | 'memo' | 'target'>;

/** Memo limit we keep to (CIS-7 allows 256 bytes; P9 says 255). */
export const MEMO_MAX_BYTES = 255;

export class FakeRail implements TokenRail {
  readonly kind = 'fake' as const;
  readonly ledger: FakeTransaction[] = [];
  /** Makes the synthetic hashes unique per instance, so two runs never share a "transaction". */
  private readonly instance = randomBytes(8).toString('hex');
  private readonly balances = new Map<Address, bigint>();
  private readonly allowed = new Set<Address>();
  private readonly denied = new Set<Address>();
  private supply = 0n;
  private paused = false;
  private readonly o: Required<Omit<FakeRailOptions, 'now'>> & { now: () => Date };

  constructor(options: FakeRailOptions) {
    this.o = {
      tokenId: 'KYAJPY',
      decimals: 2,
      allowList: true,
      denyList: true,
      mintable: true,
      burnable: true,
      now: () => new Date(),
      ...options,
    };
  }

  info(): Promise<TokenInfo> {
    return Promise.resolve({
      tokenId: this.o.tokenId,
      decimals: this.o.decimals,
      totalSupply: this.supply,
      governanceAccount: this.o.governanceAccount,
      allowList: this.o.allowList,
      denyList: this.o.denyList,
      mintable: this.o.mintable,
      burnable: this.o.burnable,
      paused: this.paused,
    });
  }

  balanceOf(account: Address): Promise<bigint> {
    return Promise.resolve(this.balances.get(account) ?? 0n);
  }

  isAllowed(account: Address): Promise<boolean> {
    return Promise.resolve(this.allowed.has(account));
  }

  isDenied(account: Address): Promise<boolean> {
    return Promise.resolve(this.denied.has(account));
  }

  allow(account: Address): Promise<TxRef> {
    return this.governance('addAllowList', this.o.allowList, () => this.allowed.add(account), {
      target: account,
    });
  }

  disallow(account: Address): Promise<TxRef> {
    return this.governance(
      'removeAllowList',
      this.o.allowList,
      () => this.allowed.delete(account),
      { target: account },
    );
  }

  deny(account: Address): Promise<TxRef> {
    return this.governance('addDenyList', this.o.denyList, () => this.denied.add(account), {
      target: account,
    });
  }

  undeny(account: Address): Promise<TxRef> {
    return this.governance('removeDenyList', this.o.denyList, () => this.denied.delete(account), {
      target: account,
    });
  }

  mint(amount: bigint): Promise<TxRef> {
    if (amount <= 0n) return Promise.reject(new Error('mint amount must be positive'));
    return this.governance(
      'mint',
      this.o.mintable,
      () => {
        this.supply += amount;
        this.credit(this.o.governanceAccount, amount);
      },
      { amount },
    );
  }

  burn(amount: bigint): Promise<TxRef> {
    if (amount <= 0n) return Promise.reject(new Error('burn amount must be positive'));
    const gov = this.o.governanceAccount;
    if ((this.balances.get(gov) ?? 0n) < amount) {
      return Promise.resolve(this.record(gov, 'burn', 'tokenBalanceInsufficient', { amount }));
    }
    return this.governance(
      'burn',
      this.o.burnable,
      () => {
        this.supply -= amount;
        this.credit(gov, -amount);
      },
      { amount },
    );
  }

  /** A transfer from the governance account (the issuer treasury). */
  transfer(request: TransferRequest): Promise<TxRef> {
    return this.transferFrom(this.o.governanceAccount, request);
  }

  /** A transfer signed by any account: what an agent, or an attacker holding its key, can send. */
  transferFrom(sender: Address, request: TransferRequest): Promise<TxRef> {
    if (request.amount <= 0n) {
      return Promise.reject(new Error('transfer amount must be positive'));
    }
    if (request.memo !== undefined && Buffer.byteLength(request.memo, 'utf8') > MEMO_MAX_BYTES) {
      return Promise.reject(new Error(`memo is longer than ${MEMO_MAX_BYTES} bytes`));
    }
    const details: TxDetails = {
      to: request.to,
      amount: request.amount,
      ...(request.memo !== undefined ? { memo: request.memo } : {}),
    };
    const reason = this.transferRejection(sender, request);
    if (reason) return Promise.resolve(this.record(sender, 'transfer', reason, details));
    this.credit(sender, -request.amount);
    this.credit(request.to, request.amount);
    return Promise.resolve(this.record(sender, 'transfer', undefined, details));
  }

  /** Test helper: pause or unpause, as the governance account would. */
  setPaused(paused: boolean): Promise<TxRef> {
    return this.governance(
      paused ? 'pause' : 'unpause',
      true,
      () => {
        this.paused = paused;
      },
      {},
    );
  }

  private transferRejection(sender: Address, { to, amount }: TransferRequest): string | undefined {
    const notPermitted = (reason: string) => `operationNotPermitted {"reason":"${reason}"}`;
    if (this.paused) return notPermitted('token operation transfer is paused');
    if (this.o.denyList && this.denied.has(sender)) return notPermitted('sender in deny list');
    if (this.o.denyList && this.denied.has(to)) return notPermitted('recipient in deny list');
    if (this.o.allowList && !this.allowed.has(sender))
      return notPermitted('sender not in allow list');
    if (this.o.allowList && !this.allowed.has(to))
      return notPermitted('recipient not in allow list');
    if ((this.balances.get(sender) ?? 0n) < amount) return 'tokenBalanceInsufficient';
    return undefined;
  }

  private governance(
    operation: string,
    supported: boolean,
    apply: () => unknown,
    details: TxDetails,
  ): Promise<TxRef> {
    const gov = this.o.governanceAccount;
    if (!supported) {
      return Promise.resolve(this.record(gov, operation, 'unsupportedOperation', details));
    }
    if (this.paused && (operation === 'mint' || operation === 'burn')) {
      return Promise.resolve(
        this.record(
          gov,
          operation,
          `operationNotPermitted {"reason":"token operation ${operation} is paused"}`,
          details,
        ),
      );
    }
    apply();
    return Promise.resolve(this.record(gov, operation, undefined, details));
  }

  private credit(account: Address, delta: bigint): void {
    this.balances.set(account, (this.balances.get(account) ?? 0n) + delta);
  }

  private record(
    sender: Address,
    operation: string,
    rejection?: string,
    details: TxDetails = {},
  ): TxRef {
    const seq = this.ledger.length;
    const hash = sha256Hex(`fake-rail|${this.instance}|${seq}|${sender}|${operation}`);
    const ref: TxRef = {
      hash,
      outcome: rejection ? 'rejected' : 'success',
      ...(rejection ? { rejectReason: `token ${this.o.tokenId}: ${rejection}` } : {}),
      finalizedAt: this.o.now().toISOString(),
      explorerUrl: `fake://${this.o.tokenId.toLowerCase()}/tx/${hash}`,
    };
    this.ledger.push({ seq, sender, operation, ...details, ref });
    return ref;
  }
}
