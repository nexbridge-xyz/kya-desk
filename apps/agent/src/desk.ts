/** Reads the Desk's view of this agent: GET /kya/agents/:id (Desk on 127.0.0.1:8410). */
import type { DeskListing } from './guard.js';

export interface DeskStatus {
  reachable: boolean;
  listing?: DeskListing;
  /** The Desk's last decision record for this agent, as it returned it. */
  decision?: unknown;
  error?: string;
}

export interface DeskReader {
  status(agentId: string): Promise<DeskStatus>;
}

export class HttpDeskReader implements DeskReader {
  constructor(private readonly baseUrl: string) {}

  async status(agentId: string): Promise<DeskStatus> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/kya/agents/${encodeURIComponent(agentId)}`, {
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      return { reachable: false, error: `the Desk is not reachable: ${String(error)}` };
    }
    if (res.status === 404) return { reachable: true, error: 'not listed by the Desk' };
    if (!res.ok) return { reachable: true, error: `the Desk answered HTTP ${res.status}` };
    const body = (await res.json()) as { agent?: DeskListing; decision?: unknown };
    return {
      reachable: true,
      ...(body.agent ? { listing: body.agent } : {}),
      ...(body.decision !== undefined ? { decision: body.decision } : {}),
    };
  }
}
