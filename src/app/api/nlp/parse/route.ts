import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
// Statically imported, unlike almost everything else this handler uses: write-policy.ts
// imports only `node:async_hooks`, so it costs nothing at module load and the route must
// be able to open the scope before the first dynamic import inside the handler.
import { runWithWritePolicy, currentWriteReceipt, type WritePolicyOptions } from '@/lib/write-policy';
// The `?stream=1` frame contract (types, SSE encoder, headers). Pure — its only import
// is a type — so static is free, like write-policy above.
import { encodeSseFrame, PARSE_STREAM_HEADERS, type ParseStreamSegmenter, type ParseStreamSink } from '@/lib/nlp/parse-stream';
// The other static import. It replaces the module-scope `createClient(url || '', key || '')`
// this route used to build at import time — which threw in any process without the
// Supabase env. The client is now built lazily, on the first bearer, in
// src/lib/supabase/admin.ts; the dev-key path never builds it at all.
import { authenticateRequest } from '@/lib/auth/request-auth';
// Keyed hash of the bearer's user id for MappingEventLog.userHash (s457 UID-1). Pure (node:crypto only).
import { hashUserIdForTelemetry, MEL_USER_HASH_DEV } from '@/lib/auth/telemetry-user-hash';
import { redactFatSecretEventRow } from '@/lib/mapping/fatsecret-log-redaction';
// Pure (its only import is a type), so static is free. Owns the limit defaults, the
// per-request env read, the "did this request do paid work?" predicate, and the
// process-local in-flight cap and reservation-error breaker.
import {
  readParseLimits, isFreeParseRequest,
  acquireInflight, releaseInflight,
  recordReservationFailure, recordReservationSuccess, reservationFailsClosed,
  isReservationTimeout, RESERVATION_TX_MAX_WAIT_MS, RESERVATION_TX_TIMEOUT_MS,
  pruneRequestLog,
} from '@/lib/nlp/parse-rate-limit';
import { isNoSaveTester } from '@/lib/nlp/nosave-testers';
import { isPourOntoSecondFood, restoreLeadingPour } from '@/lib/parse/loose-measures';
import { maskKeptDishNames } from '@/lib/nlp/kept-dish-names';
import { cookingStateFor } from '@/lib/nlp/cooking-state';
import { amountAssumedFor } from '@/lib/nlp/amount-assumed';
import { displayFdcName } from '@/lib/search/display-fdc-name';
// Pure (no imports), so static is free. The per-request input bounds and their 413 copy.
import {
  MAX_PARSE_BODY_BYTES, contentLengthTooLarge, readBodyTextWithin, checkParseBounds,
  capSegmentedItems, PARSE_TOO_LARGE_MESSAGE,
} from '@/lib/nlp/parse-bounds';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const runtime = 'nodejs';

type ParsedInputItem = {
  rawText: string;
  mealType: 'breakfast' | 'lunch' | 'dinner' | 'snacks';
  brand: string;
  normalizedForm: string;
};

const MEAL_SUFFIX = /\s*(?:for|at|as)\s+(breakfast|lunch|dinner|snacks?)\s*\.?\s*$/i;
const MULTI_ITEM_SIGNALS = /[,;\n+&]|\b(?:and|with|plus|con|y)\b/i;

/**
 * Short text with no list separators describes exactly one food item; the
 * LLM split would echo it back after seconds of latency. Returns the item
 * (with any trailing "for breakfast"-style meal marker extracted) when the
 * text is unambiguously single-item, or null to fall through to the LLM.
 */
function singleItemFromText(text: string): ParsedInputItem | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 60) return null;

  let mealType: ParsedInputItem['mealType'] = 'snacks';
  let rawText = trimmed;
  const mealMatch = trimmed.match(MEAL_SUFFIX);
  if (mealMatch) {
    const meal = mealMatch[1].toLowerCase();
    mealType = meal === 'snack' ? 'snacks' : (meal as ParsedInputItem['mealType']);
    rawText = trimmed.slice(0, mealMatch.index).trim();
  }

  if (rawText.length === 0 || MULTI_ITEM_SIGNALS.test(maskKeptDishNames(rawText))) return null;
  // S202 (cloud-35 F9): `a splash of syrup on pancakes` is two foods — let the segmenter split it.
  if (isPourOntoSecondFood(rawText)) return null;
  if (rawText.split(/\s+/).length > 6) return null;

  return { rawText, mealType, brand: '', normalizedForm: '' };
}

export async function POST(req: NextRequest) {
  // Skip execution during build time
  if (process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.BUILD_TIME === 'true') {
    return NextResponse.json({ error: "Not available during build" }, { status: 503 });
  }

  // Who is calling — the dev key (bypass; fails closed on an unset/empty DEV_API_KEY) or
  // a Supabase JWT bearer, through the shared chokepoint. The three 401 bodies below are
  // the ones this route has always sent, keyed on the helper's failure reason, so no
  // client sees a new string.
  const auth = await authenticateRequest(req, { accept: ['key', 'bearer'] });
  if (auth.via === null) {
    const message =
      auth.reason === 'invalid_bearer' ? 'Unauthorized: Invalid authentication session'
      : auth.reason === 'auth_unavailable' ? 'Unauthorized: Auth service validation failed'
      : 'Unauthorized: Missing or invalid token';
    return NextResponse.json({ error: message }, { status: 401 });
  }

  let isDevBypass = auth.via === 'key';
  const userId = auth.userId;
  const userEmail = auth.email;
  // MappingEventLog.userHash: keyed on auth.via, NEVER isDevBypass: an @google.com bearer is a real account (s457 UID-1)
  const melUserHash = auth.via === 'key' ? MEL_USER_HASH_DEV : hashUserIdForTelemetry(auth.userId);

  // Check if user email qualifies for the dev/test bypass. The review domain ONLY — the
  // 'test'/'dev' substring checks were removed 2026-08-20: any real user whose address
  // contained either substring skipped rate limiting. The one exact-address entry, an
  // unreceivable RFC 2606 example.com address, was removed 2026-09-24 (review H3): anyone
  // could register it while Supabase's "Confirm email" is OFF, and Diego's own bypass is
  // the dev key. `userEmail` is null unless GoTrue confirmed the address (request-auth.ts)
  // — which, with that setting OFF, it does at signup, so this suffix rule is only as
  // strong as the console setting. Deliberately INLINE in this route, not in the helper: doc-check claim
  // `dev-bypass-email-substring-removed` greps THIS file for substring checks and would
  // pass vacuously if the allowlist lived anywhere else.
  if (userEmail && userEmail.endsWith('@google.com')) {
    isDevBypass = true;
  }

  // THE LIMITER'S PER-REQUEST STATE (review H2). The reservation itself runs further down,
  // after the body is validated and bounded — a refused body never reserves and so never
  // refunds. `settle()` is the ONE way a run gives back what it took: the reserved
  // NlpRequestLog row (refunded when the run did no paid work or threw) and the in-flight
  // slot. Idempotent, and it never throws, because it is called from every place a run can
  // end — on the one-shot wire the callback, its `finally` and the outer `catch`; on the
  // stream wire the producer's `then` / `catch`, which run AFTER this handler has returned.
  // Never from a handler-level `finally`: on `?stream=1` that runs before the mapper starts.
  let reservedId: string | null = null;
  let inflightHeld = false;
  let settled = false;
  async function settle(refund: boolean): Promise<void> {
    if (settled) return;
    settled = true;
    if (refund && reservedId) {
      try {
        await prisma.nlpRequestLog.delete({ where: { id: reservedId } });
      } catch (dbErr) {
        // Swallowed: the user has paid one slot for a request that should have been free.
        console.error('NLP Parse Rate Limiter refund failed:', dbErr);
      }
    }
    if (inflightHeld && userId) {
      inflightHeld = false;
      releaseInflight(userId);
    }
  }

  try {
    // Validate required environment variables at request time
    const requiredEnv = ['DATABASE_URL'];
    const missingEnv = requiredEnv.filter(name => !process.env[name]);
    if (missingEnv.length > 0) {
      // The names go to the log, never to the caller (review L7): the body is a fixed string.
      console.error('NLP Parse API Error: Missing environment variables:', missingEnv);
      return NextResponse.json({ error: 'Configuration error' }, { status: 500 });
    }

    // INPUT BOUNDS (review H1), cheapest first and all of them before any paid work.
    // `content-length` refuses an honest oversized body before a byte is read; the bounded
    // read refuses one sent without the header (chunked) at the same cap, so parsing costs
    // at most MAX_PARSE_BODY_BYTES of memory. Then the existing 400, then the char/item
    // bounds. They apply to EVERY caller, the dev key included — see parse-bounds.ts.
    if (contentLengthTooLarge(req.headers.get('content-length'))) {
      return NextResponse.json({ error: PARSE_TOO_LARGE_MESSAGE }, { status: 413 });
    }
    const rawBody = await readBodyTextWithin(req.body, MAX_PARSE_BODY_BYTES);
    if (rawBody === null) {
      return NextResponse.json({ error: PARSE_TOO_LARGE_MESSAGE }, { status: 413 });
    }
    // JSON.parse throws on a malformed or empty body exactly as `req.json()` did, into the
    // handler's own 500 branch — unchanged behaviour.
    const body = JSON.parse(rawBody);
    const { text, items: inputItems } = body;
    if ((!text || typeof text !== 'string') && (!inputItems || !Array.isArray(inputItems))) {
      return NextResponse.json({ error: 'Either "text" (string) or "items" (array) field is required' }, { status: 400 });
    }
    const tooLarge = checkParseBounds(body);
    if (tooLarge) {
      return NextResponse.json({ error: tooLarge.error }, { status: tooLarge.status });
    }

    // RATE LIMIT — RESERVE (review H2; skipped for the dev key and the email allowlist, so
    // the bounds above are the only cap those callers get). In order:
    //  1. the in-flight cap, before any DB call: a third concurrent run is refused here;
    //  2. one transaction that locks this user, counts both windows, and writes this
    //     request's row only when both are under the limit — so N parallel requests can no
    //     longer all read the same count and all do paid work;
    //  3. DB errors: an isolated one fails open, a run of them fails closed (503); a
    //     transaction timeout (P2028) means the user's own reservations are queued behind
    //     the lock, i.e. they are at the cap — a 429, not an error.
    // Limits come from the env on every request (edit + restart, no rebuild) and fail closed
    // to 10/min · 100/day. The refund is `settle()`, where each run ends.
    if (!isDevBypass && userId) {
      if (!acquireInflight(userId)) {
        return NextResponse.json({
          error: 'You already have food logs being processed. Please wait for them to finish.'
        }, { status: 429 });
      }
      inflightHeld = true;

      const { perMinute, perDay } = readParseLimits();
      const reserveUserId = userId;
      try {
        const reservation = await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reserveUserId}::text))`;
          // Sequential, not Promise.all: an interactive transaction runs on ONE connection,
          // so parallel queries inside it would only queue, and minute-first keeps the order.
          const now = Date.now();
          const recentRequests = await tx.nlpRequestLog.count({
            where: { userId: reserveUserId, createdAt: { gte: new Date(now - 60 * 1000) } },
          });
          const dailyRequests = await tx.nlpRequestLog.count({
            where: { userId: reserveUserId, createdAt: { gte: new Date(now - 24 * 60 * 60 * 1000) } },
          });
          if (recentRequests >= perMinute) return { over: 'minute' as const };
          if (dailyRequests >= perDay) return { over: 'day' as const };
          const row = await tx.nlpRequestLog.create({ data: { userId: reserveUserId } });
          return { reservedId: row.id };
        }, { maxWait: RESERVATION_TX_MAX_WAIT_MS, timeout: RESERVATION_TX_TIMEOUT_MS });
        recordReservationSuccess();

        if ('over' in reservation) {
          await settle(false);
          return NextResponse.json({
            error: reservation.over === 'minute'
              ? 'Too many requests. Please wait a minute before making another food log attempt.'
              : `Daily NLP log limit reached (${perDay} logs). Please try again tomorrow!`
          }, { status: 429 });
        }
        reservedId = reservation.reservedId;

        // Retention (S68): a row was reserved and the transaction has committed, so the prune
        // runs OUTSIDE it and the advisory lock. Throttled per process; a failure here never
        // fails a parse, never refunds, never touches `inflight`.
        try {
          await pruneRequestLog(prisma);
        } catch (err) {
          console.warn('[nlp-parse] request-log prune failed', err);
        }
      } catch (dbErr) {
        if (isReservationTimeout(dbErr)) {
          await settle(false);
          return NextResponse.json({
            error: 'Too many requests. Please wait a minute before making another food log attempt.'
          }, { status: 429 });
        }
        const failures = recordReservationFailure();
        console.error('NLP Parse Rate Limiter DB Error:', dbErr);
        if (reservationFailsClosed(failures)) {
          await settle(false);
          return NextResponse.json({
            error: 'Food logging is temporarily unavailable. Please try again in a moment.'
          }, { status: 503 });
        }
        // Fail open: an isolated tracking error must not block an active user. Nothing was
        // reserved, so this request is not charged either.
      }
    }

    const { segmentTextWithAi } = await import('@/lib/nlp/ai-segmenter');
    const { canonicalizeSegLine } = await import('@/lib/nlp/seg-line-key');
    const { lookupSegmentationCache, writeSegmentationCache } = await import('@/lib/nlp/segmentation-cache');
    const { forceSegmentText } = await import('@/lib/nlp/heuristic-segmenter');
    const { foldTrailingQuantityClauses } = await import('@/lib/nlp/trailing-quantity-fold');
    const { resolveSelfCorrections } = await import('@/lib/nlp/self-correction');
    const { dropNegatedParts, stripSoloRemoval, itemRemovalClause, bunBuildClause } = await import('@/lib/nlp/negated-part-drop');
    const { foldModifierStutter } = await import('@/lib/nlp/modifier-stutter-fold');
    const { dropDishParts, readMadeWithHeads } = await import('@/lib/nlp/dish-part-drop');
    const { dropMeasuredRecipeHead } = await import('@/lib/nlp/measured-recipe-head-drop');
    const { foldDrinkMilk } = await import('@/lib/nlp/drink-milk-fold');
    const { dropSegmenterEchoes } = await import('@/lib/nlp/segmenter-echo-drop');
    const { rewriteExtraPortions } = await import('@/lib/nlp/extra-portion');
    const { fillRestaurantBrand } = await import('@/lib/nlp/restaurant-brand-fill');
    const { stripKeptSeasoning } = await import('@/lib/nlp/kept-seasoning');
    const { splitSpanishCon } = await import('@/lib/nlp/spanish-con-split');
    const { dropSeasoningParts } = await import('@/lib/nlp/seasoning-part-drop');
    const { dropPriceParts, isPriceOnly } = await import('@/lib/nlp/price-part-drop');
    const { splitAmountOfBoundaries } = await import('@/lib/nlp/amount-of-split');
    const { stripAbsentAddin } = await import('@/lib/nlp/absent-addin');
    const { toppingPortion } = await import('@/lib/nlp/topping-portion');
    const { parseIngredientLine } = await import('@/lib/parse/ingredient-line');
    const { mapIngredientWithFallback } = await import('@/lib/mapping/map-ingredient-with-fallback');
    const {
      resolveFoodDetails, isDegenerateNutrition, per100gFromBilledMacros,
      isPer100gInconsistentWithBilled,
    } = await import('@/lib/nlp/resolve-payload');
    const { applyComponentSubtraction } = await import('@/lib/nlp/component-subtraction');
    const { isSyntheticGramsTier, portionProvenanceForTier } = await import('@/lib/mapping/serving-ai-tiers');
    const { logger } = await import('@/lib/logger');
    const { foldsSpanishFoodDiminutive } = await import('@/lib/parse/ingredient-line');   // s483 DIM-HINT

    // Cold-run flag for cache audits (Phase 0 flywheel): bypasses BOTH
    // FoodMapping cache layers so cold-vs-warm parity runs measure the full
    // pipeline. Admin-only — regular users must never pay cold latency.
    const noCache = isDevBypass &&
      (req.nextUrl.searchParams.get('nocache') === '1' || body.nocache === true);

    // Companion to nocache: this request PERSISTS NOTHING IT COMPUTES. Admin-only.
    //
    // nocache alone still saved every line, so a cold audit rewrote the cache it
    // was auditing — one cold golden run on 2026-08-02 changed 20 rows and added
    // 3 over freshly agent-screened rows. Deliberately a SEPARATE flag rather
    // than implied by nocache: some cold runs (a warm-from-cold) do want the write.
    //
    // WIDENED 2026-08-18 (P6). It used to gate exactly one write, FoodMapping, via
    // `skipSave` below — so a "read-only" measurement run still wrote FdcServing,
    // OffServing, AiGeneratedServing and SegmentationCache rows through the
    // hydration lane, self-warming the AI-serving tiers it was there to measure.
    // It now ALSO opens a request-scoped write policy (see the wrap further down)
    // that refuses those at their writers. Every existing sender already meant the
    // wide thing: scripts/eval/run-eval.ts ("a cold run cannot rewrite the cache it
    // measures"), scripts/eval/probe-classify-seeds.ts, and mobile's
    // EXPO_PUBLIC_SUPPRESS_MAPPING_WRITES.
    //
    // STILL WRITTEN under nosave, on purpose: MappingEventLog (the measurement
    // itself), the FoodMapping usedCount/lastUsedAt bumps on a warm READ, and the
    // upstream mirrors (FatSecretFood, OffFood, AiGeneratedFood, LearnedSynonym) —
    // caches of other people's data, not rows this request computed. AiNormalizeCache is
    // NOT one of them: it is the model's reading of the line, refused under nosave
    // (s461; 'aiNormalizeCache' in the policy below).
    // TESTER ALLOWLIST (2026-08-23, plan 11 §4, after H3 #369): a bearer account listed in
    // NOSAVE_TESTER_EMAILS may ask for the write policy too — device sittings must not warm
    // the production cache — and gets NOTHING else: not the rate-limit bypass, not noCache,
    // not the debug echo. Shape + fail-closed rule: src/lib/nlp/nosave-testers.ts.
    const noSaveAllowed = isDevBypass || isNoSaveTester(userEmail);
    const noSave = noSaveAllowed &&
      (req.nextUrl.searchParams.get('nosave') === '1' || body.nosave === true);

    // Diagnostic echo for the golden eval (2026-08-17): put `servingTier` and
    // `cacheHit` on each response item. DEV-BYPASS ONLY, and only when asked —
    // without the flag the response is byte-identical to before this existed
    // (pinned by route.debug-echo.test.ts). `servingTier` is a pipeline taxonomy
    // the client may never read ("it may never say WHY"); the honest client field
    // is `portionEstimated` below. It is here because the tier is otherwise
    // written to MappingEventLog only, and scripts/eval/run-eval.ts is
    // deliberately dependency-free — it sends `debug=1` in --nocache mode and
    // scores `expectServingTier` off this field.
    const debugEcho = isDevBypass &&
      (req.nextUrl.searchParams.get('debug') === '1' || body.debug === true);

    // Streamed response (`?stream=1` or `body.stream === true`) — any caller, no bypass
    // needed: it changes WHEN bytes leave, never what is computed or persisted. Frame
    // contract and rationale: src/lib/nlp/parse-stream.ts.
    const wantStream =
      req.nextUrl.searchParams.get('stream') === '1' || body.stream === true;

    // ============================================================
    // REQUEST-SCOPED WRITE POLICY (nosave=1)
    // ============================================================
    // Everything from the segmentation split to the response runs inside ONE
    // AsyncLocalStorage scope, so `nosave=1` can mean the wide thing — "this request
    // persists nothing it computed" — without a policy argument threaded through the
    // twelve production call sites of `hydrateAndSelectServing()` and the one inside
    // `build-fatsecret-result.ts` that no argument can reach. The writers consult the
    // scope themselves (`isWriteSuppressed()` in fdc-ai-backfill.ts, ai-backfill.ts,
    // ambiguous-unit-backfill.ts, segmentation-cache.ts); nothing between here and them
    // changed.
    //
    // The outer try/catch stays OUTSIDE this wrap: a throw must still be caught by the
    // handler's own 500 branch, and the policy must be off by the time it is. That needs
    // the `return await` below — a bare `return promise` inside a try block hands the
    // rejection straight past the catch, and did until 2026-08-21 (pinned by
    // route.rate-limit.test.ts: a mapper throw is a 500 and its reservation is refunded).
    // `emit` is the stream sink (null on the one-shot path). It receives `segments` once
    // the split is known and one `item` per line as it resolves; `done`/`error` are the
    // caller's, because only the caller knows whether the run completed.
    async function runParse(emit: ParseStreamSink | null): Promise<{
      parsedItems: unknown[];
      receipt: ReturnType<typeof currentWriteReceipt>;
      /** true = no paid work (isFreeParseRequest): the reservation is refunded. */
      free: boolean;
    }> {
      let items: Array<{ rawText: string; mealType: 'breakfast' | 'lunch' | 'dinner' | 'snacks'; brand?: string; normalizedForm?: string }> = [];

      // Segmentation-cache outcome for telemetry: true = split served from
      // SegmentationCache, false = AI segmentation ran, null = this request
      // never reached AI segmentation (item-form input / single-item fast path).
      let segCacheHit: boolean | null = null;
      // The removal clause the solo fast path stripped (`without the egg`), or null. s447a: read by
      // `buildParsedItem()` to subtract a carried generic component from the billed head.
      let soloRemovedClause: string | null = null;
      // Which split ran, for the stream's `segments` frame (`ParseStreamSegmenter`).
      let segmenter: ParseStreamSegmenter = 'items';

      if (inputItems && Array.isArray(inputItems)) {
        items = inputItems.map(item => {
          if (typeof item === 'string') {
            return { rawText: item, mealType: 'snacks' as const, brand: '', normalizedForm: '' };
          } else if (item && typeof item === 'object') {
            const rawText = 'rawText' in item && typeof item.rawText === 'string' ? item.rawText : '';
            const mealType = 'mealType' in item && typeof item.mealType === 'string' && ['breakfast', 'lunch', 'dinner', 'snacks'].includes(item.mealType)
              ? (item.mealType as 'breakfast' | 'lunch' | 'dinner' | 'snacks')
              : 'snacks' as const;
            const brand = 'brand' in item && typeof item.brand === 'string' ? item.brand : '';
            const normalizedForm = 'normalizedForm' in item && typeof item.normalizedForm === 'string' ? item.normalizedForm : '';
            return { rawText, mealType, brand, normalizedForm };
          }
          return null;
        }).filter((x): x is { rawText: string; mealType: 'breakfast' | 'lunch' | 'dinner' | 'snacks'; brand: string; normalizedForm: string } => x !== null && x.rawText.trim() !== '');
      } else if (singleItemFromText(text)) {
        // Short text with no separators is one food item — the LLM split would
        // return it unchanged after ~1-5s. Skip straight to mapping.
        items = [singleItemFromText(text)!];
        segmenter = 'single';
        // S240 (MGR 17:30Z relay 3): the fast path never segments, so dropNegatedParts never sees
        // `a cobb salad without the egg`; the removal clause is stripped here instead.
        const solo = stripSoloRemoval(items[0].rawText);
        if (solo) {
          items = [{ ...items[0], rawText: solo.head }];
          soloRemovedClause = solo.clause;
          // audit: the stripped head keys the cache and MappingEventLog, so this line is the only record of the clause.
          logger.audit('nlp_parse.solo_removal', { head: solo.head, clause: solo.clause });
        }
      } else {
        // AI-first segmentation (prompt/model/schema live in
        // src/lib/nlp/ai-segmenter.ts, versioned by SEG_PARSER_VERSION): the
        // cheap LLM splitter is the unconditional first step for any
        // multi-token / delimited log; the deterministic heuristic survives
        // only as forceSegmentText, the fallback when the LLM errors or
        // exceeds its deadline.
        //
        // SegmentationCache sits in front of the LLM: an identical repeat line
        // (canonicalized: case/whitespace/trailing-punctuation only — digits
        // preserved) serves the cached split in ~ms instead of re-paying the
        // ~2-4s LLM call. Fail-open: any cache error behaves as a miss. Only
        // successful, complete LLM parses are written back — heuristic
        // fallback splits are never cached. The admin nocache cold-run flag
        // bypasses the cache in BOTH directions (no read, no write) so parity
        // runs measure the full pipeline without mutating cache state.
        console.log('[nlp-parse] AI-first segmentation');

        const lineKey = canonicalizeSegLine(text);
        const cachedSegments = noCache ? null : await lookupSegmentationCache(lineKey);

        // THE SEGMENTED CAP (review H1): a 1,000-char line can still split into fifty
        // items, and each is a concurrent mapper run. Every split is sliced to
        // MAX_SEGMENTED_ITEMS — the AI answer BEFORE it is written to SegmentationCache and
        // before the `segments` frame (else both would carry the unbounded answer), the
        // heuristic fallback, and a cache row written before this cap existed.
        const capSplit = <T,>(split: T[], from: string): T[] => {
          const { items: kept, dropped } = capSegmentedItems(split);
          if (dropped > 0) {
            console.warn(`[nlp-parse] ${from} split capped: ${split.length} items -> ${kept.length}`);
          }
          return kept;
        };

        if (cachedSegments) {
          segCacheHit = true;
          segmenter = 'cache';
          items = capSplit(cachedSegments, 'segmentation-cache');
          console.log(`[nlp-parse] segmentation cache HIT (${cachedSegments.length} items) — LLM skipped`);
        } else {
          segCacheHit = false;
          segmenter = 'ai';
          const aiItems = await segmentTextWithAi(text);
          if (aiItems) {
            const cappedAi = capSplit(aiItems, 'ai');
            items = cappedAi;
            if (!noCache) {
              // Write-through (fail-open inside; a few ms before mapping starts).
              await writeSegmentationCache(lineKey, cappedAi);
            }
          } else {
            // LLM failed/timed out/returned nothing usable — degraded split,
            // deliberately NOT cached.
            items = capSplit(forceSegmentText(text), 'heuristic');
          }
        }

        // s476 S2-CON: a Spanish `X con Y` item is two foods unless the phrase is a kept dish name (Diego 2026-12-01).
        // FIRST, so every later pass reads what a splitting segmenter would have returned. The cache keeps the unsplit answer.
        // A split ADDS items, so the result is re-capped at MAX_SEGMENTED_ITEMS (review H1), as restoreLeadingPour() does.
        // s485 SEG-REJOIN: the line is passed so a kept name the segmenter itself cut at its `con` is joined back first.
        const cs = splitSpanishCon(items, lineKey);
        items = capSplit(cs.items, 'spanish-con-split');
        if (cs.joins.length > 0) logger.info('nlp_parse.spanish_con_rejoin', { count: cs.joins.length });
        if (cs.splits.length > 0) logger.info('nlp_parse.spanish_con_split', { count: cs.splits.length });
        // s483 SEASON-DROP-ES: a Spanish seasoning part (`chile y limon`, `con tajin`, `y sal`) cut off by the segmenter or by
        // the con split is no food: dropped before any later pass reads it. The cache keeps the undropped answer.
        const sd = dropSeasoningParts(lineKey, items);
        items = sd.items;
        if (sd.drops.length > 0) logger.info('nlp_parse.seasoning_part_drop', { count: sd.drops.length });
        // s490 PRICE-ITEM: a price the segmenter cut off as its own item (`una coca de 600` + `20 pesos`) is no food. The
        // cache keeps the undropped answer.
        const pd = dropPriceParts(items);
        items = pd.items;
        if (pd.drops.length > 0) logger.info('nlp_parse.price_part_drop', { count: pd.drops.length });
        // s481 SPLIT-AMOUNT: `<food> 250 g of <food>` with no separator - the segmenter can merge the two foods or give the
        // measure to the first one. `<measure> of` starts the next food. Right after the con split; the cache keeps its answer.
        const ao = splitAmountOfBoundaries(lineKey, items);
        items = capSplit(ao.items, 'amount-of-split');
        if (ao.splits.length > 0) logger.info('nlp_parse.amount_of_split', { count: ao.splits.length, kinds: ao.splits.map(s => s.kind) });

        // A quantity written AFTER its food ("tuna salad, maybe a cup") folds onto that
        // item. Runs on every split, keyed by lineKey, AFTER the cache write above: the
        // cache keeps the unfolded LLM split, so no prompt edit or version bump is needed.
        // A negated / removed / excluded part ("no bun", "i took off the bacon") is dropped BEFORE
        // the fold: fold-first can rewrite a negated part into a billed one ("no bun, two of them"
        // -> "2 no bun"). The cache write above keeps the undropped split.
        // A homemade dish named with its parts ("a burrito bowl i made with rice, beans and chicken") bills the dish
        // only; that pass runs after the negated drop and BEFORE the fold: "a homemade pizza with pepperoni and
        // mushrooms, two slices" -> the fold can only attach "two slices" once the parts are gone.
        // A spoken self-correction ("four pancakes, wait no, three pancakes") bills the corrected value only. It runs FIRST:
        // a corrected quantity must exist before the fold reads it, and a restated item must be gone before the dish and
        // drink passes count parts. The cache write above keeps the uncorrected split.
        // S202 (cloud-35 F9): a pour onto/into a second food keeps its measure on the liquid.
        const lp = restoreLeadingPour(lineKey, items);
        items = lp.items;
        if (lp.restored > 0) logger.info('nlp_parse.leading_pour_restore', { count: lp.restored });
        const sc = resolveSelfCorrections(lineKey, items);
        items = sc.items;
        if (sc.corrections.length > 0) {
          logger.info('nlp_parse.self_correction', {
            count: sc.corrections.length,
            kinds: sc.corrections.map(c => c.kind),
          });
        }
        // s455 DS1: a stuttered modifier ("1 tablespoon of sugar sugar-free maple syrup") bills the sugar-free food, not a
        // phantom sugar. The cache keeps the unfolded split.
        const ms = foldModifierStutter(lineKey, items);
        items = ms.items;
        if (ms.folds.length > 0) logger.info('nlp_parse.modifier_stutter_fold', { count: ms.folds.length });
        const np = dropNegatedParts(lineKey, items);
        items = np.items;
        if (np.drops.length > 0) {
          logger.info('nlp_parse.negated_part_drop', {
            count: np.drops.length,
            kinds: np.drops.map(d => d.kind),
          });
        }
        const dp = dropDishParts(lineKey, items);
        items = dp.items;
        if (dp.drops.length > 0) {
          logger.info('nlp_parse.dish_part_drop', { count: dp.drops.length });
        }
        // s453 C3P: a dish named, then amounts for its ingredients, no homemade marker -> bill the ingredients, not the dish.
        // The cache keeps the undropped split.
        const mr = dropMeasuredRecipeHead(lineKey, items);
        items = mr.items;
        if (mr.drops.length > 0) {
          logger.info('nlp_parse.measured_recipe_head_drop', { count: mr.drops.length });
        }
        // A milk named after a latte-type drink ("a matcha latte with almond milk") is the drink's variant, not a
        // second billed item; after the dish drop, before the trailing-quantity fold. The cache keeps the unfolded split.
        const dm = foldDrinkMilk(lineKey, items);
        items = dm.items;
        if (dm.folds.length > 0) {
          logger.info('nlp_parse.drink_milk_fold', { count: dm.folds.length });
        }
        // A `with` part the host's own name already holds ("salad with chicken" + "chicken") is billed twice; dropped
        // before the trailing-quantity fold so a following "2 cups" still joins the host. The cache keeps the undropped split.
        // S240 (MGR 17:30Z relay 1): a split-off `double meat` reads as the host's protein, not a "Double Meat" record.
        const ep = rewriteExtraPortions(lineKey, items);
        items = ep.items;
        if (ep.rewrites.length > 0) {
          logger.info('nlp_parse.extra_portion', { count: ep.rewrites.length });
        }
        const se = dropSegmenterEchoes(lineKey, items);
        items = se.items;
        if (se.echoes.length > 0) {
          logger.info('nlp_parse.segmenter_echo_drop', { count: se.echoes.length });
        }
        // S240 (MGR 18:44Z (2)): an item carrying its own personal `i made with` marker is the dish; retrieval reads its head. After the
        // echo drop (which reads the host's full normalizedForm) and before the fold.
        const mw = readMadeWithHeads(lineKey, items);
        items = mw.items;
        if (mw.heads.length > 0) {
          logger.info('nlp_parse.made_with_head', { count: mw.heads.length });
        }
        const tq = foldTrailingQuantityClauses(lineKey, items);
        items = tq.items;
        if (tq.folds.length > 0) {
          logger.info('nlp_parse.trailing_quantity_fold', {
            count: tq.folds.length,
            kinds: tq.folds.map(f => f.kind),
          });
        }
        // A restaurant's brand on item 1 fills the later unbranded dishes. After the drop and the fold:
        // the drop's guards skip a BRANDED item, so fill-first would bill "no pickles" under the chain.
        // The cache write above keeps the unfilled split.
        const bf = fillRestaurantBrand(items);
        items = bf.items;
        if (bf.fills > 0) {
          logger.info('nlp_parse.restaurant_brand_fill', { count: bf.fills });
        }
      }
      // Per-line telemetry rows (MappingEventLog), written in one createMany
      // after mapping. Fail-open: telemetry must never break a user request.
      // STREAM frame 1 — the split is known. Emitted here and nowhere earlier: the
      // count is unknown until segmentation returns, and the client deals in exactly
      // this many skeleton cards, titled with the user's own words.
      emit?.({
        type: 'segments',
        segmenter,
        items: items.map((it, index) => ({ index, rawText: it.rawText, mealType: it.mealType })),
      });

      type EventRow = {
        rawLine: string; normalizedForm: string | null; cacheHit: string | null;
        cacheEscape: string | null; foodId: string | null; foodName: string | null;
        brandName: string | null; source: string | null; confidence: number | null;
        servingTier?: string | null; grams: number | null; totalKcal: number | null;
        latencyMs: number; noCache: boolean; segCacheHit: boolean | null;
        funnelStage: string | null; dropReason: string | null;
        userHash: string | null;
      };
      const eventRows: EventRow[] = [];
      const telemetryEnabled = process.env.MAPPING_EVENT_LOG_ENABLED !== 'false';

      // ONE LLM-nutrition allowance for this whole REQUEST, created here and
      // shared by every item below. Per-request, not per-item: a 20-item meal
      // must not be able to fire dozens of nutrition calls. Because it is created
      // inside the handler it dies with the response — nothing latches, which is
      // what makes the golden eval immune to whatever ran in this process before
      // it (the old module-scope counter is why a warm run could red the gate).
      const { createAiNutritionBudget } = await import('@/lib/mapping/ai-nutrition-backfill');
      const { AI_NUTRITION_MAX_PER_REQUEST, AI_NUTRITION_HYDRATION_MAX_PER_REQUEST } =
        await import('@/lib/mapping/config');
      const nutritionBudget = createAiNutritionBudget(AI_NUTRITION_MAX_PER_REQUEST);
      // The SECOND, separate allowance: hydration/enrichment inside buildOffResult.
      // It must not draw on the pool above. Exhausting the last-resort pool
      // degrades a line that had no match anyway; exhausting hydration DELETES an
      // OFF candidate that already won retrieval, so the record this request
      // writes as a sticky FoodMapping row would depend on the Promise.all
      // interleaving of the other items — a non-deterministic cache identity.
      const hydrationBudget = createAiNutritionBudget(AI_NUTRITION_HYDRATION_MAX_PER_REQUEST);

      // Map all items concurrently — each mapping is independent, and identical
      // items are deduplicated by the pipeline's in-flight lock.
      // The per-line builder is named so the stream can wrap it without touching it:
      // `buildParsedItem()` is byte-for-byte the callback the one-shot path always ran.
      async function buildParsedItem(item: (typeof items)[number]) {
        const rawText = item.rawText;
        const mealType = item.mealType;
        const brand = item.brand;
        const normalizedForm = item.normalizedForm;

        const parsed = parseIngredientLine(rawText);
        // s481 SERVING-WORDS: the count the line BILLS, `qty x multiplier`, the same product every serving
        // builder bills from. `Half a donut` parses as qty 1 x multiplier 0.5 (`half a donut` as qty 0.5), and
        // sending `qty` alone told the app 1 while `grams` was half of one, so its per-unit weight
        // (grams / quantity) landed on `1 oz` instead of `1 DONUT (57 g)`.
        const qty = (parsed?.qty ?? 1) * (parsed?.multiplier ?? 1);
        const unit = parsed?.unit ?? '';

        // s481 CHAIN-READER R2: the chain lane. OFF unless CHAIN_LANE_ENABLED is exactly 'true' (Vercel never sets it), and
        // with it off this block reads one env var and nothing else. A typed chain dish (`mcdonalds big mac`) is answered
        // from the chain's own published row and never reaches the mapper, the resolver, subtraction or any cache; anything
        // the reader does not fire on falls through to the pipeline below unchanged. Not when the solo fast path stripped a
        // removal clause: the head alone would fire and drop the clause (`mcdonalds big mac without pickles`). On free text
        // the chain must be spelled in what the user sent, so a segmenter rewrite cannot make it fire. Owner: src/lib/chains/reader.ts.
        if (process.env.CHAIN_LANE_ENABLED === 'true' && soloRemovedClause == null) {
          const laneStart = Date.now();
          const { chainLaneDecision, chainSpelledIn, loadChainMenus } = await import('@/lib/chains/reader');
          const menus = loadChainMenus();
          const lane = chainLaneDecision(rawText, menus);
          const typed = Array.isArray(inputItems) || (lane.decision.kind === 'hit' && chainSpelledIn(text, lane.decision.slug, menus));
          if (lane.wire && typed) {
            const chainItem = lane.wire;
            if (telemetryEnabled) {
              // No servingTier (no serving cascade ran) and no normalizedForm (the mapper never keyed the line), so the
              // nightly sweep's key queries, which all read `normalizedForm IS NOT NULL`, never count a chain line.
              eventRows.push({
                rawLine: rawText,
                normalizedForm: null,
                cacheHit: 'chain',
                cacheEscape: null,
                foodId: chainItem.foodId,
                foodName: chainItem.foodName,
                brandName: chainItem.brandName,
                source: chainItem.source,
                confidence: chainItem.matchConfidence,
                grams: chainItem.grams,
                totalKcal: chainItem.nutrition.calories,
                latencyMs: Date.now() - laneStart,
                noCache,
                segCacheHit,
                funnelStage: 'chain_hit',
                dropReason: null,
                userHash: melUserHash,
              });
            }
            const chainAmountAssumed = amountAssumedFor(rawText, parsed);
            return {
              ...chainItem,
              mealType,
              ...(chainAmountAssumed ? { amountAssumed: true as const } : {}),
              funnelStage: 'chain_hit' as const,
              dropReason: undefined,
              ...(debugEcho ? { cacheHit: 'chain' } : {}),
            };
          }
        }

        // s483 WITHOUT-ADDIN: `a latte without sugar` -> the mapper retrieves `a latte` (an add-in absent from a brewed drink
        // or oats names nothing the record holds). Only the mapper's line and the segmenter's form change: the card,
        // MappingEventLog.rawLine and every billing pass below keep the typed line. Owner: src/lib/nlp/absent-addin.ts.
        const absent = stripAbsentAddin(rawText);
        // s490 TOPPING-PORTION: a bare topping split off a `con` / `with` line (`un cuernito con jamon y queso` -> `jamon`) bills a
        // topping portion: the mapper reads `30 g jamon`, the same name with a weight. Segmented lines only; the card, rawLine and
        // every other pass keep the typed words. Owner: src/lib/nlp/topping-portion.ts.
        const topping = segmenter === 'ai' || segmenter === 'cache'
          ? toppingPortion(canonicalizeSegLine(text), items, items.indexOf(item)) : null;
        if (topping) logger.info('nlp_parse.topping_portion', { key: topping.key, grams: topping.grams });
        const mapLine = topping ? topping.mapLine : absent ? absent.head : rawText;
        // s483 DIM-HINT: an item whose own food word the parser's Spanish diminutive fold rewrites (`una sopita de fideo`, `un
        // pancito`) reaches the mapper with no segmenter form, exactly as the same words typed alone do (the fast path sends
        // ''). The mapper prefers the form to the parser's name, and the form keeps the diminutive (dry noodles for `sopita de
        // fideo`) or mistranslates it (pancake for `pancito`). Not on a brand line, an English line, a bare `tortillitas` (the
        // parser does not fold it) or a measure-only fold (`una tacita de chocolate`). Owner: foldsSpanishFoodDiminutive() in
        // src/lib/parse/ingredient-line.ts.
        const hint = normalizedForm && foldsSpanishFoodDiminutive(mapLine) ? '' : normalizedForm;
        if (hint !== normalizedForm) logger.info('nlp_parse.diminutive_hint_dropped', { rawText, normalizedForm });
        const mapForm = hint ? (stripAbsentAddin(hint)?.head ?? hint) : hint;
        if (absent) logger.info('nlp_parse.absent_addin', { head: absent.head, clause: absent.clause });
        // s490 CON-SEASONING-KEPT: `mango con chile` (a seasoning the con split keeps attached, on a listed fruit or vegetable) -> the
        // mapper retrieves `mango` with no segmenter form, as the head typed alone; the whole phrase retrieves a candy or an agua
        // fresca. Card, rawLine and every billing pass keep the typed line. Owner: src/lib/nlp/kept-seasoning.ts.
        const seasoned = absent || brand ? null : stripKeptSeasoning(mapLine);
        if (seasoned) logger.info('nlp_parse.kept_seasoning', { head: seasoned.head, seasoning: seasoned.seasoning });

        const telemetry: import('@/lib/mapping/map-ingredient-with-fallback').MappingTelemetry = {};
        // s490 PRICES-ONLY: an item that is only a price (`20 pesos`, `de $35`; isPriceOnly() on the TYPED words) names no
        // food: it never reaches the mapper and returns the unresolved shape below. Any path: the short-line fast path, a line
        // of prices alone the segmenter split (dropPriceParts() keeps those), a client's items[].
        const priceOnly = isPriceOnly(rawText);
        if (priceOnly) {
          telemetry.funnelStage = 'no_match';
          telemetry.dropReason = 'no_match:price_only';
        }
        const mapStart = Date.now();
        // PER-LINE SCOPE, nested inside the request scope. It inherits whatever the
        // request suppressed (a nested `suppress: []` cannot un-suppress — see
        // write-policy.ts) and adds only this line's text, so a refusal recorded deep in
        // the mapper says WHICH line it belonged to. The refusal list and the counters are
        // the request's, shared by reference, which is why one read after Promise.all is
        // enough. `skipSave` is unchanged and still does its own narrower job: FoodMapping.
        const mapped = priceOnly ? null : await runWithWritePolicy({ suppress: [], line: rawText }, () =>
          mapIngredientWithFallback(seasoned ? seasoned.head : mapLine, {
            brand: brand || undefined,
            normalizedForm: (seasoned ? '' : mapForm) || undefined,
            skipCache: noCache,
            skipSave: noSave,
            telemetry,
            aiNutritionBudget: nutritionBudget,
            aiHydrationBudget: hydrationBudget,
          }),
        );
        const mapLatencyMs = Date.now() - mapStart;
        const isMapped = !!mapped && !('status' in mapped);
        // One read of the tier for the telemetry row and the debug echo alike. The
        // serving-tier census (src/lib/mapping/__tests__/serving-tier-census.test.ts)
        // knows this exact expression as the route's pass-through.
        const servingTier: string | null = isMapped ? ((mapped as any).servingTier ?? null) : null;
        if (telemetryEnabled) {
          // FatSecret is ids only (s481 B1 LOG-IDS): an `fs_` row keeps its id and source
          // and loses name, brand, grams and kcal. The response below is unchanged.
          eventRows.push(redactFatSecretEventRow({
            rawLine: rawText,
            normalizedForm: telemetry.normalizedForm ?? null,
            cacheHit: telemetry.cacheHit ?? null,
            cacheEscape: telemetry.cacheEscape ?? null,
            foodId: isMapped ? (mapped as any).foodId : null,
            foodName: isMapped ? (mapped as any).foodName : null,
            brandName: isMapped ? ((mapped as any).brandName ?? null) : null,
            source: isMapped ? (mapped as any).source : null,
            confidence: isMapped ? (mapped as any).confidence : null,
            servingTier,
            grams: isMapped ? (mapped as any).grams : null,
            totalKcal: isMapped ? (mapped as any).kcal : null,
            latencyMs: mapLatencyMs,
            noCache,
            segCacheHit,
            // Funnel taxonomy (sprint F1). A line the mapper never classified
            // (it threw, or returned a 'pending' lock status) has no stage.
            funnelStage: telemetry.funnelStage ?? null,
            dropReason: telemetry.dropReason ?? null,
            userHash: melUserHash,
          }));
        }

        if (!mapped || 'status' in mapped) {
          return {
            rawText,
            foodName: parsed?.name ?? rawText,
            brandName: null,
            foodId: undefined,
            source: 'ai_estimated' as const,
            matchConfidence: 0.0,
            servingConfidence: 0.0,
            mealType,
            quantity: qty,
            unit,
            grams: 0,
            // THE UNRESOLVED SHAPE. Nothing was found, so no panel declared anything:
            // fibre is NULL ("no claim"), not a 0 that reads as "0 g". The macros
            // stay 0 — a 0 kcal / 0 g card at grams 0 is the shape every client
            // already renders for this branch, and changing them is a separate wire
            // change. Same `number | null` contract as the mapped branch below.
            nutrition: {
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0,
              fiber: null,
              // NULL, not 0, for the same reason as `fiber` (#134 after #424):
              // this item resolved to NO RECORD, so it declares nothing. A 0
              // here is a claim about a food we never found. The four macros
              // stay 0 because `isDegenerateNutrition()` reads them as this
              // module's spelling of "unknown" — see resolve-payload.ts.
              sugar: null,
              sodium: null,
            },
            nutritionPer100g: {
              kcal100: 0,
              protein100: 0,
              carbs100: 0,
              fat100: 0,
              fiber100: null,
              sugar100: null,
              sodium100: null,
            },
            servingOptions: [],
            funnelStage: telemetry.funnelStage,
            dropReason: telemetry.dropReason,
            // Debug echo (dev bypass + debug=1 only): null tier, whichever cache
            // layer answered. Same shape as the mapped branch so a scorer can read
            // the KEY as "the echo is on".
            ...(debugEcho ? { servingTier, cacheHit: telemetry.cacheHit ?? null } : {}),
          };
        }

        const details = await resolveFoodDetails(mapped.foodId, mapped.servingDescription);

        // `nutrition` below reads mapped.* (authoritative for this line) while
        // nutritionPer100g came wholly from the food-row re-read. When the row
        // isn't there yet — every first sighting of a fatsecret food, which is
        // persisted by a background task — that split shipped correct serving
        // calories next to kcal100: 0, and the client rescales by kcal100. Fall
        // back to the line's own macros so the two can't contradict each other.
        //
        // The same split reappears whenever the two are merely INCONSISTENT
        // rather than absent (funnel fix 5). A record billed from its own
        // per-serving macros — FatSecret's "1 serving" restaurant rows — carries
        // grams that are only an energy-density estimate, so a tall flat white
        // bills its true 170 kcal while kcal100 x grams says 42. Whichever number
        // the client happens to use then decides the calorie count, and changing
        // the portion silently switches it to the wrong one. The billed macros are
        // authoritative, so re-derive per-100g from them and the invariant
        // per100g x grams == billed holds by construction at any portion.
        const inconsistent = isPer100gInconsistentWithBilled(details.nutritionPer100g, mapped);
        const derivedPer100g = isDegenerateNutrition(details.nutritionPer100g) || inconsistent
          ? per100gFromBilledMacros(mapped)
          : null;
        const nutritionPer100g = derivedPer100g
          ? { ...details.nutritionPer100g, ...derivedPer100g }
          : details.nutritionPer100g;
        if (derivedPer100g) {
          logger.debug('parse.per100g_derived_from_billed', {
            foodId: mapped.foodId, foodName: mapped.foodName, grams: mapped.grams,
          });
        }

        const scale = mapped.grams / 100;
        const nutrition = {
          calories: Number(mapped.kcal.toFixed(1)),
          protein: Number(mapped.protein.toFixed(1)),
          carbs: Number(mapped.carbs.toFixed(1)),
          fat: Number(mapped.fat.toFixed(1)),
          // SCALED FROM THE MERGED BLOCK, not from `details.nutritionPer100g`.
          // These three used to read the raw resolver output while the response
          // shipped the merged one a few lines down, so the billed micros were
          // structurally unable to see any repair applied above them — a divergence
          // that cost nothing only because `per100gFromBilledMacros()` happens to
          // return no micro keys today. Reading the same object the client is sent
          // is the invariant; that it is currently a no-op is an accident, not a
          // guarantee. `sodium100` is GRAMS per 100 g on every branch, so `sodium`
          // here is grams too — see ResolvedNutritionPer100g in resolve-payload.ts.
          //
          // NULL STAYS NULL. `fiber100` is `number | null` (ResolvedNutritionPer100g
          // owns the rule): null means the record's panel does not DECLARE fibre.
          // This read was `?? 0`, so every such record billed a fabricated 0 g and
          // the client's Net carbs subtracted it — 807 of the 3,574 OFF records
          // behind a FoodMapping row are that shape (measured 2026-09-05; the
          // re-derive command is on the type). A declared 0 still bills 0.
          //
          // ALL THREE MICROS NOW TAKE THE SAME FORM (#134 finished what #424
          // started). `sugar` and `sodium` read `?? 0` here until this change,
          // so a record silent about either billed a fabricated 0 g — and the
          // mobile client (#119, `700b8d1`) already reads a null at every seat,
          // so the day this deploys the diary stops recording that zero. The
          // `== null` test is deliberate and must not be shortened to `||`:
          // `0 || null` is null, which would destroy every DECLARED zero — of
          // which sugar has many (a diet soda's 0 g is a real measurement).
          fiber: nutritionPer100g.fiber100 == null
            ? null
            : Number((nutritionPer100g.fiber100 * scale).toFixed(1)),
          sugar: nutritionPer100g.sugar100 == null
            ? null
            : Number((nutritionPer100g.sugar100 * scale).toFixed(1)),
          sodium: nutritionPer100g.sodium100 == null
            ? null
            : Number((nutritionPer100g.sodium100 * scale).toFixed(1)),
        };

        // Provenance is the RESOLVED RECORD's (`details.source`, derived from the foodId prefix
        // in resolve-payload.ts), never `mapped.source` — that field is the PIPELINE STAGE, not
        // a provider. It takes eight values (`ai`, `ai_generated`, `cache`, `early_cache`,
        // `fatsecret`, `fdc`, `full_pipeline`, `openfoodfacts`) and the chain here handled four,
        // so `ai`, `cache`, `early_cache` and `full_pipeline` every one fell through to a
        // `'fatsecret'` default. That badged an outright AI estimate (`source: 'ai'`,
        // map-ingredient-with-fallback.ts:2112) as FatSecret-supplied data. Unknown values floor
        // to 'ai_estimated' — the only non-badging member of the contract union — so a new
        // pipeline stage can never again promote itself to a provider claim by default.
        //
        // `mapped.panelFromAi` OVERRIDES the resolved record, and it is the one case
        // where the foodId prefix is an actively wrong answer rather than an unknown
        // one. `buildOffResult()`'s AI-nutrition backfill returns an `off_` id whose
        // entire per-100g panel came from the model, so the prefix says
        // "openfoodfacts" about numbers OFF never supplied. Under-attribution is the
        // safe direction — rendering nothing is always true — so it floors to
        // `ai_estimated` rather than picking a provider.
        const STANDARD_SOURCES = ['fatsecret', 'fdc', 'openfoodfacts', 'ai_estimated'] as const;
        type StandardSource = typeof STANDARD_SOURCES[number];
        const standardSource: StandardSource =
          mapped.panelFromAi
            ? 'ai_estimated'
            : (STANDARD_SOURCES as readonly string[]).includes(details.source)
              ? (details.source as StandardSource)
              : 'ai_estimated';

        // s447a: solo-path removal clause -> subtract ONE fixed portion of a CARRIED generic component.
        // Absent unless the dish carries it; `foodName`, `foodId`, `grams` are untouched.
        let sub: Extract<ReturnType<typeof applyComponentSubtraction>, { adjustments: unknown }> | null = null;
        // s459 MF-a: a bun-replacing build (`lettuce wrap`, `bunless`, `protein style`) bills as `no bun`; the mapper input is unchanged.
        const itemClause = soloRemovedClause ? null : (itemRemovalClause(rawText)?.clause ?? bunBuildClause(rawText)?.clause ?? null);
        const removalClause = soloRemovedClause ?? itemClause;
        if (removalClause) {
          const r = applyComponentSubtraction({
            nutrition, grams: mapped.grams, foodName: mapped.foodName, brandName: mapped.brandName ?? null,
            standardSource, head: rawText, clause: removalClause, parsed,
          });
          sub = 'adjustments' in r ? r : null;
          logger.audit(soloRemovedClause ? 'nlp_parse.solo_subtraction' : 'nlp_parse.clause_subtraction', {
            head: rawText,
            clause: removalClause,
            subtracted: sub ? sub.adjustments.map(a => a.component) : [],
            partSkips: sub?.partSkips ?? [],
            skipped: 'skipped' in r ? r.skipped : null,
          });
        }

        const portionProvenance = portionProvenanceForTier(mapped.servingTier);
        const cookingState = cookingStateFor({
          rawText, foodName: mapped.foodName, source: standardSource,
          kcal100: nutritionPer100g.kcal100, brandName: mapped.brandName ?? null,
        });
        // s481 SERVING-WORDS: whether the line stated any amount. Wire only: nothing here bills.
        const amountAssumed = amountAssumedFor(rawText, parsed);

        return {
          rawText,
          // s465 A3b: a USDA winner is named the way /api/foods/search names it ("Onions, raw"). Wire only:
          // cookingStateFor(), the MEL, the cache and subtraction keep `mapped.foodName`.
          foodName: details.source === 'fdc' ? displayFdcName(details.name) : mapped.foodName,
          brandName: mapped.brandName ?? null,
          foodId: mapped.foodId,
          source: standardSource,
          matchConfidence: Math.max(0, Math.min(1, mapped.confidence)),
          servingConfidence: Math.max(0, Math.min(1, mapped.confidence)),
          servingWarning: mapped.aiValidation?.approved === false ? mapped.aiValidation.reason : undefined,
          mealType,
          quantity: qty,
          unit,
          grams: mapped.grams,
          nutrition: sub ? sub.nutrition : nutrition,
          nutritionPer100g: sub ? sub.nutritionPer100g : nutritionPer100g,
          ...(sub ? { adjustments: sub.adjustments } : {}),
          servingOptions: details.servingOptions,
          // TRUE when `grams` above is a placeholder, not a weight — so `nutritionPer100g`
          // is that placeholder read back rather than a density, and every gram- or
          // volume-denominated portion the client offers is fabricated from it.
          //
          // It has to be said on the wire because the client CANNOT infer it. The only
          // in-band tell would be `grams`, and this population is not the flat-100 g
          // signature `assessMappingSignal()` already watches for — measured, 8 of 777
          // events land on exactly 100 g, so that badge misses 99% of it. Sourced from
          // `mapped.servingTier` through the owned predicate rather than a name match,
          // because the honest and the fabricated halves differ by one suffix
          // (`fs_serving_macros_only` vs `..._est`) and were one string until 2026-08-14.
          //
          // Omitted (not `false`) when the weight is real, so a client on an older build
          // reads exactly what it read before. Owner:
          // sync-docs/reports/2026-08-14_the-empty-panel-serving-is-synthetic.md (mobile).
          ...(isSyntheticGramsTier((mapped as { servingTier?: string | null }).servingTier)
            ? { portionEstimated: true as const }
            : {}),
          // WHERE THE GRAMS CAME FROM, when it was not this record and not the user:
          // `'borrowed'` — another product's label or a generic table
          // (BORROWED_OR_DEFAULTED_SERVING_TIERS, 16 tiers); `'floor'` — every rung
          // failed and the pipeline billed a flat 100 g x qty knowing it had nothing
          // (FLOOR_SERVING_TIERS, 9 tiers). Both lists and the ONE derivation live in
          // serving-ai-tiers.ts; this route only reads `mapped.servingTier` through
          // it, so a tier moving list moves the wire without a route edit.
          //
          // The client CANNOT infer this either. Mobile's flat-100 rule badged only
          // the qty = 1 floors and none of the borrowed rows — 236 g of a sibling
          // SKU's serving is indistinguishable from 236 g read off this label — and
          // this field is what lets that inference retire without regressing the
          // floor half. It says the serving AXIS only: no accuracy claim, no cause
          // beyond the word.
          //
          // `portionEstimated` above is UNCHANGED (its population and consumers are
          // its own); a #314 row carries both, and a client reading both gives
          // `portionEstimated` precedence. Omitted (never `null`) when the tier is in
          // neither list, so every honest row stays byte-identical on the wire.
          // Owner: sync-docs/reports/2026-08-17_can-the-badge-be-aimed.md §6 (mobile),
          // and the plan that named the field, 2026-08-17_ultracode-execution-plan-2.md Lane D.
          ...(portionProvenance ? { portionProvenance } : {}),
          ...(cookingState ? { cookingState } : {}),
          // OMITTED when the line stated an amount (the portionProvenance convention above), so an
          // app build that predates it reads every row exactly as before. Owner: amount-assumed.ts.
          ...(amountAssumed ? { amountAssumed: true as const } : {}),
          // Funnel taxonomy (sprint F1) — diagnostic class IDs, additive. Lets
          // offline warm batches (scripts/eval/warm-cache.ts) read each seed's
          // funnel outcome straight off the response instead of re-deriving it
          // from MappingEventLog. Clients ignore unknown fields.
          funnelStage: telemetry.funnelStage,
          dropReason: telemetry.dropReason,
          // Debug echo — dev bypass + debug=1 only; absent (not null) otherwise, so
          // the response is byte-identical for every real client. See `debugEcho`.
          ...(debugEcho ? { servingTier, cacheHit: telemetry.cacheHit ?? null } : {}),
        };
      }

      const parsedItems = await Promise.all(items.map(async (item, itemIndex) => {
        const built = await buildParsedItem(item);
        // STREAM frames 2..N+1 — one per line, in RESOLUTION order (a cache hit lands
        // before an AI serving estimate); `index` is what the client keys on.
        emit?.({ type: 'item', index: itemIndex, item: built });
        return built;
      }));

      // One round trip for all lines; awaited so serverless runtimes can't kill
      // the write after the response, but failures never fail the request.
      if (eventRows.length > 0) {
        try {
          await prisma.mappingEventLog.createMany({ data: eventRows });
        } catch (telemetryErr) {
          console.warn('[nlp-parse] MappingEventLog write failed (non-fatal):', telemetryErr);
        }
      }

      // Rate limiting — did this request do PAID work? The reservation was written before
      // the mapper ran; `settle()` refunds it at the wire's end when every line was served
      // from FoodMapping or the zero-calorie fast path AND the split needed no AI
      // segmentation call. So a cache hit costs nothing net, and re-logging yesterday's
      // breakfast does not spend today's allowance.
      const free = isFreeParseRequest({ funnelStages: parsedItems.map(p => p.funnelStage), segCacheHit });

      // The receipt is read ONCE, here, after Promise.all: every per-item scope shares
      // this request's counters and refusal list by reference, so this single read sees
      // everything every line did. It rides on a HEADER, never in the body — the body is
      // a bare ARRAY that `scripts/eval/run-eval.ts` and `scripts/eval/probe-classify-seeds.ts`
      // both check with `Array.isArray()`, and an extra property on an array is dropped by
      // JSON.stringify anyway. Dev bypass + nosave only, so no real client ever sees it.
      //
      // READ `consulted` FIRST. `refused: []` with `consulted: 0` does NOT mean "nothing
      // was refused" — it means no writer ever saw the policy, which is the fail-open the
      // globalThis instance in write-policy.ts exists to prevent. Zero consultations next
      // to an AI serving tier on the same response is a structural RED.
      const receipt = noSave ? currentWriteReceipt() : null;
      return { parsedItems, receipt, free };
    }

    const policy: WritePolicyOptions = { suppress: noSave ? ['aiServing', 'segmentationCache', 'aiNormalizeCache'] : [] };

    if (!wantStream) {
      // ONE-SHOT WIRE: the run ends inside this callback, so this is where it settles —
      // refund when free, keep the reservation when paid. A throw settles as a refund in
      // the `finally` (and again, idempotently, in the outer `catch`).
      try {
        return await runWithWritePolicy(policy, async () => {
          const { parsedItems, receipt, free } = await runParse(null);
          await settle(free);
          const response = NextResponse.json(parsedItems);
          if (receipt) response.headers.set('X-Write-Receipt', JSON.stringify(receipt));
          return response;
        });
      } finally {
        await settle(true);
      }
    }

    // ============================================================
    // STREAMED RESPONSE (?stream=1)
    // ============================================================
    // The producer is started INSIDE the write-policy scope: `runWithWritePolicy()` is
    // `AsyncLocalStorage.run()`, and a store follows every continuation of a promise
    // created under it, so the scope stays open for the whole life of the stream even
    // though this handler has long since returned the Response. That is why the
    // `nosave` receipt can still be read after the last item and ride in `done`.
    //
    // Errors: everything BEFORE this point (auth, limits, the 400s) still answers with
    // its status. Once the first byte has left, the status is 200 for good, so a throw
    // inside `runParse()` becomes an `error` frame — the one-shot path's 500 — and the
    // stream closes without `done`. `send()` swallows a closed controller (the client
    // went away); the pipeline finishes anyway, exactly as it would have.
    return await runWithWritePolicy(policy, async () => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send: ParseStreamSink = (frame) => {
            try { controller.enqueue(encoder.encode(encodeSseFrame(frame))); } catch { /* client gone */ }
          };
          // STREAM WIRE: this handler returned long ago, so the run settles HERE — refund
          // when free (after `done` has left) or when it threw — and only then closes.
          runParse(send)
            .then(async ({ parsedItems, receipt, free }) => {
              send({ type: 'done', count: parsedItems.length, receipt });
              await settle(free);
            })
            .catch(async (error: unknown) => {
              console.error('NLP Parse stream error:', error);
              send({ type: 'error', message: 'Internal server error' });
              await settle(true);
            })
            .finally(() => { try { controller.close(); } catch { /* already closed */ } });
        },
      });
      return new Response(stream, { status: 200, headers: PARSE_STREAM_HEADERS });
    });
  } catch (error) {
    console.error('NLP Parse error:', error);
    // Anything that threw after the reservation and before a wire took the run over
    // (and the one-shot run itself, already settled by its `finally`): refund, release.
    await settle(true);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
