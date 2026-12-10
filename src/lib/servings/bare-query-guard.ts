/**
 * Bare-query serving guard for the OFF result builder (PR D pt3, Lever A;
 * extended for bare-serving defaults, Track 3, Jul 2026).
 *
 * A "bare" query is a unitless qty-1 request with no digits in the raw line
 * ("olive oil", "doritos", "bacon") — the user asked for *a serving*, not a
 * package. Deterministic resolution order for such requests (triage batch
 * 2026-07-21, 82 confirmed serving rows):
 *   (1) the record's OWN in-band label serving (usableBareLabelServing,
 *       billed by buildOffResult as tier 'bare_label_serving');
 *   (2) a count-noun piece weight when the NAME implies a discrete piece
 *       (buildOffResult's seed / discrete-unit-backfill branches);
 *   (3) the same-brand sibling median label serving ('bare_sibling_serving');
 *   (4) a bounded floor — NEVER flat-100g for a discrete-piece name
 *       ('bare_discrete_floor', wired below in the REPLACE path).
 * This module owns the eligibility predicate, the label-usability band, and
 * the post-cascade override (CAP / REPLACE / floor). Pure functions, no I/O.
 *
 * 'bare_name_sibling_serving' (N1, Aug 2026), its downward twin
 * 'bare_name_sibling_serving_tight' and the bare-plural arm
 * 'bare_name_sibling_serving_plural' are DELIBERATELY absent from every tier set
 * below, and that is not an omission to fix. That rung runs AFTER this guard —
 * it is gated on the guard having already declined (tier still
 * 'count_unresolved_floor') — so any membership here would be dead code. Adding
 * any of them would also re-create the pre-emption bug the rung was placed low
 * to avoid: see the (E) rung comment in buildOffResult
 * (mapping/serving/hydration-lane.ts).
 *
 * The three are ONE rung stamping THREE tiers. The first two split by the
 * DIRECTION the median moved the bill — up off the floor, or down into a
 * measured-tight name group. The third splits on the REQUEST SHAPE instead: a
 * bare plural takes the tight test in both directions, so it needs no direction
 * suffix (the rung only runs where grams is the flat 100 literal, so its own
 * grams read the direction). They are not a hit/miss family and none implies
 * anything about caching; the `_cached`-sibling naming convention that misled a
 * previous instrument does not apply here.
 *
 * Note the plural arm is a DELIBERATE narrowing of isBarePluralRequest's reach,
 * not a bypass. That predicate suppresses PER-PIECE resolution (see its own
 * docstring); the name-median rung is serving-scale, which is precisely what it
 * says such requests should fall through to.
 */

import type { ParsedIngredient } from '../parse/ingredient-line';
import { getBareQueryDefault, maskAdvertisedAbsence } from '../ai/ambiguous-serving-estimator';
import { discretePieceFloor, singularizeUnit } from '../mapping/count-label';
import { PREPARED_DRINK_MAX_KCAL, preparedDrinkHeadWord } from '../mapping/macro-plausibility';
import { parseRemovalClause } from '../mapping/removal-clause';
import { isDoorNameTheBareLexiconMisreads } from '../mapping/spanish-staple-names';

/**
 * The query name a CATEGORY read may see: parseRemovalClause()'s head, the removal clause cut.
 * ABSENCE claims, F6c head-named parts and F6b raw-line checks are inherited from that grammar
 * (and so is any later widening of it). The defect: `whoppr no mayo` and `whopper without mayo`
 * billed 14 g (the mayo default) for a ~200-270 g Whopper (s458 battery A29, D16).
 * The token-COUNT rule, capMayOverrideLabelServing(), stays on the RAW name: a removal may stop or
 * re-aim a category read, never unlock a cap the raw count forbade (pinned by
 * `caesar dressing no anchovies`).
 * KNOWN COST: a brand-only head (`tropicana no pulp orange juice`) loses its category read.
 * Owner: mobile sync-docs report to come (s458 PS).
 */
export function categoryQueryName(queryName: string, rawLine: string): string {
    return parseRemovalClause(queryName || '', rawLine).head;
}

/**
 * Tiers whose grams come from real package/label machinery and can only be
 * CAPPED, never inflated: the override fires only when the billed grams exceed
 * 2x the category default, so genuine single-serving labels (ketchup 15g,
 * peanut butter 32g) pass through untouched.
 */
const CAP_TIERS = new Set([
    'package_count_own',
    'package_count_sibling',
    'package_quantity_own',
    'package_quantity_sibling',
    'label_serving_default',
    // Seed-table per-piece grams can hijack a bare query whose name merely
    // CONTAINS a countable noun ("black pepper" → the 164g bell-pepper seed).
    // Real count servings sit under 2x the category default and pass through.
    'seed_count_default',
]);

/**
 * Tier billed from the record's own in-band label serving — real
 * single-serving-scale data (bare-serving defaults, Jul 2026). The category
 * CAP may only override it when the lexicon category is the query's HEAD
 * noun ("olive oil" → oil, whole-bottle labels still capped). A merely
 * CONTAINED token must not cap it: "pepper jack" (spice hijack → 2.5g) and
 * "pumpkin spice latte" (→ 2.5g) previously lost their genuine label
 * servings to token-containment caps (triage 2026-07-21).
 *
 * 'bare_sibling_serving' is deliberately UNTOUCHED (not merely head-gated):
 * the median of >=3 sibling label servings, band-limited to 3–400g and
 * excluding the flat-100 placeholder, is stronger evidence than a category
 * default — capping it re-breaks trailing-lexicon-noun dishes ("hot pocket
 * ham and cheese" → 28g cheese cap over the 127g pocket median).
 */
const HEAD_GATED_CAP_TIERS = new Set([
    'bare_label_serving',
]);

/**
 * Fabricated tiers — the grams are a made-up floor, not label data — so a
 * category default is strictly better in BOTH directions (mayonnaise 100→14,
 * coca cola 100→355).
 */
const REPLACE_TIERS = new Set([
    'flat_100g_default',
    'count_unresolved_floor',
]);

/** Band for trusting a record's own label serving on a bare request. */
export const BARE_LABEL_MIN_GRAMS = 3;
export const BARE_LABEL_MAX_GRAMS = 400;

/**
 * Seed per-piece weights below this never answer a bare qty-1 request on
 * their own: "barebells caramel cashew" must not bill one 1.5g cashew, and
 * bare "almond" means a serving of almonds, not a 1.2g nut. Pieces at or
 * above it (banana 118g, egg 50g, bagel) ARE the serving and pass through.
 */
export const BARE_MIN_PIECE_SERVING_GRAMS = 20;

/**
 * Eligibility for every bare-serving lever: unitless qty-1, multiplier 1, no
 * digit anywhere in the raw line. The digit gate keeps every explicit count
 * ("1 gatorade", "3 almonds", "15 pretzels") on the counted-resolution path.
 */
export function isBareUnitlessQty1(parsed: ParsedIngredient | null, rawLine: string): boolean {
    if (!parsed || parsed.unit || parsed.qty !== 1 || parsed.multiplier !== 1) return false;
    if (/\d/.test(rawLine)) return false;
    return true;
}

/**
 * Foods whose bare NAME is already a portion word even though it is not
 * morphologically plural — "popcorn", "granola", "trail mix". Same intent as
 * the plural test: the user named a serving, not a piece.
 */
const BARE_PLURAL_STYLE_NAMES = /\b(goldfish|chex mix|trail mix|popcorn|granola)\b/i;

/**
 * True when the token is a plain -s plural. singularizeUnit alone is NOT a
 * plural test: 'hummus'→'hummu', 'couscous'→'couscou', 'molasses'→'molass'
 * all change without being plural. Require an -s ending that is not one of
 * the pseudo-plural shapes 'ss' (swiss), 'us' (hummus/couscous), 'is'
 * (debris), 'sses' (molasses — the plain 'ss' check misses it).
 */
function isMorphologicalPluralToken(token: string): boolean {
    const t = token.toLowerCase();
    if (t.length < 3 || !t.endsWith('s')) return false;
    if (t.endsWith('ss') || t.endsWith('us') || t.endsWith('is') || t.endsWith('sses')) return false;
    return singularizeUnit(t) !== t;
}

/**
 * A digitless qty-1 PLURAL request ("almonds", "goldfish"): the user asked for
 * A SERVING, not one piece. Every per-piece resolution branch must be
 * suppressed for these — one almond is 1.2 g against a 28 g serving, one grape
 * 5 g — and resolution must fall through to serving-scale tiers.
 *
 * THIS PREDICATE LIVES HERE, NOT IN A BUILDER. It was defined inside
 * `map-ingredient-with-fallback.ts` and called from exactly one place, the OFF
 * cascade; `buildFatSecretResult` could not even import it without an import
 * cycle, so the FatSecret count branch had no bare-plural suppression at all
 * and billed bare `almonds` at 1.2 g (measured 2026-08-01 by the winner-gate,
 * 28 g `bare_plural_serving` → 1.2 g `fs_label_count`). That is the same defect
 * shape as the volume-density hand-copies: a rule maintained in one of N
 * cascades. This module already owns the bare-request eligibility predicates
 * and is imported by every builder — one owner, every caller.
 */
export function isBarePluralRequest(
    parsed: ParsedIngredient | null,
    rawLine: string,
    itemNameForCount: string
): boolean {
    if (!parsed || parsed.unit || parsed.qty !== 1) return false;
    if (/\d/.test(rawLine)) return false;
    const tokens = (parsed.name || '').trim().split(/\s+/).filter(t => t.length > 0);
    const lastFoodToken = tokens[tokens.length - 1] ?? '';
    return isMorphologicalPluralToken(lastFoodToken) || BARE_PLURAL_STYLE_NAMES.test(itemNameForCount);
}

/**
 * Bare-pair twin (C70 / S239, 2026-10-19). Diego's rule: a bare plural of a
 * countable prepared food bills 2 units ("pancakes" === "2 pancakes"). When
 * this predicate is true, hydrateAndSelectServing() serves the line as its
 * DIGIT TWIN (local parsed copy with qty 2, rawLine prefixed "2 ") and keeps
 * the twin's answer only when the twin billed PER PIECE (TWIN_TIER_ALLOW in
 * hydration-lane.ts).
 *
 * KNOWN COSTS: bare `eggs` stays ONE egg (the parser reads it as unit=egg, so
 * isBarePluralRequest is false); the wire quantity stays 1 with 2-piece grams
 * (route, not this file); waffles / sausage links / tortillas / hotcakes /
 * deviled eggs are OUT (their digit twins mis-bill today); a wrong-identity
 * winner gets 2x of its piece; a rejected twin costs a second builder run
 * (and any AI call the twin made is spent).
 */
const BARE_PAIR_BLOCKED_TOKENS = new Set([
    'and', '&', 'with', 'n', "'n'", 'plus', 'or', '+',
    'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'dozen',
]);

const PANCAKE_MODS = new Set([
    'buttermilk', 'blueberry', 'chocolate', 'chip', 'banana', 'strawberry', 'protein',
    'whole', 'wheat', 'gluten', 'free', 'gluten-free', 'homemade', 'plain', 'frozen',
    'fluffy', 'vegan', 'oatmeal', 'pumpkin',
]);

const EGG_PREP = new Set([
    'scrambled', 'fried', 'boiled', 'hard', 'soft', 'hard-boiled', 'soft-boiled',
    'hardboiled', 'softboiled', 'poached', 'over', 'easy', 'medium', 'sunny', 'side',
    'up', 'sunnyside',
]);

export function barePairTwin(parsed: ParsedIngredient | null, rawLine: string): boolean {
    if (!parsed) return false;
    if (!isBarePluralRequest(parsed, rawLine, parsed.name)) return false;
    if ((parsed.multiplier ?? 1) !== 1) return false;
    const tokens = (parsed.name || '').trim().toLowerCase().split(/\s+/).filter(t => t.length > 0);
    if (tokens.length === 0) return false;
    if (tokens.some(t => BARE_PAIR_BLOCKED_TOKENS.has(t))) return false;
    const last = tokens[tokens.length - 1];
    if (last === 'pancakes') {
        return tokens.slice(0, -1).every(t => PANCAKE_MODS.has(t));
    }
    if (tokens.length === 2 && tokens[0] === 'hot' && last === 'dogs') return true;
    if (last === 'eggs') {
        const earlier = tokens.slice(0, -1);
        return earlier.length >= 1 && earlier.every(t => EGG_PREP.has(t));
    }
    return false;
}

/**
 * The record's own label serving, when it is usable as THE answer to a bare
 * request: single-serving-scale (3–400g) and not a per-100g placeholder.
 *
 *   - EU per-100g panels are routinely registered as a "serving" ("100 g",
 *     "100.0g", "1 portion (100 g)") — exactly 100g with no household unit
 *     word is treated as a placeholder, NOT a label (snickers/mascarpone/
 *     gorgonzola class). A genuine "1 cup (100 g)" passes via its unit word.
 *   - Sub-3g servings with no unit word are garbage metadata ("1.0g" on a
 *     whole trout / hot pocket) — the band rejects them so the sibling
 *     median can answer instead.
 */
export function usableBareLabelServing(
    servingGrams: number | null | undefined,
    labelUnitWord: string | null,
): number | null {
    if (!servingGrams || servingGrams <= 0) return null;
    if (servingGrams < BARE_LABEL_MIN_GRAMS || servingGrams > BARE_LABEL_MAX_GRAMS) return null;
    if (servingGrams === 100 && (labelUnitWord == null || labelUnitWord === 'g' || labelUnitWord === 'portion')) {
        return null;
    }
    return servingGrams;
}

function queryTokens(queryName: string): string[] {
    return (queryName || '').toLowerCase().split(/[^a-z]+/).filter(t => t.length > 0);
}

/** Last alphabetic token of a query name ("pumpkin spice latte" → "latte"). */
function queryHeadToken(queryName: string): string {
    const toks = queryTokens(queryName);
    return toks[toks.length - 1] ?? '';
}

/**
 * How many words a query may have before its own matched record's DECLARED label
 * serving outranks a lexicon category default.
 *
 * A lexicon category describes a bare ingredient, and a bare ingredient is named
 * in one or two words: "salt", "black pepper", "olive oil", "brown sugar". Three
 * or more words means the user named a PRODUCT, and a product's manufacturer
 * serving beats a category guess about one token inside its name.
 *
 * Measured on the box 2026-07-27 — every one of these had real label data that
 * the CAP destroyed, because the cap threshold is `categoryDefault x 2` and for
 * the 2.5g spice category that is FIVE GRAMS, i.e. below every real packaged food:
 *
 *   mac and cheese              bare_label_serving   113.4g -> 28g   (cheese, 28g)
 *   rxbar chocolate sea salt    label_serving_default   52g -> 2.5g  (salt, 2.5g)
 *   quaker instant rolled oats apple cinnamon         43g -> 2.5g   (cinnamon)
 *   ryse loaded protein cinnamon                    34.2g -> 2.5g   (cinnamon)
 *   pumpkin spice granola       fs_default_serving      29g -> 2.5g  (spice)
 *   talenti sea salt caramel    fs_default_serving     128g -> 2.5g  (salt)
 *
 * In every case the lexicon token names the FLAVOUR, not the food. A 2x band on
 * a 2.5g anchor is not a band; it clamps everything.
 */
const CAP_MAX_QUERY_TOKENS = 2;

/**
 * Dose-anchored queries get one extra token ("ghost pre workout"), because the
 * dose default is the whole point for them and the phrase needs its final token
 * to trigger. Beyond that the same product logic applies: "rxbar chocolate sea
 * salt" is dose-anchored by the letter of `isDoseAnchoredBareQuery` — its head
 * token IS "salt" — and is obviously not a teaspoon of salt.
 */
const CAP_MAX_DOSE_ANCHORED_TOKENS = 3;

/**
 * Tiers whose grams are the manufacturer's DECLARED SERVING for this record.
 * Only these are protected by the query-token rule.
 *
 * The distinction is the whole point. A declared serving is data about one
 * serving; a PACKAGE-scale tier (package_count_*, package_quantity_*) is a count
 * of the whole container, and capping those is exactly what the guard is for. The
 * first draft of this fix protected every CAP tier by token count, and the
 * winner-gate caught the cost immediately: `orgain organic protein powder`
 * (4 tokens) went 35g -> 325.3g via package_count_sibling, billing 1,168 kcal for
 * one scoop of protein powder. The 35g cap there was correct and stays.
 */
const DECLARED_LABEL_TIERS = new Set([
    'label_serving_default',   // also the alias for fs_default_serving
    'bare_label_serving',
]);

/**
 * May a lexicon category default overwrite these grams?
 *
 * Governs the CAP paths only. The REPLACE paths are untouched: there the grams
 * are fabricated (a flat 100g placeholder or a count floor), so a category
 * default is strictly better and no label data is at risk.
 */
export function capMayOverrideLabelServing(queryName: string, servingTier?: string): boolean {
    // Package-scale grams are not a declared serving; cap them as before.
    if (servingTier !== undefined && !DECLARED_LABEL_TIERS.has(servingTier)) return true;
    const n = queryTokens(queryName).length;
    if (n <= CAP_MAX_QUERY_TOKENS) return true;
    return isDoseAnchoredBareQuery(queryName) && n <= CAP_MAX_DOSE_ANCHORED_TOKENS;
}

/**
 * Dose-measured lexicon categories: the bare-query default is a tsp/tbsp/scoop
 * DOSE, not a piece or package ("1 tsp" sugar/spices, "1 tbsp" condiments,
 * "2 tbsp" nut butters, "1 scoop" pre-workout / protein powders).
 */
const DOSE_MEASURE_RE = /\b(tsp|tbsp|scoop)\b/i;

/**
 * True when a bare query belongs to a scoop/spoon-dosed lexicon category AND
 * that category is anchored at the query's TAIL — i.e. the category noun IS
 * what the user asked for, not a contained modifier.
 *
 * For these foods the product's own label serving / sibling median is the
 * WRONG rank-1 answer to a bare request: a sugar record's 104g cup-measure
 * label or Ghost's 32.5g two-scoop sibling median must not outrank the
 * teaspoon/scoop dose default (eval regressions n-serv-37 / n-serv-43,
 * 2026-07-21). buildOffResult skips the own-label and sibling-median steps
 * when this holds, so resolution flows to the label/package tiers where the
 * category CAP restores the dose default — exactly the pre-Track-3 path.
 *
 * Anchoring (reuses getBareQueryDefault — no parallel lexicon):
 *   - the LAST token alone triggers the same category ("sugar", "oil",
 *     "ketchup", peanut BUTTER); or
 *   - the last TWO tokens trigger it while the second-to-last alone does NOT
 *     ("pre workout", "greens powder" — the phrase needs its final token).
 * Contained-token hijacks stay un-anchored: "pepper jack" (the spice match
 * survives without "jack"), "butter chicken", "pumpkin spice latte" — their
 * genuine label servings keep winning.
 */
export function isDoseAnchoredBareQuery(queryName: string): boolean {
    const full = getBareQueryDefault(queryName);
    if (!full || !DOSE_MEASURE_RE.test(full.description)) return false;
    const toks = (queryName || '').toLowerCase().split(/[^a-z]+/).filter(t => t.length > 0);
    if (toks.length === 0) return false;

    const last1 = getBareQueryDefault(toks[toks.length - 1]);
    if (last1 && last1.grams === full.grams) return true;

    if (toks.length >= 2) {
        const last2 = getBareQueryDefault(toks.slice(-2).join(' '));
        const penult = getBareQueryDefault(toks[toks.length - 2]);
        if (last2 && last2.grams === full.grams && !(penult && penult.grams === full.grams)) {
            return true;
        }
    }
    return false;
}

export interface BareQueryGuardInput {
    /** Grams billed by the tier cascade. */
    grams: number;
    /** Telemetry tier stamped by the cascade branch that billed the grams. */
    servingTier: string | undefined;
    parsed: ParsedIngredient | null;
    rawLine: string;
    /** Query-side name (parsed.name), used for both CAP and REPLACE lookups. */
    queryName: string;
    /** Matched product's name, used as a REPLACE-only lexicon fallback. */
    foodName: string;
    /**
     * The billed serving's own description ("1 tbsp", "1 medium", "1 cracker").
     * Read ONLY by the dose-count reconciliation below, which requires a
     * spoon/scoop word on both sides — so a caller that omits it loses that
     * rule and nothing else.
     */
    servingDescription?: string | null;
}

export interface BareQueryGuardOverride {
    grams: number;
    servingTier: string;
    servingDescription: string;
}

/**
 * Returns an override for a bare-query serving that the tier cascade resolved
 * to package-scale or fabricated grams, or null when the caller should keep
 * its original result. Kill-switch: OFF_BARE_SERVING_GUARD='0'.
 */
export function applyOffBareQueryGuard(input: BareQueryGuardInput): BareQueryGuardOverride | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;

    const { grams, servingTier, parsed, rawLine, queryName, foodName, servingDescription } = input;

    // Eligibility: bare unitless qty-1 request only. The digit gate keeps every
    // explicit count out ("15 pretzels" must retain its count_unresolved_floor
    // backstop, "3 almonds" its per-piece resolution).
    if (!isBareUnitlessQty1(parsed, rawLine)) return null;
    if (!servingTier) return null;
    // s485 BARE-COUNT-DOOR: a Spanish dish name the staple door rewrote (`una avena con leche` -> `cooked oatmeal`) keeps its
    // record's own serving: the lexicon would read a word inside the dish (dry oats, 1 oz of cheese). The set, the
    // measurements and why English lines are untouched: isDoorNameTheBareLexiconMisreads() in spanish-staple-names.ts.
    if (isDoorNameTheBareLexiconMisreads(queryName, rawLine)) return null;

    // PUNCH #115 — the category must not be read out of a claim that the ingredient is ABSENT.
    // THE MASK IS SCOPED TO THIS ONE LEXICON READ, and the scoping is a measured correction rather
    // than caution. An earlier revision of this fix shadowed `queryName` for the whole function, so
    // every consumer saw the masked string. That REGRESSED `sugar free bbq sauce`, 20 events:
    // `maskAdvertisedAbsence()` BLANKS rather than deletes, but `queryTokens()` splits on
    // /[^a-z]+/ and drops the blanks, so the token COUNT fell 4 -> 2 and flipped
    // `capMayOverrideLabelServing()` false -> true. That rule exists to say "three or more words
    // means the user named a PRODUCT, so the manufacturer's declared serving beats a category
    // guess about one token inside its name" — and the line's declared 30/36/39 g label serving was
    // capped to the 14 g condiment default, a 2.1x-2.8x under-bill, on a line whose CATEGORY the
    // mask did not even change. Blanking preserves token POSITIONS, not token COUNT.
    //
    // So: `capMayOverrideLabelServing()` keeps reading the RAW `queryName`; `queryHeadToken()`, `isDoseAnchoredBareQuery()` and
    // `discretePieceFloor()` read `categoryName` (the removal clause cut, never the mask). Only the lexicon lookup is
    // masked, which is the only place the misread can enter. `foodName` is likewise unmasked — the
    // REPLACE fallback reads the matched RECORD's name, and suppressing the match there is measured
    // to make `trident spearmint gum` worse (4 g, ~2 sticks, becomes the flat 100 g default).
    // maskAdvertisedAbsence()'s header owns the rest of the reasoning.
    const categoryName = categoryQueryName(queryName, rawLine);
    const queryDefault = getBareQueryDefault(maskAdvertisedAbsence(categoryName));

    // A multi-word PRODUCT query keeps its record's DECLARED label serving: the
    // manufacturer's number outranks a category guess made from one token inside
    // the product's name. Package-scale tiers are unaffected — capping those is
    // what the guard is for. The REPLACE path below is untouched entirely, since
    // there the grams are fabricated and nothing real is being overwritten.
    const capAllowed = capMayOverrideLabelServing(queryName, servingTier);

    // DOSE-COUNT RECONCILIATION — deliberately NOT a floor direction.
    //
    // A floor was the obvious answer to bare `peanut butter` billing 16g against
    // the lexicon's 32g, and it is wrong twice over. It does not even fire:
    // 16 is EXACTLY 32/2 and the condition would be `grams < queryDefault/2`.
    // And measured over 18,456 FatSecret default servings, the 660 rows below
    // half the category default are mostly records being RIGHT — a floor would
    // take `flour tortilla` 13g -> 120g (matching the lexicon on "flour"),
    // `water spinach` 30g -> 240g, `milk bread` 36g -> 240g, `lemonade powder`
    // 18g -> 355g. All are <=2-token names, so `capMayOverrideLabelServing()`
    // cannot block them: the cap's damage lives in long product queries, the
    // floor's in short generic ones, and the existing gate points the wrong way.
    // The guard being CAP-only is a correct asymmetry, not an oversight — a
    // declared serving is data and the lexicon is a guess, and downward that
    // guess is wrong more often than right.
    //
    // What is actually wrong for peanut butter is narrower. Both sides agree the
    // food is billed in tablespoons and that a tablespoon is ~16g; they disagree
    // only on HOW MANY a bare request means. That is a claim about user intent,
    // where the lexicon is the right authority and the record has no view.
    //
    // So this rule never reads the lexicon's GRAMS. It reads its COUNT and
    // multiplies the record's OWN per-unit grams. Worst case is an integer
    // multiple of a number the record itself published.
    //
    // The guard that makes the hijack class IMPOSSIBLE rather than unlikely is
    // the LEXICON-side parse, not the record-side one — measured, by mutating
    // each away in turn. Those four queries' bare defaults are "1 cup" (flour
    // tortilla, water spinach, milk bread) and "1 can" (lemonade); none is a
    // spoon/scoop dose, so the rule exits before the record is consulted, and
    // dropping the same-unit-word check leaves all four still blocked. Only the
    // nut-butter category pairs a spoon word with a count above 1, which is what
    // confines this rule to 9 of 18,456 records.
    //
    // Measured 2026-08-02: 9 of 18,456 records reach it, all peanut butter —
    // only the nut-butter category has a lexicon count > 1, which confines the
    // rule by construction.
    if (DECLARED_LABEL_TIERS.has(servingTier)
        && capAllowed
        && queryDefault
        && isDoseAnchoredBareQuery(categoryName)) {
        const lex = /^\s*(\d+)\s+(tsp|tbsp|scoop)s?\b/i.exec(queryDefault.description);
        const rec = /^\s*(\d+(?:\.\d+)?)\s*(tsp|tbsp|scoop)s?\b/i.exec(servingDescription ?? '');
        if (lex && rec && lex[2].toLowerCase() === rec[2].toLowerCase()) {
            const lexCount = Number(lex[1]);
            const recCount = Number(rec[1]);
            if (recCount > 0 && lexCount > recCount) {
                const scaled = grams * (lexCount / recCount);
                return {
                    grams: scaled,
                    servingTier: 'bare_dose_count_reconciled',
                    servingDescription: `${lexCount} ${rec[2].toLowerCase()} (~${scaled}g)`,
                };
            }
        }
    }

    if (CAP_TIERS.has(servingTier)) {
        // CAP consults ONLY the query-side lexicon. A foodName fallback here
        // would make any OFF name containing a lexicon token ("Chocolate Chip
        // …", "… Crisps") cap a genuine label serving the user never named.
        // s490 CARTON-CUP: a bare Spanish juice, milk or water the lexicon cannot read takes its English twin's cup.
        const capDefault = queryDefault ?? spanishCartonCupDefault(servingTier, categoryName, rawLine, foodName);
        if (capAllowed && capDefault && grams > capDefault.grams * 2) {
            return buildOverride(capDefault.grams);
        }
        return null;
    }

    if (HEAD_GATED_CAP_TIERS.has(servingTier)) {
        // Own-label / sibling-median grams are real single-serving-scale data.
        // The CAP may fire only when the lexicon category is anchored at the
        // query HEAD ("olive oil" → oil: a 250g whole-bottle "serving" still
        // caps to 14g). Contained-token hijacks (pepper jack, butter chicken)
        // keep the label.
        //
        // Head-anchoring alone is NOT sufficient, which is why the token rule is
        // and'ed in: "mac and cheese" has "cheese" as its literal head token, so
        // this branch capped a genuine 113.4g label serving to the 28g one-ounce
        // cheese default and billed 40 kcal for a ~400 kcal dish.
        if (capAllowed
            && queryDefault
            && getBareQueryDefault(queryHeadToken(categoryName)) != null
            && grams > queryDefault.grams * 2) {
            return buildOverride(queryDefault.grams);
        }
        return null;
    }

    if (REPLACE_TIERS.has(servingTier)) {
        // Fabricated grams: the foodName fallback is safe here (nothing real is
        // being overridden) and lets branded queries hit via the product name
        // ("doritos" → "… Tortilla Chips").
        const def = queryDefault ?? getBareQueryDefault(foodName);
        if (def) {
            return buildOverride(def.grams);
        }
        // Bounded discrete floor (Track 3, Jul 2026): a name that implies a
        // discrete piece must NEVER bill the flat 100g default — one sensible
        // piece is strictly closer ("kirkland protein bar …" → ~50g bar).
        const floor = discretePieceFloor(categoryName) ?? discretePieceFloor(foodName);
        if (floor) {
            return {
                grams: floor.grams,
                servingTier: 'bare_discrete_floor',
                servingDescription: `1 ${floor.unit} (~${floor.grams}g)`,
            };
        }
    }

    return null;
}

function buildOverride(grams: number): BareQueryGuardOverride {
    return {
        grams,
        servingTier: 'bare_category_default',
        servingDescription: `1 serving (~${grams}g)`,
    };
}

// Bare prepared drink = a CUP (S202, companion to PR 502).
// Mechanism: PR 502 resolves a bare `latte` to a drink panel, but that record's own
// serving is a sachet or the 100 g floor, so a cup of coffee bills as ~14 g.
// Placement: a SEPARATE function called by buildOffResult() AFTER rung (E), just
// before the nutrient factor. (E) has no upper bound, so only a rung after it is
// raise-only against every other rung (refute r1 F3). It is NOT in
// applyOffBareQueryGuard() because buildFatSecretResult() calls that, and this rule
// must be OFF-only by structure, not by an omitted field.
// Guards: the RECORD's own head must be a prepared-drink word, and yogurt / creamer /
// ice cream / gelato / frozen (NON_DRINK_WORDS) are rejected on either name, so
// `coffee creamer (mocha)`, `oat milk for latte` and `greek yogurt mocha` stay put
// (refute r1 F4). kcal must be in (0, PREPARED_DRINK_MAX_KCAL].
// 240 g: 1 cup, matching the liquids lexicon and FatSecret's own default; a tall is
// ~355 g, so 240 never over-bills a small.
// cortado / macchiato are excluded from the head set: small or ambiguous espresso drinks.
const BARE_DRINK_CUP_GRAMS = 240;
const BARE_DRINK_CUP_HEADS = new Set(['latte', 'cappuccino', 'mocha', 'frappe', 'frappuccino', 'flat white', 'london fog']);
const NON_DRINK_WORDS = /\b(yogh?urts?|creamers?|ice cream|gelato|frozen)\b/i;

// A NAMED CUP SIZE is that cup, not the bare 240 g (s459 LATTE). `small` / `medium` / `large`
// parse as a count unit and went to getOrCreateAmbiguousServing(), which estimates a large
// latte at 300 g and a medium at 240 g; `tall` / `grande` / `venti` are no unit at all, so a
// grande billed the bare 240 g cup. The table is the hot cup in fl oz at ~1 g/ml: small = tall
// = 12 oz, medium = grande = 16 oz, large = venti = 20 oz (Starbucks; Dunkin's
// and McCafe's medium/large hot cups are 14-16 / 20 oz). Same seat and guards as the bare cup:
// raise-only, OFF-only, prepared-drink head on both names, a drink panel. `short` (8 oz) is
// left out: it IS the bare 240 g cup, and a 236 g entry would lower the bare rule's answer.
// ICED lines are NOT sized: an iced cup's volume includes the ice (Starbucks' grande iced latte
// is 130 kcal against 190 hot), so an iced line keeps exactly what it billed before.
// A size also keeps today's bill (refute rf-latte) when the RECORD is iced / cold / frozen (a hot
// `a double shot latte` already resolves to "Double Shot Iced Latte", a sweetened RTD panel), when
// the panel is denser than any hot cafe drink (SIZED_CUP_MAX_KCAL: a venti white chocolate mocha
// with whip and whole milk is ~98 kcal/100 g, so a 145 kcal/100 g "Mocha" is a mix, and 591 g of it
// is ~860 kcal), and when the size word does not name the cup (`a small amount of latte`,
// `medium roast latte`, `small batch latte`): NOT_THE_CUP is read on the drink's clause.
const DRINK_CUP_SIZE_GRAMS: Record<string, number> = {
    small: 355, tall: 355, medium: 473, grande: 473, large: 591, venti: 591,
};
const DRINK_SIZE_UNITS = new Set(['small', 'medium', 'large']);
const ICED_DRINK = /\b(iced|ice|cold|frozen|blended)\b/i;
const SIZED_CUP_MAX_KCAL = 100;
const NOT_THE_CUP = /\b(of|roast|batch|blend)\b/;
// `N shot` names the espresso in ONE drink (#690: `2 shot latte` parses qty 1, the count kept in
// the name), so those digits are not a quantity; every other digit still refuses the cup.
const ESPRESSO_SHOT_COUNT = /\b\d+\s*-?\s*shot\b(?!\s+(?:of|de|glass(?:es)?)\b)/gi;
// The size word must sit in the drink's own clause, before with / and / plus / & / w/ / a comma.
const DRINK_CLAUSE_BREAK = /\s(?:with|and|plus|&|\+)\s|\sw\/|,/;

interface DrinkCup { grams: number; size: string | null }

/** The cup a qty-1 prepared-drink line asks for: a named size, else the bare 240 g; null when the line carries another amount. */
function drinkCupFor(parsed: ParsedIngredient | null, rawLine: string, foodName: string, kcal: number): DrinkCup | null {
    if (!parsed || parsed.qty !== 1 || parsed.multiplier !== 1) return null;
    const unit = parsed.unit ? parsed.unit.toLowerCase() : null;
    if (unit && !DRINK_SIZE_UNITS.has(unit)) return null;
    if (/\d/.test(rawLine.replace(ESPRESSO_SHOT_COUNT, ' '))) return null;
    const clause = rawLine.toLowerCase().split(DRINK_CLAUSE_BREAK)[0];
    const sizable = !ICED_DRINK.test(`${rawLine} ${foodName}`) && kcal <= SIZED_CUP_MAX_KCAL && !NOT_THE_CUP.test(clause);
    if (!sizable) return unit ? null : { grams: BARE_DRINK_CUP_GRAMS, size: null };
    if (unit) return { grams: DRINK_CUP_SIZE_GRAMS[unit], size: unit };
    const word = clause.split(/[^a-z]+/).find((w) => DRINK_CUP_SIZE_GRAMS[w] != null);
    return word ? { grams: DRINK_CUP_SIZE_GRAMS[word], size: word } : { grams: BARE_DRINK_CUP_GRAMS, size: null };
}

export interface BareDrinkCupInput {
    grams: number;
    parsed: ParsedIngredient | null;
    rawLine: string;
    queryName: string;
    foodName: string;
    kcalPer100g: number | null;
}

export function bareDrinkCupOverride(input: BareDrinkCupInput): BareQueryGuardOverride | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    const { grams, parsed, rawLine, queryName, foodName, kcalPer100g } = input;
    const kcal = kcalPer100g == null ? NaN : Number(kcalPer100g);
    const cup = drinkCupFor(parsed, rawLine, foodName, kcal);
    if (!cup || !(grams < cup.grams)) return null;
    if (!Number.isFinite(kcal) || kcal <= 0 || kcal > PREPARED_DRINK_MAX_KCAL) return null;
    const head = preparedDrinkHeadWord(queryName) ?? preparedDrinkHeadWord(rawLine);
    if (!head || !BARE_DRINK_CUP_HEADS.has(head)) return null;
    // The RECORD must be a drink too: its own head is a prepared-drink word (`Latte`, `Hot Macchiato …`), never `Coconut Milk` or a creamer.
    if (preparedDrinkHeadWord(foodName) == null) return null;
    if (NON_DRINK_WORDS.test(`${rawLine} ${foodName}`)) return null;
    return {
        grams: cup.grams,
        servingTier: 'bare_prepared_drink_cup',
        servingDescription: cup.size ? `1 ${cup.size} (~${cup.grams}g)` : `1 cup (~${cup.grams}g)`,
    };
}

// A CUP WORD PICKS A FATSECRET RECORD'S OWN SIZE ROW (s459 LATTE-b). FatSecret's generic drink
// records declare their own cups: a small, a medium and a large size row beside a cup default
// (ids only here: the repo keeps no FatSecret name, label or weight). The record that showed it:
// fs_10975795
// (`small` / `medium` / `large` parse as a unit and already reach those rows (fs_label_count);
// `tall` / `grande` / `venti` parse as no unit, so `a grande chai latte` billed the cup default.)
// This names the row the cup word asks for, in
// the DRINK_CUP_SIZE_GRAMS pairing (tall = small, grande = medium, venti = large); it never invents
// grams, so a FatSecret record keeps FatSecret's own cup weights. Same line guards as the OFF cup
// (drinkCupFor(): qty 1, no other amount, the size word in the drink's own clause, not iced on the
// line or the record, no `of|roast|batch|blend`, panel <= SIZED_CUP_MAX_KCAL); the query head is a
// BARE_DRINK_CUP_HEADS word that the record's own name also carries; NON_DRINK_WORDS on neither.
// The caller bills the row only when the record HAS it and it RAISES the cascade's grams.
const CUP_SIZE_ROW: Record<string, 'small' | 'medium' | 'large'> = {
    small: 'small', tall: 'small', medium: 'medium', grande: 'medium', large: 'large', venti: 'large',
};

export interface DrinkCupSizeRowInput {
    parsed: ParsedIngredient | null;
    rawLine: string;
    foodName: string;
    kcalPer100g: number | null;
}

/** The record serving row (`small` / `medium` / `large`) a unitless sized prepared-drink line names, else null. */
export function drinkCupSizeRow(input: DrinkCupSizeRowInput): 'small' | 'medium' | 'large' | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    const { parsed, rawLine, foodName } = input;
    if (!parsed || parsed.unit) return null;
    const kcal = input.kcalPer100g == null ? NaN : Number(input.kcalPer100g);
    if (!Number.isFinite(kcal) || kcal <= 0) return null;
    const cup = drinkCupFor(parsed, rawLine, foodName, kcal);
    const row = cup?.size ? CUP_SIZE_ROW[cup.size] : undefined;
    if (!row) return null;
    const head = preparedDrinkHeadWord(parsed.name || '') ?? preparedDrinkHeadWord(rawLine);
    if (!head || !BARE_DRINK_CUP_HEADS.has(head)) return null;
    if (!new RegExp(`\\b${head}`, 'i').test(foodName)) return null;
    if (NON_DRINK_WORDS.test(`${rawLine} ${foodName}`)) return null;
    return row;
}

// A DRINK ON THE FLOOR IS THAT MANY CUPS (s483 FLOOR-DRINK-CUP).
// `count_unresolved_floor` bills ONE flat 100 g whatever the count: the record has no label, no
// package, no piece seed, no sibling and no lexicon answer. For a drink the unit the words name is
// known: a cup, so `2% milk` bills 240 g and `two cafes de olla` 480 g instead of 100 g for both.
// Placement: buildOffResult() calls this AFTER rung (E) and bareDrinkCupOverride(), on the floor tier
// only, so it can displace nothing but the bare 100 g literal (raise-only for qty >= 1). OFF-only by
// structure, like the bare cup. Guards, each measured on the floor census:
// - the user's WORDS name a drink (FLOOR_DRINK_HEADS): the last word of the head clause (`mango lassi`,
//   `a mug of hot apple cider`), or the FIRST word of a Spanish head-first name (`jugo de mango`,
//   `agua de jamaica sin azucar`, `un cafe americano`); the record's name alone never qualifies;
// - the record is drink-dense, 0..PREPARED_DRINK_MAX_KCAL kcal/100 g: a powder or mix panel
//   (`masala chai` 375, `cafe con leche` 470, `champurrado` 278) keeps the floor;
// - no amount-of-a-cup word (`splash of 2% milk`, `un poquito de leche`) and no creamer / yogurt /
//   frozen / powder / mix / syrup name on the line or the record;
// - `energy` and `shot` are not heads: an energy SHOT is ~57 g and `5 hour energy` reads qty 5.
// r2 (refute-floor): the count is honoured only when it is a count. A digit before `%` / `percent`
// is a fat percentage the parser can read as qty (`2 % milk` qty 2, `100 % orange juice` qty 100 =
// 24 kg), and a count above FLOOR_DRINK_MAX_COUNT is more often a missed unit (`16 water`) than 16
// cups: both keep the floor. A drink named as an ADD-IN (`leche para el cafe`), a cooking or
// seasoning liquid (`vinagre de vino`, `cooking wine`, `jugo maggi`, `leche evaporada`, `agua de
// rosas`) or a squeezed citrus juice (`lime juice`, `jugo de limon`) is not a cup either. And the
// RECORD must name a drink as well, as bareDrinkCupOverride() requires: `un licuado de platano`
// resolved to a plantain-stick record (the census's one wrong-food mover) keeps the floor.
export const FLOOR_DRINK_CUP_GRAMS = 240;
const FLOOR_DRINK_MAX_COUNT = 4;
const FLOOR_PCT_DIGIT = /\d\s*(?:%|percent\b|pct\b|por\s*ciento\b)/;
const FLOOR_ADD_IN = /\b(?:for|para|in|into|en)\s+(?:(?:my|mi|el|la|the|a|su)\s+)?(?:coffee|cafe|tea|te|cereal|latte|oatmeal|avena|smoothie|licuado|recipe|receta)s?\b/;
const FLOOR_NOT_A_POUR = /\b(evaporated|evaporada|cooking|cocinar|vinegar|vinagre|maggi|sazonador|rose ?water|rosas|azahar|orange blossom|tea leaves|hojas de te|tres leches|pastel|pizza|rice wine|shaoxing|mirin)\b/;
const FLOOR_JUICE_HEADS = new Set(['juice', 'jugo', 'zumo']);
const FLOOR_SQUEEZED_FRUIT = /\b(lemons?|limes?|limon|lima)\b/;
const FLOOR_DRINK_HEADS = new Set([
    'milk', 'coffee', 'tea', 'latte', 'cappuccino', 'macchiato', 'americano', 'mocha', 'chai', 'matcha',
    'lassi', 'shake', 'smoothie', 'juice', 'lemonade', 'limeade', 'soda', 'cola', 'coke', 'ale', 'beer',
    'lager', 'cider', 'wine', 'margarita', 'mule', 'toddy', 'sangria', 'mimosa', 'kombucha', 'water',
    'punch', 'drink', 'cocktail', 'eggnog', 'cocoa', 'brew', 'frappe', 'fresca', 'frescas',
    'leche', 'cafe', 'te', 'jugo', 'zumo', 'agua', 'licuado', 'limonada', 'naranjada', 'refresco', 'cerveza',
    'vino', 'atole', 'champurrado', 'horchata', 'michelada', 'tepache', 'malteada',
]);
// Spanish heads read first (`batido` only here: as a last word it is `huevos batidos`, beaten eggs): `jugo de mango`. Only these may answer from the first word.
const FLOOR_DRINK_HEADS_FIRST = new Set([
    'leche', 'cafe', 'te', 'jugo', 'zumo', 'agua', 'licuado', 'limonada', 'naranjada', 'refresco', 'cerveza',
    'vino', 'atole', 'champurrado', 'horchata', 'michelada', 'tepache', 'malteada', 'batido',
]);
const FLOOR_DRINK_LEAD_WORDS = new Set(['a', 'an', 'the', 'one', 'two', 'three', 'un', 'una', 'uno', 'dos', 'tres',
    'big', 'tall', 'small', 'large', 'hot', 'iced', 'cold', 'glass', 'mug', 'cup', 'of', 'vaso', 'taza', 'de', 'my', 'mi']);
const FLOOR_NOT_A_CUP = /\b(splash|dash|drops?|drizzle|touch|bit|hint|sips?|swig|little|squeeze|taste|poco|poquito|poquitito|chorrito|gotas?|trago|gusto)\b/;
const FLOOR_NOT_A_DRINK = /\b(yogh?urts?|creamers?|ice cream|gelato|frozen|half and half|powders?|mix|concentrate|syrup|polvo|baking)\b/;

function floorFold(text: string): string {
    return (text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// A wine is poured by the glass: 5 fl oz (150 g), not a cup.
const FLOOR_WINE_GLASS_GRAMS = 150;
const FLOOR_WINE_HEADS = new Set(['wine', 'vino', 'sangria', 'mimosa']);

/** The drink head the words name (`milk`, `jugo`, `wine`), or null. */
function floorDrinkHead(text: string): string | null {
    const clause = floorFold(text).split(/\s(?:with|and|plus|&|\+|y|con|in|en|on|over)\s|\sw\/|,/)[0];
    const words = clause.split(/[^a-z]+/).filter(Boolean);
    while (words.length > 1 && TRAILING_SIZE_WORDS.has(words[words.length - 1])) words.pop();
    if (words.length === 0) return null;
    const last = words[words.length - 1];
    const lastOne = last.endsWith('s') && FLOOR_DRINK_HEADS.has(last.slice(0, -1)) ? last.slice(0, -1) : last;
    if (FLOOR_DRINK_HEADS.has(lastOne)) return lastOne;
    const first = words.find((w) => !FLOOR_DRINK_LEAD_WORDS.has(w));
    if (!first) return null;
    const firstOne = first.endsWith('s') && FLOOR_DRINK_HEADS_FIRST.has(first.slice(0, -1)) ? first.slice(0, -1) : first;
    return FLOOR_DRINK_HEADS_FIRST.has(firstOne) ? firstOne : null;
}
/** True when any word of the record's name is a drink head (`Jamaica Aguas Frescas`, `Iced Matcha Citrus`). */
function floorNamesADrink(name: string): boolean {
    return floorFold(name).split(/[^a-z]+/).some((w) => {
        const one = w.endsWith('s') ? w.slice(0, -1) : w;
        return FLOOR_DRINK_HEADS.has(w) || FLOOR_DRINK_HEADS_FIRST.has(w) || FLOOR_DRINK_HEADS.has(one) || FLOOR_DRINK_HEADS_FIRST.has(one);
    });
}
const TRAILING_SIZE_WORDS = new Set(['small', 'medium', 'large', 'tall', 'grande', 'venti', 'hot', 'iced', 'cold',
    'sin', 'azucar', 'light', 'diet', 'zero', 'natural', 'please']);

export interface FloorDrinkCupInput {
    servingTier: string | undefined;
    qty: number;
    rawLine: string;
    queryName: string;
    foodName: string;
    kcalPer100g: number | null;
}

/** qty x one 240 g cup (a 150 g glass for wine) for a drink the floor billed a flat 100 g, else null. */
export function floorDrinkCupGrams(input: FloorDrinkCupInput): number | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    const { servingTier, qty, rawLine, queryName, foodName } = input;
    if (servingTier !== 'count_unresolved_floor') return null;
    if (!Number.isFinite(qty) || qty < 1) return null;
    const kcal = input.kcalPer100g == null ? NaN : Number(input.kcalPer100g);
    if (!Number.isFinite(kcal) || kcal < 0 || kcal > PREPARED_DRINK_MAX_KCAL) return null;
    const line = floorFold(rawLine);
    if (FLOOR_NOT_A_CUP.test(line) || FLOOR_ADD_IN.test(line)) return null;
    if (qty > FLOOR_DRINK_MAX_COUNT) return null;
    if (qty !== 1 && FLOOR_PCT_DIGIT.test(line)) return null;
    if (FLOOR_NOT_A_DRINK.test(`${line} ${floorFold(foodName)}`)) return null;
    if (FLOOR_NOT_A_POUR.test(`${line} ${floorFold(foodName)}`)) return null;
    const head = floorDrinkHead(queryName) ?? floorDrinkHead(rawLine);
    if (head == null) return null;
    if (FLOOR_JUICE_HEADS.has(head) && FLOOR_SQUEEZED_FRUIT.test(line)) return null;
    if (!floorNamesADrink(foodName)) return null;
    return qty * (FLOOR_WINE_HEADS.has(head) ? FLOOR_WINE_GLASS_GRAMS : FLOOR_DRINK_CUP_GRAMS);
}

// A BARE SPANISH JUICE, MILK OR WATER ON A WHOLE PACKAGE IS ONE CUP (s490 CARTON-CUP).
// getBareQueryDefault() is an English lexicon: `apple juice` reads the liquids rule and the guard's CAP bills one
// 240 g cup, but `jugo de manzana` reads nothing, so rung (D) bills the record's whole 1,000 ml carton (deploy 83,
// off_3997312000286: `jugo de manzana` and `un jugo de manzana` 1,000 g package_count_own, `apple juice` 240 g
// bare_category_default). This names the English liquid word for the Spanish drink head and asks the SAME lexicon,
// so the answer is the English twin's, number and tier. CAP only, and only on the PACKAGE-scale tiers: a declared
// label serving and the fabricated floors keep what they bill today (the floor already has floorDrinkCupGrams()),
// and buildFatSecretResult() never passes a package tier, so a FatSecret record cannot reach it.
// Guards: the line must still be a bare qty-1 line (applyOffBareQueryGuard()'s own gate: no unit, no digit); the
// liquid is the FIRST word of the drink's clause after an article (`jugo de manzana`, `una lechita`, `agua de
// jamaica`), never a later word (`pan de leche`, `dulce de leche`, `gelatina de agua`, `tantita leche` keep their
// bill); a container, measure or cup word the parser leaves in the name (`litro de leche`, `una caja de jugo`,
// `un carton de leche`, `taza de leche`, `un vasito de agua`) keeps the package; and floorDrinkCupGrams()'s line and
// record guards hold (no amount-of-a-cup word, no add-in, no powder / concentrate / condensed / cooking liquid, no
// squeezed lime or lemon juice, and the RECORD's name is a drink).
const SPANISH_CARTON_LIQUIDS: Readonly<Record<string, string>> = {
    jugo: 'juice', jugos: 'juice', juguito: 'juice', zumo: 'juice',
    leche: 'milk', lechita: 'milk', agua: 'water', aguas: 'water', aguita: 'water',
};
const CARTON_CUP_TIERS = new Set(['package_count_own', 'package_count_sibling', 'package_quantity_own', 'package_quantity_sibling']);
const CARTON_LEAD_WORDS = new Set(['un', 'una', 'uno', 'mi', 'el', 'la', 'los', 'las']);
const CARTON_CONTAINER_WORDS = /\b(litros?|galon(?:es)?|cajas?|cajitas?|cartons?|cartones|botellas?|botellitas?|botes?|latas?|envases?|garrafas?|garraf(?:on|ones)|jarras?|jarritas?|paquetes?|bolsas?|pomos?|termos?|medio|cuartos?|mililitros?|onzas?|tazas?|tacitas?|vasos?|vasitos?|copas?)\b/;
const CARTON_NOT_A_POUR = /\b(condensada|condensed|concentrado|concentrada|en polvo)\b/;

/** The English twin's lexicon default for a bare Spanish juice / milk / water line on a package tier, else null. */
export function spanishCartonCupDefault(
    servingTier: string, categoryName: string, rawLine: string, foodName: string,
): { grams: number, description: string } | null {
    if (!CARTON_CUP_TIERS.has(servingTier)) return null;
    const line = floorFold(`${rawLine} ${categoryName}`);
    const clause = floorFold(rawLine).split(/\s(?:with|and|plus|y|con|in|en|on|over)\s|\sw\/|,/)[0];
    const first = clause.split(/[^a-z]+/).filter(Boolean).find((w) => !CARTON_LEAD_WORDS.has(w));
    const english = first ? SPANISH_CARTON_LIQUIDS[first] : undefined;
    if (!english) return null;
    const both = `${line} ${floorFold(foodName)}`;
    if (CARTON_CONTAINER_WORDS.test(line) || FLOOR_NOT_A_CUP.test(line) || FLOOR_ADD_IN.test(line)) return null;
    if (FLOOR_NOT_A_DRINK.test(both) || FLOOR_NOT_A_POUR.test(both) || CARTON_NOT_A_POUR.test(both)) return null;
    if (english === 'juice' && FLOOR_SQUEEZED_FRUIT.test(line)) return null;
    return floorNamesADrink(foodName) ? getBareQueryDefault(english) : null;
}
