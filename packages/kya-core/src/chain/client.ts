import { credentials } from '@grpc/grpc-js';
import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import type { GrpcEndpoint } from '../config.js';

/**
 * Opens a gRPC v2 client to a Concordium node. The public testnet endpoint requires TLS.
 *
 * Each call gets 15 s. A connection closes after 60 s without a call, and the next call opens a
 * new one (`grpc.client_idle_timeout_ms`): a connection to the public testnet node left idle for
 * about 5 minutes stopped working without the client noticing, and its next call failed at once
 * with `read ECONNRESET` or hung until the deadline (2026-12-06).
 */
export function createGrpcClient(endpoint: GrpcEndpoint): ConcordiumGRPCNodeClient {
  return new ConcordiumGRPCNodeClient(
    endpoint.host,
    endpoint.port,
    endpoint.tls ? credentials.createSsl() : credentials.createInsecure(),
    { timeout: 15_000, clientOptions: { 'grpc.client_idle_timeout_ms': 60_000 } },
  );
}
