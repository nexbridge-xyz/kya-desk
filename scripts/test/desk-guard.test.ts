import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { deskGuard } from '../src/lib/desk-guard.js';

// Local sockets on 127.0.0.1 only; nothing leaves the machine.
const ROOT = '/repo';
const LIVE = '/repo/evidence/desk-log.jsonl';
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

async function serve(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => server.close(() => r())));
  return (server.address() as AddressInfo).port;
}

/** A port nothing listens on: bind one, then close it. */
async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const status =
  (body: unknown): http.RequestListener =>
  (_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };

describe('deskGuard: may a tool append to this log?', () => {
  it('says a running Desk writes the live log, from /kya/status', async () => {
    const port = await serve(status({ ok: true, evidenceLog: 'evidence/desk-log.jsonl' }));
    expect(await deskGuard(LIVE, { root: ROOT, port })).toEqual({ state: 'writes', log: LIVE });
  });

  it('lets a rehearsal on a copy run beside the Desk', async () => {
    const port = await serve(status({ ok: true, evidenceLog: 'evidence/desk-log.jsonl' }));
    const copy = '/tmp/rehearsal/desk-log.jsonl';
    expect(await deskGuard(copy, { root: ROOT, port })).toMatchObject({ state: 'other-log' });
  });

  it('says none only when the port refuses connections', async () => {
    const port = await freePort();
    expect(await deskGuard(LIVE, { root: ROOT, port })).toEqual({ state: 'none' });
  });

  it('cannot tell when something listens but /kya/status fails or names no log', async () => {
    const notFound = await serve((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    const failed = await deskGuard(LIVE, { root: ROOT, port: notFound });
    expect(failed.state).toBe('unknown');
    expect(failed.state === 'unknown' && failed.reason).toMatch(/something listens/);
    const noLog = await serve(status({ ok: true, rail: 'fake' }));
    expect(await deskGuard(LIVE, { root: ROOT, port: noLog })).toMatchObject({
      state: 'unknown',
    });
  });

  it('cannot tell when something accepts connections but /kya/status never answers', async () => {
    // A server that accepts the connection and never answers HTTP: /kya/status times out,
    // the port check connects, so the answer is "unknown", never "none".
    const sockets = new Set<net.Socket>();
    const silent = net.createServer((socket) => void sockets.add(socket));
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    closers.push(
      () =>
        new Promise((r) => {
          for (const socket of sockets) socket.destroy();
          silent.close(() => r());
        }),
    );
    const port = (silent.address() as AddressInfo).port;
    expect(await deskGuard(LIVE, { root: ROOT, port, timeoutMs: 200 })).toMatchObject({
      state: 'unknown',
    });
  });
});
