/**
 * The browser entry of kya-core: the Desk's own Tier 1 checks that need no key, for desk-web's
 * read-only "Check an agent" panel. Nothing reachable from here may use Node (node:*, fs,
 * process, Buffer); test/browser-entry.test.ts follows the imports and checks it.
 */
export { agentTier1Checks } from './agent-checks.js';
export type { AgentCheckResult, AgentCheckSources, AgentCheckOptions } from './agent-checks.js';
export { RegistryReader } from './registry/reader.js';
export { badgeOf } from './registry/badge-address.js';
export { badgeValidCheck, dedicatedWalletCheck } from './tiers.js';
export type { AgentId, Address, BadgeCheck, CheckResult, RegistryAgent } from './types.js';
