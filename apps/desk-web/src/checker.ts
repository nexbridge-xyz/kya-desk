/**
 * Where the "Check an agent" panel gets its checker: the live one, loaded only when someone runs
 * a check (it brings the Concordium SDK). Used in snapshot mode only (see pages/Apply.tsx).
 */
import type { Checker } from './check-agent.js';

export const loadChecker: (() => Promise<Checker>) | undefined = () =>
  import('./check-agent-live.js').then((m) => m.liveChecker());
