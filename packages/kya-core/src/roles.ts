/**
 * Public testnet addresses of the demo's accounts and agents (docs/TESTNET.md). Addresses only;
 * keys live in ~/.kya-desk/keys and are never read here.
 */
export const TESTNET_ACCOUNTS = {
  'owner-a': '46bS4LCWy1QnQ7jghwKwqF8ndFB7E4J5U1iyce4ssFGcH8sUUR',
  'agent-a': '36xYP8BHdS1y2EmMcq8ZyHj597MuTYsvDVuRCLPG8JfBzYqo63',
  'owner-b': '488oswa5zbEeYAbR74sKu8RepKum31SiV3gT8M8CMFVCkhUkVP',
  'agent-b': '3q3U7m9L18H8uCXvmA5ES8njffVwaS82Zp9CcrcGpPByxc55Dp',
  'agent-c': '3m92t4wJg2HPCnFCJkFMbbHVAn2DsKWQWjSPTL6wUqTwv6bhmw',
  'agent-e': '3Ymxpw4kG8mYeGtwjoqVwpGQhXpn66rJDdGHtXYHhrSD2pNFnt',
  seller: '41ydFbjscutockLFNHfavYX45qsidkCLH9zHcQqGaRmuvXMaa2',
  'desk-ops': '3p56hS1XeX7fg35zyghvndFjMWicWKsmtSCLjkqzRQSZouV92o',
  issuer: '37Ta6Zvx7XGduh3ME4zZWgvc2APZXWhTsRX3pkmo5CaDmyhskj',
} as const;

export type TestnetRole = keyof typeof TESTNET_ACCOUNTS;

/** Our agents in the CIS-8004 registry <12802,0>: number and the contract's token id. */
export const TESTNET_AGENTS = {
  buyer: { number: 1679, agentId: '8f06000000000000', wallet: TESTNET_ACCOUNTS['agent-a'] },
  seller: { number: 1680, agentId: '9006000000000000', wallet: TESTNET_ACCOUNTS.seller },
  /** owner-b's self-serve agent, for a real Tier 1 application from the apply page. */
  selfServe: { number: 1697, agentId: 'a106000000000000', wallet: TESTNET_ACCOUNTS['agent-c'] },
  /** owner-b's drill agent: onboarded at Tier 2, its key treated as leaked, revoked, frozen. */
  drill: { number: 1751, agentId: 'd706000000000000', wallet: TESTNET_ACCOUNTS['agent-b'] },
} as const;
