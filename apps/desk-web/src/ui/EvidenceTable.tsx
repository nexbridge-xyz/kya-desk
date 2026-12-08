import { Fragment, useState } from 'react';
import type { EvidenceEntry } from '../api.js';
import type { LabelledLink } from '../evidence.js';
import {
  entrySummary,
  fakeRailBefore,
  labelledLinks,
  loadTxHashes,
  railSwitchOf,
  realTxsOnFakeRail,
} from '../evidence.js';
import { railView } from '../rail.js';
import { jst, short, tokenNumber } from '../format.js';
import { State, kindTone } from './kit.js';

/**
 * The evidence log, newest first. Each row says what the entry did; a click opens the full entry
 * as JSON. `showAgent` is off on an agent's own page. Columns marked secondary drop on narrow screens.
 *
 * Entries before the switch away from the fake rail are tagged FakeRail: their simulated token
 * steps are never linked, but real testnet transactions they name (owner-proof anchors) are, each
 * labelled as such. Later entries link their transactions on CCDExplorer, each named for what it
 * did (the first in the row, all when opened).
 */
export function EvidenceTable({
  entries,
  showAgent = true,
}: {
  entries: readonly EvidenceEntry[];
  showAgent?: boolean;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const cols = showAgent ? 6 : 5;
  const toggle = (seq: number) => setOpen((o) => (o === seq ? null : seq));
  const fakeBefore = fakeRailBefore(entries);
  const loadTxs = loadTxHashes(entries);
  return (
    <div className="table-wrap">
      <table className="evidence">
        <thead>
          <tr>
            <th className="num">Seq</th>
            <th className="secondary">Time</th>
            <th>Kind</th>
            {showAgent ? <th className="secondary">Agent</th> : null}
            <th>What it did</th>
            <th className="secondary">Entry hash</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => {
            const accent = kindTone(e.kind) === 'bad';
            const fake = fakeBefore !== undefined && e.seq < fakeBefore;
            const real = fake ? realTxsOnFakeRail(e) : [];
            const links = fake ? [] : labelledLinks(e, loadTxs);
            const isOpen = open === e.seq;
            const sw = railSwitchOf(e);
            if (sw) {
              // A divider: the table is newest first, so the entries below ran on the old rail.
              return (
                <Fragment key={e.seq}>
                  <tr
                    id={`entry-${e.seq}`}
                    className={`divider link${isOpen ? ' open' : ''}`}
                    onClick={() => toggle(e.seq)}
                    onKeyDown={(k) => (k.key === 'Enter' || k.key === ' ') && toggle(e.seq)}
                    tabIndex={0}
                    aria-expanded={isOpen}
                  >
                    <td colSpan={cols}>
                      <span className="mono">
                        #{e.seq} · rail switch · {jst(e.at)}
                      </span>
                      <span className="divider-text">
                        From here the token steps run on {railView(sw.to, sw.token).name}. Entries
                        below ran on {railView(sw.from).name}, and their listings (
                        {sw.endedListings.length}) ended here.
                      </span>
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr className="entry-json">
                      <td colSpan={cols}>
                        <pre>{JSON.stringify(e, null, 2)}</pre>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            }
            return (
              <Fragment key={e.seq}>
                <tr
                  id={`entry-${e.seq}`}
                  className={`link${accent ? ' accent' : ''}${isOpen ? ' open' : ''}`}
                  onClick={() => toggle(e.seq)}
                  onKeyDown={(k) => (k.key === 'Enter' || k.key === ' ') && toggle(e.seq)}
                  tabIndex={0}
                  aria-expanded={isOpen}
                >
                  <td className="num">{e.seq}</td>
                  <td className="mono dim secondary">{jst(e.at)}</td>
                  <td>
                    <State tone={kindTone(e.kind)}>{e.kind}</State>
                  </td>
                  {showAgent ? (
                    <td className="mono secondary">
                      {e.agentId ? `#${tokenNumber(e.agentId)}` : '—'}
                    </td>
                  ) : null}
                  <td className="summary">
                    <Summary entry={e} fake={fake} links={links} real={real} />
                  </td>
                  <td className="mono dim secondary">{short(e.hash, 10, 4)}</td>
                </tr>
                {isOpen ? (
                  <tr className="entry-json">
                    <td colSpan={cols}>
                      {links.length ? (
                        <p className="entry-links">
                          On CCDExplorer:{' '}
                          {links.map((l) => (
                            <a
                              key={l.hash}
                              className="ext mono"
                              href={l.href}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {l.label} {short(l.hash, 8, 4)} ↗
                            </a>
                          ))}
                        </p>
                      ) : fake ? (
                        <p className="entry-links dim">
                          FakeRail: this entry&apos;s token steps ran on a test double, not on
                          chain.
                          {real.length ? ' Real testnet transactions:' : ''}
                          {real.map((l) => (
                            <a
                              key={l.hash}
                              className="ext mono"
                              href={l.href}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {l.label} {short(l.hash, 8, 4)} ↗
                            </a>
                          ))}
                        </p>
                      ) : null}
                      <pre>{JSON.stringify(e, null, 2)}</pre>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** What the entry did, then FakeRail or its first transaction on CCDExplorer. */
function Summary({
  entry,
  fake,
  links,
  real,
}: {
  entry: EvidenceEntry;
  fake: boolean;
  links: readonly LabelledLink[];
  real: readonly LabelledLink[];
}) {
  const text = entrySummary(entry);
  const first = links[0];
  return (
    <>
      {text}
      {fake ? <span className="tag dim">FakeRail</span> : null}
      {real.map((l) => (
        <a
          key={l.hash}
          className="ext tx-link"
          href={l.href}
          target="_blank"
          rel="noreferrer"
          onClick={(ev) => ev.stopPropagation()}
          title={`Transaction ${l.hash} on CCDExplorer: real, on Concordium testnet`}
        >
          {l.label} ↗
        </a>
      ))}
      {first ? (
        <a
          className="ext tx-link"
          href={first.href}
          target="_blank"
          rel="noreferrer"
          onClick={(ev) => ev.stopPropagation()}
          title={`${first.label}: transaction ${first.hash} on CCDExplorer`}
        >
          {first.label} ↗{links.length > 1 ? ` +${links.length - 1}` : ''}
        </a>
      ) : null}
    </>
  );
}
