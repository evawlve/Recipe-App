import { NextRequest, NextResponse } from 'next/server';
import { toClientSource } from '@/lib/attribution';
import { authenticateRequest } from '@/lib/auth/request-auth';
import { pickBarcodeAnswer } from '@/lib/barcode/brand-agree';
import { logger } from '@/lib/logger';
import { isNoSaveTester } from '@/lib/nlp/nosave-testers';
import {
  runWithWritePolicy,
  currentWriteReceipt,
  type WritePolicyOptions,
} from '@/lib/write-policy';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const runtime = 'nodejs';

/** Digits only, 6-14 (UPC-E through GTIN-14). Not exported: a route module may only export its handlers and config. */
const BARCODE_CODE_PATTERN = /^\d{6,14}$/;

export async function GET(req: NextRequest) {
  // Skip execution during build time
  if (process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.BUILD_TIME === 'true') {
    return NextResponse.json({ error: "Not available during build" }, { status: 503 });
  }

  // Who is calling — the dev key (bypass; fails closed on an unset/empty DEV_API_KEY) or a
  // Supabase JWT bearer, through the shared chokepoint. Key + bearer and NO cookie, the
  // /api/foods/search shape rather than /api/foods/[id]'s: nothing in the web app fetches
  // this route (`grep -rn 'foods/barcode' src/` finds only this file and its tests), so a
  // cookie leg would be a credential nobody presents. The 401 body is the one this route
  // has always sent, so no client sees a new string.
  //
  // Before this the route was one of the four key-only production routes, which made it
  // unreachable from the keyless alpha client: every scan from a release build was a 401.
  const auth = await authenticateRequest(req, { accept: ['key', 'bearer'] });
  if (!auth.via) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // WHO may ask this route not to persist what it computed. Deliberately NARROWER than
  // /api/nlp/parse's rule, and deliberately not a copy of it: that route's inline
  // `@google.com` / `diego@example.com` allowlist is a RATE-LIMIT bypass that also grants
  // nosave, it is inline there because doc-check claim `dev-bypass-email-substring-removed`
  // greps that file, and a second copy here would be a second owner of it. The mechanism
  // built for device sittings is NOSAVE_TESTER_EMAILS (src/lib/nlp/nosave-testers.ts,
  // exact addresses, fail-closed when unset), so this route accepts exactly that plus the
  // dev key. Any other caller's `nosave=1` is silently ignored — the same fail-closed
  // shape as the parse route, one leg shorter.
  //
  // GET-only, so the query parameter is the whole surface: there is no body to read
  // `nosave: true` from.
  const noSave =
    (auth.via === 'key' || isNoSaveTester(auth.email)) &&
    req.nextUrl.searchParams.get('nosave') === '1';

  // REQUEST-SCOPED WRITE POLICY (nosave=1). This route's only two write sites are the
  // OffFood and OffServing upserts inside hydrateOffCandidate() — measured 2026-08-27:
  // `ensureFoodCached(id)` reaches its own writes ONLY via `options.client`, which this
  // route deliberately never passes (see the comment at the call), and nothing else on
  // either branch writes. `offMirror` is the class those two upserts consult; the parse
  // lane reaches the same writer and does not ask for it, so its mirroring is unchanged.
  const policy: WritePolicyOptions = { suppress: noSave ? ['offMirror'] : [] };

  try {
    return await runWithWritePolicy(policy, async () => {
      const { lookupFatSecretBarcode } = await import('@/lib/mapping/barcode');
      const { ensureFoodCached } = await import('@/lib/mapping/cache');
      const { getOffProductByBarcode } = await import('@/lib/openfoodfacts/client');
      const { hydrateOffCandidate } = await import('@/lib/openfoodfacts/hydrate');
      const { resolveFoodDetails } = await import('@/lib/nlp/resolve-payload');
      const { findLocalOffBarcode } = await import('@/lib/openfoodfacts/local-barcode');

      const { searchParams } = new URL(req.url);
      const code = searchParams.get('code');

      if (!code || !code.trim()) {
        return NextResponse.json({ error: 'code query parameter is required' }, { status: 400 });
      }
      // A barcode is 6-14 digits (review M2's input bound, 2026-09-24) — refused BEFORE any
      // upstream call, so a random string no longer costs a FatSecret and an OFF lookup.
      // Wider than what the app sends: the scanner reads only ean13/ean8/upc_a/upc_e
      // (`barcodeTypes` in mobile src/app/scan.tsx) and `isPlausibleBarcode()` in mobile
      // src/lib/barcode-hit.ts already floors the code at /^\d{8,14}$/.
      if (!BARCODE_CODE_PATTERN.test(code.trim())) {
        return NextResponse.json({ error: 'code must be 6 to 14 digits' }, { status: 400 });
      }

      const trimmedCode = code.trim();

      type ResolvedDetails = Awaited<ReturnType<typeof resolveFoodDetails>>;
      let foodId: string | null = null;
      let details: ResolvedDetails | null = null;
      // Did OpenFoodFacts itself answer for this barcode? Read only by the 404 branch, to
      // tell "nobody has this product" from "we have it upstream and declined to keep it".
      let offProductFound = false;
      // Found upstream, but with no per-100 g panel we are willing to serve or store. A
      // distinct fact from "nobody has this barcode" and from the nosave refusal below.
      let offPanelUnusable = false;

      // 1. Try FatSecret first. FatSecretError subclasses already return null inside
      // lookupFatSecretBarcode; a timeout / network / non-JSON failure throws, and must fall
      // through to the local OffFood row and OFF live rather than 500.
      let fsResult: Awaited<ReturnType<typeof lookupFatSecretBarcode>> = null;
      try {
        fsResult = await lookupFatSecretBarcode(trimmedCode);
      } catch (err) {
        logger.warn('fatsecret.barcode.leg_failed', {
          barcode: trimmedCode,
          name: (err as Error)?.name,
          message: (err as Error)?.message,
        });
      }
      if (fsResult && fsResult.foodId) {
        // The `fs_` prefix is load-bearing. resolveFoodDetails dispatches PURELY on the id
        // prefix (`fdc_` / `off_` / `fs_`) and falls through to an AiGeneratedFood lookup
        // otherwise, while lookupFatSecretBarcode returns a BARE numeric id
        // (`client.ts`, `id: String(raw.food_id)`). AiGeneratedFood.id is a cuid, so a
        // numeric id can never match it: the unprefixed call resolved nothing and shipped a
        // 200 carrying `name: ''`, all-zero nutrition and `servingOptions: []`. Verified on
        // the live DB: the bare number resolved to that empty record, the prefixed id to a
        // full record with its serving options. The id:
        // fs_95103
        // (ids only: the repo keeps no FatSecret name or panel).
        //
        // ensureFoodCached still takes the BARE id (it keys AiGeneratedFood) and is
        // deliberately called with NO `client` option: passing one makes it fetch live and
        // write FatSecret data into AiGeneratedFood under `aiModel: 'fatsecret-live-import'`,
        // which cache-search now surfaces as `ai_generated` / `ai_estimated` — real
        // FatSecret data relabelled as an AI estimate. Fix the prefix, not the transport.
        // That missing option is also why this whole branch persists NOTHING and needs no
        // write guard: `upsertFoodFromDetails()` in cache.ts is unreachable without it.
        const fsFoodId = `fs_${fsResult.foodId}`;
        await ensureFoodCached(fsResult.foodId);
        const resolved = await resolveFoodDetails(fsFoodId);
        // Resolved-ness is judged on the NAME, never on the nutrition. All-zero macros are a
        // legitimate value, not a miss — a zero-calorie FatSecret record really has an all-zero
        // panel (one such record is FatSecretFood fsId 4041569) — so gating on isDegenerateNutrition here
        // would throw away a correct hit. An empty name is the unambiguous "matched no row".
        if (resolved.name) {
          foodId = fsFoodId;
          details = resolved;
        }
      }

      // 1b. Our own Open Food Facts mirror, BEFORE OFF's live API. A local read is ~0.05 ms and
      //     cannot be throttled; the live call is 0.2-4 s and answers null on a 429, which used
      //     to turn a barcode we hold into a 404. Read-only: it writes nothing under any policy.
      //     Since C5a-1 it ALSO runs when FatSecret answered, so the two can be compared: when
      //     they name different brands the scan serves OUR row and offers FatSecret's as
      //     `alternate` (pickBarcodeAnswer). A FatSecret hit never reaches the live-OFF leg and
      //     never sets offPanelUnusable.
      let offLocal: { foodId: string; details: ResolvedDetails; corrupt: boolean } | null = null;
      const local = await findLocalOffBarcode(trimmedCode);
      if (local) {
        if (local.nutrientsPer100g === null) {
          // An existing null-panel row: resolveFoodDetails() would floor its macros to 0.
          if (!details) offPanelUnusable = true;
        } else {
          const localId = `off_${local.barcode}`;
          const resolved = await resolveFoodDetails(localId);
          if (resolved.name) {
            offLocal = { foodId: localId, details: resolved, corrupt: local.corruptReason != null };
          }
        }
      }

      let alternate: ReturnType<typeof payloadFor> | null = null;
      if (offLocal) {
        if (!details) {
          foodId = offLocal.foodId;
          details = offLocal.details;
        } else if (
          foodId &&
          pickBarcodeAnswer(
            { name: details.name, brandName: details.brandName },
            { name: offLocal.details.name, brandName: offLocal.details.brandName, corrupt: offLocal.corrupt },
          ) === 'off'
        ) {
          alternate = payloadFor(foodId, details);
          foodId = offLocal.foodId;
          details = offLocal.details;
        }
      }

      // 2. OpenFoodFacts' live API — reached only when the local mirror has no row for this
      //    barcode, or the row it has resolved to no name.
      if (!details && !offPanelUnusable) {
        const offProduct = await getOffProductByBarcode(trimmedCode);
        if (offProduct) {
          offProductFound = true;
          const offId = `off_${offProduct.code}`;
          // The one write site on this route. Barcodes already in the OffFood mirror are
          // answered by the local read above and never get here, so this is a FRESH
          // upsert. Under `nosave=1` the upserts are
          // refused inside the writer and the returned shape is computed all the same —
          // but resolveFoodDetails() below reads OffFood, so a barcode we have NEVER
          // mirrored then resolves to nothing. That is the 404 branch's second case.
          //
          // `persistPanelless: false` is not a preference, it is an invariant this route
          // is the only writer able to break. `CLAUDE.md` §Attribution's argument that
          // buildOffResult()'s AI-nutrition-backfill branch is unreachable rests on 0 of
          // 1,085,526 OffFood rows having a null panel, and this is the one path that
          // reads a LIVE OFF product instead of the mirror. So a product whose panel
          // fails OFF's own quality gate is a MISS here rather than a stored zero — see
          // HydrateOffOptions, and Lane A's check in the design report's §5.
          const hydrated = await hydrateOffCandidate({
            id: offId,
            name: offProduct.product_name || 'OpenFoodFacts Product',
            rawData: offProduct,
          }, { persistPanelless: false });

          if (hydrated.nutrientsPer100g === null) {
            // The live product failed OFF's own quality gate (persistPanelless: false), so
            // there is no row to serve; resolveFoodDetails() would floor macros to 0.
            offPanelUnusable = true;
          } else {
            const resolved = await resolveFoodDetails(offId);
            if (resolved.name) {
              foodId = offId;
              details = resolved;
            }
          }
        }
      }

      // 3. Nothing resolved. A 404 is the contract; an empty 200 is the defect.
      if (!foodId || !details) {
        // Two different facts, one status. A suppressed request that found the product
        // upstream and refused to keep it is NOT "food not found for barcode" — saying so
        // would send a sitting hunting a lookup defect that is its own `nosave=1`. The
        // status stays 404 (the client's behaviour is identical: there is no card either
        // way) and the `code` carries the distinction. Keyed on the receipt, so the
        // message is true because a write was actually refused, not because a flag is set.
        // Order matters: the panel fact is permanent and true for every caller, the nosave
        // fact is a property of this one request.
        if (offPanelUnusable) {
          return withReceipt(
            NextResponse.json(
              {
                error: 'Barcode found, but this product has no usable nutrition panel',
                code: 'no_usable_panel',
              },
              { status: 404 },
            ),
            noSave,
          );
        }
        const refusedReceipt = currentWriteReceipt();
        if (noSave && offProductFound && refusedReceipt && refusedReceipt.refusedTotal > 0) {
          return withReceipt(
            NextResponse.json(
              {
                error: 'Barcode found upstream but not persisted under nosave=1',
                code: 'nosave_not_persisted',
              },
              { status: 404 },
            ),
            noSave,
          );
        }
        return withReceipt(
          NextResponse.json({ error: 'Food not found for barcode' }, { status: 404 }),
          noSave,
        );
      }

      const responsePayload = {
        ...payloadFor(foodId, details),
        ...(alternate ? { alternate } : {}),
      };

      return withReceipt(NextResponse.json(responsePayload), noSave);
    });
  } catch (error) {
    console.error('Barcode lookup error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * The one wire shape for a barcode answer. Both the primary and `alternate` come from here, so
 * they cannot drift and both floor `source` through the same chokepoint. `alternate` never nests.
 */
function payloadFor(
  foodId: string,
  details: Awaited<ReturnType<typeof import('@/lib/nlp/resolve-payload').resolveFoodDetails>>,
) {
  return {
    id: foodId,
    name: details.name,
    brand: details.brandName,
    // THE CHOKEPOINT. Until this line the route emitted `details.source` raw — it
    // imported neither `toClientSource()` nor a whitelist of its own, making it the
    // fourth `source` emitter and the only one with no guard (the other three:
    // `foods/search` and `foods/[id]` via `toClientSource()`, `nlp/parse` via its own
    // `STANDARD_SOURCES`). Attribution is a legal boundary in BOTH directions, so an
    // unguarded emitter is a defect whether or not it is currently emitting a wrong
    // value.
    //
    // It was safe only by the PRODUCER's discipline, and that discipline is not
    // compiler-enforced. `resolveFoodDetails()` builds `source` as a plain
    // `let source = 'ai_estimated'` — inferred `string` — and launders it at the
    // return with `source as 'fatsecret' | 'fdc' | 'openfoodfacts' | 'ai_estimated'`.
    // MEASURED 2026-09-21, not reasoned: adding an assignment of an unlisted value
    // (`source = 'fatsecret-cache-PROBE'`) to that function typechecks CLEAN — 0 errors
    // under this repo's own tsconfig, against a 0-error control on the same tree. So a
    // new branch there reaches the licensed badge unfiltered and no gate sees it.
    // (That function already carries FIVE assignment statements over the initializer
    // for FOUR distinct values — `fatsecret` is assigned twice, the second time by
    // backend #443's deferred-hit recovery — so the probe was the sixth statement, not
    // the fifth. The count of statements is not the claim; the count of VALUES is.)
    //
    // ONE RESIDUAL, recorded so it is not re-litigated as a defect. The floor is
    // right for THIS field, but the value travels on into a field with a DIFFERENT
    // constraint: mobile `toDbSource()` maps it into `food_log_items.source`, which is
    // NULLABLE with a four-value CHECK. There `null` is the honest floor, and playbook
    // §14 says so explicitly — so for a future fifth provider value this route would
    // turn a silent "no claim" into a positive AI-origin claim one layer downstream.
    // Blast radius today is ZERO (byte-neutral, measured), and widening
    // `BarcodeLookupResponse.source` to nullable is a cross-repo wire change, not this
    // row's. Named here rather than discovered later.
    //
    // WHY THE `?? 'ai_estimated'` FLOOR, and not a bare `toClientSource()` returning
    // `null`. `BarcodeLookupResponse.source` is typed NON-NULLABLE in the wire contract
    // (`plans/v1/api-contract.md`, "API Response Types": the four-value union, with the
    // note "it is never null"), so `null` here is a contract violation, not a quieter
    // claim. The playbook settles the general rule — "pick the floor that makes no
    // claim WITHIN the constraint the field actually has" (§14) — and `ai_estimated` is
    // the only non-badging member of that union, which is exactly the floor
    // `/api/nlp/parse` already uses for the same field shape.
    //
    // BYTE-NEUTRAL TODAY on every branch: the four values `resolveFoodDetails()` can
    // return are all `ALIASES` identities, so each round-trips to itself. What changes
    // is only what a FUTURE fifth value does — it floors instead of shipping. And
    // `toClientSource()` is strictly stronger than copying `STANDARD_SOURCES` here: it
    // also folds the legitimate alias spellings (`usda` → `fdc`, `off` →
    // `openfoodfacts`, `ai_generated` → `ai_estimated`), which an `includes()` test
    // would floor to `ai_estimated` and so silently DROP a true FDC or OFF credit; and
    // its null-prototype lookup rejects `constructor` / `__proto__`.
    source: toClientSource(details.source) ?? 'ai_estimated',
    nutritionPer100g: details.nutritionPer100g,
    servingOptions: details.servingOptions,
    // TRUE when resolveFoodDetails recovered this record's nutrition from a
    // serving row because its per-100g panel was empty — a FatSecret record
    // with per-serving macros and no weight. The figures are then a
    // self-consistency term computed against an INVENTED weight (kcal / 2.0),
    // not a density, and `servingOptions` here is the fabricated metric set
    // rather than the record's own portion. Surfaced because
    // recoverMacroOnlyServing()'s header requires the pair to travel together
    // and this route, unlike /api/nlp/parse, has no mapper result carrying
    // `servingTier` to derive it from.
    //
    // Omitted (not `false`) when the panel is real, so existing responses stay
    // byte-identical. NOT a portion fix: this route still offers a fabricated
    // `100 g` for these records, and a consumer that trusts it would log ~200
    // kcal for any of them. Wire the flag into the UI before giving this route
    // a client. Owner of the class:
    // sync-docs/reports/2026-08-15_the-search-lane-billed-zero-on-chain-records.md (mobile).
    ...(details.portionEstimated ? { portionEstimated: true as const } : {}),
    // Passed through from resolveFoodDetails(), which can set it on exactly one
    // branch — the macro-only recovery above, where the tier is known and is a
    // BORROWED_OR_DEFAULTED member, so the value here is always `'borrowed'` and
    // travels with `portionEstimated`. This route has no mapper result and so
    // no other `servingTier` to read; a barcode hit that resolved through its
    // own label ships no field, which is "no claim", not "own weight". Same
    // omit-when-absent rule as the flag above. Owner of the field:
    // serving-ai-tiers.ts, `portionProvenanceForTier()`.
    ...(details.portionProvenance ? { portionProvenance: details.portionProvenance } : {}),
  };
}

/**
 * Echo the request-scoped write receipt on `X-Write-Receipt`, exactly as /api/nlp/parse
 * does, and only for a request that actually asked for suppression — an ordinary scan
 * ships no new header and is byte-identical to before.
 *
 * WHAT `consulted` MEANS HERE, which is narrower than on /api/nlp/parse. This route reaches
 * the guard at most once per request, and only on a FRESH OpenFoodFacts hydrate: a FatSecret
 * hit has no write site at all, and an OFF barcode already in the mirror is answered by the
 * local read and never reaches the writer. So `consulted: 0` is the normal reading for both and is not by itself the
 * fail-open write-policy.ts warns about.
 *
 * The falsifier that does work is at the route's own contract: under `nosave=1` a barcode
 * absent from OffFood MUST come back 404 `nosave_not_persisted`. A 200 for such a barcode
 * means the guard was not seen and a row was written — the fail-open, in the one shape this
 * route can actually show.
 */
function withReceipt(response: NextResponse, noSave: boolean): NextResponse {
  if (!noSave) return response;
  const receipt = currentWriteReceipt();
  if (receipt) response.headers.set('X-Write-Receipt', JSON.stringify(receipt));
  return response;
}
