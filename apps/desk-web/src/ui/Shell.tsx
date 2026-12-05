import type { ReactNode } from 'react';
import { api } from '../api.js';
import { DESK_URL } from '../apply.js';
import { ccd2, jst } from '../format.js';
import { railTokenOf, railView } from '../rail.js';
import { SNAPSHOT } from '../snapshot.js';
import { State, useLoad } from './kit.js';

export function Shell({ route, children }: { route: string; children: ReactNode }) {
  const health = useLoad('health', api.health, 10_000);
  const h = health.state === 'ready' ? health.data : undefined;
  const status = useLoad('status', api.status, 10_000);
  const st = status.state === 'ready' && status.data.served ? status.data.data : null;
  // The rail as /kya/status reports it; /health's rail until the Desk serves /kya/status.
  const rail = st?.rail ?? h?.rail;
  const view = rail ? railView(rail, railTokenOf(st?.token)) : undefined;
  const meta = useLoad('snapshot:meta', () =>
    SNAPSHOT ? api.snapshotMeta() : Promise.resolve(null),
  );
  const taken = meta.state === 'ready' && meta.data ? meta.data.takenAt : undefined;
  return (
    <div className="shell">
      <aside className="rail">
        <div className="wordmark">
          KYA Desk <span className="mono">testnet</span>
        </div>
        <nav className="nav" aria-label="Main">
          <a href="#/" aria-current={route === 'overview' ? 'page' : undefined}>
            Overview
          </a>
          <a href="#/apply" aria-current={route === 'apply' ? 'page' : undefined}>
            Apply
          </a>
        </nav>
        <div className="rail-foot">
          <div>Issuer desk for KYAJPY</div>
          <div>A testnet demo</div>
          <div>
            {SNAPSHOT ? 'Snapshot, read-only' : `Desk API ${DESK_URL.replace(/^https?:\/\//, '')}`}
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          {SNAPSHOT ? (
            <State tone="info">snapshot</State>
          ) : health.state === 'error' ? (
            <State tone="bad">desk_unreachable</State>
          ) : h ? (
            <State tone="ok">desk_online</State>
          ) : (
            <State tone="none">connecting</State>
          )}
          {h ? <span className="chip">{h.network}</span> : null}
          {view ? (
            view.href ? (
              <a
                className="chip"
                href={view.href}
                target="_blank"
                rel="noreferrer"
                title="The token on CCDExplorer. Rail from GET /kya/status"
              >
                {view.label} ↗
              </a>
            ) : (
              <span
                className={`chip${view.tone === 'warn' ? ' chip-warn' : ''}`}
                title="Which token rail the Desk runs on, from GET /kya/status"
              >
                {view.label}
              </span>
            )
          ) : null}
          {st ? (
            <span className="chip mono dim" title={`Desk started ${st.startedAt}`}>
              build {st.commit.slice(0, 7)}
              {st.dirty ? ' · local changes' : ''}
            </span>
          ) : null}
          <span className="spacer" />
          {h?.sponsorBudget ? (
            <span className="chip" title={`Fee sponsor ${h.sponsorBudget.account}`}>
              fee sponsor {ccd2(h.sponsorBudget.balance)} CCD{h.sponsorBudget.low ? ' · low' : ''}
            </span>
          ) : null}
        </div>
        {SNAPSHOT ? (
          <p className="snapshot-note" role="note">
            <strong>Snapshot of the live Desk taken {taken ? jst(taken) : '…'}.</strong> Read-only:
            nothing here is sent to the Desk. The live Desk runs on the issuer&apos;s machine during
            the hackathon. On-chain entries link to CCDExplorer.
          </p>
        ) : null}
        {children}
      </main>
    </div>
  );
}
