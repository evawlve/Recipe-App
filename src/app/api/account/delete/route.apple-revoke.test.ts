/**
 * `/api/account/delete` + Sign in with Apple revocation (s481 APPLE-REVOKE).
 *
 * What is pinned: a request with no Apple code (the app before this change, the web card's
 * `Content-Type: application/json` with no body, a malformed body) is today's response with ONE
 * key appended, `appleRevocation: 'no_code'`, byte for byte, and Apple is never called; a code
 * with the Apple env unset is 'not_configured' and Apple is never called; with the env set the
 * code is exchanged BEFORE `admin.deleteUser` and the refresh token revoked only AFTER it
 * succeeded; a refused deletion keeps today's 502 body exactly and revokes nothing; an Apple
 * failure is still a 200 with the account deleted; no status code changes; nothing logs the code
 * or a token; an unauthenticated request with a code never reaches Apple.
 *
 * Harness: the auth suite's supabase-js / `@/lib/auth` / `@/lib/db` mocks. global.fetch is
 * replaced with a mock (the ONLY way out of the route to Apple), and the Apple key is a
 * throwaway P-256 key generated per run, never a real one.
 */

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://unit.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'service-role-test';

import { generateKeyPairSync } from 'crypto';
import { NextRequest } from 'next/server';
import { DELETE } from './route';
import { resetSupabaseAuthClientForTests } from '@/lib/supabase/admin';
import { APPLE_REVOKE_URL, APPLE_TOKEN_URL } from '@/lib/auth/apple-revoke';

const mockGetUser = jest.fn();
const mockDeleteUser = jest.fn();
const mockGetUserById = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    auth: {
      getUser: (...a: unknown[]) => mockGetUser(...a),
      admin: {
        deleteUser: (...a: unknown[]) => mockDeleteUser(...a),
        getUserById: (...a: unknown[]) => mockGetUserById(...a),
      },
    },
  })),
}));

const mockGetCurrentUser = jest.fn();
jest.mock('@/lib/auth', () => ({
  getCurrentUser: (...a: unknown[]) => mockGetCurrentUser(...a),
}));

const mockFindUnique = jest.fn();
const mockDeleteMany = jest.fn();
jest.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: (...a: unknown[]) => mockFindUnique(...a) },
    nlpRequestLog: { deleteMany: (...a: unknown[]) => mockDeleteMany(...a) },
    mappingEventLog: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  },
}));

const APPLE_ENV = ['APPLE_TEAM_ID', 'APPLE_SIGNIN_KEY_ID', 'APPLE_SIGNIN_PRIVATE_KEY', 'APPLE_SIGNIN_CLIENT_ID'] as const;
const PEM = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
function setAppleEnv() {
  process.env.APPLE_TEAM_ID = 'TEAM123456';
  process.env.APPLE_SIGNIN_KEY_ID = 'KEY1234567';
  process.env.APPLE_SIGNIN_PRIVATE_KEY = PEM.replace(/\n/g, '\\n');
  process.env.APPLE_SIGNIN_CLIENT_ID = 'com.example.app';
}

const mockFetch = jest.fn();
const realFetch = global.fetch;
beforeAll(() => { global.fetch = mockFetch as unknown as typeof fetch; });
afterAll(() => { global.fetch = realFetch; });

const idToken = (sub: string) => `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.sig`;
const okToken = (sub = 'apple-sub-1') =>
  new Response(JSON.stringify({ access_token: 'at-9', refresh_token: 'rt-9', id_token: idToken(sub), expires_in: 3600 }), { status: 200 });
const appleUser = { data: { user: { id: 'user-1', identities: [{ provider: 'apple', id: 'apple-sub-1' }] } }, error: null };
const okRevoke = () => new Response(null, { status: 200 });

const URL_ = 'http://localhost:3000/api/account/delete';
const BEARER = { authorization: 'Bearer good-jwt' };
const req = (headers: Record<string, string> = {}, body?: string) => new NextRequest(URL_, { method: 'DELETE', headers, body });
const withCode = (headers: Record<string, string> = BEARER) =>
  req({ ...headers, 'Content-Type': 'application/json' }, JSON.stringify({ appleAuthorizationCode: 'code-secret-1' }));

/** Today's (pre-APPLE-REVOKE) 200 body for a mobile-only bearer user with no secret set, as exact text. */
const TODAY_MOBILE_ONLY =
  '{"success":true,"authDeleted":true,"requestLogRowsDeleted":2,"eventLogRowsUnlinked":null,"appDataFound":false,"appDataDeleted":false,' +
  '"message":"Account and all associated data deleted successfully","redirectTo":"/?message=Your%20account%20has%20been%20deleted%20successfully."}';
const withRevocation = (today: string, value: string) => `${today.slice(0, -1)},"appleRevocation":"${value}"}`;

describe('/api/account/delete + Sign in with Apple revocation', () => {
  const saved: Partial<Record<string, string | undefined>> = {};

  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of [...APPLE_ENV, 'TELEMETRY_USER_HASH_SECRET']) saved[k] = process.env[k];
    for (const k of APPLE_ENV) delete process.env[k];
    delete process.env.TELEMETRY_USER_HASH_SECRET;
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1', email: 'someone@example.org', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    });
    mockDeleteUser.mockResolvedValue({ data: { user: null }, error: null });
    mockGetUserById.mockResolvedValue(appleUser);
    mockGetCurrentUser.mockResolvedValue(null);
    mockFindUnique.mockResolvedValue(null);
    mockDeleteMany.mockResolvedValue({ count: 2 });
    mockFetch.mockReset();
    mockFetch.mockImplementation(async () => { throw new Error('unexpected fetch'); });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetSupabaseAuthClientForTests();
  });

  // (A1) The identity pin: today's exact text, one key appended.
  test('no body is today\'s 200 body byte for byte plus appleRevocation "no_code", and Apple is never called', async () => {
    setAppleEnv();
    const res = await DELETE(req(BEARER));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'no_code'));
    expect(mockDeleteUser).toHaveBeenCalledWith('user-1');
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockGetUserById).not.toHaveBeenCalled();
  });

  // (A2) #465's web card: Content-Type json with no body, over the cookie session.
  test('the web card\'s request (cookie, Content-Type json, no body) is the same as no header at all', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'cookie-user', email: 'web@example.org' });
    const card = await DELETE(req({ 'Content-Type': 'application/json' }));
    const bare = await DELETE(req());
    expect(card.status).toBe(200);
    const text = await card.text();
    expect(text).toBe(await bare.text());
    expect(JSON.parse(text).appleRevocation).toBe('no_code');
    expect(mockDeleteUser).toHaveBeenCalledTimes(2);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test.each([
    ['malformed JSON', '{"appleAuthorizationCode":'],
    ['another field', '{"code":"abc"}'],
    ['a number', '{"appleAuthorizationCode":7}'],
  ])('a body with %s is no_code: today\'s response, Apple never called', async (_label, body) => {
    setAppleEnv();
    const res = await DELETE(req({ ...BEARER, 'Content-Type': 'application/json' }, body));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'no_code'));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // (A3) The not_configured guard.
  test('a code with the Apple env unset is not_configured: the deletion runs as today and Apple is never called', async () => {
    const res = await DELETE(withCode());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'not_configured'));
    expect(mockDeleteUser).toHaveBeenCalledWith('user-1');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // (A4) The happy path and its ORDER.
  test('a code is exchanged BEFORE deleteUser and revoked AFTER it: revoked', async () => {
    setAppleEnv();
    mockFetch.mockImplementationOnce(async () => okToken()).mockImplementationOnce(async () => okRevoke());
    const res = await DELETE(withCode());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'revoked'));
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0][0]).toBe(APPLE_TOKEN_URL);
    expect(new URLSearchParams(String(mockFetch.mock.calls[0][1].body)).get('code')).toBe('code-secret-1');
    expect(mockFetch.mock.calls[1][0]).toBe(APPLE_REVOKE_URL);
    expect(new URLSearchParams(String(mockFetch.mock.calls[1][1].body)).get('token')).toBe('rt-9');
    const [tokenOrder, revokeOrder] = mockFetch.mock.invocationCallOrder;
    expect(mockGetUserById.mock.invocationCallOrder[0]).toBeLessThan(tokenOrder);
    expect(tokenOrder).toBeLessThan(mockDeleteUser.mock.invocationCallOrder[0]);
    expect(revokeOrder).toBeGreaterThan(mockDeleteUser.mock.invocationCallOrder[0]);
  });

  // (A5) A refused deletion: today's 502 exactly, and nothing revoked.
  test('a refused deletion keeps today\'s 502 body exactly and never revokes', async () => {
    setAppleEnv();
    mockFetch.mockImplementationOnce(async () => okToken()).mockImplementationOnce(async () => okRevoke());
    mockDeleteUser.mockResolvedValue({ data: { user: null }, error: { message: 'boom' } });
    const res = await DELETE(withCode());
    expect(res.status).toBe(502);
    expect(await res.text()).toBe('{"error":"Auth deletion failed","reason":"auth_delete_failed","detail":"boom"}');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe(APPLE_TOKEN_URL);
  });

  // (A6) Apple failures never change the status or stop the deletion.
  test.each([
    ['Apple refuses the code (400)', async () => new Response('{"error":"invalid_grant"}', { status: 400 })],
    ['the exchange throws', async () => { throw new TypeError('fetch failed'); }],
  ])('%s: still a 200, the account is deleted, exchange_failed, no revoke', async (_label, impl) => {
    setAppleEnv();
    mockFetch.mockImplementationOnce(impl);
    const res = await DELETE(withCode());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'exchange_failed'));
    expect(mockDeleteUser).toHaveBeenCalledWith('user-1');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('a refused revocation is still a 200 with revoke_failed, and neither the code nor a token is logged', async () => {
    setAppleEnv();
    mockFetch.mockImplementationOnce(async () => okToken()).mockImplementationOnce(async () => new Response(null, { status: 400 }));
    const res = await DELETE(withCode());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'revoke_failed'));
    expect(JSON.stringify((console.warn as jest.Mock).mock.calls)).not.toMatch(/code-secret-1|rt-9|at-9/);
  });

  // (A7) The subject check: only the deleted account's own Apple link is ever revoked.
  test('an account with no Apple identity is not_apple: deleted as today, Apple never called', async () => {
    setAppleEnv();
    mockGetUserById.mockResolvedValue({ data: { user: { id: 'user-1', identities: [{ provider: 'email', id: 'user-1' }] } }, error: null });
    const res = await DELETE(withCode());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'not_apple'));
    expect(mockDeleteUser).toHaveBeenCalledWith('user-1');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('a code from ANOTHER Apple ID is subject_mismatch: deleted, exchanged, never revoked', async () => {
    setAppleEnv();
    mockFetch.mockImplementationOnce(async () => okToken('apple-sub-OTHER')).mockImplementationOnce(async () => okRevoke());
    const res = await DELETE(withCode());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'subject_mismatch'));
    expect(mockDeleteUser).toHaveBeenCalledWith('user-1');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe(APPLE_TOKEN_URL);
  });

  test.each([
    ['refuses', async () => ({ data: { user: null }, error: { message: 'nope' } })],
    ['throws', async () => { throw new TypeError('fetch failed'); }],
  ])('an identity read that %s is exchange_failed: deleted as today, Apple never called', async (_label, impl) => {
    setAppleEnv();
    mockGetUserById.mockImplementationOnce(impl);
    const res = await DELETE(withCode());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(withRevocation(TODAY_MOBILE_ONLY, 'exchange_failed'));
    expect(mockDeleteUser).toHaveBeenCalledWith('user-1');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('an unauthenticated request with a code is today\'s 401 and never reaches Apple', async () => {
    setAppleEnv();
    const res = await DELETE(withCode({}));
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('{"error":"Unauthorized","reason":"missing_credentials"}');
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockDeleteUser).not.toHaveBeenCalled();
  });
});
