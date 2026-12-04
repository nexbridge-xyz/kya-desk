/**
 * The Desk's working state: open applications (one-time challenges), listed agents, used mandate
 * nonces and signed mandates. The self-serve cap counts approvals in the evidence log instead. Kept as one JSON file in the private Desk data
 * directory, written atomically; or in memory for tests.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { VerificationRequestV1 } from '@concordium/web-sdk';
import type {
  Address,
  AgentId,
  AmountString,
  DeskChallenge,
  FreezeTrigger,
  IsoTime,
  Sha256Hex,
  Tier,
  TxRef,
} from '@kya-desk/kya-core';

export interface Application {
  id: string;
  agentId: AgentId;
  tier: Tier;
  agentWallet: Address;
  ownerAccount: Address;
  challenge: DeskChallenge;
  createdAt: IsoTime;
  state: 'open' | 'used';
  proofRequest?: VerificationRequestV1.JSON;
  proofRequestTx?: TxRef;
}

export interface ListedAgent {
  agentId: AgentId;
  agentWallet: Address;
  ownerAccount: Address;
  tier: Tier;
  status: 'active' | 'frozen' | 'offboarded';
  /**
   * Why and when the Desk froze or offboarded it. A listing stopped for any trigger but
   * mandate.expired stays out until the issuer restores it.
   */
  stopped?: { trigger: FreezeTrigger['kind']; at: IsoTime };
  approvedAt: IsoTime;
  limits: { balanceCap: AmountString; dailyLoad?: AmountString; expiresAt: IsoTime };
  mandateHash?: Sha256Hex;
  loads: Array<{ at: IsoTime; amount: AmountString; tx: string }>;
  lastDecision: { seq: number; hash: Sha256Hex };
}

interface DeskState {
  version: 1;
  applications: Record<string, Application>;
  agents: Record<AgentId, ListedAgent>;
  mandateNonces: string[];
  /** Signed mandates by hash: the public decision record holds only the hash. */
  mandates: Record<Sha256Hex, unknown>;
}

const empty = (): DeskState => ({
  version: 1,
  applications: {},
  agents: {},
  mandateNonces: [],
  mandates: {},
});

export class DeskStore {
  private state: DeskState;

  /**
   * `file` undefined: memory only. The file keeps open applications and signed mandates, never
   * listings or loads: those come only from the evidence log (restoreFromEvidence), so a restart
   * with the file deleted rebuilds the same listings.
   */
  constructor(private readonly file?: string) {
    const saved =
      file && existsSync(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as Partial<DeskState>)
        : {};
    this.state = { ...empty(), ...saved, agents: {} };
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp-${process.pid}`;
    const { agents: _fromTheLog, ...kept } = this.state;
    writeFileSync(tmp, JSON.stringify(kept, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  addApplication(app: Application): void {
    this.state.applications[app.id] = app;
    this.save();
  }

  application(id: string): Application | undefined {
    return this.state.applications[id];
  }

  /**
   * Drops every application opened at or before `at` (a rail.switch): a challenge issued on one
   * rail never completes on another. Returns how many were dropped.
   */
  dropApplicationsBefore(at: IsoTime): number {
    const cut = Date.parse(at);
    const old = Object.values(this.state.applications).filter(
      (a) => Date.parse(a.createdAt) <= cut,
    );
    for (const a of old) delete this.state.applications[a.id];
    if (old.length > 0) this.save();
    return old.length;
  }

  /** Marks the challenge used. Returns the state it had, so a second use is detected. */
  consumeApplication(id: string): Application['state'] | undefined {
    const app = this.state.applications[id];
    if (!app) return undefined;
    const before = app.state;
    app.state = 'used';
    this.save();
    return before;
  }

  /** Hashes of mandates the Desk accepted: rebuilt from the whole log, never saved. */
  private readonly mandateHashes = new Set<Sha256Hex>();

  mandateHashUsed(hash: Sha256Hex): boolean {
    return this.mandateHashes.has(hash);
  }

  useMandateHash(hash: Sha256Hex): void {
    this.mandateHashes.add(hash);
  }

  mandateNonceUsed(nonce: string): boolean {
    return this.state.mandateNonces.includes(nonce);
  }

  useMandateNonce(nonce: string): void {
    this.state.mandateNonces.push(nonce);
    this.save();
  }

  putMandate(hash: Sha256Hex, signed: unknown): void {
    this.state.mandates[hash] = signed;
    this.save();
  }

  mandate(hash: Sha256Hex): unknown {
    return this.state.mandates[hash];
  }

  agent(agentId: AgentId): ListedAgent | undefined {
    return this.state.agents[agentId];
  }

  agents(): ListedAgent[] {
    return Object.values(this.state.agents);
  }

  putAgent(agent: ListedAgent): void {
    this.state.agents[agent.agentId] = agent;
  }

  /** Ends every listing (a rail.switch entry). */
  clearAgents(): void {
    this.state.agents = {};
  }
}
