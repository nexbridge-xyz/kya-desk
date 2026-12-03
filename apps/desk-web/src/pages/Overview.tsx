import { agentIdsIn, api } from '../api.js';
import type { AgentView, EvidenceLog } from '../api.js';
import { DRILL_STEPS, asDrill } from '../drill.js';
import type { DrillRecord } from '../drill.js';
import { TIER_NAME, explorerTx, groupDigits, jst, short, tokenNumber, yen } from '../format.js';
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

/** Sum of decimal strings with two places, without floating point. */
function sumAmounts(amounts: string[]): string {
  const minor = amounts.reduce((s, a) => s + BigInt(a.replace('.', '')), 0n);
  const whole = minor / 100n;
  return `${whole}.${(minor % 100n).toString().padStart(2, '0')}`;
}

const go = (agentId: string) => () => {
  window.location.hash = `#/agents/${agentId}`;
};

export function Overview() {
  const data = useLoad('overview', loadOverview, 10_000);
  const census = useLoad('census', api.census);
  const drillFile = useLoad('drill', api.drill);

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

function DrillPanel({ drill, file }: { drill: DrillRecord | undefined; file: string | null }) {
  const byId = new Map((drill?.steps ?? []).map((s) => [s.id, s]));
  const seconds =
    drill?.freezeLatencyMs !== undefined ? (drill.freezeLatencyMs / 1000).toFixed(1) : undefined;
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
          <div className={`value ${seconds ? '' : 'pending'}`}>
            {seconds ? `${seconds}s` : '—.—s'}
          </div>
          <div className="label">revocation → freeze finalized</div>
        </div>
      </div>
      <ol className="steps">
        {DRILL_STEPS.map((step) => {
          const done = byId.get(step.id);
          const tx = done?.tx;
          return (
            <li key={step.id}>
              <div className="what">
                {step.label}
                <small>{step.expect}</small>
              </div>
              <div>
                {tx?.outcome === 'rejected' ? (
                  <State tone="bad">rejected_by_chain</State>
                ) : tx?.outcome === 'success' ? (
                  <State tone="ok">finalized</State>
                ) : done ? (
                  <State tone="info">recorded</State>
                ) : (
                  <State tone="none">not_run</State>
                )}{' '}
                {tx?.hash ? (
                  <a
                    className="ext mono"
                    href={tx.explorerUrl ?? explorerTx(tx.hash)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {short(tx.hash, 6, 4)} ↗
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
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
