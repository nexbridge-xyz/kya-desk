import { useEffect, useState } from 'react';
import { api, loadedFromLog } from '../api.js';
import type { AgentsList, EvidenceLog } from '../api.js';
import { drillView } from '../drill.js';
import type { DrillRecord, StepState } from '../drill.js';
import { TIER_NAME, explorerTx, groupDigits, jst, short, tokenNumber, yen } from '../format.js';
import type { Tone } from '../ui/kit.js';
import { Eyebrow, Figure, Problem, State, kindTone, useLoad } from '../ui/kit.js';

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
  const listed = agents.filter((a) => a.status === 'active');
  const loaded = loadedFromLog(log);
  const c = census.state === 'ready' && census.data.served ? census.data.data : null;
  const censusServed = census.state === 'ready' && census.data.served;
  const drillServed = drill.state === 'ready' && drill.data.served;
  const record = drill.state === 'ready' && drill.data.served ? drill.data.data : null;

  return (
    <>
      <Eyebrow>Issuer console · KYAJPY</Eyebrow>
      <h1>Who may hold the token, and why.</h1>
      <p className="lede">
        Every agent wallet on the KYAJPY allow list was checked by this Desk first. Each decision,
        load and freeze is a line in a hash-chained evidence log.
      </p>

      <section className="figures" aria-label="Key figures">
        <Figure label="Agents listed" value={listed.length} sub={`${agents.length} decided`} />
        <Figure
          label="Loaded from treasury"
          value={yen(loaded.total)}
          sub={`${loaded.count} loads`}
        />
        <Figure
          label="Evidence log"
          value={log.chain.count}
          unit="entries"
          sub={
            <State tone={log.chain.ok ? 'ok' : 'bad'}>
              {log.chain.ok ? 'chain_intact' : `chain_broken_at_${log.chain.brokenAt ?? '?'}`}
            </State>
          }
        />
        <Figure
          label="Registry census: would pass Tier 1"
          value={c ? groupDigits(String(c.summary.passTier1)) : '—'}
          unit={c ? `of ${groupDigits(String(c.summary.registered))}` : undefined}
          sub={
            c
              ? `checked ${jst(c.finishedAt)}`
              : censusServed
                ? 'no census yet'
                : 'not served by the Desk yet'
          }
        />
      </section>

      <section>
        <DrillPanel record={record} served={drillServed} />
      </section>

      <section>
        <div className="section-head">
          <h2>Agents</h2>
          <span className="meta">Click a row for the decision record</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Tier</th>
                <th>Status</th>
                <th>Wallet</th>
                <th className="num">Balance</th>
                <th className="num">Cap</th>
                <th>Mandate expires</th>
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
                    <td>
                      <a href={`#/agents/${agent.agentId}`}>
                        <span className="mono">#{agent.number}</span>{' '}
                        {agent.name ? (
                          <span>
                            {agent.name}
                            {agent.nameFromVerifiedCard ? null : (
                              <span className="tag warn">unverified</span>
                            )}
                          </span>
                        ) : null}
                      </a>
                    </td>
                    <td>
                      <span className="mono">T{agent.tier}</span>{' '}
                      <span className="dim">{TIER_NAME[agent.tier]}</span>
                    </td>
                    <td>
                      <State tone={agent.status === 'active' ? 'ok' : 'bad'}>{agent.status}</State>
                    </td>
                    <td className="mono" title={agent.wallet}>
                      {short(agent.wallet, 8, 6)}
                    </td>
                    <td className="num">
                      {'amount' in agent.balance ? (
                        yen(agent.balance.amount)
                      ) : (
                        <span className="dim">cannot read</span>
                      )}
                    </td>
                    <td className="num dim">
                      {agent.tier === 3 ? 'receive only' : yen(agent.balanceCap)}
                    </td>
                    <td className="mono dim">{jst(agent.expiresAt).slice(0, 10)}</td>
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
          <span className="meta mono">head {short(log.chain.head, 10, 6)}</span>
        </div>
        <EvidenceTable entries={[...log.entries].reverse().slice(0, 12)} />
      </section>
    </>
  );
}

export function EvidenceTable({ entries }: { entries: EvidenceLog['entries'] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th className="num">Seq</th>
            <th>Time</th>
            <th>Kind</th>
            <th>Agent</th>
            <th>Entry hash</th>
            <th>Previous</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.seq}>
              <td className="num">{e.seq}</td>
              <td className="mono dim">{jst(e.at)}</td>
              <td>
                <State tone={kindTone(e.kind)}>{e.kind}</State>
              </td>
              <td className="mono">{e.agentId ? `#${tokenNumber(e.agentId)}` : '—'}</td>
              <td className="mono">{short(e.hash, 10, 4)}</td>
              <td className="mono dim">{short(e.prevHash, 10, 4)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const STEP_TONE: Record<StepState, Tone> = {
  not_run: 'none',
  running: 'info',
  done: 'info',
  finalized: 'ok',
  rejected_by_chain: 'bad',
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

function DrillPanel({ record, served }: { record: DrillRecord | null; served: boolean }) {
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
          <h2>Steal the key, still can&apos;t spend.</h2>
          <p className="lede" style={{ marginTop: 6 }}>
            The attacker holds the agent&apos;s private key. After the owner revokes the agent, the
            chain itself refuses the wallet&apos;s transfers, in any app.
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
              <small>{step.expect}</small>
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
            ? 'No drill has run yet. It runs in Phase 3 (12/5), with a CCDExplorer link for every step.'
            : 'The Desk does not serve the drill record yet (GET /kya/drill).'}
        </div>
      )}
    </div>
  );
}
