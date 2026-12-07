/**
 * The x402 signer, with a new node connection after an idle spell.
 *
 * `toConcordiumFacilitatorSigner` (@x402/concordium 2.33.0) opens its own gRPC connection to the
 * node, with no channel options, so kya-core's 60 s idle timeout (createGrpcClient) does not reach
 * it. A node connection left idle for about 5 minutes can stop working without the client
 * noticing (12/6): the next call then fails or hangs. So this wrapper builds a new signer, and with
 * it a new connection, when no signer call has run for more than `idleMs`.
 *
 * - It never rebuilds while a call is running, and counts idle time from the end of the last call.
 * - Every method gets the same arguments and gives back the same result or error.
 * - getAddress and getNetwork are local values: they never cause a rebuild.
 * - The library has no close(): the old signer and its connection are left to the garbage
 *   collector, at most once per idle spell.
 */
import type { FacilitatorConcordiumSigner } from '@x402/concordium';

export const SIGNER_IDLE_MS = 60_000;

export interface FreshSignerOptions {
  /** Builds a signer with its own connection: once at start, then after each idle spell. */
  make: () => FacilitatorConcordiumSigner;
  idleMs?: number;
  now?: () => number;
  /** Called when a new signer replaces one that was idle for `idleMs` milliseconds. */
  onRebuild?: (idleMs: number) => void;
}

type Signer = FacilitatorConcordiumSigner;

export function freshSigner(o: FreshSignerOptions): Signer {
  const idleMs = o.idleMs ?? SIGNER_IDLE_MS;
  const now = o.now ?? Date.now;
  let inner = o.make();
  let running = 0;
  let lastEnd = now();

  const current = (): Signer => {
    const idle = now() - lastEnd;
    if (running === 0 && idle > idleMs) {
      inner = o.make();
      o.onRebuild?.(idle);
    }
    return inner;
  };
  const call = async <T>(run: (s: Signer) => Promise<T>): Promise<T> => {
    const s = current();
    running += 1;
    try {
      return await run(s);
    } finally {
      running -= 1;
      lastEnd = now();
    }
  };

  return {
    getAddress: () => inner.getAddress(),
    getNetwork: () => inner.getNetwork(),
    getAccountInfo: (...a: Parameters<Signer['getAccountInfo']>) =>
      call((s) => s.getAccountInfo(...a)),
    addSponsorSignature: (...a: Parameters<Signer['addSponsorSignature']>) =>
      call((s) => s.addSponsorSignature(...a)),
    submitTransaction: (...a: Parameters<Signer['submitTransaction']>) =>
      call((s) => s.submitTransaction(...a)),
    waitForFinalization: (...a: Parameters<Signer['waitForFinalization']>) =>
      call((s) => s.waitForFinalization(...a)),
    getTokenBalance: (...a: Parameters<Signer['getTokenBalance']>) =>
      call((s) => s.getTokenBalance(...a)),
    getTokenDecimals: (...a: Parameters<Signer['getTokenDecimals']>) =>
      call((s) => s.getTokenDecimals(...a)),
  };
}
