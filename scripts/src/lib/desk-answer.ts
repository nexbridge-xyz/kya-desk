/**
 * The Desk's answer to a script's HTTP call. A 4xx is the Desk refusing (a bad request, an unknown
 * agent, a replayed challenge): its JSON body comes back as it is, for the script to print. A 5xx
 * is the Desk failing, for example a node error in the middle of a decision: never a refusal, so
 * it throws with the Desk's message and the script exits non-zero. Pure, so it is tested without
 * a Desk.
 */
export function deskAnswer<T>(
  method: string,
  route: string,
  status: number,
  text: string,
): { status: number; body: T } {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (status >= 500) {
    const b = (body ?? {}) as { error?: unknown; message?: unknown };
    const detail =
      [b.error, b.message].filter((x): x is string => typeof x === 'string').join(': ') ||
      text.slice(0, 300) ||
      'no body';
    throw new Error(`the Desk failed: ${method} ${route} answered HTTP ${status} (${detail})`);
  }
  if (body === undefined) {
    throw new Error(`the Desk answered ${method} ${route} with HTTP ${status} and no JSON`);
  }
  return { status, body: body as T };
}
