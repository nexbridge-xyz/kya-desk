import { Fragment } from 'react';
import { agentTitle, api } from '../api.js';
import type { AgentView, Check, EvidenceLog } from '../api.js';
import { TIER_NAME, jst, share, tokenNumber, yen } from '../format.js';
import { Eyebrow, Problem, State, useLoad } from '../ui/kit.js';
import type { Load } from '../ui/kit.js';
import { denyWinsLine, tokenLabel, watchRows } from '../watch.js';
import { Checks } from '../ui/Checks.js';
import { EvidenceTable } from '../ui/EvidenceTable.js';
import { decisionOf, fakeRailBefore, loadRows } from '../evidence.js';
import { railTokenOf } from '../rail.js';
import type { RailToken } from '../rail.js';
import { SNAPSHOT } from '../snapshot.js';
import { loadChecker } from '../checker.js';

export function Agent({ agentId }: { agentId: string }) {
  const view = useLoad(`agent:${agentId}`, () => api.agent(agentId), 10_000);
  const log = useLoad(`log:${agentId}`, () => api.evidence(agentId), 10_000);
  const status = useLoad('status', api.status, 10_000);
  const st = status.state === 'ready' && status.data.served ? status.data.data : undefined;
  const rail = st?.rail;
  const token = railTokenOf(st?.token);

  if (view.state === 'loading')
    return <p className="skeleton">Reading agent #{tokenNumber(agentId)}…</p>;
  if (view.state === 'error')
    return (
      <>
        <a className="back" href="#/">
          ← Overview
        </a>
        {view.status === 404 ? (
          <NotListed agentId={agentId} log={log} />
        ) : (
          <Problem
            title={`Agent #${tokenNumber(agentId)} could not be read from the Desk.`}
            error={view.error}
          />
        )}
      </>
    );

  return (
    <AgentBody
      agentId={agentId}
      data={view.data}
      log={log}
      rail={rail}
      {...(token ? { railToken: token } : {})}
    />
  );
}

/**
 * An agent the Desk does not list: says so, and links its latest decision in the evidence log
 * (for example a refused application), if there is one.
 */
export function NotListed({ agentId, log }: { agentId: string; log: Load<EvidenceLog> }) {
  const latest =
    log.state === 'ready'
      ? log.data.entries.filter((e) => e.kind === 'decision' && e.agentId === agentId).at(-1)
      : undefined;
  const record = latest ? decisionOf(latest) : undefined;
  const applicationId = latest?.payload.applicationId;
  const outcome =
    record?.outcome === 'approved'
      ? 'approved'
      : record?.outcome === 'rejected'
        ? 'refused'
        : record?.outcome === 'already_listed'
          ? 'already listed'
          : (record?.outcome ?? 'decided');
  const what = latest
    ? `Decision #${latest.seq}, ${outcome} at Tier ${record?.tier ?? '?'}`
    : undefined;
  return (
    <section className="panel not-listed">
      <Eyebrow>Agent #{tokenNumber(agentId)}</Eyebrow>
      <h1>Not listed by this Desk</h1>
      {what ? (
        <p className="lede">
          Latest decision in the evidence log:{' '}
          {typeof applicationId === 'string' ? (
            <a className="ext" href={`#/apply/${applicationId}`}>
              {what} →
            </a>
          ) : (
            <a className="ext" href="#/">
              {what} (see the evidence log on the overview) →
            </a>
          )}
        </p>
      ) : log.state === 'ready' ? (
        <p className="lede">The evidence log has no decision for this agent.</p>
      ) : null}
      {SNAPSHOT && loadChecker ? (
        <p className="lede">
          <a className="ext" href={`#/check/${tokenNumber(agentId)}`}>
            Check #{tokenNumber(agentId)} live →
          </a>
        </p>
      ) : null}
    </section>
  );
}

/**
 * The agent page once the Desk has answered: pure rendering of the Desk's agent view and log, so
 * a test can render it for each tier (test/agent-page.test.ts).
 */
export function AgentBody({
  agentId,
  data,
  log,
  rail,
  railToken,
}: {
  agentId: string;
  data: AgentView;
  log: Load<EvidenceLog>;
  /** The Desk's rail (GET /kya/status); the balance read's rail when absent. */
  rail?: string;
  /** The rail's token (GET /kya/status), to name the contract a balance was read from. */
  railToken?: RailToken;
}) {
  const { agent, balance, decision, watch } = data;
  const railKind = rail ?? ('amount' in balance ? balance.rail : undefined);
  const token = tokenLabel(railKind);
  const title = agentTitle(data);
  const record = (
    decision?.payload as { record?: { checks?: Check[]; outcome?: string } } | undefined
  )?.record;
  const checks = record?.checks ?? [];
  const passed = checks.filter((c) => c.passed).length;
  const receiveOnly = agent.tier === 3;
  const entries = log.state === 'ready' ? log.data.entries : [];
  const loads = loadRows(entries, agent.limits.dailyLoad);
  const notes = [...new Map(loads.flatMap((l) => l.notes).map((n) => [n.seq, n])).values()];
  // Loads before the switch away from FakeRail ran on the test double: a divider marks the switch.
  const switchSeq = fakeRailBefore(entries);
  const switchEntry = entries.find((e) => e.seq === switchSeq);
  const onRail = loads.filter((l) => switchSeq === undefined || l.seq > switchSeq).length;
  const onFake = loads.length - onRail;
  const railName =
    railKind === 'cis2' ? 'on the contract token' : railKind === 'plt' ? 'on KYAJPY' : '';
  const contract = railToken?.contract;
  const readFrom =
    balance && 'amount' in balance && balance.rail === 'cis2' && contract
      ? `contract <${contract.index},${contract.subindex}>`
      : 'amount' in balance
        ? `the ${balance.rail} rail`
        : '';

  return (
    <>
      <a className="back" href="#/">
        ← Overview
      </a>
      <Eyebrow>
        Agent #{tokenNumber(agentId)} · Tier {agent.tier} · {TIER_NAME[agent.tier]}
      </Eyebrow>
      <div className="agent-title">
        <h1>
          <span className="mono">{title.number}</span>
          {title.name ? <> · {title.name}</> : null}
        </h1>
        {title.unverified ? (
          <span
            className="tag warn"
            title="The card's bytes did not match the hash pinned in the registry, so its name is not verified."
          >
            unverified
          </span>
        ) : null}
        <State tone={agent.status === 'active' ? 'ok' : 'bad'}>{agent.status}</State>
      </div>
      <p className="mono dim agent-id">
        <span className="agent-id-label">registry token id</span> {agentId}
      </p>
      <p className="lede">
        {/* One time per decision: when the decision entry was written to the log. */}
        Approved {decision ? jst(decision.at) : jst(agent.approvedAt)}, decision #
        {agent.lastDecision.seq} in the evidence log.
      </p>

      <section className="grid-2">
        <div className="panel">
          <Eyebrow>{token} balance</Eyebrow>
          {'amount' in balance ? (
            <>
              <div className="balance">
                <span className="yen">¥</span>
                {yen(balance.amount).slice(1)}
              </div>
              {receiveOnly ? (
                <p className="dim" style={{ margin: '10px 0 0' }}>
                  Receive only. The Desk never loads a Tier 3 account.
                </p>
              ) : (
                <div className="meter">
                  <div
                    className="bar"
                    role="img"
                    aria-label={`Balance is ${Math.round(share(balance.amount, agent.limits.balanceCap) * 100)}% of the cap`}
                  >
                    <div
                      className="fill"
                      style={{ width: `${share(balance.amount, agent.limits.balanceCap) * 100}%` }}
                    />
                  </div>
                  <div className="row">
                    <span>¥0</span>
                    <span>cap {yen(agent.limits.balanceCap)}</span>
                  </div>
                </div>
              )}
              <p className="dim mono" style={{ fontSize: 'var(--fs-mono)', margin: '14px 0 0' }}>
                read {jst(balance.readAt)} from {readFrom}
                {balance.rail === 'fake' ? ' (not on chain until KYAJPY is issued)' : ''}
              </p>
            </>
          ) : (
            <Problem title="The balance could not be read." error={balance.error} />
          )}
        </div>

        <div className="panel">
          <Eyebrow>{receiveOnly ? 'Accounts' : 'Mandate and accounts'}</Eyebrow>
          <dl className="facts">
            <dt>Agent wallet</dt>
            <dd>{agent.agentWallet}</dd>
            <dt>Owner account</dt>
            <dd>{agent.ownerAccount}</dd>
            {!receiveOnly ? (
              <>
                <dt>Balance cap</dt>
                <dd>{yen(agent.limits.balanceCap)}</dd>
                <dt>Daily load</dt>
                <dd>
                  {agent.limits.dailyLoad
                    ? yen(agent.limits.dailyLoad)
                    : 'none: Tier 1 gets only the first load'}
                </dd>
              </>
            ) : null}
            <dt>Expires</dt>
            <dd>{jst(agent.limits.expiresAt)}</dd>
            {agent.mandateHash ? (
              <>
                <dt>Mandate hash</dt>
                <dd>{agent.mandateHash}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>{SNAPSHOT ? 'Status at snapshot' : 'Live status'}</h2>
          <span className="meta mono">
            {watch
              ? `watcher checked ${jst(watch.checkedAt)}`
              : SNAPSHOT
                ? 'no watcher reading in this snapshot'
                : 'watcher has not checked yet'}
          </span>
        </div>
        <dl className="live">
          {watchRows(watch, receiveOnly, railKind)
            .map((r) =>
              // A static snapshot never checks again: "checking" becomes "not in snapshot".
              SNAPSHOT && !watch ? { ...r, value: 'not in snapshot' } : r,
            )
            .map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd>
                  <State tone={r.tone}>{r.value}</State>
                </dd>
              </div>
            ))}
        </dl>
        {SNAPSHOT && !watch && loadChecker ? (
          <p className="help">
            The snapshot has no watcher reading for this agent.{' '}
            <a className="ext" href={`#/check/${tokenNumber(agentId)}`}>
              Check #{tokenNumber(agentId)} live →
            </a>
          </p>
        ) : null}
        {watch?.denyListed === true && watch.allowListed === true && denyWinsLine(railKind) ? (
          <p className="help deny-wins">{denyWinsLine(railKind)}</p>
        ) : null}
      </section>

      <section>
        <div className="section-head">
          <h2>Tier {agent.tier} checks</h2>
          <span className="meta mono">
            {passed} / {checks.length} passed · {record?.outcome ?? 'no record'}
          </span>
        </div>
        {checks.some((c) => c.id.startsWith('owner.')) ? (
          <p className="note">
            Identity attributes come from the testnet identity provider and are invented.
          </p>
        ) : null}
        <Checks checks={checks} />
      </section>

      {!receiveOnly ? (
        <section>
          <div className="section-head">
            <h2>Loads from the treasury</h2>
            <span className="meta">
              {onFake && railName
                ? `${onRail} ${onRail === 1 ? 'load' : 'loads'} ${railName} · ${onFake} on FakeRail before the switch`
                : `${loads.length} ${loads.length === 1 ? 'load' : 'loads'}`}
              {agent.limits.dailyLoad ? ` · daily load ${yen(agent.limits.dailyLoad)}` : ''}
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="num">Seq</th>
                  <th className="secondary">Time</th>
                  <th className="num">Amount</th>
                  <th className="secondary">Transaction</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {loads.map((l, i) => (
                  <Fragment key={l.seq}>
                    {switchSeq !== undefined &&
                    l.seq < switchSeq &&
                    (i === 0 || loads[i - 1]!.seq > switchSeq) ? (
                      <tr className="divider">
                        <td colSpan={5}>
                          <span className="mono">
                            #{switchSeq} · rail switch
                            {switchEntry ? ` · ${jst(switchEntry.at)}` : ''}
                          </span>
                          <span className="divider-text">
                            Loads below ran on FakeRail, a test double, not on chain.
                          </span>
                        </td>
                      </tr>
                    ) : null}
                    <tr className={l.aboveDailyLoad ? 'flagged' : undefined}>
                      <td className="num">{l.seq}</td>
                      <td className="mono dim secondary">{jst(l.at)}</td>
                      <td className="num">{yen(l.amount)}</td>
                      <td className="mono secondary">
                        {l.tx?.hash ? (
                          l.tx.explorerUrl && !l.tx.explorerUrl.startsWith('fake://') ? (
                            <a
                              className="ext"
                              href={l.tx.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {l.tx.hash.slice(0, 16)}… ↗
                            </a>
                          ) : (
                            <span className="dim" title="FakeRail: this hash is not on chain">
                              {l.tx.hash.slice(0, 16)}… <span className="tag dim">FakeRail</span>
                            </span>
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="wrap">
                        {l.aboveDailyLoad ? (
                          <span className="tag warn">above daily load</span>
                        ) : null}
                        {l.notes.map((n) => (
                          <button
                            key={n.seq}
                            type="button"
                            className="note-link"
                            onClick={() =>
                              document
                                .getElementById(`note-${n.seq}`)
                                ?.scrollIntoView({ block: 'center' })
                            }
                          >
                            explained in #{n.seq} ↓
                          </button>
                        ))}
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {notes.map((n) => (
            <aside key={n.seq} className="annotation" id={`note-${n.seq}`}>
              <div className="eyebrow">
                Annotation #{n.seq} · {jst(n.at)}
              </div>
              <p>{typeof n.payload.text === 'string' ? n.payload.text : ''}</p>
            </aside>
          ))}
        </section>
      ) : null}

      <section>
        <div className="section-head">
          <h2>Evidence for this agent</h2>
        </div>
        {log.state === 'ready' ? (
          <EvidenceTable entries={[...log.data.entries].reverse()} showAgent={false} />
        ) : log.state === 'error' ? (
          <Problem title="The evidence log could not be read." error={log.error} />
        ) : (
          <p className="skeleton">Reading…</p>
        )}
      </section>
    </>
  );
}
