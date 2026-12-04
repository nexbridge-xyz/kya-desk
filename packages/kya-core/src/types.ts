/**
 * Shared kya-core types (v0.1 draft from Phase 0).
 *
 * Conventions
 * - In memory, token amounts are bigint in the smallest unit (KYAJPY: 2 decimals, 100n = ¥1.00).
 * - Anything persisted or sent over HTTP (mandates, decision records, evidence) is JSON-safe:
 *   amounts are `AmountString`, a plain decimal with exactly the token's decimals ("500.00").
 * - Addresses are base58 account addresses; agent ids are CIS-8004 token ids in lowercase hex,
 *   exactly as the registry contract uses them; hashes are lowercase hex.
 */
import type { NetworkName } from './config.js';

export type Address = string;
export type AgentId = string;
export type TxHash = string;
export type Sha256Hex = string;
/** ISO 8601 UTC, e.g. "2026-12-03T00:12:00.000Z". */
export type IsoTime = string;
/** Plain decimal with exactly the token's decimals, e.g. "50000.00". */
export type AmountString = string;

// ---------------------------------------------------------------------------------------------
// Chain references
// ---------------------------------------------------------------------------------------------

/** A finalized transaction, with its outcome as the chain recorded it. */
export interface TxRef {
  hash: TxHash;
  outcome: 'success' | 'rejected';
  /** Readable reject reason decoded from the chain, when rejected. */
  rejectReason?: string;
  blockHash?: string;
  finalizedAt?: IsoTime;
  explorerUrl: string;
}

// ---------------------------------------------------------------------------------------------
// Token rail: one interface for the PLT (KYAJPY), a CIS-2 fallback and a fake for unit tests
// ---------------------------------------------------------------------------------------------

export interface TokenInfo {
  tokenId: string;
  decimals: number;
  totalSupply: bigint;
  governanceAccount: Address;
  allowList: boolean;
  denyList: boolean;
  mintable: boolean;
  burnable: boolean;
  paused: boolean;
  metadataUrl?: string;
}

export interface TransferRequest {
  to: Address;
  amount: bigint;
  /** Up to the chain's memo limit; the Desk puts a decision or load reference here. */
  memo?: string;
}

/**
 * Reads are open to anyone. Writes are signed by the rail's own account: list changes, mint and
 * burn need the token's governance account; `transfer` moves tokens from the rail's account
 * (the issuer treasury when the Desk loads a wallet).
 */
export interface TokenRail {
  readonly kind: 'plt' | 'cis2' | 'fake';
  info(): Promise<TokenInfo>;
  balanceOf(account: Address): Promise<bigint>;
  isAllowed(account: Address): Promise<boolean>;
  isDenied(account: Address): Promise<boolean>;
  allow(account: Address): Promise<TxRef>;
  disallow(account: Address): Promise<TxRef>;
  deny(account: Address): Promise<TxRef>;
  undeny(account: Address): Promise<TxRef>;
  mint(amount: bigint): Promise<TxRef>;
  burn(amount: bigint): Promise<TxRef>;
  transfer(request: TransferRequest): Promise<TxRef>;
}

// ---------------------------------------------------------------------------------------------
// Agent Registry (CIS-8004)
// ---------------------------------------------------------------------------------------------

export type AgentStatus = 'active' | 'revoked';

/** An agent as the registry contract's `agentOf` view returns it. */
export interface RegistryAgent {
  agentId: AgentId;
  ownerAccount: Address;
  agentWallet?: Address;
  agentUri?: string;
  /** SHA-256 of the agent card, pinned on chain with setAgentURI. */
  metadataHash?: Sha256Hex;
  registeredAt: IsoTime;
  status: AgentStatus;
  revokedAt?: IsoTime;
  revocationReason?: string;
}

/** Result of the "Verified by Concordium" badge check. */
export interface BadgeCheck {
  agentId: AgentId;
  badgeValid: boolean;
  checkedAt: IsoTime;
  /** The service's own per-criterion results, kept verbatim. */
  details: Record<string, unknown>;
  source: string;
}

// ---------------------------------------------------------------------------------------------
// KYA tiers and checks
// ---------------------------------------------------------------------------------------------

export type Tier = 1 | 2 | 3;

export type CheckId =
  | 'registry.found'
  | 'registry.active'
  | 'badge.valid'
  | 'wallet.registered'
  | 'wallet.challenge'
  | 'wallet.notDenied'
  /** The agent wallet is not the owner's own account. Required for Tier 2; noted for Tier 1. */
  | 'wallet.dedicated'
  | 'owner.proof'
  | 'owner.age'
  | 'owner.residence'
  | 'owner.binding'
  | 'business.identity'
  | 'business.legalName'
  | 'mandate.signature'
  | 'mandate.matches'
  | 'mandate.limits'
  | 'mandate.notExpired'
  | 'selfServe.dailyCap';

export interface CheckResult {
  id: CheckId;
  passed: boolean;
  /** One plain sentence: what was checked and what was found. */
  detail: string;
  /** Chain or service reference: explorer URL, badge URL, contract view. */
  ref?: string;
}

// ---------------------------------------------------------------------------------------------
// Mandate: signed by the owner's Concordium account key over its RFC 8785 (JCS) form
// ---------------------------------------------------------------------------------------------

export interface Mandate {
  version: 1;
  agentId: AgentId;
  agentWallet: Address;
  ownerAccount: Address;
  token: 'KYAJPY';
  balanceCap: AmountString;
  dailyLoad: AmountString;
  expiresAt: IsoTime;
  purpose: string;
  /** Random, single use. */
  nonce: string;
}

/** Account signature map as produced by the SDK's signMessage: credential index -> key index -> hex. */
export type AccountSignatureMap = Record<number, Record<number, string>>;

export interface SignedMandate {
  mandate: Mandate;
  signature: AccountSignatureMap;
}

// ---------------------------------------------------------------------------------------------
// Decisions, freezes and the evidence log
// ---------------------------------------------------------------------------------------------

export interface DecisionRecord {
  agentId: AgentId;
  agentWallet: Address;
  ownerAccount: Address;
  tier: Tier;
  /**
   * already_listed: a Tier 1 self-serve application for an agent or wallet the Desk already
   * lists. Nothing changes: no load, and the listing keeps its tier, cap and expiry.
   */
  outcome: 'approved' | 'rejected' | 'already_listed';
  /** With already_listed: the listing that stays as it is. */
  alreadyListed?: { agentId: AgentId; tier: Tier; decision: { seq: number; hash: Sha256Hex } };
  checks: CheckResult[];
  limits?: { balanceCap: AmountString; dailyLoad?: AmountString; expiresAt: IsoTime };
  mandateHash?: Sha256Hex;
  /** sha256(agentId | agentWallet | deskNonce): what the owner's proof is bound to. */
  proofBinding?: Sha256Hex;
  txs: TxRef[];
  decidedAt: IsoTime;
}

export type FreezeTrigger =
  | { kind: 'registry.revoked'; revokedAt?: IsoTime; reason?: string }
  | { kind: 'badge.invalid'; detail: string }
  | { kind: 'mandate.expired'; expiresAt: IsoTime }
  | { kind: 'owner.panic'; signature: AccountSignatureMap }
  | { kind: 'issuer.incident'; note: string };

export type FreezeAction = 'freeze' | 'unfreeze' | 'offboard';

export interface FreezeRecord {
  agentId: AgentId;
  agentWallet: Address;
  action: FreezeAction;
  trigger: FreezeTrigger;
  /** When the trigger was first observed (e.g. the revoke transaction's block time). */
  triggeredAt: IsoTime;
  /**
   * The deny-list (freeze) or allow-list (offboard) update. Absent when the wallet was already
   * on the deny list, or already off the allow list, so no transaction was needed.
   */
  tx?: TxRef;
  /** Milliseconds from trigger to the finalized transaction (or to the record, without one). */
  latencyMs: number;
}

export type EvidenceKind =
  | 'decision'
  | 'load'
  | 'payment'
  | 'freeze'
  | 'unfreeze'
  | 'offboard'
  | 'anchor'
  | 'drill'
  /** A later note on earlier entries; it never changes them. */
  | 'annotation'
  /**
   * The Desk's token steps move to another rail from here on. Every listing before it ends;
   * no balance carries over. Payload: RailSwitchPayload.
   */
  | 'rail.switch';

/**
 * The token a rail's steps use, named exactly: the PLT's token id, or the CIS-2 contract and
 * the token id inside it (hex, "" for the contract's single token), on which network.
 */
export type RailToken =
  | { rail: 'fake' }
  | { rail: 'plt'; network: NetworkName; tokenId: string }
  | {
      rail: 'cis2';
      network: NetworkName;
      contract: { index: string; subindex: string };
      tokenId: string;
    };

/** The payload of a rail.switch entry. */
export interface RailSwitchPayload {
  from: TokenRail['kind'];
  to: TokenRail['kind'];
  /** The token the steps from this entry on use. Entries written before 2026-12-04 lack it. */
  token?: RailToken;
  /** The listings that end here, by agent, with the tier they had. */
  endedListings: Array<{ agentId: AgentId; agentWallet: Address; tier: Tier }>;
  note: string;
}

/** One line of the append-only JSONL evidence log. */
export interface EvidenceEntry<P = unknown> {
  seq: number;
  at: IsoTime;
  kind: EvidenceKind;
  agentId?: AgentId;
  payload: P;
  /** Hash of the previous entry; 64 zeros for the first entry. */
  prevHash: Sha256Hex;
  /** sha256 over the JCS form of { seq, at, kind, agentId, payload, prevHash }. */
  hash: Sha256Hex;
}
