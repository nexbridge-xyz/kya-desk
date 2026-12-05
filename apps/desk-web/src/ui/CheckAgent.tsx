import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { CheckQueue, NOT_CHECKED, agentIdFromInput, runSummary } from '../check-agent.js';
import type { AgentCheckRun, Checker } from '../check-agent.js';
import { jst, tokenNumber } from '../format.js';
import { Checks } from './Checks.js';
import { Eyebrow } from './kit.js';

type Phase =
  | { at: 'idle' }
  | { at: 'loading' }
  | { at: 'checking'; agentId: string }
  | { at: 'done'; run: AgentCheckRun; cached: boolean }
  | { at: 'error'; message: string };

/**
 * "Check an agent": the Desk's Tier 1 checks that need no keys, live from public testnet, in the
 * browser. Says which checks pass; never that the Desk would approve. The SDK loads on first use.
 */
export function CheckAgent({
  load,
  initial,
  children,
}: {
  load: () => Promise<Checker>;
  /** An agent number to fill in (from #/check/<number>); the check still runs only on click. */
  initial?: string;
  /** Shown under the input: in snapshot mode, the recorded decisions. */
  children?: ReactNode;
}) {
  const [input, setInput] = useState(initial ?? '');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (initial) field.current?.focus();
  }, [initial]);
  const [phase, setPhase] = useState<Phase>({ at: 'idle' });
  const queue = useRef<CheckQueue | undefined>(undefined);
  const agentId = agentIdFromInput(input);
  const busy = phase.at === 'loading' || phase.at === 'checking';

  async function onCheck(e: FormEvent) {
    e.preventDefault();
    if (!agentId || busy) return;
    try {
      if (!queue.current) {
        setPhase({ at: 'loading' });
        queue.current = new CheckQueue(await load());
      }
      setPhase({ at: 'checking', agentId });
      const { run, cached } = await queue.current.check(agentId);
      setPhase({ at: 'done', run, cached });
    } catch (err) {
      setPhase({
        at: 'error',
        message: `The public testnet endpoints did not answer: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  return (
    <section className="panel check-agent" aria-label="Check an agent">
      <Eyebrow>Read-only · live from testnet</Eyebrow>
      <h2>Check an agent</h2>
      <p className="help">
        Runs the Desk&apos;s Tier 1 checks that need no keys, in your browser, against public
        Concordium testnet endpoints. This is not an application: nothing is sent to the Desk and
        nothing is written to the evidence log.
      </p>
      <form onSubmit={(e) => void onCheck(e)}>
        <label htmlFor="check-agent">Agent number or registry token id</label>
        <div className="field-row">
          <input
            id="check-agent"
            ref={field}
            className="mono"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g. 1751"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-invalid={input !== '' && !agentId}
          />
          <button className="primary" type="submit" disabled={!agentId || busy}>
            {busy ? 'Checking…' : 'Check'}
          </button>
        </div>
        {input !== '' && !agentId ? (
          <p className="help">Use the number, like 1751, or the 16-character token id.</p>
        ) : null}
      </form>
      {children}

      {phase.at === 'loading' ? (
        <p className="help" role="status">
          Loading the Concordium SDK (about 2 MB, once)…
        </p>
      ) : null}
      {phase.at === 'checking' ? (
        <p className="help" role="status">
          Reading agent #{tokenNumber(phase.agentId)} from the registry and the badge service…
        </p>
      ) : null}
      {phase.at === 'error' ? (
        <p className="failed-line" role="status">
          {phase.message}
        </p>
      ) : null}
      {phase.at === 'done' ? <CheckResult run={phase.run} cached={phase.cached} /> : null}
    </section>
  );
}

export function CheckResult({ run, cached }: { run: AgentCheckRun; cached: boolean }) {
  return (
    <div className="check-result" role="status">
      <h3>
        #{tokenNumber(run.agentId)} · {runSummary(run)}
      </h3>
      <p className="meta mono checked-at">
        checked <span className="nowrap">{jst(run.checkedAt)}</span>
        {cached ? ' · shown again (one check a minute per agent)' : ''}
      </p>
      <Checks checks={run.checks} />
      {run.checks.some((c) => c.id === 'badge.valid' && !c.passed) ? (
        <p className="help">
          Result from Concordium&apos;s badge service (agent-registry-mcp.concordium.com).
        </p>
      ) : null}
      {run.stopped ? (
        <p className="help">
          Stopped at the first failed check: later checks were not run, to keep requests to the
          public endpoints low.
        </p>
      ) : null}
      <p className="help">Not checked here:</p>
      <ul className="not-checked">
        {NOT_CHECKED.map((n) => (
          <li key={n.id}>
            <span className="mono">{n.id}</span>: {n.why}
          </li>
        ))}
      </ul>
      <p className="note">
        Passing these checks does not mean the Desk would approve the agent. An application also
        needs the wallet challenge and the Desk&apos;s daily cap.
      </p>
    </div>
  );
}
