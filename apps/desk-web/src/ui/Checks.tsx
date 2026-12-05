import type { Check } from '../api.js';
import { State } from './kit.js';
import { jst } from '../format.js';

/** ISO date-times inside a check's text ("2026-12-05T05:08:07.341+00:00"), shown as the page shows times. */
const ISO_TIME = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;

export function readableTimes(text: string): string {
  return text.replace(ISO_TIME, (iso) => jst(iso));
}

/**
 * A passed check that only notes something, not a requirement met: at Tier 1 the Desk does not
 * require a dedicated wallet, so wallet.dedicated passes with "Noted: ... the owner's own
 * account". Most registry agents use the owner's account, so it shows as a note with a neutral
 * dot. It still counts as passed, as the Desk counts it.
 */
export function isNote(c: Check): boolean {
  return c.passed && c.detail.startsWith('Noted:');
}

/** The numbered check list, as on the agent page and the apply page. */
export function Checks({ checks }: { checks: readonly Check[] }) {
  return (
    <ol className="checks">
      {checks.map((c, i) => (
        <li key={`${c.id}-${i}`} className={c.passed ? undefined : 'failed'}>
          <span className="n">{String(i + 1).padStart(2, '0')}</span>
          <span>
            <span className="id">{c.id}</span>
            <span className="detail">{readableTimes(c.detail)}</span>
          </span>
          {isNote(c) ? (
            <State tone="none">passed · note</State>
          ) : (
            <State tone={c.passed ? 'ok' : 'bad'}>{c.passed ? 'passed' : 'failed'}</State>
          )}
        </li>
      ))}
    </ol>
  );
}
