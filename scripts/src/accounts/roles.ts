/**
 * The demo identities and accounts. Every attribute is invented for testnet; none belongs to a
 * real person or company. Each agent wallet is an account of its owner's identity, so the
 * lawful disclosure route from the wallet leads to the accountable owner.
 *
 * `desk-ops` is the issuer's operations account: it pays for on-chain anchoring and sponsors
 * fees, so the token's governance key (the `issuer` export, made in the token requester's wallet) is only used for governance
 * operations and treasury transfers.
 */

export type Role =
  'owner-a' | 'agent-a' | 'seller' | 'owner-b' | 'agent-b' | 'agent-c' | 'agent-e' | 'desk-ops';

export interface IdentitySpec {
  name: string;
  kind: 'personal' | 'company';
  attributes: Record<string, string>;
  accounts: Array<{ role: Role; credNumber: number }>;
}

export const IDENTITY_PROVIDER_INDEX = 0; // "Concordium testnet IP"

export const IDENTITIES: IdentitySpec[] = [
  {
    name: 'owner-a',
    kind: 'personal',
    attributes: {
      firstName: 'Ada',
      lastName: 'Example',
      sex: '0',
      dob: '19880412',
      countryOfResidence: 'JP',
      nationality: 'JP',
      idDocType: '1',
      idDocNo: 'KYA-TEST-A1',
      idDocIssuer: 'JP',
      idDocIssuedAt: '20210101',
      idDocExpiresAt: '20310101',
    },
    accounts: [
      { role: 'owner-a', credNumber: 0 },
      { role: 'agent-a', credNumber: 1 },
    ],
  },
  {
    name: 'owner-b',
    kind: 'personal',
    attributes: {
      firstName: 'Ben',
      lastName: 'Example',
      sex: '0',
      dob: '19950320',
      countryOfResidence: 'DE',
      nationality: 'DE',
      idDocType: '2',
      idDocNo: 'KYA-TEST-B1',
      idDocIssuer: 'DE',
      idDocIssuedAt: '20220601',
      idDocExpiresAt: '20320601',
    },
    accounts: [
      { role: 'owner-b', credNumber: 0 },
      { role: 'agent-b', credNumber: 1 },
      // The self-serve demo agent (Tier 1, applied for by the apply page). agent-b is the drill's.
      { role: 'agent-c', credNumber: 2 },
      // The drill agent for the 2026-12-07 recording (agent-b was revoked in the 12/5 drill).
      { role: 'agent-e', credNumber: 3 },
    ],
  },
  {
    name: 'seller',
    kind: 'company',
    attributes: {
      legalName: 'Example FX Data K.K.',
      legalCountry: 'JP',
      businessNumber: 'KYA-TEST-0001',
      registrationAuth: 'Fictional testnet registry',
    },
    accounts: [{ role: 'seller', credNumber: 0 }],
  },
  {
    name: 'desk-ops',
    kind: 'company',
    attributes: {
      legalName: 'Example Issuer Operations K.K.',
      legalCountry: 'JP',
      businessNumber: 'KYA-TEST-0002',
      registrationAuth: 'Fictional testnet registry',
    },
    accounts: [{ role: 'desk-ops', credNumber: 0 }],
  },
];

export const ALL_ROLES: Role[] = IDENTITIES.flatMap((i) => i.accounts.map((a) => a.role));
