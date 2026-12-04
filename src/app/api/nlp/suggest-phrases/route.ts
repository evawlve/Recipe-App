import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest } from '@/lib/auth/request-auth';
import { readBodyTextWithin } from '@/lib/nlp/parse-bounds';
import { MAX_SUGGEST_BODY_BYTES, readSuggestInput, suggestPhrases } from '@/lib/nlp/phrase-suggest';
import { takeSuggestSlot } from '@/lib/nlp/phrase-suggest-limit';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const runtime = 'nodejs';

const answer = (body: object, status = 200, headers: Record<string, string> = {}): NextResponse =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

/**
 * POST /api/nlp/suggest-phrases — up to three short phrases a person would say for one food (s480 SUGGEST-PHRASES).
 *
 * `{ name, brand?, typed? }` → 200 `{ phrases: string[] }`, 0 to 3 of them. An EMPTY list is an answer ("none is safe");
 * anything that kept us from an answer is not a 200. The phone still drops what it has already saved, for this food or
 * another one: the picks live there. Reads and writes no table; the model call, the rules and the limits are in
 * `src/lib/nlp/phrase-suggest*.ts`.
 */
export async function POST(req: NextRequest) {
  const auth = await authenticateRequest(req, { accept: ['key', 'bearer'] });
  if (auth.via === null) return answer({ error: 'Unauthorized' }, 401);

  const raw = await readBodyTextWithin(req.body, MAX_SUGGEST_BODY_BYTES);
  if (raw === null) return answer({ error: 'Request too large' }, 413);
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // A body that is not JSON reads as no body: the 400 below.
  }
  const input = readSuggestInput(body);
  if (!input) return answer({ error: 'Send name (text), and optionally brand and typed' }, 400);

  // The dev key has no account to count; every signed-in account is counted, with no email allowlist.
  const slot = auth.userId ? takeSuggestSlot(auth.userId) : null;
  if (slot && !slot.ok) {
    return answer({ error: 'Too many suggestions. Try again later.' }, 429, { 'Retry-After': slot.over === 'day' ? '3600' : '60' });
  }
  try {
    const phrases = await suggestPhrases(input, req.signal);
    return phrases ? answer({ phrases }) : answer({ error: 'Suggestions are not available right now' }, 503);
  } catch (err) {
    console.error('[suggest-phrases]', (err as Error)?.name ?? 'error');
    return answer({ error: 'Suggestions are not available right now' }, 503);
  } finally {
    slot?.release();
  }
}
