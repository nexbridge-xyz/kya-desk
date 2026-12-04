/**
 * Before a tool appends to an evidence log: is a Desk running that writes it? A running Desk keeps
 * the chain's head in memory, so a line appended beside it would fork the chain.
 *
 * Ask the Desk's /kya/status which log it writes. When that does not answer, look at the port:
 * if nothing listens there, no Desk runs on it. When neither tells, the answer is "unknown", and
 * the caller refuses.
 */
import net from 'node:net';
import path from 'node:path';

export type DeskGuard =
  | { state: 'writes'; log: string }
  | { state: 'other-log'; log: string }
  | { state: 'none' }
  | { state: 'unknown'; reason: string };

/** What listens on host:port: 'none' only on a refused connection, never on a timeout. */
export function portState(
  host: string,
  port: number,
  timeoutMs = 1_000,
): Promise<'listening' | 'none' | 'unknown'> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (state: 'listening' | 'none' | 'unknown') => {
      socket.destroy();
      resolve(state);
    };
    socket.setTimeout(timeoutMs, () => done('unknown'));
    socket.once('connect', () => done('listening'));
    socket.once('error', (err: NodeJS.ErrnoException) =>
      done(err.code === 'ECONNREFUSED' ? 'none' : 'unknown'),
    );
  });
}

/**
 * @param file the log the caller would append to, absolute
 * @param root the directory a relative evidenceLog from /kya/status is resolved against
 */
export async function deskGuard(
  file: string,
  opts: { root: string; port: number; host?: string; timeoutMs?: number },
): Promise<DeskGuard> {
  const host = opts.host ?? '127.0.0.1';
  const timeoutMs = opts.timeoutMs ?? 1_000;
  let reason: string;
  try {
    const res = await fetch(`http://${host}:${opts.port}/kya/status`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`/kya/status answered HTTP ${res.status}`);
    const status = (await res.json()) as { evidenceLog?: unknown };
    if (typeof status.evidenceLog !== 'string') {
      // A Desk that does not say which log it writes may write this one.
      return { state: 'unknown', reason: '/kya/status does not name the evidence log' };
    }
    const log = path.resolve(opts.root, status.evidenceLog);
    return log === file ? { state: 'writes', log } : { state: 'other-log', log };
  } catch (err) {
    reason = err instanceof Error ? err.message : String(err);
  }
  const port = await portState(host, opts.port, timeoutMs);
  if (port === 'none') return { state: 'none' };
  return {
    state: 'unknown',
    reason:
      port === 'listening'
        ? `something listens on ${host}:${opts.port} but /kya/status did not answer (${reason})`
        : `cannot tell whether anything listens on ${host}:${opts.port} (${reason})`,
  };
}
