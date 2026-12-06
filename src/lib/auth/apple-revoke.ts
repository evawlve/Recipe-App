/**
 * Sign in with Apple token revocation for account deletion (s481 APPLE-REVOKE).
 *
 * Apple requires an app that offers Sign in with Apple to revoke the user's tokens when the
 * account is deleted (TN3194). Supabase keeps no Apple token, so the app sends a FRESH
 * authorization code with the delete request; this module trades it for a refresh token at
 * Apple's /auth/token and later revokes that token at /auth/revoke. Nothing is stored.
 *
 * - The code is single-use and short-lived (five minutes): the route exchanges it BEFORE the
 *   Supabase deletion and revokes only AFTER the deletion succeeded.
 * - Every Apple call goes through `postAppleForm()` with an injectable `fetch`, so a test never
 *   reaches the network. Nothing here logs a code, a token or the private key.
 * - Config is read PER CALL from four env names; any one unset or empty = not configured, and
 *   the route then behaves exactly as before this module existed.
 * - The client secret is an ES256 JWT signed with node:crypto (no new dependency).
 * - A code is revoked only when it belongs to the account being deleted: the `sub` of the
 *   id_token Apple returns with the refresh token must equal the account's Apple identity id
 *   (read before the deletion, which removes it). A code from another Apple ID is never revoked.
 */
import { createPrivateKey, sign } from 'crypto';
import type { User } from '@supabase/supabase-js';

/** What the delete route reports in its 200 body as `appleRevocation`. */
export type AppleRevocation =
  | 'revoked'
  | 'no_code'
  | 'not_configured'
  | 'not_apple'
  | 'exchange_failed'
  | 'subject_mismatch'
  | 'revoke_failed';

/** The account's Apple identity: its Apple `sub`, none, or unknown (the read failed). */
export type AccountAppleSubject = { status: 'apple'; sub: string } | { status: 'not_apple' } | { status: 'unknown' };

/** What a successful code exchange yields: the refresh token and the Apple `sub` it was issued for. */
export interface AppleExchange {
  refreshToken: string;
  sub: string;
}

export interface AppleRevokeConfig {
  teamId: string;
  keyId: string;
  /** The App ID the native code was issued to (the bundle id), used as `client_id` and the JWT `sub`. */
  clientId: string;
  privateKeyPem: string;
}

export interface AppleRevokeDeps {
  fetch?: typeof fetch;
  nowSec?: () => number;
}

export const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
export const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const APPLE_AUDIENCE = 'https://appleid.apple.com';
/** The client secret lives five minutes: it is signed per request, so it never needs rotating. */
const CLIENT_SECRET_TTL_SEC = 300;
/** Each Apple call gives up after this long; a slow Apple never holds a deletion for long. */
const APPLE_TIMEOUT_MS = 5000;
/** A real code is ~64 chars; anything absurdly long is not sent anywhere. */
const MAX_CODE_LENGTH = 2048;

/** The four values, or null when any is unset or empty (fail-soft: the deletion is unaffected). */
export function readAppleRevokeConfig(): AppleRevokeConfig | null {
  const teamId = (process.env.APPLE_TEAM_ID ?? '').trim();
  const keyId = (process.env.APPLE_SIGNIN_KEY_ID ?? '').trim();
  const clientId = (process.env.APPLE_SIGNIN_CLIENT_ID ?? '').trim();
  // A .env value holds the .p8 on one line with `\n` escapes.
  const privateKeyPem = (process.env.APPLE_SIGNIN_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();
  if (!teamId || !keyId || !clientId || !privateKeyPem) return null;
  return { teamId, keyId, clientId, privateKeyPem };
}

/**
 * The optional `{ appleAuthorizationCode }` JSON body. No body, an empty body (the web card
 * sends `Content-Type: application/json` with none), invalid JSON or a missing / non-string /
 * blank field are all "no code" — never an error.
 */
export async function readAppleAuthorizationCode(req: Request): Promise<string | null> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (!text) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const code = (parsed as Record<string, unknown>).appleAuthorizationCode;
  if (typeof code !== 'string') return null;
  const trimmed = code.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_CODE_LENGTH ? trimmed : null;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/**
 * The account's Apple identity, read BEFORE the deletion (the deletion removes it). Supabase's
 * identity `id` is the provider's user id, i.e. Apple's `sub`. Never throws.
 */
export async function readAccountAppleSubject(
  admin: { getUserById(uid: string): Promise<{ data: { user: User | null }; error: unknown }> },
  userId: string,
): Promise<AccountAppleSubject> {
  try {
    const { data, error } = await admin.getUserById(userId);
    if (error || !data.user) {
      console.warn('[account.delete] Apple identity read failed');
      return { status: 'unknown' };
    }
    const apple = (data.user.identities ?? []).find((i) => i.provider === 'apple' && typeof i.id === 'string' && i.id);
    return apple ? { status: 'apple', sub: apple.id } : { status: 'not_apple' };
  } catch (err) {
    console.warn('[account.delete] Apple identity read threw:', err instanceof Error ? err.name : 'error');
    return { status: 'unknown' };
  }
}

/**
 * The `sub` claim of the id_token Apple's /auth/token returned. Not signature-checked: it came
 * straight from Apple's token endpoint over TLS in answer to our signed request (OpenID Connect
 * Core 3.1.3.7, step 6). Null if absent or unreadable.
 */
export function subjectOfIdToken(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown };
    return typeof claims.sub === 'string' && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

/** Apple's client secret: header {alg ES256, kid}, claims {iss team, iat, exp, aud, sub client}. */
export function appleClientSecret(cfg: AppleRevokeConfig, nowSec: number = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: cfg.keyId }));
  const payload = b64url(JSON.stringify({
    iss: cfg.teamId,
    iat: nowSec,
    exp: nowSec + CLIENT_SECRET_TTL_SEC,
    aud: APPLE_AUDIENCE,
    sub: cfg.clientId,
  }));
  const input = `${header}.${payload}`;
  // A JWT ES256 signature is raw r||s (64 bytes), not DER: `ieee-p1363` is load-bearing.
  const sig = sign('sha256', Buffer.from(input), { key: createPrivateKey(cfg.privateKeyPem), dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64url(sig)}`;
}

/** The ONE place Apple is called: a form POST with a timeout. */
async function postAppleForm(url: string, form: Record<string, string>, deps: AppleRevokeDeps): Promise<Response> {
  const doFetch = deps.fetch ?? globalThis.fetch;
  return doFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
  });
}

/**
 * Trade the authorization code for a refresh token and the Apple `sub` it belongs to. Null on
 * ANY failure (Apple refused, no refresh token, no readable id_token `sub`, a network error or
 * timeout, an unusable private key) — never throws. No
 * `redirect_uri`: a native sign-in sends none, and Apple wants it only when the original
 * request had one.
 */
export async function exchangeAppleCode(code: string, cfg: AppleRevokeConfig, deps: AppleRevokeDeps = {}): Promise<AppleExchange | null> {
  try {
    const nowSec = deps.nowSec ? deps.nowSec() : Math.floor(Date.now() / 1000);
    const res = await postAppleForm(APPLE_TOKEN_URL, {
      client_id: cfg.clientId,
      client_secret: appleClientSecret(cfg, nowSec),
      code,
      grant_type: 'authorization_code',
    }, deps);
    if (!res.ok) {
      console.warn('[account.delete] Apple code exchange refused:', res.status);
      return null;
    }
    const body = (await res.json()) as { refresh_token?: unknown; id_token?: unknown };
    const sub = subjectOfIdToken(body.id_token);
    if (typeof body.refresh_token !== 'string' || !body.refresh_token || !sub) return null;
    return { refreshToken: body.refresh_token, sub };
  } catch (err) {
    console.warn('[account.delete] Apple code exchange failed:', err instanceof Error ? err.name : 'error');
    return null;
  }
}

/** Revoke the refresh token. True only on Apple's 200 (also its answer for an already-revoked token). Never throws. */
export async function revokeAppleRefreshToken(token: string, cfg: AppleRevokeConfig, deps: AppleRevokeDeps = {}): Promise<boolean> {
  try {
    const nowSec = deps.nowSec ? deps.nowSec() : Math.floor(Date.now() / 1000);
    const res = await postAppleForm(APPLE_REVOKE_URL, {
      client_id: cfg.clientId,
      client_secret: appleClientSecret(cfg, nowSec),
      token,
      token_type_hint: 'refresh_token',
    }, deps);
    if (!res.ok) console.warn('[account.delete] Apple token revocation refused:', res.status);
    return res.ok;
  } catch (err) {
    console.warn('[account.delete] Apple token revocation failed:', err instanceof Error ? err.name : 'error');
    return false;
  }
}
