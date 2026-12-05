/**
 * Where the "Check an agent" panel gets its checker: the live one, loaded only when someone runs
 * a check (it brings the Concordium SDK). Used in snapshot mode only (see pages/Apply.tsx).
 */
import { api } from './api.js';
import type { Checker } from './check-agent.js';
import { railTokenOf } from './rail.js';

/** The contract token's address, from the snapshot's /kya/status, for the list reads. */
async function contractToken() {
  const st = await api.status().catch(() => undefined);
  const data = st?.served ? st.data : undefined;
  return data?.rail === 'cis2' ? railTokenOf(data.token)?.contract : undefined;
}

export const loadChecker: (() => Promise<Checker>) | undefined = async () => {
  const [m, token] = await Promise.all([import('./check-agent-live.js'), contractToken()]);
  return m.liveChecker(token);
};
