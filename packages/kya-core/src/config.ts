import { yen } from './amount.js';
import { isTimeZone } from './day.js';

/**
 * Network, token, registry and policy settings. Every number the Desk enforces lives here.
 * Amounts are in the token's smallest unit (KYAJPY has 2 decimals, so 100n = ¥1.00).
 * Sources for the network values are recorded in docs/VERIFIED.md.
 */

export type NetworkName = 'testnet';

export interface GrpcEndpoint {
  host: string;
  port: number;
  tls: boolean;
}

export interface TierLimits {
  /** Highest balance the Desk will ever load the wallet up to. */
  balanceCap: bigint;
  /** Highest total the Desk loads in one day (see `dayTimeZone`). `undefined`: no daily cap beyond the balance cap. */
  dailyLoad?: bigint;
  /** How long an approval lasts. Then the watcher offboards the wallet (off the allow list); it may apply again. */
  maxValidityMs: number;
}

export interface KyaConfig {
  network: NetworkName;
  /** CAIP-2 chain id: "ccd:" + the first 32 hex characters of the genesis block hash. */
  chainId: string;
  grpc: GrpcEndpoint;
  walletProxyUrl: string;
  explorer: {
    ccdExplorer: string;
    ccdScan: string;
  };
  token: {
    id: string;
    decimals: number;
    /** The token's governance account: the issuer's treasury on testnet. Public. */
    governanceAccount: string;
  };
  registry: {
    /** The CIS-8004 Agent Registry instance. */
    contract: { index: bigint; subindex: bigint };
    /** The CIS-8 external key registry linked to it. */
    cis8: { index: bigint; subindex: bigint };
    /** Concordium's hosted Agent Registry service: REST under /v1, MCP at /mcp. */
    serviceUrl: string;
    mcpUrl: string;
    appUrl: string;
    badgeDocsUrl: string;
  };
  /** Requests per second we allow ourselves against public endpoints. */
  publicRateLimitPerSecond: number;
  /**
   * The IANA time zone in which a "day" starts and ends for every daily limit (the daily load
   * and the self-serve cap on new agents). The issuer's own: Asia/Tokyo for a yen token.
   */
  dayTimeZone: string;
  tiers: {
    tier1: TierLimits;
    /** Upper bounds; the owner's signed mandate sets the actual values (always at or below these). */
    tier2: TierLimits & {
      dailyLoad: bigint;
      minimumAge: number;
      allowedResidence: readonly string[];
    };
    /** Business sellers: receive only, so the Desk never loads them (balanceCap 0). */
    tier3: TierLimits;
  };
  /** Concordium ID proofs (Verify and Access V1). */
  identity: {
    /** Network name used in Concordium DIDs. */
    didNetwork: 'Testnet';
    /** Identity providers (on-chain index) whose personal identities count for Tier 2. */
    ownerIssuers: readonly number[];
    /** Identity providers whose company identities count for Tier 3. */
    businessIssuers: readonly number[];
    /** Names the verifier in every proof request; part of the signed context. */
    resourceId: string;
  };
  selfServe: {
    maxNewAgentsPerDay: number;
    firstLoad: bigint;
  };
  watcher: {
    intervalMs: number;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const TESTNET_DEFAULTS: KyaConfig = {
  network: 'testnet',
  chainId: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
  grpc: { host: 'grpc.testnet.concordium.com', port: 20000, tls: true },
  walletProxyUrl: 'https://wallet-proxy.testnet.concordium.com',
  explorer: {
    ccdExplorer: 'https://ccdexplorer.io/testnet',
    ccdScan: 'https://testnet.ccdscan.io',
  },
  token: {
    id: 'KYAJPY',
    decimals: 2,
    governanceAccount: '37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj',
  },
  registry: {
    contract: { index: 12802n, subindex: 0n },
    cis8: { index: 12801n, subindex: 0n },
    serviceUrl: 'https://agent-registry-mcp.concordium.com',
    mcpUrl: 'https://agent-registry-mcp.concordium.com/mcp',
    appUrl: 'https://agent-registry.concordium.com',
    badgeDocsUrl:
      'https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/concordium-badge.html',
  },
  publicRateLimitPerSecond: 2,
  // KYAJPY is a yen token: its issuer counts days in Japan time (JST, UTC+9, no daylight saving).
  dayTimeZone: 'Asia/Tokyo',
  tiers: {
    tier1: { balanceCap: yen(1_000), maxValidityMs: 7 * DAY_MS },
    tier2: {
      balanceCap: yen(50_000),
      dailyLoad: yen(20_000),
      maxValidityMs: 90 * DAY_MS,
      minimumAge: 18,
      // ISO 3166-1 alpha-2. Demo default; the issuer's compliance team owns this list.
      allowedResidence: ['JP', 'SG', 'DE', 'FR', 'NL', 'CH', 'GB'],
    },
    tier3: { balanceCap: 0n, maxValidityMs: 90 * DAY_MS },
  },
  identity: {
    didNetwork: 'Testnet',
    // Testnet personal identity providers: 0 Concordium testnet IP, 1 Notabene (Staging),
    // 3 Digital Trust Solutions TestNet, 5 Dataspike. On mainnet the issuer's compliance team
    // chooses this list.
    ownerIssuers: [0, 1, 3, 5],
    // 4 is Global FinReg Testnet (business identities). Its verifier is a browser application,
    // so the demo seller's company identity comes from the Concordium testnet IP (0) with
    // invented attributes. Accepting 0 here is a testnet-only setting.
    businessIssuers: [4, 0],
    resourceId: 'kya-desk-testnet',
  },
  selfServe: { maxNewAgentsPerDay: 20, firstLoad: yen(500) },
  watcher: { intervalMs: 5_000 },
};

/**
 * Reads overrides from the environment. Only public settings and paths are read here, never keys.
 * Node only: its default argument reads `process.env`, so a browser (desk-web, through
 * `@kya-desk/kya-core/config`) uses TESTNET_DEFAULTS and never calls this without an `env`.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): KyaConfig {
  const config: KyaConfig = structuredClone(TESTNET_DEFAULTS);
  if (env.KYA_NETWORK !== undefined && env.KYA_NETWORK !== 'testnet') {
    throw new Error(
      `KYA_NETWORK=${env.KYA_NETWORK} is not supported: KYA Desk runs on testnet only.`,
    );
  }
  if (env.KYA_GRPC_HOST) config.grpc.host = env.KYA_GRPC_HOST;
  if (env.KYA_GRPC_PORT) {
    const port = Number(env.KYA_GRPC_PORT);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`KYA_GRPC_PORT must be a TCP port, got ${env.KYA_GRPC_PORT}`);
    }
    config.grpc.port = port;
  }
  if (env.KYA_TOKEN_ID) config.token.id = env.KYA_TOKEN_ID;
  if (env.KYA_DAY_TIME_ZONE) {
    if (!isTimeZone(env.KYA_DAY_TIME_ZONE)) {
      throw new Error(
        `KYA_DAY_TIME_ZONE must be an IANA time zone like Asia/Tokyo, got ${env.KYA_DAY_TIME_ZONE}`,
      );
    }
    config.dayTimeZone = env.KYA_DAY_TIME_ZONE;
  }
  return config;
}
