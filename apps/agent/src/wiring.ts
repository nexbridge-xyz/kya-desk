/**
 * Builds the live agent: settings from the environment, agent-a's key from ~/.kya-desk/keys,
 * the testnet gRPC client, the Desk reader and the agent's evidence log.
 */
import {
  EvidenceLog,
  PltRail,
  createGrpcClient,
  explorerLinks,
  loadConfig,
  loadDotEnv,
  signAccountMessage,
} from '@kya-desk/kya-core';
import { BuyerAgent } from './agent.js';
import { CCD, loadAgentSettings } from './config.js';
import { HttpDeskReader } from './desk.js';
import { agentIdentity, loadAgentKey } from './keys.js';
import { ExactConcordiumMemoScheme } from './scheme.js';

export function buildLiveAgent(): { agent: BuyerAgent; describe: string } {
  loadDotEnv();
  const kya = loadConfig();
  const settings = loadAgentSettings(kya);
  const who = agentIdentity();
  const key = loadAgentKey();
  const self = key.address.address;
  const client = createGrpcClient(kya.grpc);
  const links = explorerLinks(kya.explorer.ccdExplorer);
  const rail =
    settings.asset === CCD ? undefined : new PltRail({ client, links, tokenId: settings.asset });
  const balance = async (): Promise<bigint> =>
    rail
      ? rail.balanceOf(self)
      : (await client.getAccountInfo(key.address)).accountAvailableBalance.microCcdAmount;
  const log = new EvidenceLog(settings.logFile);
  const check = log.verify();
  if (!check.ok) throw new Error(`${log.file} is broken at line ${check.line}: ${check.reason}`);
  const agent = new BuyerAgent({
    settings,
    self,
    desk: new HttpDeskReader(settings.deskUrl),
    balance,
    scheme: new ExactConcordiumMemoScheme({ address: key.address, signer: key.signer }, client),
    log,
    links,
    signMessage: (message) => signAccountMessage(key.address, message, key.signer),
    agent: { id: who.agentId, number: who.number },
  });
  return {
    agent,
    describe: `agent #${who.number} (${self}, ${who.role}) | asset ${settings.asset} | seller ${settings.quoteUrl} | Desk ${settings.deskUrl} | log ${log.file}`,
  };
}
