import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api.js';
import type { Applied, Check, DecisionRecord, Refusal } from '../api.js';
import {
  SELF_SERVE,
  agentInputOk,
  approvedOn,
  curlExample,
  decisionFor,
  findBrowserWallet,
  loadFor,
  txRows,
} from '../apply.js';
import { isFakeTx } from '../evidence.js';
import { jst, short, tokenNumber, yenShort } from '../format.js';
import { Checks } from '../ui/Checks.js';
import { Eyebrow, State, useLoad } from '../ui/kit.js';

type Open = Extract<Applied, { ok: true }>;
type Decided = { record: DecisionRecord; seq: number; load?: { amount: string; hash: string } };

type Phase =
  | { at: 'form' }
  | { at: 'applying' }
  | { at: 'refused'; refusal: Refusal; step: 'apply' | 'complete' }
  | { at: 'challenge'; app: Open; signing: boolean; walletError?: string }
  | { at: 'decided'; app: Open; decided: Decided };

const WAIT_MS = 2_000;

/** Reads the decision and first load the Desk logged for this application. */
async function readDecision(app: Open): Promise<Decided | undefined> {
  const log = await api.evidence(app.agentId);
  const d = decisionFor(log.entries, app.applicationId);
  if (!d) return undefined;
  const load = loadFor(log.entries, app.applicationId);
  return { ...d, ...(load ? { load } : {}) };
}

export function Apply() {
  const [agent, setAgent] = useState('');
  const [phase, setPhase] = useState<Phase>({ at: 'form' });
  const log = useLoad('apply:log', () => api.evidence(), 10_000);
  const today = new Date().toISOString().slice(0, 10);
  const usedToday = log.state === 'ready' ? approvedOn(log.data.entries, today) : undefined;

  // While a challenge is open, the agent may sign it itself over HTTP: watch the log for the
  // decision on this application.
  const waitingFor = phase.at === 'challenge' && !phase.signing ? phase.app : undefined;
  useEffect(() => {
    if (!waitingFor) return;
    let live = true;
    const timer = setInterval(() => {
      readDecision(waitingFor).then(
        (decided) => {
          if (live && decided) setPhase({ at: 'decided', app: waitingFor, decided });
        },
        () => undefined,
      );
    }, WAIT_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [waitingFor]);

  const inputOk = agentInputOk(agent);

  async function onApply(e: FormEvent) {
    e.preventDefault();
    if (!inputOk) return;
    setPhase({ at: 'applying' });
    try {
      const r = await api.apply(agent.trim());
      setPhase(
        r.ok
          ? { at: 'challenge', app: r, signing: false }
          : { at: 'refused', refusal: r, step: 'apply' },
      );
    } catch (err) {
      setPhase({
        at: 'refused',
        step: 'apply',
        refusal: { ok: false, status: 0, error: `The Desk did not answer: ${String(err)}` },
      });
    }
  }

  async function signInBrowserWallet(app: Open) {
    setPhase({ at: 'challenge', app, signing: true });
    const fail = (walletError: string) =>
      setPhase({ at: 'challenge', app, signing: false, walletError });
    const wallet = await findBrowserWallet();
    if (!wallet) return fail('No Concordium Browser Wallet found in this browser.');
    let signature: unknown;
    try {
      const accounts = await wallet.requestAccounts();
      if (!accounts.includes(app.agentWallet)) {
        return fail(
          `The Browser Wallet has no account ${short(app.agentWallet, 8, 6)}. Only the agent wallet the registry names can sign.`,
        );
      }
      signature = await wallet.signMessage(app.agentWallet, app.challenge.message);
    } catch (err) {
      return fail(
        `The Browser Wallet did not sign: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    try {
      const r = await api.complete(app.applicationId, signature);
      if (!r.ok) return setPhase({ at: 'refused', refusal: r, step: 'complete' });
      const decided = (await readDecision(app).catch(() => undefined)) ?? {
        record: r.record,
        seq: r.evidence.seq,
      };
      setPhase({ at: 'decided', app, decided });
    } catch (err) {
      fail(`The Desk did not answer: ${String(err)}`);
    }
  }

  const appId =
    phase.at === 'challenge' || phase.at === 'decided' ? phase.app.applicationId : undefined;

  return (
    <>
      <Eyebrow>Self-serve · Tier 1 · Registered agent</Eyebrow>
      <h1>Apply for KYAJPY</h1>
      <p className="lede">
        An agent in the Concordium testnet Agent Registry can apply here. The Desk checks the
        registry, the badge and the agent wallet. If all checks pass, it adds the wallet to the
        KYAJPY allow list and makes a first load.
      </p>

      <dl className="limits">
        <div>
          <dt>First load</dt>
          <dd className="mono">{yenShort(SELF_SERVE.firstLoad)} per agent</dd>
        </div>
        <div>
          <dt>New agents</dt>
          <dd className="mono">
            {SELF_SERVE.maxNewAgentsPerDay} a day
            <span className="dim">
              {usedToday === undefined ? '' : ` · ${usedToday} approved today (UTC)`}
            </span>
          </dd>
        </div>
      </dl>

      <section className="grid-2 apply">
        <div>
          <form className="panel apply-form" onSubmit={(e) => void onApply(e)}>
            <label htmlFor="agent">Agent number or registry token id</label>
            <div className="field-row">
              <input
                id="agent"
                className="mono"
                inputMode="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="1679"
                value={agent}
                onChange={(e) => setAgent(e.target.value)}
                aria-invalid={agent !== '' && !inputOk}
                aria-describedby="agent-help"
              />
              <button
                className="primary"
                type="submit"
                disabled={!inputOk || phase.at === 'applying'}
              >
                {phase.at === 'applying' ? 'Applying…' : 'Apply'}
              </button>
            </div>
            <p id="agent-help" className="help">
              {agent !== '' && !inputOk
                ? 'Use the number, like 1679, or the 16-character token id.'
                : 'The agent wallet is the one the registry names for this agent.'}
            </p>
            <p className="help">
              This page never asks for a private key or seed phrase. The agent wallet signs a
              one-time challenge, in the Concordium Browser Wallet or in the agent itself.
            </p>
          </form>

          {phase.at === 'refused' ? (
            <RefusalView refusal={phase.refusal} step={phase.step} />
          ) : null}
          {phase.at === 'challenge' ? (
            <ChallengeView
              app={phase.app}
              signing={phase.signing}
              walletError={phase.walletError}
              onSign={() => void signInBrowserWallet(phase.app)}
            />
          ) : null}
          {phase.at === 'decided' ? <DecisionView app={phase.app} decided={phase.decided} /> : null}
        </div>

        <aside className="panel code-panel" aria-label="The same flow over HTTP">
          <Eyebrow>The same flow over HTTP</Eyebrow>
          <pre className="code">{curlExample(agent, appId)}</pre>
          <p className="help">
            The agent signs with its own key, in its own process. Only the signature reaches the
            Desk.
          </p>
        </aside>
      </section>
    </>
  );
}

function RefusalView({ refusal, step }: { refusal: Refusal; step: 'apply' | 'complete' }) {
  const checks = refusal.checks ?? [];
  return (
    <section className="result" role="status">
      <div className="section-head">
        <h2>Refused</h2>
        <span className="meta mono">{step === 'apply' ? 'at /kya/apply' : 'at /kya/complete'}</span>
      </div>
      <FailedLine checks={checks} fallback={refusal.error} />
      {checks.length ? <Checks checks={checks} /> : null}
    </section>
  );
}

function FailedLine({ checks, fallback }: { checks: readonly Check[]; fallback: string }) {
  const first = checks.find((c) => !c.passed);
  return (
    <p className="failed-line">
      {first ? (
        <>
          Failed <span className="mono">{first.id}</span>: {first.detail}
        </>
      ) : (
        fallback
      )}
    </p>
  );
}

function ChallengeView(props: {
  app: Open;
  signing: boolean;
  walletError?: string | undefined;
  onSign: () => void;
}) {
  const { app } = props;
  return (
    <section className="result">
      <div className="section-head">
        <h2>Sign the challenge</h2>
        <span className="meta mono">expires {jst(app.challenge.expiresAt)}</span>
      </div>
      <dl className="facts">
        <dt>Agent</dt>
        <dd>
          #{tokenNumber(app.agentId)} · {app.agentId}
        </dd>
        <dt>Agent wallet</dt>
        <dd>{app.agentWallet}</dd>
        <dt>Application</dt>
        <dd>{app.applicationId}</dd>
      </dl>
      <pre className="code challenge">{app.challenge.message}</pre>
      <div className="sign-row">
        <button className="secondary" type="button" onClick={props.onSign} disabled={props.signing}>
          {props.signing ? 'Waiting for the wallet…' : 'Sign in Browser Wallet'}
        </button>
        {!props.signing ? <State tone="none">waiting for a signature</State> : null}
      </div>
      {props.walletError ? (
        <p className="failed-line" role="alert">
          {props.walletError}
        </p>
      ) : null}
      <p className="help">
        Or the agent signs it and sends the signature to /kya/complete with application{' '}
        <span className="mono">{app.applicationId}</span>. The decision shows here when the Desk
        logs it.
      </p>
    </section>
  );
}

function DecisionView({ app, decided }: { app: Open; decided: Decided }) {
  const { record, seq } = decided;
  const approved = record.outcome === 'approved';
  const passed = record.checks.filter((c) => c.passed).length;
  const rows = approved ? txRows(record, decided.load) : [];
  return (
    <section className="result" role="status">
      <div className="section-head">
        <h2>
          <State tone={approved ? 'ok' : 'bad'}>{approved ? 'approved' : 'refused'}</State> Tier{' '}
          {record.tier}
        </h2>
        <span className="meta mono">
          {passed} / {record.checks.length} passed · decision #{seq}
        </span>
      </div>
      {approved ? (
        <>
          {rows.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>What</th>
                    <th className="num">Amount</th>
                    <th>Transaction</th>
                    <th className="secondary">Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.tx.hash}>
                      <td>{r.what}</td>
                      <td className="num">{r.amount ? yenShort(r.amount) : '—'}</td>
                      <td className="mono">
                        {isFakeTx(r.tx) ? (
                          <span className="dim">{short(r.tx.hash, 8, 6)} · fake rail</span>
                        ) : (
                          <a
                            className="ext"
                            href={r.tx.explorerUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {short(r.tx.hash, 8, 6)} ↗
                          </a>
                        )}
                      </td>
                      <td className="secondary">
                        <State tone={r.tx.outcome === 'success' ? 'ok' : 'bad'}>
                          {r.tx.outcome}
                        </State>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="help">
              No new transaction: the wallet was already on the allow list and loaded.
            </p>
          )}
        </>
      ) : (
        <FailedLine checks={record.checks} fallback="The Desk refused this application." />
      )}
      <Checks checks={record.checks} />
      {approved ? (
        <p>
          <a className="ext" href={`#/agents/${app.agentId}`}>
            Agent #{tokenNumber(app.agentId)} →
          </a>
        </p>
      ) : null}
    </section>
  );
}
