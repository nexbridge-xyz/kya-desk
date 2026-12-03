import {
  BadgeService,
  RegistryReader,
  RegistryWriter,
  createGrpcClient,
  createRateLimiter,
  explorerLinks,
  loadConfig,
} from '@kya-desk/kya-core';
import { loadDotEnv } from './env.js';

/** Config, gRPC client, explorer links and registry helpers shared by the scripts. */
export function scriptContext() {
  loadDotEnv();
  const config = loadConfig();
  const client = createGrpcClient(config.grpc);
  const links = explorerLinks(config.explorer.ccdExplorer);
  const reader = RegistryReader.fromIndex(
    client,
    config.registry.contract.index,
    config.registry.contract.subindex,
  );
  const writer = new RegistryWriter(reader, client, links);
  const publicLimiter = createRateLimiter(config.publicRateLimitPerSecond);
  const badges = new BadgeService({
    serviceUrl: config.registry.serviceUrl,
    network: config.network,
    limiter: publicLimiter,
  });
  return { config, client, links, reader, writer, badges, publicLimiter };
}
