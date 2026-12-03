import { agentIdsIn, api } from '../api.js';
import type { AgentView, EvidenceLog } from '../api.js';
import { useEffect, useState } from 'react';
import { asDrill, drillView } from '../drill.js';
import type { DrillRecord, StepState } from '../drill.js';
import {
  TIER_NAME,
  explorerTx,
  groupDigits,
  jst,
  short,
  sumAmounts,
  tokenNumber,
  yen,
} from '../format.js';
import type { Tone } from '../ui/kit.js';
import { Eyebrow, Figure, Problem, State, kindTone, useLoad } from '../ui/kit.js';

interface OverviewData {
  log: EvidenceLog;
  agents: AgentView[];
}

async function loadOverview(): Promise<OverviewData> {
  const log = await api.evidence();
  const agents = await Promise.all(
    agentIdsIn(log).map((id) => api.agent(id).catch(() => undefined)),
  );
  return { log, agents: agents.filter((a): a is AgentView => a !== undefined) };
}

const go = (agentId: string) => () => {
  window.location.hash = `#/agents/${agentId}`;
};

export function Overview() {
  const data = useLoad('overview', loadOverview, 10_000);
  const census = useLoad('census', api.census);
  // Polled every 2 s, so a drill in progress shows up while it runs.
  const drillFile = useLoad('drill', api.drill, 2_000);

  if (data.state === 'loading') return <p className="skeleton">Reading the Desk…</p>;
  if (data.state === 'error')
    return <Problem title="The Desk API did not answer." error={data.error} />;

  const { log, agents } = data.data;
  const listed = agents.filter((a) => a.agent.status === 'active');
  const loaded = sumAmounts(agents.flatMap((a) => a.agent.loads.map((l) => l.amount)));
  const c = census.state === 'ready' ? census.data : undefined;
  const drill = drillFile.state === 'ready' ? asDrill(drillFile.data.body) : undefined;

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
          value={yen(loaded)}
          sub={`${agents.reduce((n, a) => n + a.agent.loads.length, 0)} loads`}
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
          value={c?.body ? groupDigits(String(c.body.summary.passTier1)) : '—'}
          unit={c?.body ? `of ${groupDigits(String(c.body.summary.registered))}` : undefined}
          sub={c?.body ? `checked ${jst(c.body.finishedAt)}` : 'no census yet'}
        />
      </section>

      <section>
        <DrillPanel drill={drill} file={drillFile.state === 'ready' ? drillFile.data.file : null} />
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
                agents.map(({ agent, balance }) => (
                  <tr
                    key={agent.agentId}
                    className="link"
                    onClick={go(agent.agentId)}
                    onKeyDown={(e) => e.key === 'Enter' && go(agent.agentId)()}
                    tabIndex={0}
                  >
                    <td>
                      <a href={`#/agents/${agent.agentId}`} className="mono">
                        #{tokenNumber(agent.agentId)}
                      </a>
                    </td>
                    <td>
                      <span className="mono">T{agent.tier}</span>{' '}
                      <span className="dim">{TIER_NAME[agent.tier]}</span>
                    </td>
                    <td>
                      <State tone={agent.status === 'active' ? 'ok' : 'bad'}>{agent.status}</State>
                    </td>
                    <td className="mono" title={agent.agentWallet}>
                      {short(agent.agentWallet, 8, 6)}
                    </td>
                    <td className="num">
                      {'amount' in balance ? (
                        yen(balance.amount)
                      ) : (
                        <span className="dim">unread</span>
                      )}
                    </td>
                    <td className="num dim">
                      {agent.tier === 3 ? 'receive only' : yen(agent.limits.balanceCap)}
                    </td>
                    <td className="mono dim">{jst(agent.limits.expiresAt).slice(0, 10)}</td>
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
  recorded: 'info',
  finalized: 'ok',
  rejected_by_chain: 'bad',
};

/** Re-renders every 100 ms while `on`, for a counter that runs in real time. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

function DrillPanel({ drill, file }: { drill: DrillRecord | undefined; file: string | null }) {
  // The counter runs only between the revocation and the finalized freeze; a stored result is
  // shown at once, never counted up.
  const running = drillView(drill, Date.now()).latency.state === 'running';
  const now = useNow(running);
  const { latency, steps } = drillView(drill, now);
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
        <div className="latency" aria-label="Seconds from revocation to finalized freeze">
          <div className={`value ${latency.state === 'measured' ? '' : 'pending'}`}>
            {latency.state === 'pending' ? '—.—s' : `${latency.seconds.toFixed(1)}s`}
          </div>
          <div className="label">
            {latency.state === 'running'
              ? 'since revocation · freeze pending'
              : 'revocation → freeze finalized'}
          </div>
        </div>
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
      {file ? (
        <div className="notice mono">Read from {file}</div>
      ) : (
        <div className="notice">
          No drill has run yet. It runs in Phase 3 (12/5); this panel then reads its evidence file,
          with a CCDExplorer link for every step.
        </div>
      )}
    </div>
  );
}
