/**
 * Headless issuance of a testnet identity from the "Concordium testnet IP" (identity provider 0).
 *
 * The flow follows Concordium's reference identity provider service
 * (github.com/Concordium/concordium-base, identity-provider-service/README.md):
 *   1. GET  issuanceStart?state={"idObjectRequest":<versioned request>}&redirect_uri=…  -> 302 to the verifier form
 *   2. GET  the verifier form (HTML with hidden id_cred_pub, id_cred_pub_signature, endpoint_version)
 *   3. POST the form with invented attributes                                         -> 302 to …/identity/create/…
 *   4. GET  …/identity/create/…                                                       -> 302 to redirect_uri#code_uri=…
 *   5. Poll code_uri until {"status":"done","token":{"identityObject":{…}}}
 * The identity request itself is built by @concordium/web-sdk (createIdentityRequest) from a seed.
 * Testnet identity attributes are invented and accepted without checks by the test verifier.
 */
import type {
  ArInfo,
  CryptographicParameters,
  IdObjectRequestV1,
  IdentityObjectV1,
  IpInfo,
  Versioned,
} from '@concordium/web-sdk';
import { createIdentityRequest } from '@concordium/web-sdk';
import { politePause } from '../lib/env.js';

export interface IdentityProviderEntry {
  ipInfo: IpInfo;
  arsInfos: Record<string, ArInfo>;
  metadata: { issuanceStart: string; recoveryStart?: string };
}

export type AttributeInput = Record<string, string>;

const REDIRECT_URI = 'https://kya-desk.invalid/identity-callback';
const USER_AGENT = 'kya-desk-testnet-setup';

function abs(base: string, location: string): string {
  return new URL(location, base).toString();
}

async function getManual(url: string): Promise<Response> {
  await politePause();
  return fetch(url, { redirect: 'manual', headers: { 'user-agent': USER_AGENT } });
}

function expectRedirect(res: Response, step: string): string {
  const location = res.headers.get('location');
  if (res.status < 300 || res.status >= 400 || !location) {
    throw new Error(`${step}: expected a redirect, got HTTP ${res.status}`);
  }
  return abs(res.url, location);
}

interface ParsedForm {
  action: string;
  hidden: Record<string, string>;
  fieldNames: string[];
}

/** Minimal parser for the verifier's attribute form: the form action, hidden inputs and field names. */
export function parseVerifierForm(html: string, pageUrl: string): ParsedForm {
  const formTag = /<form\b[^>]*>/i.exec(html)?.[0];
  if (!formTag) throw new Error('verifier page has no <form>');
  const action = /\baction\s*=\s*"([^"]*)"/i.exec(formTag)?.[1] ?? pageUrl;
  const hidden: Record<string, string> = {};
  const fieldNames = new Set<string>();
  for (const tag of html.match(/<(input|select|textarea)\b[^>]*>/gi) ?? []) {
    const name = /\bname\s*=\s*"([^"]*)"/i.exec(tag)?.[1];
    if (!name) continue;
    fieldNames.add(name);
    if (/\btype\s*=\s*"hidden"/i.test(tag)) {
      hidden[name] = /\bvalue\s*=\s*"([^"]*)"/i.exec(tag)?.[1] ?? '';
    }
  }
  return { action: abs(pageUrl, action), hidden, fieldNames: [...fieldNames] };
}

export interface IssueIdentityInput {
  provider: IdentityProviderEntry;
  globalContext: CryptographicParameters;
  seedHex: string;
  identityIndex: number;
  attributes: AttributeInput;
  /** Identity validity, "YYYY-MM". */
  expiry: string;
  /** Stop after reading the verifier form (no submission). */
  explore?: boolean;
  log?: (line: string) => void;
}

export type IssueIdentityResult =
  | { kind: 'issued'; idObject: Versioned<IdentityObjectV1>; arThreshold: number }
  | { kind: 'explored'; form: { action: string; hiddenFields: string[]; fieldNames: string[] } };

export async function issueTestnetIdentity(
  input: IssueIdentityInput,
): Promise<IssueIdentityResult> {
  const log = input.log ?? (() => {});
  const arCount = Object.keys(input.provider.arsInfos).length;
  // Concordium wallets use threshold = number of anonymity revokers - 1 (2 of 3 on testnet).
  const arThreshold = Math.max(1, Math.min(arCount - 1, 255));
  const idObjectRequest: Versioned<IdObjectRequestV1> = createIdentityRequest({
    ipInfo: input.provider.ipInfo,
    arsInfos: input.provider.arsInfos,
    globalContext: input.globalContext,
    arThreshold,
    seed: input.seedHex,
    net: 'Testnet',
    identityIndex: input.identityIndex,
  });

  const start = new URL(input.provider.metadata.issuanceStart);
  start.searchParams.set('response_type', 'code');
  start.searchParams.set('scope', 'identity');
  start.searchParams.set('redirect_uri', REDIRECT_URI);
  start.searchParams.set('state', JSON.stringify({ idObjectRequest }));

  const startRes = await getManual(start.toString());
  const formUrl = expectRedirect(startRes, 'issuance start');
  log(`identity provider accepted the request; verifier at ${new URL(formUrl).host}`);

  const formRes = await getManual(formUrl);
  if (!formRes.ok) throw new Error(`verifier form: HTTP ${formRes.status}`);
  const form = parseVerifierForm(await formRes.text(), formRes.url || formUrl);
  log(`verifier form fields: ${form.fieldNames.join(', ')}`);

  if (input.explore) {
    return {
      kind: 'explored',
      form: {
        action: form.action,
        hiddenFields: Object.keys(form.hidden),
        fieldNames: form.fieldNames,
      },
    };
  }
  if (form.fieldNames.includes('password')) {
    throw new Error('the verifier form asks for a login; headless issuance is not possible');
  }

  const body = new URLSearchParams({ ...form.hidden, ...input.attributes, expiry: input.expiry });
  await politePause();
  const submitRes = await fetch(form.action, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': USER_AGENT },
    body,
  });
  const createUrl = expectRedirect(submitRes, 'attribute submission');

  const createRes = await getManual(createUrl);
  const finalLocation = expectRedirect(createRes, 'identity creation');
  const codeUri = new URLSearchParams(new URL(finalLocation).hash.slice(1)).get('code_uri');
  if (!codeUri) throw new Error('identity creation: no code_uri in the final redirect');
  log('identity object requested; polling');

  for (let attempt = 0; attempt < 60; attempt++) {
    await politePause(attempt === 0 ? 600 : 2_000);
    const res = await fetch(codeUri, { headers: { 'user-agent': USER_AGENT } });
    if (!res.ok) throw new Error(`identity polling: HTTP ${res.status}`);
    const token = (await res.json()) as {
      status: 'done' | 'pending' | 'error';
      detail?: string;
      token?: { identityObject?: Versioned<IdentityObjectV1> };
    };
    if (token.status === 'done' && token.token?.identityObject) {
      return { kind: 'issued', idObject: token.token.identityObject, arThreshold };
    }
    if (token.status === 'error')
      throw new Error(`identity provider error: ${token.detail ?? 'no detail'}`);
  }
  throw new Error('identity provider did not finish within 2 minutes');
}
