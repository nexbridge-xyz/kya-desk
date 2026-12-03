/**
 * The resource for sale. It is demo data, not a market quote: a fixed rate, labelled as such in
 * the response itself, so it cannot be mistaken for a price anyone could trade on.
 */
export const DEMO_LABEL = 'demo data, not a market quote';

export interface FxDemoData {
  label: typeof DEMO_LABEL;
  pair: 'USD/JPY';
  /** A fixed demo value. It does not follow any market. */
  rate: string;
  servedAt: string;
}

export function usdJpyDemo(now: Date = new Date()): FxDemoData {
  return { label: DEMO_LABEL, pair: 'USD/JPY', rate: '150.00', servedAt: now.toISOString() };
}
