import { useEffect, useState } from 'react';
import { api, loadedFromLog } from '../api.js';
import { overviewCounts, registryRevocationFreeze } from '../evidence.js';
import type { AgentsList, EvidenceLog } from '../api.js';
import { byHandSteps, drillCopy, drillView, stepLine } from '../drill.js';
import type { DrillRecord, StepState } from '../drill.js';
import { TIER_NAME, explorerTx, groupDigits, jst, short, yen } from '../format.js';
import type { Tone } from '../ui/kit.js';
import { EvidenceTable } from '../ui/EvidenceTable.js';
import { Eyebrow, Figure, Problem, State, useLoad } from '../ui/kit.js';
import { SNAPSHOT } from '../snapshot.js';

interface OverviewData {
  log: EvidenceLog;
  list: AgentsList;
}

async function loadOverview(): Promise<OverviewData> {
  const [log, list] = await Promise.all([api.evidence(), api.agents()]);
  return { log, list };
}

const go = (agentId: string) => () => {
  window.location.hash = `#/agents/${agentId}`;
};

export function Overview() {
  const data = useLoad('overview', loadOverview, 10_000);
  const census = useLoad('census', api.census);
  // Every 250 ms, so the freeze shows up within a quarter second of the runner writing it.
  const drill = useLoad('drill', api.drill, 250);

  if (data.state === 'loading') return <p className="skeleton">Reading the Desk…</p>;
  if (data.state === 'error')
    return <Problem title="The Desk API did not answer." error={data.error} />;

  const { log, list } = data.data;
  const agents = list.agents;
  const counts = overviewCounts(agents, log.entries);
  const loaded = loadedFromLog(log);
  const c = census.state === 'ready' && census.data.served ? census.data.data : null;
  const censusServed = census.state === 'ready' && census.data.served;
  const drillServed = drill.state === 'ready' && drill.data.served;
  const answer = drill.state === 'ready' && drill.data.served ? drill.data.data : null;
  const record = answer?.record ?? null;
  const afterDrill = answer?.afterDrill ?? [];

  return (
    <>
      {SNAPSHOT ? <StartHere log={log} record={record} /> : null}
      <Eyebrow>Issuer console · KYAJPY</Eyebrow>
      <h1>Who may hold the token, and why.</h1>
      <p className="lede">
        Every agent wallet on the KYAJPY allow list was checked by this Desk first. Each decision,
        load and freeze is a line in a hash-chained evidence log.
      </p>

      <section className="figures" aria-label="Key figures">
        <Figure
          label="Agents listed"
          value={counts.listed}
          sub={
            <>
              {counts.refused} refused · {counts.frozen} frozen
            </>
          }
        />
        <Figure
          label="Loaded from treasury"
          value={yen(loaded.total)}
          sub={
            <>
              {loaded.count} {loaded.count === 1 ? 'load' : 'loads'}
              {loaded.earlierFake ? (
                <div className="sub-line">
                  {loaded.earlierFake} earlier FakeRail{' '}
                  {loaded.earlierFake === 1 ? 'load' : 'loads'} not counted
                </div>
              ) : null}
            </>
          }
        />
        <Figure
          label="Evidence log"
          value={log.chain.count}
          unit="entries"
          sub={
            <>
              <State tone={log.chain.ok ? 'ok' : 'bad'}>
                {log.chain.ok ? 'chain_intact' : `chain_broken_at_${log.chain.brokenAt ?? '?'}`}
              </State>
              <div className="sub-line">
                {counts.lastAnchor ? (
                  counts.lastAnchor.tx?.explorerUrl &&
                  !counts.lastAnchor.tx.explorerUrl.startsWith('fake://') ? (
                    <a
                      className="ext"
                      href={counts.lastAnchor.tx.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      anchored {jst(counts.lastAnchor.at).slice(0, 16)} ↗
                    </a>
                  ) : (
                    `anchored ${jst(counts.lastAnchor.at).slice(0, 16)}`
                  )
                ) : (
                  'head not anchored yet'
                )}
              </div>
            </>
          }
        />
        <Figure
          label="Registry census: would pass Tier 1"
          value={c ? groupDigits(String(c.summary.passTier1)) : '—'}
          unit={c ? `of ${groupDigits(String(c.summary.registered))}` : undefined}
          sub={
            c ? (
              <>
                {c.summary.passWithDedicatedWallet !== undefined
                  ? `${groupDigits(String(c.summary.passWithDedicatedWallet))} with a dedicated wallet`
                  : null}
                <div className="sub-line">checked {jst(c.finishedAt).slice(0, 10)}</div>
              </>
            ) : censusServed ? (
              'no census yet'
            ) : (
              'not served by the Desk yet'
            )
          }
        />
      </section>

      <section>
        <DrillPanel record={record} afterDrill={afterDrill} served={drillServed} />
      </section>

      <section>
        <div className="section-head">
          <h2>Agents</h2>
          <span className="meta">Select a row for the decision record</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Tier</th>
                <th>Status</th>
                <th className="secondary">Wallet</th>
                <th className="num">Balance</th>
                <th className="num secondary">Cap</th>
                <th className="secondary">Mandate expires</th>
              </tr>
            </thead>
            <tbody>
              {agents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="dim">
                    No agent has applied yet.
                  </td>
                </tr>
              ) : (
                agents.map((agent) => (
                  <tr
                    key={agent.agentId}
                    className="link"
                    onClick={go(agent.agentId)}
                    onKeyDown={(e) => e.key === 'Enter' && go(agent.agentId)()}
                    tabIndex={0}
                  >
                    <td className="wrap">
                      <a href={`#/agents/${agent.agentId}`}>
                        <span className="mono">#{agent.number}</span>{' '}
                        {agent.name ? (
                          <span>
                            {agent.name}
                            {agent.nameFromVerifiedCard ? null : (
                              <span className="tag warn">unverified</span>
                            )}
                          </span>
                        ) : registryRevocationFreeze(log.entries, agent.agentId) ? (
                          <span className="dim">revoked in registry</span>
                        ) : null}
                      </a>
                    </td>
                    <td>
                      <span className="mono">T{agent.tier}</span>{' '}
                      <span className="dim secondary-inline">{TIER_NAME[agent.tier]}</span>
                    </td>
                    <td>
                      <State tone={agent.status === 'active' ? 'ok' : 'bad'}>{agent.status}</State>
                    </td>
                    <td className="mono secondary" title={agent.wallet}>
                      {short(agent.wallet, 8, 6)}
                    </td>
                    <td className="num">
                      {'amount' in agent.balance ? (
                        yen(agent.balance.amount)
                      ) : (
                        <span className="dim">cannot read</span>
                      )}
                    </td>
                    <td className="num dim secondary">
                      {agent.tier === 3 ? 'receive only' : yen(agent.balanceCap)}
                    </td>
                    <td className="mono dim secondary">{jst(agent.expiresAt).slice(0, 10)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>Evidence log</h2>
          <span className="meta mono">
            head {short(log.chain.head, 10, 6)} · select a row for the full entry
          </span>
        </div>
        {/* The snapshot has no other page that lists every entry, so it shows them all. */}
        <EvidenceTable entries={[...log.entries].reverse().slice(0, SNAPSHOT ? undefined : 12)} />
      </section>
    </>
  );
}

const STEP_TONE: Record<StepState, Tone> = {
  not_run: 'none',
  running: 'info',
  done: 'info',
  finalized: 'ok',
  rejected_by_contract: 'bad',
  rejected_on_chain: 'bad',
  failed: 'bad',
};

/** Re-renders every 100 ms while `on`, for the elapsed clock. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

function DrillPanel({
  record,
  afterDrill,
  served,
}: {
  record: DrillRecord | null;
  afterDrill: unknown[];
  served: boolean;
}) {
  const copy = drillCopy();
  const byHand = byHandSteps(record, afterDrill);
  // Two clocks that look different on purpose. While the freeze is pending, a small gray clock
  // counts wall-clock time since the revocation. Once both block times are known, the measured
  // value replaces it at once, large, labelled "from block times". It is never counted up.
  const elapsedNow = drillView(record, Date.now()).latency.state === 'elapsed';
  const now = useNow(elapsedNow);
  const { latency, steps } = drillView(record, now);
  return (
    <div className="panel drill">
      <div className="drill-head">
        <div>
          <Eyebrow>The drill</Eyebrow>
          <h2>Steal the key, still can&apos;t spend KYAJPY.</h2>
          <p className="lede" style={{ marginTop: 6 }}>
            {copy.subtitle}
          </p>
        </div>
        {latency.state === 'measured' ? (
          <div className="latency measured" aria-label="Freeze time, from block times">
            <div className="value">{latency.seconds.toFixed(1)}s</div>
            <div className="label">revocation → freeze · from block times</div>
          </div>
        ) : latency.state === 'elapsed' ? (
          <div className="latency elapsed" aria-label="Time since revocation" aria-live="off">
            <div className="value">{latency.seconds.toFixed(1)}s</div>
            <div className="label">elapsed · freeze pending</div>
          </div>
        ) : (
          <div className="latency pending" aria-label="Freeze time not measured yet">
            <div className="value">—.—s</div>
            <div className="label">revocation → freeze</div>
          </div>
        )}
      </div>
      <ol className="steps">
        {steps.map((step) => (
          <li key={step.id}>
            <div className="what">
              {step.label}
              <small>{stepLine(step)}</small>
              {(byHand[step.id] ?? []).map((h) => (
                <small key={h.tx.hash} className="by-hand">
                  {h.line}{' '}
                  <a
                    className="ext mono"
                    href={h.tx.explorerUrl ?? explorerTx(h.tx.hash)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(h.tx.hash, 6, 4)} ↗
                  </a>
                </small>
              ))}
            </div>
            <div>
              <State tone={STEP_TONE[step.state]}>{step.state}</State>{' '}
              {step.tx?.hash ? (
                <a
                  className="ext mono"
                  href={step.tx.explorerUrl ?? explorerTx(step.tx.hash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {short(step.tx.hash, 6, 4)} ↗
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {record ? (
        <div className="notice mono">
          {record.rail === 'fake' ? 'Rehearsal on the fake rail: block times are local. ' : ''}
          Drill started {jst(record.startedAt)} · {record.status}
        </div>
      ) : (
        <div className="notice">
          {served
            ? 'No drill has run yet. When it runs, every step links to its transaction on CCDExplorer.'
            : 'The drill record is not available from the Desk yet.'}
        </div>
      )}
    </div>
  );
}

/**
 * Snapshot mode only: three numbered steps for a first visit, each one line with links to routes
 * and data the snapshot already has. No new claims or numbers.
 */
function StartHere({ log, record }: { log: EvidenceLog; record: DrillRecord | null }) {
  const meta = useLoad('snapshot:meta', () => api.snapshotMeta());
  const approved =
    meta.state === 'ready' ? meta.data.featured.find((f) => f.outcome === 'approved') : undefined;
  const freeze = startFreeze(log.entries, record?.agentId);
  // The payment the contract rejected after the freeze, if the drill record has its hash.
  const rejected = record?.steps.find((s) => s.id === 'attackerRetries')?.tx;
  const rejectedHref =
    rejected?.outcome === 'rejected' && rejected.hash
      ? (rejected.explorerUrl ?? explorerTx(rejected.hash))
      : undefined;
  return (
    <section className="start-here" aria-label="Start here">
      <Eyebrow>Start here</Eyebrow>
      <ol>
        <li>
          <span>Why an agent was let in:</span>{' '}
          {approved ? (
            <a className="ext" href={`#/apply/${approved.applicationId}`}>
              decision #{approved.seq} →
            </a>
          ) : (
            <span className="dim">no recorded approval in this snapshot</span>
          )}
        </li>
        <li>
          <span>A revocation stopped on chain: the drill.</span>{' '}
          {freeze ? (
            <a className="ext" href={`#/agents/${freeze.agentId ?? ''}`}>
              freeze #{freeze.seq} →
            </a>
          ) : null}
          {freeze && rejectedHref ? ', then ' : null}
          {rejectedHref ? (
            <a className="ext" href={rejectedHref} target="_blank" rel="noreferrer">
              the payment the contract rejected ↗
            </a>
          ) : null}
        </li>
        <li>
          <span>Check an agent yourself:</span>{' '}
          <a className="ext" href="#/check/1680">
            #1680 (listed) →
          </a>
          {', '}
          <a className="ext" href="#/check/1751">
            #1751 (frozen) →
          </a>
        </li>
      </ol>
    </section>
  );
}

/** The Desk's freeze entry for the drill's agent (the latest), or else the latest freeze. */
export function startFreeze(
  entries: readonly EvidenceLog['entries'][number][],
  agentId: string | undefined,
): { seq: number; agentId?: string } | undefined {
  const freezes = entries.filter((e) => e.kind === 'freeze');
  const e = (agentId ? freezes.filter((f) => f.agentId === agentId) : freezes).at(-1);
  return e ? { seq: e.seq, ...(e.agentId ? { agentId: e.agentId } : {}) } : undefined;
}
