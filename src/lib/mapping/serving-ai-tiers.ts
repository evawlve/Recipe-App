/**
 * serving-ai-tiers.ts — which `servingTier` values mean "an LLM MAY have run for
 * this line". `SERVING_AI_TIERS` is a maybeCalled predicate: membership means the
 * producer CAN reach a model, not that a model ran. Its event count is an UPPER
 * BOUND on model calls, and the overstatement is MEASURED, not derived: 42
 * allowlisted-tier events against 16 actual model responses per run — 2.6× —
 * over three bracketed box-served cold runs, 2026-08-05. That figure is owned by
 * sync-docs/reports/2026-08-05_ai-serving-spend-audit.md §3 (mobile repo; the §7
 * live-falsifier step 5 is the run transcript) — link, don't re-derive here.
 * Do NOT average in §3's derived 95.1%: it is a different population (the
 * historical corpus, not the cold golden set) and agrees on DIRECTION only —
 * it would predict ~2 calls per run where 16 were measured.
 *
 * WHY THIS EXISTS
 * ---------------
 * `MappingAnalysisLog.aiCalls.serving` was declared in mapping-logger.ts and never
 * written by anyone, so the `[AI:SERV]` tag in `logs/mapping-summary-*.txt` is
 * structurally unreachable and reads 0 — which is Phase 0.5(b), not evidence that
 * no serving AI calls happen. The fix belongs at the WRITE sites; this module is
 * the shared derivation they call.
 *
 * THE TIER NAMES ARE NOT A RELIABLE GUIDE, IN BOTH DIRECTIONS.
 * Each entry below was settled by reading the producer, not by pattern-matching
 * the string (2026-08-04):
 *
 *   - `fdc_size_estimate` is the LARGEST live AI-serving tier (3,450 of 67,842
 *     MappingEventLog rows) and has no "ai" in its name at all. It and
 *     `fdc_medium_estimate` both come from `getOrCreateFdcSizeServings()`
 *     (src/lib/usda/fdc-ai-backfill.ts), which despite the "getOrCreate" name has
 *     NO CACHE — its own docstring says results "should be cached in a future
 *     enhancement".
 *
 *     REFUTED (2026-08-05) — this header used to conclude that bullet with "so
 *     every event is an unconditional live LLM round trip". The old claim stays
 *     stated here because deleting it silently would let it be re-derived: it
 *     reasoned uncached ⇒ model ran. Measured instead (three bracketed box-served
 *     cold runs, 2026-08-05, same owner doc §7): the four tiers off this producer
 *     (`fdc_size_estimate`, `fdc_medium_estimate`, `fdc_piece_ai`,
 *     `fdc_size_qualifier`) produced 41 events and ZERO model responses of any
 *     purpose. "No cache" is still true of the function; the false step was the
 *     inference from it.
 *
 *     RESOLVING MECHANISM — settled 2026-08-06 (the follow-up §7 left open).
 *     The two candidates were (a) `getFdcServingWeight()`'s non-LLM USDA lookup
 *     inside `estimateAmbiguousServing()`, or (b) persisted `FdcServing` rows
 *     making the "getOrCreate" name accurate. Measured: all 7 fdcIds behind the
 *     recent `fdc_size_*` events DO have persisted `FdcServing` rows (36 rows:
 *     30 `usda_fdc` + 6 `ai`; re-derive:
 *     `ssh owner@192.168.1.133 'docker exec mealspire-db psql -U postgres -d mealspire -c "SELECT count(*) FROM \"FdcServing\" WHERE \"fdcId\" IN (168917,170379,169640,167762,173944,171711,171545);"'`
 *     → 36, measured 2026-08-06), so row existence alone arbitrates nothing.
 *     What settles it is the code (reasoning, verified 2026-08-06): NOTHING on
 *     this path reads `FdcServing` — `getOrCreateFdcSizeServings()` calls
 *     `estimateAmbiguousServing()` directly, and its non-LLM first step
 *     (`fetchFdcServingOptions()` in src/lib/fdc/fdc-servings.ts) queries the
 *     LIVE USDA FDC API behind a 200-entry/24 h in-process cache, never the
 *     local table. A stamped `fdc_size_*` tier requires `status:'success'`, and
 *     success with zero counted model responses can only exit at the
 *     `getFdcServingWeight()` return — so (a) is the mechanism and (b) is
 *     eliminated by the absence of any read site. Corroborating measurement:
 *     the billed grams equal USDA portion values (banana 118 g = "medium",
 *     honey 21 g = "tbsp", strawberry 12 g = "medium"; box MappingEventLog vs
 *     FdcServing, 2026-08-06).
 *
 *     NARROWED (2026-08-17) — (a) is A mechanism, not THE mechanism, and the
 *     "ZERO model responses" figure above is a property of that 2026-08-05
 *     population, NOT of this producer. Measured on the box: six cold `honey`
 *     probes (`nocache=1&nosave=1`) inside 35 s on one process billed
 *     21/28/21/21/14/21 g and moved `/api/ok`'s `ambiguous` counter 101 → 106 —
 *     one model response per probe, `since`/`pid`/`buildId` identical either
 *     side, `FoodMapping` 4,756 before and after. So the LLM fallback IS
 *     reached, and `fdc_size_estimate` is unstable on 17 of 28 repeat-drawn
 *     lines within a single build against 0 of 335 on nine other tiers.
 *     Two traps this cost, both worth keeping stated:
 *       - The counter cannot attribute by itself. `estimateAmbiguousServing()`
 *         passes `purpose: 'ambiguous'`, the SAME purpose as
 *         `getOrCreateAmbiguousServing()`, so only a bracketed probe of a known
 *         line separates the two producers. A corpus-wide `ambiguous` total
 *         says nothing about which one spent it.
 *       - Do NOT reach for the `produce` counter to fix that. It reads 0 and
 *         always will: `produce` has zero call sites (claim
 *         `structured-llm-produce-purpose-has-no-call-site`), so its 0 is
 *         STRUCTURAL. The `ServingAiCallType` map below is a logger tag, not a
 *         `StructuredLlmPurpose`, and reading one as the other is how the
 *         attribution went wrong on first attempt.
 *     Owner, with the per-tier stability table and the control:
 *     sync-docs/reports/2026-08-17_one-producer-owns-the-serving-nondeterminism.md
 *     (mobile repo). Note the practical consequence is gate integrity, not user
 *     billing: cold traffic is unreachable from the client.
 *
 *   - `ai_generated_serving` does the opposite: it is stamped by the AI-nutrition
 *     backfill path, but its grams come from `getAiServingGrams()`, which only does
 *     `aiGeneratedServing.findUnique` reads plus deterministic unit/density maths.
 *     No model runs. Mapping it to `called: true` would INVENT calls that never
 *     happened, which is the same class of defect as the missing tag.
 *
 * TWO ERRORS IN OPPOSITE DIRECTIONS — AND THE MEASURED NET IS OVERSTATEMENT.
 * Under-inclusion: the legacy fatsecret/ai serving path stamps no `servingTier`
 * at all (the field is documented `undefined` there), so those lines read as
 * `called: false` whatever they did — 529 of 67,842 rows, 0.78% (re-derive:
 * `SELECT count(*) FROM "MappingEventLog" WHERE "servingTier" IS NULL;`, measured
 * 2026-08-04). Over-statement: within the allowlist, the maybeCalled semantics
 * above (2.6× on live traffic). An earlier version of this header weighed only
 * the first error and told readers to "quote `[AI:SERV]` as a floor, never as a
 * total"; the spend audit corrects that: quote `[AI:SERV]` as an UPPER BOUND on
 * model calls. The only per-process ground truth for "did a model actually run"
 * is the `/api/ok` `llm` block (#248), counted at the `makeRequest()` chokepoint.
 */

/** The logger's `aiCalls.serving.type` union, kept in sync with mapping-logger.ts. */
export type ServingAiCallType = 'ambiguous' | 'produce' | 'weight';

/**
 * Tiers whose producer MAY make a live LLM call (maybeCalled), mapped to the
 * call's purpose. An UPPER BOUND, never a call count — see the header: the
 * LLM/non-LLM fork sits BELOW the tier stamp, measured at 2.6× overstatement
 * (owner: sync-docs/reports/2026-08-05_ai-serving-spend-audit.md §3).
 *
 * Deliberately an ALLOWLIST rather than a name pattern: `count_unit_cached` and
 * `fdc_volume_cached` are the cached siblings of members here, and a substring
 * rule on "ai" would take `ai_generated_serving` (no model) while missing
 * `fdc_size_estimate` (a model at most — 41 events / 0 responses in the
 * 2026-08-05 measurement).
 */
export const SERVING_AI_TIERS: Readonly<Record<string, ServingAiCallType>> = Object.freeze({
    // getOrCreateAmbiguousServing(), cache miss — the sibling `count_unit_cached` is a hit.
    // maybeCalled even so: 77.3% of events bill a `default-count-grams` seed value
    // or an integer multiple (owner doc §3).
    count_unit_ai: 'ambiguous',
    // getOrCreateFdcSizeServings() -> estimateAmbiguousServing(). Uncached by
    // construction, but the estimator's USDA first step resolves without a model
    // (see header: REFUTED / RESOLVING MECHANISM).
    fdc_size_estimate: 'produce',
    fdc_medium_estimate: 'produce',
    // Unitless piece estimation for produce.
    fdc_piece_ai: 'produce',
    // insertFdcAiServing(volume) — the sibling `fdc_volume_cached` is a hit.
    fdc_volume_ai: 'weight',
});

/**
 * Derive the `aiCalls.serving` record from the tier that billed this line.
 *
 * Read `called: true` as maybeCalled — "this tier's producer can reach a model",
 * an upper bound per the header, not "a model ran". (The field name predates the
 * 2026-08-05 measurement and is kept for wire stability; renaming it is a
 * behaviour change this module deliberately does not make.)
 *
 * Returns `called: false` for an absent tier rather than `undefined`, so the
 * analysis log distinguishes "resolved without a model" from "never populated" —
 * telling those two apart is the whole point of 0.5(b).
 */
export function servingAiCallForTier(
    tier: string | null | undefined,
): { called: boolean; type?: ServingAiCallType } {
    const type = tier ? SERVING_AI_TIERS[tier] : undefined;
    return type ? { called: true, type } : { called: false };
}

/**
 * REPLAY NONDETERMINISM — a DIFFERENT predicate from `SERVING_AI_TIERS`, and the
 * reason this is a second export rather than a reuse of the first.
 *
 * `SERVING_AI_TIERS` answers "was a model BILLED for this line" (spend). The two
 * offline instruments need a different question: **"can this tier's grams differ
 * between two replays of the same frozen pool"** (attribution). Their own comments
 * already say so — winner-diff's `aiTouched` exists because such rows "do not
 * replay deterministically, so they are flagged... rather than counted as movement
 * the change under test caused", and correctness-screen abstains because the anchor
 * "is a fresh model guess that can differ on the next request".
 *
 * The two predicates are close but NOT equal, in both directions:
 *   - `ai_generated_serving` bills NOTHING (`getAiServingGrams()` is a findUnique
 *     plus density maths) so it is absent from `SERVING_AI_TIERS` — but the row it
 *     reads is written by the model-backed nutrition backfill, so replay 1 can
 *     create what replay 2 then reads. It is nondeterministic and belongs here.
 *   - `discrete_unit_backfill` is the mirror image: it is nondeterministic, but it
 *     is deliberately NOT added to `SERVING_AI_TIERS`, because that allowlist forks
 *     hit-from-miss by tier NAME (`count_unit_cached` vs `count_unit_ai`) and this
 *     tier collapses both — see the note on its entry below.
 *
 * WHY AN ALLOWLIST AND NOT A REGEX. Until 2026-08-05 each instrument carried its
 * own private pattern — `/(^|_)ai(_|$)|estimate/i` in winner-diff.ts and
 * `/(^|_)ai(_|$)|estimat/i` in correctness-screen.ts. The `estimate`/`estimat`
 * divergence was inert on the live tier set (only `fdc_size_estimate` contains
 * either), so the visible symptom was harmless. **The real defect was the half they
 * AGREED on**: a name pattern silently returns false for a tier it has never heard
 * of, and two tiers stamped directly on an AI producer's result matched neither —
 * `discrete_unit_backfill` (1,269 events) and `fdc_size_qualifier` (345), 1,614 of
 * 69,529 (2.3%), measured on the box 2026-08-05. Both instruments were therefore
 * charging that movement to the change under test.
 *
 * Every entry was settled by reading the branch that CONSUMES the producer's
 * result, not by proximity. An adjacency scan over the same call sites also
 * nominated `volume_unit` (5,379), `bare_plural_serving` (2,268),
 * `bare_sibling_serving` (2,230) and `bare_query_default` (463); all four sit in
 * sibling `else` branches that never read the AI result and are REFUTED — they are
 * pinned as non-members in the test so the adjacency mistake cannot be re-made.
 *
 * Re-derive the population:
 * `ssh owner@192.168.1.133 'docker exec mealspire-db psql -U postgres -d mealspire
 *  -c "SELECT \"servingTier\", count(*) FROM \"MappingEventLog\" GROUP BY 1 ORDER BY 2 DESC;"'`
 *
 * EXPORTED AS A FROZEN ARRAY, NOT A FROZEN SET, AND THAT IS DELIBERATE.
 * `Object.freeze(new Set([...]))` is a no-op protection: `Object.isFrozen()` returns
 * true while `.add()` still mutates, because a Set's contents are internal slots and
 * not own properties. The first cut of this module did exactly that, and its test
 * asserted `isFrozen` — a green assertion for a guard that does not hold. A frozen
 * ARRAY throws on push in strict mode, so the freeze here is real and the sibling
 * `SERVING_AI_TIERS` (a plain object, where freeze does work) keeps its own pattern.
 */
export const REPLAY_NONDETERMINISTIC_SERVING_TIERS: readonly string[] = Object.freeze(
    ([
        // --- getOrCreateAmbiguousServing() ---
        // Cache MISS. Its cached sibling `count_unit_cached` is deterministic and absent.
        'count_unit_ai',
        // Same producer, but this call site stamps ONE name for `success` AND `cached`
        // (serving/hydration-lane.ts, the discrete-unit backfill branch), so no
        // name-based rule can ever separate them. That is why it is here and not in
        // SERVING_AI_TIERS: as a nondeterminism flag it is correct on both statuses,
        // whereas as a BILLING flag it would count every cache hit as a model call.
        // The durable fix is a provenance field at the producer, not a longer list —
        // owner: sync-docs/reports/2026-08-05_ai-serving-spend-audit.md.
        'discrete_unit_backfill',
        // Same shape: one name for cache hit AND miss of the 'piece' estimate
        // (serving/hydration-lane.ts, label_piece_estimate, s456 CXL-1).
        'label_piece_estimate',
        // Same shape again: one name for cache hit AND miss of the 'whole' estimate
        // (serving/hydration-lane.ts, `half a <item>` on a portion label, s461 WHOLE-ONE).
        'fraction_whole_item',

        // --- getOrCreateFdcSizeServings() -> estimateAmbiguousServing() ---
        // Uncached by construction (its own docstring says caching is "a future
        // enhancement"). NOT "always a live round trip" — that claim is refuted
        // in the header (41 events / 0 model responses, 2026-08-05); the USDA
        // first step usually resolves these. They stay HERE because the LLM
        // fallback remains reachable, and the USDA path itself sits behind a
        // live API + 24 h in-process cache — neither replays deterministically
        // from a frozen pool.
        'fdc_size_estimate',
        'fdc_medium_estimate',
        // Third tier off that same producer, stamped on the size-qualifier branch.
        // Already recorded as a known omission from SERVING_AI_TIERS; it is not
        // silently added there here, because that allowlist has its own owner doc
        // and doc-check claims that quote its totals.
        'fdc_size_qualifier',

        // --- estimateAmbiguousServing(), unitless piece estimation for produce ---
        'fdc_piece_ai',

        // --- insertFdcAiServing('volume') --- sibling `fdc_volume_cached` is a hit.
        'fdc_volume_ai',

        // --- ai-nutrition backfill --- bills nothing itself (see header), but the
        // AiGeneratedServing row it reads is model-written, so it is replay-unstable.
        // Both retired regexes matched this, so keeping it is the status quo.
        'ai_generated_serving',
    ] as const),
);

/** Lookup index. Module-private so the exported constant stays genuinely frozen. */
const REPLAY_NONDETERMINISTIC_INDEX = new Set<string>(REPLAY_NONDETERMINISTIC_SERVING_TIERS);

/**
 * True when `tier`'s grams may differ between two replays of the same frozen pool.
 *
 * Returns false for an unclassified tier — the same reading both retired regexes
 * gave, and deliberately not changed here: flipping the default would mark all ~35
 * tiers nondeterministic and silence both instruments on the whole corpus, which is
 * the expensive direction. The guard against a silent miss is instead the producer
 * call-site census in `serving-ai-tiers.test.ts`: a NEW AI producer cannot be added
 * without a test failure forcing a decision here. That census is the durable half of
 * this fix; the two-tier correction is the one-off half.
 */
export function isReplayNondeterministicTier(tier: string | null | undefined): boolean {
    return tier != null && REPLAY_NONDETERMINISTIC_INDEX.has(tier);
}

/**
 * SYNTHETIC GRAMS — a THIRD predicate, and again a different question from the two
 * above. They ask "was a model billed" (spend) and "can this replay differ"
 * (attribution). This one asks: **is the `grams` this tier reports a real weight at
 * all, or a placeholder the pipeline invented so the row could have a number?**
 *
 * It exists because the answer leaves the backend and is multiplied. `/api/nlp/parse`
 * emits `nutritionPer100g`, and for these rows it can only derive it as
 * `billed_kcal x 100 / billed_grams` (`per100gFromBilledMacros()` in
 * ../nlp/resolve-payload.ts, reached because the record's own panel is degenerate).
 * With invented grams that quotient is not a density — it is the invention read back.
 *
 * THE ONE MEMBER, AND WHY THE SIBLING NAME IS NOT ONE.
 * `fs_serving_macros_only_est` is stamped in build-fatsecret-result.ts when a
 * FatSecret "1 serving" restaurant record carries per-serving macros, NO gram weight
 * and NO per-100g panel. The macros are real and are billed directly and correctly;
 * the weight is `estimateServingGrams()`, i.e. `kcal / PREPARED_FOOD_KCAL_PER_GRAM`
 * with `PREPARED_FOOD_KCAL_PER_GRAM = 2.0`. So `grams x 2 == kcal` identically, and
 * the derived panel is a flat 200 kcal/100 g for EVERY such row whatever the food.
 *
 * `fs_serving_macros_only` — same branch, same code, one line apart — is NOT a
 * member: it fires when the record does have a panel, so the weight came from
 * `gramsFromPer100gPanel()`, which is arithmetic on the record's own numbers
 * (median ratio 1.000 against the 24,579 servings whose weight IS recorded). That
 * near-collision is exactly why the tier was split rather than pattern-matched: the
 * two halves were one string until 2026-08-14 and no consumer could tell them apart.
 *
 * MEASURED (2026-08-14, box `MappingEventLog` joined to `FatSecretFood`):
 *   - 777 events / 147 records / ONE tier, `grams / totalKcal` exactly 0.500 on
 *     777 of 777 — the `Math.max(macroMass, ...)` floor never binds, because
 *     Atwater factors make `kcal/2 >= protein+carbs+fat` for any self-consistent panel.
 *   - On the 76 tier-firing records that DO carry a panel (so the true weight is
 *     recoverable by inversion), the estimate's median est/true is 0.273 —
 *     3.7x too light — with p10 0.033, p90 1.105, and only 11 of 76 within +-25%.
 *   - `FatSecretFood` partitions cleanly: 20,651 rows have a panel AND a weighted
 *     serving row; 3,472 have NEITHER and nothing in between. `OffFood` has 0 of
 *     1,085,525 panel-less rows, so this shape is FatSecret-only.
 * Re-derive and owner: sync-docs/reports/2026-08-14_the-empty-panel-serving-is-synthetic.md
 * (mobile repo), which also owns the consumer half.
 *
 * WHAT A CONSUMER SHOULD DO WITH A TRUE. Decline to offer gram- or volume-denominated
 * portions, and say the weight is an estimate. NOT "substitute a better constant":
 * the true densities behind this population run 0-494 kcal/100 g (p10 6.2, median
 * 63.0), so no constant can serve a brewed coffee and a fried chicken thigh, and a
 * plausible-but-wrong weight is worse than declining to state one — it is
 * indistinguishable from a measured one at the point of use.
 */
/**
 * The one member's name, exported so its PRODUCERS reference the registry rather
 * than a bare literal.
 *
 * There are two producers as of 2026-08-14 and they are in different lanes:
 * build-fatsecret-result.ts's macro-only branch (`fromPanel == null` leg, the
 * mapper) and `runLocalSearch()` in app/api/foods/search/route.ts (the browse
 * list, which recovers the same servings after `derivePer100gFromServings()`
 * refuses them). Both must stamp THIS constant and gate their
 * `portionEstimated` on `isSyntheticGramsTier()`, so removing the tier from the
 * frozen list below stops both lanes claiming the flag at once.
 */
export const FS_SERVING_MACROS_ONLY_EST_TIER = 'fs_serving_macros_only_est';

export const SYNTHETIC_GRAMS_SERVING_TIERS: readonly string[] = Object.freeze(
    ([
        // build-fatsecret-result.ts, macro-only branch, `fromPanel == null` leg;
        // and runLocalSearch()'s recovery of the same shape in the search route.
        FS_SERVING_MACROS_ONLY_EST_TIER,
    ] as const),
);

/** Lookup index. Module-private so the exported constant stays genuinely frozen. */
const SYNTHETIC_GRAMS_INDEX = new Set<string>(SYNTHETIC_GRAMS_SERVING_TIERS);

/**
 * True when `tier`'s reported grams are a placeholder rather than a measured or
 * derived weight — so anything computed by dividing BY them is fabricated too.
 *
 * Returns false for an unclassified tier, matching the two siblings above: a new
 * tier is assumed honest until someone reads its producer and says otherwise. The
 * guard against a silent miss is the producer census in `serving-ai-tiers.test.ts`.
 */
export function isSyntheticGramsTier(tier: string | null | undefined): boolean {
    return tier != null && SYNTHETIC_GRAMS_INDEX.has(tier);
}

/**
 * BORROWED OR DEFAULTED — a FOURTH predicate, and the fourth different question.
 *
 * The three above ask "was a model billed" (spend), "can this replay differ"
 * (attribution) and "is this number a placeholder" (synthetic grams). This one asks
 * about PROVENANCE: **did the gram weight come from somewhere other than this
 * record and other than the user?**
 *
 * A member is a tier whose grams are either
 *   - BORROWED — read off a DIFFERENT product's label or package (a same-brand
 *     sibling SKU, a same-name group median); or
 *   - DEFAULTED — read out of a generic table that knows nothing about this
 *     record (the count-seed table, the bare-query category lexicon, the
 *     volume-density lexicon, a hardcoded per-unit constant).
 *
 * WHAT IT IS NOT.
 *   - NOT "the weight is wrong". No member has a measured wrongness rate of its
 *     own. The only tier-level wrongness numbers this programme has measured are
 *     for `fs_serving_macros_only_est` (owner:
 *     sync-docs/reports/2026-08-14_the-empty-panel-serving-is-synthetic.md) and
 *     nothing comparable exists for the other fifteen. Do not borrow one.
 *   - NOT "a model ran" and NOT "this replays nondeterministically". The set is
 *     DISJOINT from `REPLAY_NONDETERMINISTIC_SERVING_TIERS` by construction and
 *     asserted so in the test: every member resolves from a table or a DB read,
 *     so all sixteen replay deterministically and bill nothing.
 *   - NOT the honest floors. `count_unresolved_floor`, `flat_100g_default` and
 *     `fs_per100g_fallback` are deliberately OUT — see the pinned non-members.
 *     They have their own list, `FLOOR_SERVING_TIERS` below, and the two are
 *     asserted DISJOINT.
 *   - NOT `portionEstimated`. That flag stays on `isSyntheticGramsTier()` (#314)
 *     and its two consumers (the badge, and mobile's suppression of gram/volume
 *     portion options) are untouched by this set — widening it to sixteen tiers
 *     would over-reach on the second, which is why the badge got a field of its
 *     own instead. Owner of that argument:
 *     sync-docs/reports/2026-08-17_the-badge-flicker-blocker-is-three-inflations.md §5.
 *
 * ITS PRODUCTION CONSUMER IS THE WIRE FIELD `portionProvenance`, derived by
 * `portionProvenanceForTier()` at the bottom of this file: a member here ships
 * as `portionProvenance: 'borrowed'` on `/api/nlp/parse` (per line, from
 * `mapped.servingTier`), on `/api/foods/search`'s macro-only recovery, and via
 * `resolveFoodDetails()` on `/api/foods/barcode` — omitted when the tier is not
 * a member, the `portionEstimated` omit-when-false convention. Until that field
 * shipped this predicate had NO consumer, and that was a known-dangerous shape
 * here: this codebase has shipped "a rule that already existed with a caller that
 * never used it" FIVE separate times (#221, #223, #226, #228/#229, #233/#234 —
 * CLAUDE.md §State digest owns that list). The consumer and the census test
 * (`serving-tier-census.test.ts`) are what keep it from becoming the sixth:
 * change the membership and the wire changes with it, and a producer that stamps
 * a new string fails the census rather than silently reading as own-record.
 *
 * MEMBERSHIP WAS SETTLED BY READING EVERY PRODUCER, NOT BY THE TIER NAMES —
 * the same discipline the two lists above document, and it is load-bearing here
 * in both directions. `volume_unit` and `weight_unit` are named as siblings and
 * are opposites (one is a lexicon density, the other is the number the user
 * typed). `package_count_own` and `package_count_sibling` differ by one word and
 * by whether the weight is this SKU's or another's. `bare_label_serving` and
 * `bare_sibling_serving` both say "bare" and only one reads this record.
 *
 * SIZING (measured 2026-08-17 on the box in ONE query, so the rows are mutually
 * consistent; all-time `MappingEventLog` held 129,628 events / 6,581 records at
 * the time, and it grows with every gate run — re-derive rather than trust these):
 *   - this set: **30,764 events (23.7%) / 1,188 distinct records**
 *   - split: borrowed 7,061 / 483 · defaulted 23,703 / 727
 *   - last 21 days: 19,110 / 775
 *   - with `REPLAY_NONDETERMINISTIC_SERVING_TIERS`: 47,029 / 1,557 all-time
 * Re-derive (substitute the array below for the tier list):
 * `ssh owner@192.168.1.133 'docker exec mealspire-db psql -U postgres -d mealspire
 *  -c "SELECT count(*), count(DISTINCT \"foodId\") FROM \"MappingEventLog\"
 *      WHERE \"servingTier\" IN (...);"'`
 * Owner for the full per-tier classification table and how this membership
 * differs from the flicker report's ten-tier aim B:
 * sync-docs/reports/2026-08-17_the-b-tier-set-enumerated.md (mobile repo).
 *
 * EXPORTED AS A FROZEN ARRAY for the reason the sibling list above spells out:
 * `Object.freeze(new Set(...))` is a no-op protection, a frozen array is not.
 */
export const BORROWED_OR_DEFAULTED_SERVING_TIERS: readonly string[] = Object.freeze(
    ([
        // ===================== BORROWED — another product's data =====================

        // borrowSiblingLabelServing() in serving/hydration-lane.ts — the MEDIAN
        // `servingGrams` of >=3 OTHER same-brand OFF SKUs, explicitly excluding
        // this barcode (`barcode <> selfBarcode`). Snickers' 39.8 g comes from 148
        // sibling bars, not from the row being billed.
        'bare_sibling_serving',
        // borrowSiblingPackageGrams() in the same file, reached from the (D)
        // whole-package-count branch when this SKU has no `packageQuantity` of its
        // own — `packageGrams != null` picks the OWN tier instead, which is why
        // `package_count_own` is a pinned non-member below.
        'package_count_sibling',
        // Same borrow function, reached from the package-like-unit branch
        // ("1 bottle gatorade") on the same own-vs-sibling fork.
        'package_quantity_sibling',
        // borrowSiblingLabelServing() again — the SAME brand-median label-serving
        // borrow as `bare_sibling_serving`, reached from a SET serving-word unit
        // ("one serving of flaming hot cheetos") on a SKU with no label serving of
        // its own (#270, 2026-09-23). Another product's label by construction.
        'serving_unit_sibling_label',
        // borrowDoseLabelGrams() — PKT-DOSE (s459): a dose word ("3 packets of
        // sugar") on a SKU with no label serving bills the median label serving
        // of OTHER same-name or same-brand OFF rows when the package answer is
        // over 2x it. Another product's label by construction.
        'package_dose_label',
        // borrowNameSiblingLabelServing() — the brandless twin: the median declared
        // serving of OTHER OFF rows sharing this row's NAME. Three tiers, one rung,
        // splitting on direction and request shape (its own producer comment in
        // serving/hydration-lane.ts owns why they are three strings). All three are
        // another product's label by construction.
        'bare_name_sibling_serving',
        'bare_name_sibling_serving_tight',
        'bare_name_sibling_serving_plural',

        // =================== DEFAULTED — a generic table, not this food ===================

        // getDefaultCountServing() in servings/default-count-grams.ts — a curated
        // per-piece seed table keyed by food NAME words. It is the mechanism the
        // producer comment calls "GENERIC SEED TABLE"; nothing about the matched
        // record is consulted.
        'seed_count_default',
        // buildOverride() in servings/bare-query-guard.ts, grams straight from
        // getBareQueryDefault() — the category lexicon. This is the tier the guard
        // stamps on ALL of its CAP and REPLACE paths, so a member here is a lexicon
        // number regardless of which tier it displaced.
        'bare_category_default',
        // Same lexicon, different call site: the bare-query inflation guard inside
        // buildFdcResult() (serving/hydration-lane.ts) overwrites the cascade's
        // grams with `bareDefault.grams` when they exceed 2x it.
        'bare_query_default',
        // discretePieceFloor() in mapping/count-label.ts, off the hardcoded
        // DISCRETE_PIECE_FLOOR_GRAMS map. The guard's REPLACE path only, and only
        // when the category lexicon had nothing.
        'bare_discrete_floor',
        // bareDrinkCupOverride() in servings/bare-query-guard.ts: a hardcoded 240 g
        // (1 cup) for a bare prepared drink (latte, cappuccino, mocha, flat white,
        // london fog, frappe) on a drink-shaped OFF record whose own serving was a
        // sachet or the 100 g floor. buildOffResult() calls it after every other
        // rung and it only ever RAISES grams (< 240). Borrowed: the cup is a
        // constant, not the record's own measurement.
        'bare_prepared_drink_cup',
        // pluralDishOrderGrams() in servings/plural-dish-order.ts (s487 PLURAL-3): three x one piece (the record's own
        // label piece, or a table piece weight) for a plural Spanish dish line with no number. A defaulted count.
        'plural_dish_order',
        // floorDrinkCupGrams() in the same file (s483 FLOOR-DRINK-CUP): qty x a hardcoded
        // 240 g cup (150 g glass for wine) for a drink buildOffResult() still billed at the
        // `count_unresolved_floor` 100 g after every other rung. A table number, not this
        // record's weight.
        'floor_drink_cup',
        // floorPieceGrams() in floor-piece-seed.ts (s483 FLOOR-PIECE-ES): qty x a table per-piece weight
        // (the OFF label median for that piece) for a counted Mexican piece left on the 100 g floor. A
        // table number, not this record's weight.
        'floor_piece_seed',
        // floorPieceSiblingGrams() in floor-piece-sibling.ts (s483 NAME-PIECE-SIB): qty x the median piece weight
        // OTHER same-name OFF records state on their labels, for a counted piece left on the 100 g floor. Another
        // record's weight, not this record's.
        'floor_piece_sibling',
        // floorSpoonGrams() in floor-spoon-seed.ts (s483 FLOOR-SPOON): qty x a table spoon or bag weight (the OFF
        // label median for that condiment or chips) for a condiment or chips left on the 100 g floor. A table
        // number, not this record's weight.
        'floor_spoon_seed',
        // bareDishPlateGrams() in servings/bare-dish-plate.ts (s487 BARE-DISH): one plate (the line's own `un plato de`
        // answer, frozen per row) for a bare Spanish dish line buildOffResult() billed under a plate. A table number,
        // not this record's weight.
        'bare_dish_plate',
        // packageOneItemSeedGrams() in serving/package-one-item.ts (s483 ES14): qty x a SEEDED whole item (the count-seed
        // table by the record's whole name, or that file's own table) for a count on a package-scale label. A table
        // number, not this record's weight.
        'package_label_whole_item',
        // The density lexicon. Both buildOffResult() and buildFdcResult() stamp this
        // name on their `!volumeResolved` fallback: grams = qty x a per-unit ml
        // constant x a NAME-inferred category density (resolveVolumeGrams() in
        // units/volume-density.ts, or buildFdcResult's in-line copy of the same
        // table). The record's own servings are not read on this leg — the legs that
        // DO read them stamp `fdc_label_volume` / `fs_label_volume` /
        // `fs_label_volume_declared`, which is exactly the fork that makes this
        // classification a reading and not a guess.
        'volume_unit',
        // buildOffResult()'s own-label volume read (punch #66, 2026-09-04). It
        // multiplies the requested volume by `servingGrams / declaredMl` taken
        // from THIS record — which sounds like an own-record read, and is not:
        // the ingest wrote `grams := ml`, so that ratio is exactly 1.0 on 51,107
        // of 51,219 rows and the number billed is `qty x unitMl x a defaulted
        // 1.0 g/ml`. The record contributed the FACT THAT IT IS SOLD BY VOLUME,
        // not a density. By this list's own rule — `volume_unit` is a member
        // precisely because it multiplies by a defaulted density — this belongs
        // here beside it, and NOT with `fdc_label_volume`, which reads a genuine
        // gram weight for the very unit that was requested.
        'off_label_volume',
        // The FatSecret leg of the identical fallback, calling the same
        // volumeToGrams() owner. Same rule, different cascade, different string.
        'fs_volume_density',
        // getSubPieceDefault() in servings/default-count-grams.ts, from
        // buildFdcResult()'s high-count branch. Zero events all-time (the same
        // producer is reached earlier via getOrCreateAmbiguousServing() on the OFF
        // and FS lanes, where it collapses into `count_unit_ai`) — listed because it
        // is live code, and an unlisted live tier is how the two retired regexes
        // missed `discrete_unit_backfill`.
        'fdc_sub_piece_default',
        // UNIT_HEURISTIC_DEFAULTS, a nineteen-row hardcoded (unit, name-pattern) ->
        // grams table at the top of buildFdcResult(). Zero events all-time. Same
        // reason for listing it.
        'fdc_unit_heuristic',
        // applyOffBareQueryGuard()'s dose-count reconciliation. A JUDGEMENT CALL,
        // stated so the next reader can overturn it rather than re-derive it: the
        // per-unit grams ARE the record's own published number, and the rule's own
        // comment defends it as "an integer multiple of a number the record itself
        // published". What it takes from the lexicon is the COUNT — how many
        // tablespoons a serving is — and the count is the whole of the disagreement
        // the rule exists to settle, so the lexicon decides the bill. 125 events on
        // ONE record (all 32 g, the peanut-butter case), so the sizing is
        // insensitive to this either way.
        'bare_dose_count_reconciled',
        // The synthetic-grams tier, ALSO a member here — `estimateServingGrams()` is
        // `kcal / PREPARED_FOOD_KCAL_PER_GRAM` with the constant a flat 2.0, i.e. a
        // hardcoded category constant, which is what "defaulted" means.
        //
        // THIS OVERLAP IS DELIBERATE AND IS PINNED BY THE TEST as
        // SYNTHETIC_GRAMS_SERVING_TIERS being a SUBSET of this list. The reason is a
        // consumer, not tidiness: `/api/nlp/parse` derives `portionEstimated` from
        // `isSyntheticGramsTier()` today, and the flicker report contemplates
        // swapping that call site to a wider predicate. A wider predicate that did
        // not contain this tier would silently UNFLAG the 189 events #314 shipped
        // the flag for — a regression dressed as a widening.
        FS_SERVING_MACROS_ONLY_EST_TIER,
    ] as const),
);

/** Lookup index. Module-private so the exported constant stays genuinely frozen. */
const BORROWED_OR_DEFAULTED_INDEX = new Set<string>(BORROWED_OR_DEFAULTED_SERVING_TIERS);

/**
 * True when `tier`'s grams came from a different product or a generic table,
 * rather than from this record's own data or from the user.
 *
 * RETURNS FALSE FOR NULL, and that is a decision rather than an inherited
 * default. `servingTier` is null on 805 events / 73 records — 0.6% of the table,
 * 414 of them in the last 21 days (measured 2026-08-17) — and the population is
 * NOT homogeneous, so no single answer is right for all of it:
 *   - ~365 carry `funnelStage='fast_path'`, the zero-calorie water/ice early exit
 *     in map-ingredient-with-fallback.ts. Its grams come from WATER_UNIT_GRAMS, a
 *     hardcoded table — so by provenance those ARE defaulted, and a true would be
 *     defensible for them alone.
 *   - ~370 carry `source='ai_generated'` with no funnel stage: the legacy
 *     fatsecret/ai serving path, which the module header above already documents
 *     as stamping no tier at all.
 * Returning true would badge every one of them, including a glass of water, on no
 * evidence about the food; returning false under-reports a known ~0.3%. False is
 * the cheaper error, it matches every sibling predicate (`isFloorTier()` below
 * included) so a consumer reading all of them gets ONE null rule, and the durable fix is at the
 * PRODUCERS — stamp a tier — which is the same shape as the missing `[AI:SERV]`
 * write sites the header calls Phase 0.5(b), not a null branch here.
 *
 * Returns false for an unclassified tier for the reason the two siblings give: a
 * new tier is assumed to read its own record until someone reads the producer and
 * says otherwise, and the guard against a silent miss is the census in
 * `serving-ai-tiers.test.ts`.
 */
export function isBorrowedOrDefaultedTier(tier: string | null | undefined): boolean {
    return tier != null && BORROWED_OR_DEFAULTED_INDEX.has(tier);
}

/**
 * FLOORS — a FIFTH list, and the FIFTH question. Not "was a model billed", not
 * "can this replay differ", not "is the number a placeholder the pipeline
 * INVENTED to look like a weight" (`fs_serving_macros_only_est`, whose grams are
 * `kcal / 2.0` and read like a measurement), and not "whose data is this". This
 * one asks: **did every rung fail, so that the pipeline billed a flat
 * `100 g x qty` (or a bounded flat 100) knowing it had no data at all?**
 *
 * A floor is the one case where the pipeline already knows it does not know.
 * That is why the members are pinned NON-members of
 * `BORROWED_OR_DEFAULTED_SERVING_TIERS` above and why the two lists are asserted
 * DISJOINT: a borrowed weight is a claim about a different product, a floor is
 * the absence of a claim. A consumer wording a caveat needs to tell them apart
 * — "portion is an estimate for this food" is wrong for a floor, where no
 * estimate was made, and "no weight stated" is wrong for a borrowed sibling
 * serving, where one was.
 *
 * MEMBERSHIP IS THE `FLOORS` CLASS OF THE #337 CENSUS, PROMOTED. The nine
 * strings below lived test-locally in `serving-tier-census.test.ts` (which
 * settled each by reading its producer arm in `serving/hydration-lane.ts` and
 * `build-fatsecret-result.ts`, 2026-08-17) precisely so that no dangling
 * predicate shipped without a consumer. This export exists BECAUSE it has one:
 * `portionProvenanceForTier()` below, which puts `'floor'` on the wire in the
 * same PR that added this list. Do not add a sixth list without its consumer.
 *
 * MEASURED (2026-08-17, box, one query; owner of the join and the caveats:
 * sync-docs/reports/2026-08-17_can-the-badge-be-aimed.md §3, §6): the graded
 * rows in this class are 62.3% wrong on the serving axis, but that figure rests
 * on ONE tier — `count_unresolved_floor`, 58.3% on n = 48 — and six of the nine
 * have never fired (they were split out of `flat_100g_default` by #331/#333 and
 * are listed so the field is not blind to them). The A0 report weakens even the
 * one tier: `count_unresolved_floor` bills a flat 100 g regardless of quantity,
 * so mobile's per-unit inference goes quiet exactly where the discard is
 * largest — and its qty >= 2 population is ~0.03% of the tier's events, so the
 * client's inference already covers the floors in practice. The wire field
 * carries `'floor'` anyway, on the argument the plan makes: retiring that
 * client inference without a replacement read would REGRESS the floor badge,
 * and the string costs nothing.
 *
 * WHY `bare_discrete_floor` IS NOT HERE despite the name: it is a table lookup
 * (DISCRETE_PIECE_FLOOR_GRAMS, a real per-piece constant), which is what
 * "defaulted" means, and it is a member of the list above. The census pins it.
 *
 * EXPORTED AS A FROZEN ARRAY for the reason the sibling lists spell out:
 * `Object.freeze(new Set(...))` is a no-op protection, a frozen array is not.
 */
export const FLOOR_SERVING_TIERS: readonly string[] = Object.freeze(
    ([
        // The three that predate #331/#333 — the same three pinned as
        // non-members of BORROWED_OR_DEFAULTED_SERVING_TIERS.
        //
        // The terminal `grams = 100 * qty` of buildOffResult() and the initial
        // value buildFdcResult() starts from, both in serving/hydration-lane.ts;
        // also the AI-panel exits in map-ingredient-with-fallback.ts when the
        // serving estimator returned no grams. The tier is the placeholder, not
        // the number — most of its events are not literally 100 g.
        'flat_100g_default',
        // buildOffResult()'s `unitlessCountUnresolved` leg: a unitless count with
        // no per-piece weight and no label serving bills ONE bounded 100 g
        // REGARDLESS of quantity — deliberately, so `15 pretzels` cannot bill
        // 1,500 g. Owner of what that does to the client's flat-100 inference:
        // sync-docs/reports/2026-08-17_a0-the-floor-ignores-quantity-and-nobody-asks-it-to.md.
        'count_unresolved_floor',
        // The FatSecret twin of flat_100g_default in build-fatsecret-result.ts:
        // `grams = 100 * qty` when no serving is usable.
        'fs_per100g_fallback',

        // The six #331/#333 split out of `flat_100g_default`, one per failure
        // mode, each billing `grams = 100 * qty` on an arm that used to reach
        // MappingEventLog under the one string. Verified by reading each arm in
        // serving/hydration-lane.ts (2026-08-17, the census PR).
        'fdc_size_key_missing',          // estimator answered, not for this spelling
        'fdc_size_unresolved',           // estimator itself failed
        'fdc_piece_unresolved',          // high-count ladder, all three rungs failed
        'fdc_size_estimate_unresolved',  // low-count size estimation failed
        'count_unit_unresolved',         // ambiguous-unit estimator declined
        'fdc_unknown_unit',              // terminal arm; nothing was even attempted
    ] as const),
);

/** Lookup index. Module-private so the exported constant stays genuinely frozen. */
const FLOOR_INDEX = new Set<string>(FLOOR_SERVING_TIERS);

/**
 * True when `tier` billed a flat fabricated 100 g (x qty) because every rung
 * above it failed — the pipeline's own admission that it has no weight.
 *
 * Returns false for null and for an unclassified tier, for the reasons the four
 * siblings give (`isBorrowedOrDefaultedTier()` owns the null argument in full);
 * the guard against a silent miss is the census in `serving-tier-census.test.ts`,
 * whose `FLOORS` class is pinned to this list in both directions.
 */
export function isFloorTier(tier: string | null | undefined): boolean {
    return tier != null && FLOOR_INDEX.has(tier);
}

/**
 * The wire field's value union. `'borrowed'` ⇐ `isBorrowedOrDefaultedTier()`
 * (another product's data or a generic table); `'floor'` ⇐ `isFloorTier()`
 * (no data at all — a fabricated flat 100 g). Absent means "the weight is this
 * record's own or the user's, or the tier is unknown to both lists" — the same
 * silent default every predicate in this file has, and the census is what
 * stops a new tier from hiding in it.
 */
export type PortionProvenance = 'borrowed' | 'floor';

/**
 * The ONE derivation of `portionProvenance` for the wire — every route that emits
 * the field calls this, so the two lists above and the field cannot drift apart
 * and no route carries a private copy of the mapping.
 *
 * `'borrowed'` is checked first, but ORDER DOES NOT DECIDE ANYTHING: the two
 * lists are disjoint by construction and the test asserts it, so no tier can
 * reach the second branch having matched the first. If that assertion ever goes
 * red, fix the membership — do not lean on the order here.
 *
 * `fs_serving_macros_only_est` returns `'borrowed'` AND `isSyntheticGramsTier()`
 * is true for it, so a #314-style line ships `portionEstimated: true` and
 * `portionProvenance: 'borrowed'` side by side. Deliberate: `portionEstimated`
 * is UNCHANGED by this field (its own consumers depend on its population), and a
 * client that reads both gives `portionEstimated` precedence.
 *
 * Returns `undefined`, never `null` or `false`, so callers can spread
 * `...(p ? { portionProvenance: p } : {})` and an honest row stays byte-identical
 * on the wire — the `portionEstimated` omit-when-false convention.
 */
export function portionProvenanceForTier(tier: string | null | undefined): PortionProvenance | undefined {
    if (isBorrowedOrDefaultedTier(tier)) return 'borrowed';
    if (isFloorTier(tier)) return 'floor';
    return undefined;
}
