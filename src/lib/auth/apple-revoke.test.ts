/**
 * The Sign in with Apple revocation helpers (s481 APPLE-REVOKE): the ES256 client secret, the
 * four-name config, the optional body, the code exchange and the revocation.
 *
 * Never a real Apple key and never the network: the key pair is generated here per run (a
 * throwaway P-256 key, nothing on disk) and every Apple call gets an injected fetch. global.fetch
 * is ALSO replaced with a mock that fails the test if anything reaches it.
 */
import { generateKeyPairSync, verify, type KeyObject } from 'crypto';
import {
  APPLE_REVOKE_URL,
  APPLE_TOKEN_URL,
  type AppleRevokeConfig,
  appleClientSecret,
  exchangeAppleCode,
  readAccountAppleSubject,
  readAppleAuthorizationCode,
  readAppleRevokeConfig,
  revokeAppleRefreshToken,
} from './apple-revoke';

const ENV_NAMES = ['APPLE_TEAM_ID', 'APPLE_SIGNIN_KEY_ID', 'APPLE_SIGNIN_PRIVATE_KEY', 'APPLE_SIGNIN_CLIENT_ID'] as const;

let publicKey: KeyObject;
let cfg: AppleRevokeConfig;
const realFetch = global.fetch;
const strayFetch = jest.fn(async () => { throw new Error('apple-revoke.test: global fetch must never be reached'); });

beforeAll(() => {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  publicKey = pair.publicKey;
  cfg = {
    teamId: 'TEAM123456',
    keyId: 'KEY1234567',
    clientId: 'com.example.app',
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
  global.fetch = strayFetch as unknown as typeof fetch;
});
afterAll(() => { global.fetch = realFetch; });

const saved: Partial<Record<(typeof ENV_NAMES)[number], string | undefined>> = {};
beforeEach(() => {
  jest.clearAllMocks();
  for (const k of ENV_NAMES) saved[k] = process.env[k];
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  for (const k of ENV_NAMES) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  jest.restoreAllMocks();
  expect(strayFetch).not.toHaveBeenCalled();
});

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const formOf = (init: RequestInit | undefined) => Object.fromEntries(new URLSearchParams(String(init?.body)));
/** ECDSA signatures are randomised: compare header + claims, and verify the signature. */
function expectSecretFor1800000000(secret: string) {
  const [h, p, s] = secret.split('.');
  expect(`${h}.${p}`).toBe(appleClientSecret(cfg, 1_800_000_000).split('.').slice(0, 2).join('.'));
  expect(verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
}
/** An unsigned id_token carrying only `sub` (the exchange reads the claim, not the signature). */
const idToken = (sub: string) => `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.sig`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('appleClientSecret', () => {
  test('is an ES256 JWT with Apple\'s claims that verifies with the public half (raw r||s signature)', () => {
    const jwt = appleClientSecret(cfg, 1_800_000_000);
    const [h, p, s] = jwt.split('.');
    expect(decode(h)).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(decode(p)).toEqual({
      iss: 'TEAM123456', iat: 1_800_000_000, exp: 1_800_000_300, aud: 'https://appleid.apple.com', sub: 'com.example.app',
    });
    const sig = Buffer.from(s, 'base64url');
    expect(sig.length).toBe(64);
    expect(verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
  });
});

describe('readAppleRevokeConfig', () => {
  const setAll = () => {
    process.env.APPLE_TEAM_ID = 'TEAM123456';
    process.env.APPLE_SIGNIN_KEY_ID = 'KEY1234567';
    process.env.APPLE_SIGNIN_PRIVATE_KEY = cfg.privateKeyPem.replace(/\n/g, '\\n');
    process.env.APPLE_SIGNIN_CLIENT_ID = 'com.example.app';
  };

  test('all four set: the config, with the one-line \\n-escaped key turned back into PEM', () => {
    setAll();
    expect(readAppleRevokeConfig()).toEqual({ ...cfg, privateKeyPem: cfg.privateKeyPem.trim() });
  });

  test.each(ENV_NAMES)('null when %s is unset or empty — the not_configured guard', (name) => {
    setAll();
    delete process.env[name];
    expect(readAppleRevokeConfig()).toBeNull();
    setAll();
    process.env[name] = '  ';
    expect(readAppleRevokeConfig()).toBeNull();
  });
});

describe('readAppleAuthorizationCode', () => {
  const req = (body?: string, headers: Record<string, string> = {}) =>
    new Request('http://localhost:3000/api/account/delete', { method: 'DELETE', headers, body });

  test.each([
    ['no body', req()],
    ['the web card: Content-Type json and no body', req(undefined, { 'Content-Type': 'application/json' })],
    ['an empty string', req('')],
    ['invalid JSON', req('{nope')],
    ['JSON null', req('null')],
    ['no field', req('{}')],
    ['a non-string field', req('{"appleAuthorizationCode":42}')],
    ['a blank field', req('{"appleAuthorizationCode":"   "}')],
    ['an absurdly long field', req(JSON.stringify({ appleAuthorizationCode: 'x'.repeat(2049) }))],
  ])('%s is no code', async (_label, r) => {
    await expect(readAppleAuthorizationCode(r)).resolves.toBeNull();
  });

  test('a code is returned trimmed', async () => {
    await expect(readAppleAuthorizationCode(req('{"appleAuthorizationCode":" c0de.abc "}'))).resolves.toBe('c0de.abc');
  });
});

describe('exchangeAppleCode', () => {
  test('POSTs the form to /auth/token with no redirect_uri and returns the refresh token and the id_token sub', async () => {
    const f = jest.fn(async () => json(200, { access_token: 'at', refresh_token: 'rt-1', id_token: idToken('apple-sub-1'), expires_in: 3600 }));
    await expect(exchangeAppleCode('code-1', cfg, { fetch: f as unknown as typeof fetch, nowSec: () => 1_800_000_000 }))
      .resolves.toEqual({ refreshToken: 'rt-1', sub: 'apple-sub-1' });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(APPLE_TOKEN_URL);
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
    const form = formOf(init);
    expect(Object.keys(form).sort()).toEqual(['client_id', 'client_secret', 'code', 'grant_type']);
    expect(form).toMatchObject({ client_id: 'com.example.app', code: 'code-1', grant_type: 'authorization_code' });
    expectSecretFor1800000000(form.client_secret);
  });

  test.each([
    ['Apple refuses (400 invalid_grant)', async () => json(400, { error: 'invalid_grant' })],
    ['a 200 with no refresh token', async () => json(200, { access_token: 'at', id_token: idToken('apple-sub-1') })],
    ['a 200 with no readable id_token sub', async () => json(200, { access_token: 'at', refresh_token: 'rt-1', id_token: 'x.y.z' })],
    ['a network error', async () => { throw new TypeError('fetch failed'); }],
  ])('%s is null, and neither the code nor a token is logged', async (_label, impl) => {
    const f = jest.fn(impl);
    await expect(exchangeAppleCode('code-secret', cfg, { fetch: f as unknown as typeof fetch })).resolves.toBeNull();
    expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toMatch(/code-secret/);
  });

  test('an unusable private key is null and nothing is sent', async () => {
    const f = jest.fn(async () => json(200, { refresh_token: 'rt' }));
    await expect(exchangeAppleCode('code-1', { ...cfg, privateKeyPem: 'not a key' }, { fetch: f as unknown as typeof fetch })).resolves.toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});

describe('readAccountAppleSubject', () => {
  const user = (identities: Array<{ provider: string; id: string }>) => ({ id: 'user-1', identities });
  test.each([
    ['an Apple identity: its id is the Apple sub', async () => ({ data: { user: user([{ provider: 'email', id: 'user-1' }, { provider: 'apple', id: 'apple-sub-1' }]) }, error: null }), { status: 'apple', sub: 'apple-sub-1' }],
    ['no Apple identity: not_apple', async () => ({ data: { user: user([{ provider: 'email', id: 'user-1' }]) }, error: null }), { status: 'not_apple' }],
    ['Supabase refuses: unknown', async () => ({ data: { user: null }, error: { message: 'nope' } }), { status: 'unknown' }],
    ['the read throws: unknown', async () => { throw new TypeError('fetch failed'); }, { status: 'unknown' }],
  ])('%s', async (_label, impl, expected) => {
    const getUserById = jest.fn(impl);
    await expect(readAccountAppleSubject({ getUserById } as unknown as Parameters<typeof readAccountAppleSubject>[0], 'user-1')).resolves.toEqual(expected);
    expect(getUserById).toHaveBeenCalledWith('user-1');
  });
});

describe('revokeAppleRefreshToken', () => {
  test('POSTs the refresh token to /auth/revoke with token_type_hint=refresh_token; 200 = true', async () => {
    const f = jest.fn(async () => new Response(null, { status: 200 }));
    await expect(revokeAppleRefreshToken('rt-1', cfg, { fetch: f as unknown as typeof fetch, nowSec: () => 1_800_000_000 })).resolves.toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(APPLE_REVOKE_URL);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const form = formOf(init);
    expect(Object.keys(form).sort()).toEqual(['client_id', 'client_secret', 'token', 'token_type_hint']);
    expect(form).toMatchObject({ client_id: 'com.example.app', token: 'rt-1', token_type_hint: 'refresh_token' });
    expectSecretFor1800000000(form.client_secret);
  });

  test.each([
    ['a refusal (400)', async () => new Response(null, { status: 400 })],
    ['a network error', async () => { throw new TypeError('fetch failed'); }],
  ])('%s is false, never a throw, and the token is not logged', async (_label, impl) => {
    const f = jest.fn(impl);
    await expect(revokeAppleRefreshToken('rt-secret', cfg, { fetch: f as unknown as typeof fetch })).resolves.toBe(false);
    expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toMatch(/rt-secret/);
  });
});
