import { describe, expect, it, vi } from 'vitest';

const made = vi.hoisted(() => [] as unknown[][]);
vi.mock('@concordium/web-sdk/nodejs', () => ({
  ConcordiumGRPCNodeClient: class {
    constructor(...args: unknown[]) {
      made.push(args);
    }
  },
}));

import { createGrpcClient } from '../src/chain/client.js';

describe('createGrpcClient', () => {
  it('gives each call 15 s and closes a connection after 60 s without a call', () => {
    createGrpcClient({ host: 'node.example', port: 20000, tls: true });
    expect(made).toHaveLength(1);
    expect(made[0]?.slice(0, 2)).toEqual(['node.example', 20000]);
    expect(made[0]?.[3]).toEqual({
      timeout: 15_000,
      clientOptions: { 'grpc.client_idle_timeout_ms': 60_000 },
    });
  });
});
