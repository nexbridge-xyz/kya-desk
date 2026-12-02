/**
 * CCDExplorer links. URL formats checked on 2026-12-03 against live pages
 * (see docs/VERIFIED.md): /testnet/account/<address>, /testnet/transaction/<hash>.
 */
export interface ExplorerLinks {
  tx(hash: string): string;
  account(address: string): string;
}

export function explorerLinks(base = 'https://ccdexplorer.io/testnet'): ExplorerLinks {
  const root = base.replace(/\/+$/, '');
  return {
    tx: (hash) => `${root}/transaction/${hash}`,
    account: (address) => `${root}/account/${address}`,
  };
}
