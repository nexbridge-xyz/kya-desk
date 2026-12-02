import { credentials } from '@grpc/grpc-js';
import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import type { GrpcEndpoint } from '../config.js';

/** Opens a gRPC v2 client to a Concordium node. The public testnet endpoint requires TLS. */
export function createGrpcClient(endpoint: GrpcEndpoint): ConcordiumGRPCNodeClient {
  return new ConcordiumGRPCNodeClient(
    endpoint.host,
    endpoint.port,
    endpoint.tls ? credentials.createSsl() : credentials.createInsecure(),
    { timeout: 15_000 },
  );
}
