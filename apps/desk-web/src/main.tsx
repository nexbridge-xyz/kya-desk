import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './tokens.css';
import './app.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Agent } from './pages/Agent.js';
import { Apply } from './pages/Apply.js';
import { Overview } from './pages/Overview.js';
import { Shell } from './ui/Shell.js';

/**
 * Hash routes: #/, #/apply, #/apply/<applicationId> (an application's logged decision, read
 * back from the evidence log: GET only, nothing is applied), #/check/<number> (snapshot mode: the
 * apply page with the "Check an agent" panel filled in; it still runs only on click) and
 * #/agents/<16 hex>.
 */
function parse(
  hash: string,
):
  | { page: 'overview' }
  | { page: 'apply'; replay?: string; check?: string }
  | { page: 'agent'; agentId: string } {
  if (hash === '#/apply') return { page: 'apply' };
  const c = /^#\/check\/(\d{1,20})$/.exec(hash);
  if (c) return { page: 'apply', check: c[1]! };
  const r = /^#\/apply\/(app-[0-9a-f]{1,64})$/.exec(hash);
  if (r) return { page: 'apply', replay: r[1]! };
  const m = /^#\/agents\/([0-9a-f]{16})$/.exec(hash);
  return m ? { page: 'agent', agentId: m[1]! } : { page: 'overview' };
}

function App() {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parse(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return (
    <Shell route={route.page}>
      {route.page === 'agent' ? (
        <Agent key={route.agentId} agentId={route.agentId} />
      ) : route.page === 'apply' ? (
        <Apply
          key={route.replay ?? `new:${route.check ?? ''}`}
          {...(route.replay ? { replay: route.replay } : {})}
          {...(route.check ? { check: route.check } : {})}
        />
      ) : (
        <Overview />
      )}
    </Shell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
