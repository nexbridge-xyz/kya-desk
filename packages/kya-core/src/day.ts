/**
 * The calendar day a time falls on, in the time zone the issuer counts its days in. Daily limits
 * (the daily load, the self-serve cap on new agents) count per day in this zone. Pure code, safe
 * in the browser.
 */

/** True when the runtime knows this IANA time zone name. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The day (YYYY-MM-DD) on which `at` falls in `timeZone`. */
export function dayOf(at: Date | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(typeof at === 'string' ? new Date(at) : at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
