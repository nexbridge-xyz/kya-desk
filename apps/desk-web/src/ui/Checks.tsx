import type { Check } from '../api.js';
import { State } from './kit.js';

/** The numbered check list, as on the agent page and the apply page. */
export function Checks({ checks }: { checks: readonly Check[] }) {
  return (
    <ol className="checks">
      {checks.map((c, i) => (
        <li key={`${c.id}-${i}`} className={c.passed ? undefined : 'failed'}>
          <span className="n">{String(i + 1).padStart(2, '0')}</span>
          <span>
            <span className="id">{c.id}</span>
            <span className="detail">{c.detail}</span>
          </span>
          <State tone={c.passed ? 'ok' : 'bad'}>{c.passed ? 'passed' : 'failed'}</State>
        </li>
      ))}
    </ol>
  );
}
