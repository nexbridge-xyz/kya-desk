import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { SNAPSHOT } from '../snapshot.js';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'none';

/** A state: a dot and the state's name in mono. */
export function State({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`state ${tone === 'none' ? '' : tone}`}>{children}</span>;
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}

export function Figure(props: { label: string; value: ReactNode; unit?: string; sub?: ReactNode }) {
  return (
    <div className="figure">
      <div className="label">{props.label}</div>
      <div className="value">
        {props.value}
        {props.unit ? <span className="unit">{props.unit}</span> : null}
      </div>
      {props.sub ? <div className="sub">{props.sub}</div> : null}
    </div>
  );
}

/** `status` is the Desk's HTTP status when it answered with one (for example 404: not listed). */
export type Load<T> =
  | { state: 'loading' }
  | { state: 'error'; error: string; status?: number }
  | { state: 'ready'; data: T };

const statusOf = (err: unknown): number | undefined => {
  const s = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
  return typeof s === 'number' ? s : undefined;
};

/** Loads once per key; refreshes every `everyMs` if given, never with two reads in flight. */
export function useLoad<T>(key: string, load: () => Promise<T>, everyMs?: number): Load<T> {
  const [value, setValue] = useState<Load<T>>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    let busy = false;
    const run = () => {
      if (busy) return Promise.resolve();
      busy = true;
      return load()
        .then(
          (data) => live && setValue({ state: 'ready', data }),
          (err: unknown) =>
            live &&
            setValue({
              state: 'error',
              error: err instanceof Error ? err.message : String(err),
              ...(statusOf(err) !== undefined ? { status: statusOf(err) } : {}),
            }),
        )
        .finally(() => {
          busy = false;
        });
    };
    void run();
    // A snapshot never changes: read it once, never poll.
    const timer = everyMs && !SNAPSHOT ? setInterval(() => void run(), everyMs) : undefined;
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [key]);
  return value;
}

export function Problem({ title, error }: { title: string; error: string }) {
  return (
    <div className="panel error" role="alert">
      <strong>{title}</strong>
      <div className="mono" style={{ marginTop: 6, fontSize: '0.75rem' }}>
        {error}
      </div>
    </div>
  );
}

/** Color is for state only: event kinds are neutral, except a freeze or an offboarding. */
export const kindTone = (kind: string): Tone =>
  kind === 'freeze' || kind === 'offboard' ? 'bad' : 'none';
