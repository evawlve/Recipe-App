/**
 * FatSecret result builder (fatsecret retrieval lane, Phase 1 — Jul 2026).
 *
 * Hydrates a `fs_<food_id>` candidate from the local FatSecretFood /
 * FatSecretServing store (persisted at retrieval time by the lane in
 * gather-candidates) and resolves grams + macros for the parsed request.
 * Same signature/return contract as buildOffResult / buildFdcResult in
 * map-ingredient-with-fallback.ts, but deliberately FOCUSED: fs servings are
 * clean household measures ("1 bar", "1 cup") with per-serving macros, so
 * none of the OFF label-placeholder / sibling-median / package-quantity
 * machinery is needed here.
 *
 * Gram-resolution priority:
 *   (a) explicit weight unit  → direct conversion       ('fs_weight_direct')
 *   (b) volume unit           → serving volumeMl match  ('fs_label_volume'),
 *       else the record's own serving whose description
 *       names the unit, default or not       ('fs_label_volume_declared'),
 *       else category-density fallback                  ('fs_volume_density')
 *   (c) count/serving request → noun-matched serving    ('fs_label_count'),
 *       else default serving                            ('fs_default_serving')
 *   (d) nothing usable        → per-100g × qty          ('fs_per100g_fallback')
 * Bare unitless qty-1 requests get the same bare-query-guard CAP/REPLACE
 * parity as buildOffResult (see the guard wire-in below), and the same
 * per-piece suppression: a bare PLURAL ("almonds") never resolves to one
 * piece, and a bare SINGULAR never bills a sub-20g piece. Both rules come from
 * `src/lib/servings/bare-query-guard.ts` — the ONE owner — because the two
 * previous copies of this cascade's rules diverged silently.
 */

import { prisma } from '../db';
import { logger } from '../logger';
import { FATSECRET_REFRESH_DAYS } from './config';
import {
    singularizeUnit, inferDiscreteUnit, extractLabelServingUnit,
    servingLabelCountsPiece, labelLeadingCount, labelPieceMatchesItem, labelFractionQuantity,
    labelLeadingQuantity,
} from './count-label';
import {
    num,
    servingMacros,
    estimateServingGrams,
    type Macros,
} from './fs-serving-macros';
import { FS_SERVING_MACROS_ONLY_EST_TIER } from './serving-ai-tiers';
import {
    applyOffBareQueryGuard, isBarePluralRequest, isBareUnitlessQty1,
    usableBareLabelServing, BARE_MIN_PIECE_SERVING_GRAMS, BARE_LABEL_MIN_GRAMS,
    drinkCupSizeRow,
} from '../servings/bare-query-guard';
import { recordVolumeToGrams, VOLUME_UNIT_ML } from '../units/volume-density';
// Ambiguous/count-unit resolution, shared with the OFF and FDC cascades. Safe
// to import here: `ambiguous-unit-backfill` pulls only `db` and `logger`, so
// there is no cycle back through map-ingredient-with-fallback.
import { isAmbiguousUnit, getOrCreateAmbiguousServing } from './ambiguous-unit-backfill';
import { classifyUnit } from './unit-type';
import { isPreparedDrinkLine, recordCupSizeClass } from './drink-cup-size';
import {
    fractionSizeUnit, fractionWholeDecline, fractionWholeFsEnabled, fsFractionCutUnit, fsFractionOneIsPortion, fsFractionWholeDecline,
    isFractionOfAnItem, recordIsTheItem, wholeAccepted,
} from './serving/fraction-whole-item';
// Leading-quantity parsing for serving labels ("1/2 cup" -> 0.5, "1 1/4 cups"
// -> 1.25). The ONE owner of that grammar; it has no imports of its own, so
// there is no cycle risk here. Deliberately NOT a local copy: 40.1% of the
// labels this module now reads lead with a fraction (measured below), and a
// second parser is exactly how this cascade's rules diverged before.
import { parseQuantityTokens } from '../parse/quantity';
import type { ParsedIngredient } from '../parse/ingredient-line';
import type { UnifiedCandidate } from './gather-candidates';
import type { FatsecretMappedIngredient } from './map-ingredient-with-fallback';
import { SPIRIT_WORD_RE } from './filter-candidates';

// ============================================================
// Local copies of unexported map-ingredient-with-fallback helpers.
// map-ingredient-with-fallback imports THIS module (hydrateAndSelectServing
// branch), so a value import back into it would create an import cycle —
// requestBillsByServing / EXPLICIT_MEASURE_UNIT_RE are unexported there
// anyway. Keep the regex byte-identical to the mapper's copy.
// ============================================================
const EXPLICIT_MEASURE_UNIT_RE = /^(g|gram|grams|oz|ounce|ounces|lb|lbs|pound|pounds|kg|kilogram|kilograms|cup|cups|tbsp|tablespoon|tablespoons|tsp|teaspoon|teaspoons|ml|milliliter|milliliters|l|liter|liters|floz|fl\s*oz|fluid\s*ounces?|pint|pints|quart|quarts|gallon|gallons)$/i;
function requestBillsByServing(parsed: ParsedIngredient | null): boolean {
    return !(parsed?.unit && EXPLICIT_MEASURE_UNIT_RE.test(parsed.unit.trim()));
}

/**
 * A serving row that literally calls itself one serving ("1 serving (85 g)",
 * "1 serving, cooked"). Deliberately anchored and count-1: "2 servings" is a
 * multiple and "1 serving size" style prose is not what FatSecret emits. 3,565
 * such rows exist on the box, 3,422 of them inside the 3-400g bare band
 * (measured 2026-08-02). Read by the default-serving fallback below, where it
 * replaces a positional pick — see the reasoning there.
 */
const EXPLICIT_ONE_SERVING_RE = /^\s*1\s+serving\b/i;

/**
 * A SPIRIT IS ONE POUR, NOT ONE FLUID OUNCE (s461 BARE-SPIRIT-POUR). FatSecret's generic Rum fs_7582, Vodka
 * fs_7731, Tequila fs_305929, Whiskey fs_7693, Bourbon fs_307205 and Gin (90 Proof) fs_37734 declare
 * "1 fl oz (no ice)" / "1 fl oz" (28 g) as their default serving, and each carries its own drink beside it:
 * "1 jigger" / "1 jigger 1.5 fl oz", 42 g (box, read-only, 2026-11-16). A unitless request for a spirit
 * (`tequila`, `a whiskey`, `1 rum`, `2 tequilas`) counts drinks, so each drink is the record's own pour row.
 * Generic Gin fs_7581 already declares "1 jigger" and is unchanged.
 *
 * All four conditions are properties of the RECORD, never a list of lines:
 *  - the declared default is a `1 fl oz` row (a brand record declaring "1 serving" / "1 shot" is left alone);
 *  - the panel is ethanol only: > 150 kcal/100 g, protein 0, fat 0, carbs < 1 g (whiskey carries 0.1), so a
 *    cocktail, a liqueur or a seltzer never qualifies;
 *  - the name is a spirit (SPIRIT_WORD_RE, owned by filter-candidates.ts);
 *  - the record has a `1 jigger` / `1 shot` row (the caller passes `usableServings`, which all carry grams).
 *    No row, no change: no 42 g is synthesised and a "1 serving" row is not read as a pour.
 * The caller adds the fifth, about the REQUEST: no unit at all, so `a whiskey` = `1 whiskey` and `2 tequilas` is
 * two pours. A line with a unit keeps its own path: `a shot of` (#688 made `shot` a count unit, estimated per
 * drink), `1.5 oz`, `a dash of`, `a bottle of`.
 */
const FL_OZ_DEFAULT_RE = /^\s*1\s+fl\.?\s*oz\b/i;
const SPIRIT_POUR_ROW_RE = /^\s*1\s+(?:jigger|shot)\b/i;
function spiritPourRow(
    servings: FsServingView[], declaredDefault: FsServingView | undefined, foodName: string, per100: Macros | null,
): FsServingView | undefined {
    if (!declaredDefault || !FL_OZ_DEFAULT_RE.test(declaredDefault.description)) return undefined;
    if (!per100 || per100.kcal <= 150 || per100.protein !== 0 || per100.fat !== 0 || per100.carbs >= 1) return undefined;
    if (!SPIRIT_WORD_RE.test(foodName)) return undefined;
    return servings.find(s => SPIRIT_POUR_ROW_RE.test(s.description));
}

const WEIGHT_TO_GRAMS: Record<string, number> = {
    'g': 1, 'gram': 1, 'grams': 1,
    'oz': 28.35, 'ounce': 28.35, 'ounces': 28.35,
    'lb': 453.6, 'lbs': 453.6, 'pound': 453.6, 'pounds': 453.6,
    'kg': 1000, 'kilogram': 1000,
};
Object.setPrototypeOf(WEIGHT_TO_GRAMS, null); // s483 PROTO-KEY: a user word never reads an inherited key

// The volume-unit table this builder gates its volume branch on is the OWNER's
// `VOLUME_UNIT_ML` (imported above). Until 2026-08-17 (lane B1b) this module
// carried a private copy that was key-for-key and value-for-value identical to
// the owner's export — pinned as such in
// `__tests__/volume-unit-spellings.test.ts` — so converging it changed nothing
// for the thirteen spellings it had, and admitted the large units (`l`, `pint`,
// `quart`, `gallon` and their long forms) that the owner grew in the same lane.

/** Serving-description stems for matching a requested volume unit ("1 cup" for "cup"). */
const VOLUME_UNIT_STEMS: Record<string, string[]> = {
    'cup': ['cup'], 'cups': ['cup'],
    'tbsp': ['tbsp', 'tablespoon'], 'tablespoon': ['tbsp', 'tablespoon'], 'tablespoons': ['tbsp', 'tablespoon'],
    'tsp': ['tsp', 'teaspoon'], 'teaspoon': ['tsp', 'teaspoon'], 'teaspoons': ['tsp', 'teaspoon'],
    'floz': ['fl oz', 'fluid ounce'], 'fl oz': ['fl oz', 'fluid ounce'],
    'ml': ['ml', 'milliliter'], 'milliliter': ['ml', 'milliliter'], 'milliliters': ['ml', 'milliliter'],
    // Lane B1b: the large units, so a FatSecret "1 pint" / "1 quart" row can
    // anchor the request the way a "1 cup" row does.
    'l': ['liter', 'litre'], 'liter': ['liter', 'litre'], 'liters': ['liter', 'litre'],
    'litre': ['liter', 'litre'], 'litres': ['liter', 'litre'],
    'pint': ['pint'], 'pints': ['pint'],
    'quart': ['quart'], 'quarts': ['quart'],
    'gallon': ['gallon'], 'gallons': ['gallon'],
};
Object.setPrototypeOf(VOLUME_UNIT_STEMS, null); // s483 PROTO-KEY: a user word never reads an inherited key

// ============================================================
// Normalized serving view (DB row or candidate fallback)
// ============================================================

interface FsServingView {
    /** FatSecret serving_id when hydrated from DB; null on the candidate fallback. */
    servingId: string | null;
    description: string;
    measurementDescription: string | null;
    grams: number | null;
    volumeMl: number | null;
    numberOfUnits: number | null;
    /** Per-serving macros Json when hydrated from DB. */
    nutrients: Record<string, unknown> | null;
}

// `Macros`, `num` and `servingMacros` moved VERBATIM to ./fs-serving-macros.ts
// (2026-07-27) so the correctness screen reads serving-level nutrition through
// the exact function this lane bills from, instead of re-implementing it.
//
// `PREPARED_FOOD_KCAL_PER_GRAM` and `estimateServingGrams` moved there too
// (2026-08-14), verbatim and for the identical reason: `/api/foods/search`'s
// local lane now recovers the same macro-only servings this branch bills, and a
// second copy of the estimator would let the two lanes report different weights
// for the same record. Imported at the top of this file.

/**
 * Recover a serving's TRUE gram weight by inverting the record's own per-100g
 * panel — preferred over the energy-density estimate above whenever a panel
 * exists.
 *
 * FatSecret derives that panel FROM the serving (`serving / grams x 100`), so
 * the division is reversible: `100 x serving_nutrient / panel_nutrient` returns
 * the very grams that produced it. This is arithmetic, not estimation.
 * Validated on the box against the 24,579 servings whose true weight IS
 * recorded — median ratio 1.000 (p10 0.995 / p90 1.005), 98.1% within 5%.
 *
 * Why the MEDIAN across nutrients rather than calories alone: the panel is
 * rounded, and relative quantization error grows as the value shrinks, so a
 * brewed coffee's `1 kcal/100g` panel is already +-50% before anything else
 * goes wrong. Share landing within 10% of the true weight, by panel density:
 *
 *   panel kcal/100g    calories only    median-of-nutrients
 *   <=5  (drinks)          68.8%              91.1%
 *   6-20                   92.9%              99.0%
 *   >20  (solids)          99.7%              99.9%
 *
 * Only nutrients positive on BOTH sides vote. A serving fat rounded down to 0
 * against a positive panel fat would otherwise contribute a 0g estimate and
 * drag the median toward zero — the same rounding that motivates the median.
 */
function gramsFromPer100gPanel(serving: Macros, per100: Macros): number | null {
    const votes: number[] = [];
    for (const [sv, p100] of [
        [serving.kcal, per100.kcal],
        [serving.protein, per100.protein],
        [serving.carbs, per100.carbs],
        [serving.fat, per100.fat],
    ] as const) {
        if (sv > 0 && p100 > 0) votes.push((100 * sv) / p100);
    }
    if (votes.length === 0) return null;
    votes.sort((a, b) => a - b);
    const mid = votes.length >> 1;
    const median = votes.length % 2 === 1
        ? votes[mid]
        : (votes[mid - 1] + votes[mid]) / 2;
    return Number.isFinite(median) && median > 0 ? median : null;
}

/** True when a per-100g panel carries any nutrient the weight can be recovered from. */
function per100gCarriesWeightSignal(per100: Macros | null): boolean {
    return per100 != null
        && (per100.kcal > 0 || per100.protein > 0 || per100.carbs > 0 || per100.fat > 0);
}

/** Per-100g macros from FatSecretFood.nutrientsPer100g (or candidate.nutrition). */
function per100gMacros(source: Record<string, unknown> | null | undefined): Macros | null {
    if (!source) return null;
    const kcal = num(source['kcal'] ?? source['calories']);
    if (kcal == null) return null;
    return {
        kcal,
        protein: num(source['protein']) ?? 0,
        carbs: num(source['carbs'] ?? source['carbohydrate']) ?? 0,
        fat: num(source['fat']) ?? 0,
    };
}

/** True when any token of the serving's description(s) singularizes to the noun. */
function servingMatchesNoun(s: FsServingView, noun: string): boolean {
    const text = `${s.description ?? ''} ${s.measurementDescription ?? ''}`.toLowerCase();
    return text.split(/[^a-z]+/).some(tok => tok !== '' && singularizeUnit(tok) === noun);
}

/** True when the serving's description names the requested volume unit. */
function textMatchesVolumeUnit(text: string, unit: string): boolean {
    const stems = VOLUME_UNIT_STEMS[unit];
    if (!stems) return false;
    return stems.some(stem => new RegExp(`\\b${stem.replace(' ', '\\s+')}s?\\b`, 'i').test(text));
}

function servingMatchesVolumeUnit(s: FsServingView, unit: string): boolean {
    return textMatchesVolumeUnit(`${s.description ?? ''} ${s.measurementDescription ?? ''}`, unit);
}

/**
 * Grams for ONE of the requested volume unit, read off a serving that NAMES
 * that unit in its own description but carries no `volumeMl`.
 *
 * Why this exists: the density path above filters on `volumeMl != null` BEFORE
 * any description is consulted, so a label that states the answer outright is
 * structurally unreachable. That is not a rare shape — 7,768 FatSecretServing
 * rows carry grams and a volume-named description with NULL volumeMl, against
 * 2,478 rows the density path can see at all (measured 2026-08-03, box; see the
 * call site for the re-derive). `fs_4501` "White Rice" is the worked example:
 * its servings are `1 cup cooked` = 158 g and `1 cup, dry, yields` = 570 g, both
 * volumeMl NULL, so `1 cup white rice` fell to the category density fallback and
 * billed 240 ml x 0.5 = 120 g.
 *
 * Three things this rule is careful about. The rates in 1 and 2 were measured
 * over the 3,677 cup-named DEFAULT servings on the box (2026-08-03), because
 * the default was the only serving the caller could hand this function at the
 * time. Since 2026-08-18 the caller runs it over EVERY serving in
 * `usableServings`, default or not, so the numbers below describe one slice of
 * its input, not all of it. The other slice is dirtier on exactly the axis rule
 * 2 guards and cleaner on rule 1's, measured the same way on the box
 * 2026-08-18 over the 1,153 non-default cup-named rows:
 *
 *   yield rows                   51 (4.42%)  vs 5 of 4,015 defaults (0.12%)
 *   non-unit leading quantity    21 (1.9%)   vs 40.1% of defaults
 *   no parseable leading quantity 0 (0%)     vs 4 of 3,677 defaults
 *
 * Every rule below therefore does MORE work than it was written to do, not
 * less, and none of them was relaxed when the caller widened. Re-derive either
 * slice from the SELECT at the call site.
 *
 *  1. THE LEADING QUANTITY IS USUALLY NOT 1. 1,474 of them (40.1%) lead with a
 *     fraction ("1/2 cup" x519, "1/4 cup" x382, "2/3 cup" x239) and 91 more are
 *     mixed numbers ("1 1/4 cups"). Reading those as one unit would under-bill a
 *     full cup by 2-4x, so the label's own quantity is divided out. Note that
 *     `labelLeadingCount()` in count-label.ts CANNOT be reused for this: it is
 *     integer-only and returns null below 2, i.e. null for every shape above.
 *  2. A YIELD IS NOT A PORTION. "1 cup, dry, yields" states what a cup of the
 *     dry product becomes after cooking (570 g for rice), not what a cup weighs
 *     — billing it would be ~3x wrong. Only 5 of the 3,677 defaults say "yield"
 *     but 51 of the 1,153 non-default cup rows do, and they are the worst-wrong
 *     rows in either slice, so they are refused. Plain "dry" is NOT refused:
 *     those 77 default rows (and 2 non-default) are ordinary fractional portions
 *     ("1/4 cup dry" = 43 g) and are a correct answer to a volume request.
 *  3. IT READS THE DESCRIPTION ONLY, not `measurementDescription`. The
 *     population above was measured on `description`, and the quantity is parsed
 *     from that same string — gating on a field the measurement never covered
 *     would be a claim about rows nobody counted.
 */
function declaredVolumeUnitGrams(s: FsServingView, unit: string): number | null {
    if (s.grams == null || s.grams <= 0) return null;
    const description = s.description ?? '';
    if (!textMatchesVolumeUnit(description, unit)) return null;
    if (/yield/i.test(description)) return null;
    const parsedQty = parseQuantityTokens(description.trim().split(/\s+/));
    // No leading quantity means the label is not self-describing ("cup, chopped"
    // with no count); 4 of the 3,677 defaults are that shape, and none of the
    // 1,153 non-default cup rows. Refuse rather than assume 1.
    if (!parsedQty || !(parsedQty.qty > 0)) return null;
    return s.grams / parsedQty.qty;
}

// ============================================================
// Panel-less records under a count unit (s459 AL-b0)
// ============================================================

/** `piece` and `pc` count the same thing; every other noun matches only itself. */
const PIECE_WORDS = new Set(['piece', 'pc']);
function sameCountNoun(token: string, noun: string): boolean {
    const t = singularizeUnit(token);
    return t === noun || (PIECE_WORDS.has(noun) && PIECE_WORDS.has(t));
}

/**
 * How many of the requested unit `noun` a PANEL-LESS record's macro serving
 * holds, as the record ITSELF states it — or null when it does not say. Two
 * statements count, and nothing else:
 *
 *  1. THE SERVING LABEL NAMES THE NOUN: "1 quesadilla", "2 cookies",
 *     "1 serving" for `serving`. Its leading quantity is the answer.
 *  2. THE LABEL IS THE GENERIC "1 serving" AND THE RECORD NAME NAMES THE NOUN:
 *     "Pepperoni - Personal Pan Pizza Slice" for `slice`, "Chili Small" for
 *     `small`, "Chicken Nuggets - 4 Pieces" for `piece` (4). The answer is the
 *     integer directly before the noun, else 1. REFUSED when the name carries
 *     any number that does not directly precede the noun — in "Classic Bone-in
 *     Wings - 6 Pieces" (650 kcal) or "30 Count Boneless Wings" (1,820 kcal)
 *     the count is of something else, and reading `wing` as 1 per serving
 *     would bill `6 wings` at 6 x 650. (Names sampled 2026-11-15, box: chain
 *     records enumerate the whole serving, "Chicken Nuggets - 6 Pieces" 260.)
 *
 * No lexicon and no size table: `small fries` on "World Famous Fries - Kids"
 * says nothing about `small`, so it stays unresolved.
 */
function panellessUnitsPerServing(s: FsServingView, foodName: string, noun: string): number | null {
    if (!noun) return null;
    const labelWord = extractLabelServingUnit(s.description);
    if (labelWord && sameCountNoun(labelWord, noun)) {
        const q = labelLeadingQuantity(s.description);
        return q != null && q > 0 ? q : 1;
    }
    if (!EXPLICIT_ONE_SERVING_RE.test(s.description)) return null;
    const tokens = (foodName || '').toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g) ?? [];
    let named = false;
    let count: number | null = null;
    for (let i = 0; i < tokens.length; i++) {
        if (/^\d/.test(tokens[i])) {
            const n = Number(tokens[i]);
            const next = tokens[i + 1];
            if (!next || !sameCountNoun(next, noun) || !Number.isInteger(n) || n < 1) return null;
            if (count != null && count !== n) return null;
            count = n;
        } else if (sameCountNoun(tokens[i], noun)) {
            named = true;
        }
    }
    return named ? (count ?? 1) : null;
}

/** A serving label that states a MASS, or a fluid volume: "1 1/2 oz", "28 g", "12 fl oz". */
const LABEL_MEASURE_RE = /^\s*(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*(fl\.?\s*oz|fluid\s+ounces?|oz|ounces?|grams?|g)(?![a-z])/i;

/**
 * Grams of a serving whose LABEL states its mass (or a fluid volume), or null.
 * Used only for panel-less records, whose servings carry no grams: "1 1/2 oz" on
 * Fireball (fs_4709204) is 42.5 g, and a `shot` estimate is then billed against
 * it instead of dropping the record.
 *
 * MASS AND FLUID OUNCES ONLY. A `cup`/`tbsp`/`tsp`/`ml` label needs a density
 * to meet a gram estimate, and the category density misreads the foods these
 * records are: `a bowl of kimchi jjigae` on "Kimchi Jjigae" (`1 cup` 295 kcal)
 * read the stew as a 0.5 g/ml solid, 120 g a cup, and billed a 300 g bowl at
 * 737 kcal against today's 387 (replay, 2026-11-15). A fluid-ounce label is a
 * pourable by construction, so it takes the owner's flat pourable figure
 * (`VOLUME_UNIT_ML['fl oz']`, 1 g/ml) and no classifier.
 */
function measureLabelGrams(s: FsServingView): number | null {
    const m = (s.description ?? '').match(LABEL_MEASURE_RE);
    if (!m) return null;
    const q = labelLeadingQuantity(s.description);
    if (q == null || !(q > 0)) return null;
    const u = m[1].toLowerCase();
    const g = /^(fl|fluid)/.test(u) ? q * VOLUME_UNIT_ML['fl oz']
        : /^(oz|ounce)/.test(u) ? q * WEIGHT_TO_GRAMS['oz']
            : q;
    return Number.isFinite(g) && g > 0 ? g : null;
}

// ============================================================
// Builder
// ============================================================

export async function buildFatSecretResult(
    candidate: UnifiedCandidate,
    parsed: ParsedIngredient | null,
    confidence: number,
    rawLine: string
): Promise<FatsecretMappedIngredient | null> {
    const fsId = candidate.id.replace(/^fs_/, '');

    // 1. Hydrate from the local store (persisted at retrieval time by the lane).
    const row = await prisma.fatSecretFood.findUnique({
        where: { fsId },
        // ORDER IS LOAD-BEARING and was unspecified. The default-serving branch
        // falls back to `usableServings[0]` — a POSITIONAL pick — whenever
        // `defaultServingId` does not resolve, and it very often does not:
        // 598 FatSecretFood rows declare a flat-100g panel row as their default
        // (measured 2026-08-02, box), and `isPer100gPanelServing()` demotes
        // exactly that row out of `usableServings`. For all 598 the billed grams
        // were therefore decided by Postgres row order, which no query pins.
        //
        // `servingId` is the stable natural key. This asserts reproducibility
        // only — it makes no claim that the first serving is the RIGHT one.
        // Re-derive the population:
        //   SELECT count(*) FROM "FatSecretFood" f
        //   JOIN "FatSecretServing" s ON s."fsId"=f."fsId"
        //    AND s."servingId"=f."defaultServingId"
        //   WHERE s.description ~* '^\s*100\s*g';
        include: { servings: { orderBy: { servingId: 'asc' } } },
    }).catch((err: Error) => {
        logger.warn('fs.build_result.hydrate_failed', {
            foodId: candidate.id,
            error: err.message,
        });
        return null;
    });

    // TODO(fs-refresh): when row.fetchedAt is older than FATSECRET_REFRESH_DAYS,
    // a background fail-open refresh from foods.get should re-persist the row
    // (spec §4). Deliberately NOT implemented in this PR — we only log, and the
    // stale row still serves (local data beats an extra external call).
    if (row && Date.now() - row.fetchedAt.getTime() > FATSECRET_REFRESH_DAYS * 86_400_000) {
        logger.debug('fs.build_result.stale_row', {
            foodId: candidate.id,
            fetchedAt: row.fetchedAt.toISOString(),
            refreshDays: FATSECRET_REFRESH_DAYS,
        });
    }

    // 2. Normalize servings: DB rows preferred; else candidate rawData/servings
    // (the lane's inline search payload) so a not-yet-persisted hit still bills.
    let servings: FsServingView[];
    if (row?.servings?.length) {
        servings = row.servings.map(s => ({
            servingId: s.servingId,
            description: s.description,
            measurementDescription: s.measurementDescription,
            grams: num(s.grams),
            volumeMl: num(s.volumeMl),
            numberOfUnits: num(s.numberOfUnits),
            nutrients: (s.nutrients && typeof s.nutrients === 'object')
                ? s.nutrients as Record<string, unknown> : null,
        }));
    } else {
        // Prefer candidate.servings: the lane normalizes those to
        // {description, grams}. rawData.servings are the RAW API servings
        // (metricServingAmount, no grams field) — last-resort only.
        const rawServings = (candidate.rawData as { servings?: unknown } | undefined)?.servings;
        const fallback = candidate.servings?.length
            ? candidate.servings
            : Array.isArray(rawServings) ? rawServings : [];
        servings = (fallback as unknown as Array<Record<string, unknown>>)
            .filter(s => s && typeof s['description'] === 'string')
            .map(s => ({
                servingId: typeof s['servingId'] === 'string' ? s['servingId'] as string : null,
                description: s['description'] as string,
                measurementDescription: typeof s['measurementDescription'] === 'string'
                    ? s['measurementDescription'] as string : null,
                grams: num(s['grams']),
                volumeMl: num(s['volumeMl']),
                numberOfUnits: num(s['numberOfUnits']),
                nutrients: (s['nutrients'] && typeof s['nutrients'] === 'object')
                    ? s['nutrients'] as Record<string, unknown> : null,
            }));
    }

    const per100 = per100gMacros(
        (row?.nutrientsPer100g && typeof row.nutrientsPer100g === 'object'
            ? row.nutrientsPer100g as Record<string, unknown> : null)
        ?? (candidate.nutrition?.per100g
            ? candidate.nutrition as unknown as Record<string, unknown> : null)
    );

    // A literal "100 g" serving is a PER-100G PANEL, not a portion anyone eats
    // (funnel fix 5). FatSecret ships many chain-restaurant records with exactly
    // two servings: a synthetic `100 g` row and the real `1 serving` row that
    // carries the item's macros but no gram weight. Because only the former has
    // grams, it was the only "usable" one — so `grams` was never null, the
    // macro-only branch below never ran, and every such item billed 100g
    // regardless of what it was. That is the flat-100g class the first funnel
    // read found: `starbucks flat white`, `dunkin matcha latte`,
    // `starbucks pike place roast` all landed at exactly 100g.
    //
    // Excluding it lets the real serving reach the macro-only branch, which
    // bills that serving's authoritative macros. The row is still available to
    // `per100`/gram-anchored requests — a user asking for "100g of X" is served
    // by the explicit-weight path, which does not read this list.
    const isPer100gPanelServing = (s: { description: string; grams: number | null; numberOfUnits: number | null }) =>
        s.grams === 100
        && (s.numberOfUnits == null || s.numberOfUnits === 100)
        && /^\s*100\s*g(?:rams?)?\s*$/i.test(s.description);

    // ...but only demote it when its per-100g can actually recover the serving
    // weight. For a genuinely zero-calorie drink — Diet Coke, sparkling water,
    // unsweetened tea, 50 such records on the box — every panel nutrient is 0,
    // so there is nothing to invert and dropping the row would trade a 100g
    // display for a 1g one showing the same, correct, 0 kcal. Leave those
    // exactly as they are rather than regress the portion to buy nothing.
    const panelIsInvertible = per100gCarriesWeightSignal(per100);

    const usableServings = servings.filter(s =>
        s.grams != null && s.grams > 0 && !(panelIsInvertible && isPer100gPanelServing(s)));
    // A serving may carry per-serving macros WITHOUT any gram weight —
    // FatSecret's generic "1 serving" restaurant records are exactly this shape
    // (e.g. Impossible Whopper: "1 serving" = 630 kcal / 28p / 62c / 32f, grams
    // null, per100g {}). Those are still billable serving-by-serving via the
    // macro-only branch in the count/serving cascade below, so keep the
    // candidate alive whenever ANY serving has macros — not only the
    // gram-anchored ones. Dropping here was discarding exact-match FS winners
    // and fabricating an AI estimate in their place.
    const anyServingHasMacros = servings.some(s => servingMacros(s.nutrients) != null);
    if (!per100 && !anyServingHasMacros) {
        // No per-100g nutrition and no per-serving macros anywhere — nothing
        // this builder could bill. (Distinct from "no servings": per-100g alone
        // still supports the fallback path below.)
        logger.warn('fs.build_result.no_nutrition', { foodId: candidate.id });
        return null;
    }

    const foodName = row?.name ?? candidate.name;
    const brandName = row?.brandName ?? candidate.brandName ?? null;
    const qty = parsed ? parsed.qty * parsed.multiplier : 1;
    const unit = parsed?.unit?.toLowerCase().trim();

    // INSTRUMENT, NOT A FIX — and deliberately so.
    //
    // `EXPLICIT_MEASURE_UNIT_RE` is a promise that a unit bills deterministically
    // from grams or millilitres; `requestBillsByServing()` skips the entire
    // count/serving branch on the strength of it. Until 2026-08-17 `pint`,
    // `quart`, `gallon` and `l` were in that regex and in NEITHER table below,
    // so they fell past everything to the flat per-100g tier: `1 pint ice cream`
    // billed 100 g. Lane B1b closed that family (the owner's `VOLUME_UNIT_ML`
    // now carries them, and this builder gates on the owner's table); the
    // density-side objection that held the fix back — the classifier called
    // cola, beer and coffee 0.5 g/ml solids, so `2 liters coca cola` would have
    // gone 200 g -> 1000 g against a true ~2,080 g — is answered by `BEVERAGE_RE`
    // in the owner (#340), which sequences ahead of B1b in the deploy queue.
    //
    // What is STILL uncounted rather than fixed: `kilograms` and
    // `fluid ounce(s)`, which the regex promises and no table converts. This
    // is the instrument-fail-open lesson applied deliberately: the existing
    // `volume_unit_table_mismatch` warning sits INSIDE the volume branch, which
    // those units can never enter, so it can never fire for them. Build the fix
    // if and only if this warns.
    if (unit && EXPLICIT_MEASURE_UNIT_RE.test(unit)
        && WEIGHT_TO_GRAMS[unit] == null && VOLUME_UNIT_ML[unit] == null) {
        logger.warn('fs.build_result.declared_unit_has_no_conversion', {
            foodId: candidate.id, unit, foodName, qty,
        });
    }

    // The serving the macro-only fallback bills (see there for why the `100 g`
    // panel row is demoted). Chosen once, because the panel-less count-unit
    // step in (c2) must reason about the SAME serving the fallback will bill.
    const macroServingPick: FsServingView | undefined = (() => {
        const macroServings = servings.filter(s => servingMacros(s.nutrients) != null);
        const nonPanelMacroServings = macroServings.filter(
            s => !(panelIsInvertible && isPer100gPanelServing(s)));
        const macroPool = nonPanelMacroServings.length > 0 ? nonPanelMacroServings : macroServings;
        return (row?.defaultServingId
            ? macroPool.find(s => s.servingId === row!.defaultServingId)
            : undefined)
            ?? macroPool[0];
    })();
    /**
     * Servings the macro-only fallback bills for a panel-less record that
     * declares its units per serving, used ONLY when the (c2) estimate fails.
     */
    let macroServingsBilled: number | null = null;

    // 3. Gram resolution cascade.
    let grams: number | null = null;
    let servingDescription: string | null = null;
    let servingTier: string | undefined;
    /** The serving whose grams anchored the result, for per-serving macro scaling. */
    let pickedServing: FsServingView | null = null;

    if (unit && WEIGHT_TO_GRAMS[unit]) {
        // (a) Explicit weight unit — direct conversion.
        grams = qty * WEIGHT_TO_GRAMS[unit];
        servingDescription = `${grams.toFixed(1)}g`;
        servingTier = 'fs_weight_direct';
    } else if (unit && VOLUME_UNIT_ML[unit]) {
        // (b) Volume unit — a serving carrying volumeMl gives this food's own
        // density (grams / volumeMl). Prefer a serving whose description names
        // the requested unit; else any volume-quantified serving.
        const totalMl = qty * VOLUME_UNIT_ML[unit];
        const volServings = usableServings.filter(s => s.volumeMl != null && s.volumeMl > 0);
        const volMatch = volServings.find(s => servingMatchesVolumeUnit(s, unit)) ?? volServings[0];
        // The record's OWN row that NAMES the requested unit — whichever row
        // that is. Only reached when no volumeMl-bearing serving exists, so this
        // never displaces the more precise density path above.
        //
        // This WAS scoped to `defaultServingId` (b3821f4, 2026-08-03), on the
        // argument that "a record can hold several cup rows ('1 cup cooked'
        // 158 g vs '1 cup, dry, yields' 570 g on fs_4501 itself), where picking
        // among them without a declaration is the positional pick this module
        // already had to fix once at the hydrate step." That ambiguity is real
        // and it is still refused — it is the rule immediately below, and it is
        // what keeps fs_39558 out. But the count was ALREADY global (it filtered
        // all of `usableServings`, never just the default), and
        // `declaredVolumeUnitGrams()` refuses /yield/i before anything is
        // counted, so fs_4501 itself was never ambiguous and the scoping was
        // not what protected it.
        //
        // What the scoping DID refuse was correct answers on records whose
        // default names no volume unit — either a literal "100 g" panel row that
        // `isPer100gPanelServing()` has already demoted out of `usableServings`
        // (so `declaredDefault` resolved to undefined and the record had no
        // default at all here), or a piece row measuring something else:
        //   fs_6242  "Cilantro"  default "100 g" panel  → 1 cup 16 g, billed 120
        //   fs_6249  "Leek"      default "1 leek"       → 1 cup 89 g, billed 120
        //   fs_36457 "Parsley"   default "100 g" panel  → 1 cup 60 g, billed 120
        //   fs_17779963 "Shakshuka" default "100 g"     → 1 cup 300 g, billed 120
        // `defaultServingId` is a claim about which portion to SHOW, not about
        // which unit a row measures.
        //
        // Measured on the box 2026-08-18 (read-only, every (record, unit) pair):
        // the scoped gate fires on 6,194 pairs, this one on 9,276 — 3,082 newly
        // admitted, 0 lost, and no pair the old gate answers that this one does
        // not. Both guards below matter MORE on the newly admitted set, not
        // less: single-declaration is 86.4% there for cup (90.4% across units)
        // against 96.7-98.8% on the default set, and /yield/i is 4.42% of
        // non-default cup rows against 0.12% of defaults — ~37x denser. Neither
        // may be relaxed to "prefer the default when ambiguous": that would
        // import the 13.2% ambiguous set wholesale.
        //
        // Re-derive the population (box, read-only):
        //   SELECT count(*) FILTER (WHERE s."volumeMl" IS NULL OR s."volumeMl" <= 0),
        //          count(*) FILTER (WHERE s."volumeMl" > 0)
        //   FROM "FatSecretServing" s
        //   WHERE s.grams IS NOT NULL AND s.description ~* '\ycups?\y';
        //
        // ...and only when that declaration is UNAMBIGUOUS for this unit.
        //
        // A record can carry several rows naming the same unit, and then the
        // default's choice among them is a claim about PRODUCT FORM, not about
        // what the user asked for. `fs_39558` "Brown Sugar" is the case: it holds
        // `1 tsp unpacked` = 3 g (its declared default), `1 tsp brownulated` =
        // 3.2 g and `1 tsp packed` = 4.6 g. Billing a bare "1 tsp brown sugar"
        // as unpacked is picking a variant the request never named — recipes mean
        // packed, which is why golden `n-dens-03` bands [3.5, 5.5]. Refusing here
        // falls through to the category density, which answers the generic
        // question generically.
        //
        // Cheap, measured 2026-08-03 on the box: of the 3,672 records whose
        // declared default is a non-yield cup row, 3,624 (98.7%) have exactly one
        // such row, so this gives up 1.3% of the population. Note `fs_4501`
        // "White Rice" stays in: its second cup row is `1 cup, dry, yields`,
        // which the yield rule already removed before this count is taken.
        // Re-measured 2026-08-18 on the set this now also reaches: 86.4% for cup,
        // so it gives up 13.6% there — and those are the records where the choice
        // between "1 cup packed" and "1 cup unpacked" genuinely is a claim about
        // product FORM that no request made.
        const unitDeclarations = usableServings.filter(s => declaredVolumeUnitGrams(s, unit) != null);
        const declaredGramsPerUnit = unitDeclarations.length === 1
            ? declaredVolumeUnitGrams(unitDeclarations[0], unit)
            : null;

        if (volMatch) {
            grams = totalMl * (volMatch.grams! / volMatch.volumeMl!);
            servingDescription = `${qty} ${unit}`;
            servingTier = 'fs_label_volume';
            pickedServing = volMatch;
        } else if (declaredGramsPerUnit != null) {
            grams = qty * declaredGramsPerUnit;
            servingDescription = `${qty} ${unit}`;
            servingTier = 'fs_label_volume_declared';
            pickedServing = unitDeclarations[0];
            // WHICH serving source answered. The census that sized this tier's
            // widening queried `FatSecretServing` — persisted rows only — so it
            // measured the hydrated branch and none of the candidate-fallback
            // one, and nothing else in this cascade tells them apart
            // (`hydrate_failed` above fires on a DB ERROR, not on a miss).
            //
            // The fallback branch is not an edge case:
            // `FATSECRET_PERSIST_RUNNERS_UP` defaults to 0 and nothing overrides
            // it, so `searchFatSecretLane()` persists no hit speculatively and
            // `ensureFatSecretParentPersisted()` does not run until save — every
            // not-yet-seen FatSecret food reaches here with `row` null. On that
            // branch the OLD gate could not fire at ALL (no `row`, hence no
            // `defaultServingId`; and `toUnifiedCandidate()` maps only
            // {description, grams}, so `servingId` is null anyway), and neither
            // could `volMatch` (no `volumeMl` mapped) — so 100% of these bills
            // are new, on a population nobody has counted. This log is how that
            // gets counted, and it is the only instrument that can.
            logger.info('fs.build_result.declared_volume', {
                foodId: candidate.id, unit, grams,
                servingSource: row?.servings?.length ? 'hydrated' : 'candidate_fallback',
            });
        } else {
            // Density fallback, from the ONE owner of this rule
            // (`resolveVolumeGrams()` in `src/lib/units/volume-density.ts`).
            //
            // This block used to be a hand-copy that "mirrored buildFdcResult".
            // It mirrored the wrong copy: the OFF path carries an `isPaste` tier
            // (~1 g/ml for spreads) that neither this nor the FDC copy ever got,
            // so a tablespoon of peanut butter billed 15ml × 0.5 = 7.5 g here
            // against ~16 g there. Measured 2026-08-01 — when the rerank window
            // stopped starving the FatSecret lane, 73 of 250 already-asked
            // queries changed what the user is billed, and this was the cause.
            //
            // Nothing about the NUMBERS changed in the move; they are the OFF
            // path's tuned constants verbatim. Re-tuning is a separate PR with
            // its own winner-gate run, because grams feed the save gates and the
            // cached row.
            // The record's BRAND joins the class test when it is the only drink
            // word (`resolveRecordVolumeGrams()`): FatSecret keeps the brand out
            // of the name, so a branded drink can arrive as a classless one-word
            // name and bill every volume unit at the dry 0.5 g/ml (s481 PINT-FS-DENSITY).
            const resolved = recordVolumeToGrams(qty, unit, brandName, foodName, parsed?.name);
            // `unit` already passed `VOLUME_UNIT_ML[unit]` above, so a null here
            // would mean the two unit tables disagree — fall back rather than
            // bill NaN, and say so.
            if (!resolved) {
                logger.warn('fs.build_result.volume_unit_table_mismatch', { unit, foodName });
                grams = totalMl * 0.5;
            } else {
                grams = resolved.grams;
            }
            servingDescription = `${qty} ${unit}`;
            servingTier = 'fs_volume_density';
        }
    } else if (requestBillsByServing(parsed)) {
        // (c) Count/serving-style request: either an explicit count/container
        // unit ("bar", "scoop", "bottle") or a unitless line whose NAME implies
        // a discrete piece. Token-match the noun against serving descriptions —
        // the fs "1 bar" serving is exactly the missing-serving-shape class
        // this lane exists to fix.
        //
        // BARE-REQUEST PER-PIECE SUPPRESSION — the same two rules the OFF
        // cascade applies, now taken from their one owner in bare-query-guard
        // rather than re-derived here:
        //   (1) a digitless qty-1 PLURAL asks for A SERVING, not one piece, so
        //       every per-piece branch is suppressed ("almonds" → a serving,
        //       never one 1.2 g nut);
        //   (2) a digitless qty-1 SINGULAR must not be answered by a tiny
        //       per-piece weight either — bare "almond" still means a serving.
        //       OFF spells this `BARE_MIN_PIECE_SERVING_GRAMS` (20 g); pieces
        //       at or above it (banana, egg, bagel) ARE the serving.
        //
        // This branch had NEITHER rule. OFF suppresses (1) across its three
        // per-piece branches and enforces (2) in its seed branch, but the
        // plural predicate lived inside map-ingredient-with-fallback and could
        // not be imported here without an import cycle — so the rule was
        // structurally unavailable to this copy, not merely forgotten.
        // Measured by the winner-gate 2026-08-01: bare `almonds` billed 1.2 g /
        // 7 kcal here against OFF's 28 g / 160 kcal.
        const barePlural = isBarePluralRequest(parsed, rawLine, parsed?.name || foodName);
        const bareSingular = !barePlural && isBareUnitlessQty1(parsed, rawLine);
        let noun = barePlural
            ? null
            : unit
                ? singularizeUnit(unit)
                : inferDiscreteUnit(parsed?.name || foodName);
        let match = noun ? usableServings.find(s => servingMatchesNoun(s, noun!)) : undefined;
        // Lexicon-free fallback for unitless lines ("15 pretzels"): the noun
        // lexicon is deliberately conservative, but an fs serving whose label
        // contains the request's trailing token ("1 pretzel (Include nuggets)")
        // is itself proof the token is a countable piece of THIS food. Only
        // fires when such a serving exists, so no false discrete billing.
        //
        // BUT IT YIELDS TO A DECLARED SERVING ON A BARE REQUEST. This fallback is
        // lexicon-free by design — it accepts whatever trailing token happens to
        // appear in some serving label — so it is the weakest evidence in this
        // branch, and on a bare query it was outranking the record's own answer.
        //
        // `trader joes chicken breast` (golden eval n-mq-47, drift measured
        // 2026-08-02) resolved trailing token `breast` against
        // `1/2 breast, bone and skin removed` on `fs_4881229`. That row carries
        // grams 118 and **numberOfUnits 0.5**, so the per-unit arithmetic below
        // derives 118 / 0.5 = 236 g — one whole breast. The arithmetic is
        // correct; the ANSWER is wrong, because a bare request asks what one
        // serving is and that record says so itself, on a row reading
        // `1 serving (90 g)`. 236 g is outside the case's [80, 200] band; 90 g
        // is inside it.
        //
        // Note what this is NOT: a size ceiling. A ceiling was the obvious read
        // (the floor `BARE_MIN_PIECE_SERVING_GRAMS` has no upper twin) and it
        // would be a magic number chosen to exclude one food, and would still
        // pick the wrong row for every record whose pieces are legitimately
        // large. Preferring an explicit declaration over an inference is a rule
        // with a reason, and it needs no threshold.
        //
        // Scoped to the lexicon-free path deliberately. The curated
        // `DISCRETE_ITEM_UNIT_RE` path is strong evidence — "1 bar" on a protein
        // bar SHOULD outrank a generic serving row — and is left alone.
        if (!match && !unit && !barePlural) {
            const requestName = parsed?.name || foodName;
            const lastToken = requestName
                .toLowerCase().trim().split(/\s+/).pop() ?? '';
            const fallbackNoun = singularizeUnit(lastToken);
            let matchedNoun: string | null = null;
            let fallbackMatch: FsServingView | undefined;
            if (fallbackNoun && fallbackNoun.length >= 3) {
                fallbackMatch = usableServings.find(s => servingMatchesNoun(s, fallbackNoun));
                if (fallbackMatch) matchedNoun = fallbackNoun;
            }
            // HEAD-NOUN-ONLY WAS TOO NARROW. The scan above asks only whether a
            // serving names the request's LAST token, but FatSecret routinely
            // labels the piece with a MODIFIER of the product name instead of its
            // head noun. `fs_519595` "Cherry Tomatoes" carries `1 cherry` at 17 g
            // — the record's own per-piece row, and exactly the answer golden
            // n-serv-13 wants (5 x 17 = 85 g, band [50, 120]) — while the request
            // head noun is `tomatoes`. Nothing matched, so resolution fell through
            // to the declared `1 serving (123 g)` row and `5 cherry tomatoes`
            // billed 5 x 123 = 615 g / 110 kcal.
            //
            // `labelPieceMatchesItem` is the predicate for this and count-label.ts
            // has owned it since the OFF lane adopted it: is the label's piece word
            // literally one of the words the user is counting? This branch simply
            // never called it — its only caller is the cache escape in
            // map-ingredient-with-fallback (re-derive: `grep -rn labelPieceMatchesItem src/`).
            //
            // It is also the guard, which is why no measure-word exclusion list is
            // needed here: `1 cup` (149 g) and `1 oz` (26 g) sit on this very
            // record and are rejected because neither `cup` nor `oz` is a word in
            // "cherry tomatoes". A serving must be named by the request itself to
            // be billed per-piece against it.
            if (!fallbackMatch) {
                for (const s of usableServings) {
                    const labelWord = extractLabelServingUnit(s.description);
                    if (labelWord && labelWord.length >= 3
                        && labelPieceMatchesItem(labelWord, requestName)) {
                        fallbackMatch = s;
                        matchedNoun = labelWord;
                        break;
                    }
                }
            }
            if (fallbackMatch && matchedNoun) {
                const declaredOneServing = bareSingular
                    ? usableServings.find(s =>
                        EXPLICIT_ONE_SERVING_RE.test(s.description)
                        && usableBareLabelServing(
                            s.grams, extractLabelServingUnit(s.description)) != null)
                    : undefined;
                if (declaredOneServing) {
                    logger.info('fs.build_result.bare_fallback_yielded_to_declared_serving', {
                        foodId: candidate.id,
                        fallbackNoun: matchedNoun,
                        fallbackServing: fallbackMatch.description,
                        declaredServing: declaredOneServing.description,
                    });
                } else {
                    noun = matchedNoun;
                    match = fallbackMatch;
                }
            }
        }
        if (noun) {
            if (match) {
                // `numberOfUnits` counts SERVINGS, not pieces, so it is 1 on a
                // serving whose label already enumerates the pieces. fs_63588
                // reads `13 chips` at 28.35 g with numberOfUnits 1: dividing by
                // numberOfUnits calls the whole 13-chip serving one chip, and
                // `13 tortilla chips` bills 13 x 28.35 = 368.55 g / 1950 kcal
                // (golden n-serv-35, n-tot-05; band [28, 70]).
                //
                // When the label enumerates the matched noun, ITS count is the
                // authority. count-label.ts has owned that predicate since the
                // OFF lane adopted it — its header names this exact query — and
                // this branch simply never called it, which is why the same line
                // is right through buildOffResult and wrong here.
                //
                // Guarded, not substituted: `servingLabelCountsPiece` requires a
                // count >= 2 naming this noun (or a generic piece word) and a
                // sane per-piece weight, so `1 thin slice` and `1 serving (123 g)`
                // still fall through to numberOfUnits untouched. It ALSO now
                // declines any label that states a fraction, because
                // `labelLeadingCount` reads `2/3 spear` as the integer 2 and
                // this `??` chain would then never consult the fraction below —
                // fs_22330689 billing 28/2 = 14 g for a spear the label calls
                // 42 g. count-label.ts owns that refusal and the measurement.
                const labelPieceCount = servingLabelCountsPiece(match.description, match.grams, noun)
                    ? labelLeadingCount(match.description)
                    : null;
                // AND A LABEL THAT STATES ITS OWN FRACTION OUTRANKS numberOfUnits.
                // `labelLeadingCount` is integer-only and null below 2, so it
                // cannot see "1/6 baguette" (fs_245852, grams 50,
                // numberOfUnits 1). That row falls to numberOfUnits, so ONE
                // baguette bills 50 g when the label says a whole one is 300.
                //
                // THIS DEFECT IS PRE-EXISTING, NOT INHERITED FROM THE FRACTION
                // READER, and the measurement is what settles it. All 2,236
                // rows this rule moves carry a >=3-character word in
                // `description`/`measurementDescription`, so `servingMatchesNoun`
                // — which tokenizes that text and never consulted
                // `extractLabelServingUnit` — could already match every one of
                // them: measured `masterReachable 2236, onlyNew 0` on the box
                // 2026-08-19 (1,835 / 0 before the fraction-label refusal in
                // `servingLabelCountsPiece` handed back the 401 rows it had
                // been pre-empting). That is also why the alternative fix, hiding a
                // fraction-led word from this consumer, was rejected: it would
                // have repaired ZERO of the 1,835, because none of them needs
                // the word to be matched in the first place. Teaching the
                // reader fractions widened WHICH REQUESTS reach the branch (the
                // labelPieceMatchesItem scan above); it did not create the
                // mis-division, and it cannot be contained by narrowing itself.
                //
                // The evidence that the label beats numberOfUnits rather than
                // merely differing from it: of the 2,394 fraction-led
                // FatSecretServing rows, numberOfUnits disagrees with the label
                // on 2,236 — it is 1 on a row that says "1/2 cup" — and on the
                // 158 where FatSecret DOES encode the fraction,
                // `labelFractionQuantity` reproduces it EXACTLY, all 158. Where
                // the source is populated the two agree; where they differ the
                // source is simply unset. 2,136 of the 2,236 moves lower the
                // divisor, i.e. bill MORE per unit: the under-bill corrected.
                //
                // Bounded to labels that STATE a fraction: `labelFractionQuantity`
                // gates on the same `leadingLabelFraction()` that lets
                // `extractLabelServingUnit` read the word, so "13 chips",
                // "2 scoops" and "1 serving (123 g)" return null here and keep
                // numberOfUnits untouched. `1/2 breast, bone and skin removed`
                // (fs_4881229, numberOfUnits 0.5, golden n-mq-47) is in the
                // agreement class and does not move.
                const unitsPerServing = labelPieceCount
                    ?? labelFractionQuantity(match.description)
                    ?? (match.numberOfUnits && match.numberOfUnits > 0 ? match.numberOfUnits : 1);
                const perUnitGrams = match.grams! / unitsPerServing;
                if (bareSingular && perUnitGrams < BARE_MIN_PIECE_SERVING_GRAMS) {
                    // Rule (2): leave `grams` null so resolution falls through
                    // to the default serving, where the bare-query guard can
                    // apply the category default.
                    logger.info('fs.build_result.bare_tiny_piece_skipped', {
                        foodId: candidate.id,
                        noun,
                        serving: match.description,
                        perUnitGrams,
                    });
                } else {
                    grams = qty * perUnitGrams;
                    servingDescription = `${qty} ${noun} (${perUnitGrams.toFixed(1)}g each)`;
                    servingTier = 'fs_label_count';
                    pickedServing = match;
                    logger.info('fs.build_result.label_count_matched', {
                        foodId: candidate.id,
                        noun,
                        serving: match.description,
                        perUnitGrams,
                        // Which divisor won. Without it the tier alone cannot
                        // distinguish a label-enumerated serving from a
                        // numberOfUnits one, and that is the whole defect.
                        labelPieceCount,
                    });
                }
            }
        }

        // (c2) AMBIGUOUS / COUNT UNIT — the step the other two cascades have and
        // this one did not.
        //
        // "1 handful almonds", "1 sleeve saltine crackers", "1 bowl cereal",
        // "1 knob of butter": the unit is a real request the label cannot answer,
        // and `buildOffResult()` and `buildFdcResult()` both resolve it through
        // `getOrCreateAmbiguousServing()` (deterministic sub-piece defaults,
        // then the per-food cache, then an estimate). `buildFatSecretResult()`
        // never called it, so these fell straight to the declared default —
        // whatever single piece the record happens to lead with.
        //
        // That was invisible while the FatSecret lane reached the reranker on
        // 16.9% of queries. Fixing the lane starvation made FatSecret the winner
        // for these lines and the gate measured the cost immediately
        // (2026-08-02, regression pool): `1 handful almonds` 30g -> 1.2g and
        // `1 sleeve saltine crackers` 113g / 490kcal -> 3g / 13kcal, both
        // billing ONE almond and ONE cracker.
        //
        // Banding the default serving would NOT have fixed these. This builder
        // is terminal — it always bills something — so a rejection lands on the
        // flat per-100g tier, and the bare-query guard cannot rescue it either
        // because its digit gate excludes every one of these lines by design.
        // 100g for a handful of almonds is not better than 1.2g, it is just
        // wrong in the other direction. The request needs an ANSWER, not a veto,
        // and the answer already exists in a module this file can import.
        //
        // Ordered after the noun match and before the declared default,
        // mirroring `buildOffResult()`: a serving the label genuinely enumerates
        // still wins ("2 bars" on a record with a "1 bar" serving never reaches
        // here), and a resolved container weight outranks a lead piece.
        //
        // A RECORD WITH NO PER-100G PANEL CANNOT BILL THE GRAMS THIS STEP
        // RETURNS (s459 AL-b0). Every panel-less FatSecret record carries its
        // macros on a gram-less serving (3,477 of 24,160 persisted records, 0 of
        // them with a gram-bearing serving — measured 2026-11-15, box), so the
        // estimate below leaves `pickedServing` null, step 4 finds neither a
        // serving to scale nor a panel, logs `no_macros_for_serving` and returns
        // null — and the mapper bills the NEXT candidate
        // (`fallback_after_serving_failure`). `1 shot of cinnamon whiskey` lost
        // Fireball (125 kcal) to "Cinnamon Whiskey Caramels" that way.
        //
        // NOT "skip this step whenever there is no panel": billing the serving
        // x qty is right only when the serving IS one of the requested unit.
        // `10 piece wendys nuggets` on "Chicken Nuggets - 4 Pieces" (1 serving =
        // 170 kcal) would bill 1,700 kcal; `small fries` on "World Famous Fries
        // - Kids" would bill a kids' portion. So the record must SAY how many of
        // the unit its serving holds — `panellessUnitsPerServing()` — or its
        // serving must be labelled as a measure ("1 1/2 oz",
        // `measureLabelGrams()`). Either way the serving gets a weight in the
        // estimate's own grams, so step 4 bills the RECORD's macros and the
        // displayed grams stay the estimate (a large coffee is ~500 g, not the
        // 2.5 g a 2.0 kcal/g density gives its 5 kcal). A record that says
        // neither keeps today's behaviour.
        const panellessCountUnit = !per100 && usableServings.length === 0 && unit != null
            && (isAmbiguousUnit(unit) || classifyUnit(unit) === 'count');
        const declaredUnitsPerServing = grams == null && panellessCountUnit && macroServingPick
            ? panellessUnitsPerServing(macroServingPick, foodName, singularizeUnit(unit!))
            : null;
        // A CUP SIZE THE RECORD ITSELF IS (s459 LATTE-c): `a large matcha latte` on
        // `Matcha Latte (Venti)` asks for exactly the cup the record describes, so its own serving
        // answers and no estimate is asked for (live, deploy 40: `a large matcha latte` on the Tall
        // record took a 250 g AI cup, below the record's own 340 g). Prepared-drink lines only, and
        // only when the record name states that ONE size (recordCupSizeClass(): tall = small,
        // grande = medium, venti = large); a size the record does not state keeps the estimate.
        // The skip falls through to the declared default / macro-only serving below. The record must
        // carry a per-100 g panel, so that serving's grams are the panel inversion; a panel-less
        // record would bill the same kcal on fabricated 2.0 kcal/g grams (`a medium dunkin latte`
        // displayed 50 g in replay r1), so it keeps the estimate.
        const unitIsRecordCup = per100 != null && unit != null && /^(small|medium|large)$/i.test(unit)
            && recordCupSizeClass(foodName) === unit.toLowerCase()
            && isPreparedDrinkLine(parsed?.name || '', rawLine);
        if (unitIsRecordCup) {
            logger.info('fs.build_result.unit_is_record_cup', { foodId: candidate.id, unit, foodName });
        }
        if (grams == null && unit && !unitIsRecordCup
            && (isAmbiguousUnit(unit) || classifyUnit(unit) === 'count')) {
            const ambiguous = await getOrCreateAmbiguousServing(
                candidate.id, foodName, unit, brandName
            );
            if ((ambiguous.status === 'success' || ambiguous.status === 'cached')
                && ambiguous.grams && ambiguous.grams > 0) {
                grams = qty * ambiguous.grams;
                servingDescription = `${qty} ${unit} (${ambiguous.grams.toFixed(1)}g each)`;
                servingTier = ambiguous.status === 'cached' ? 'count_unit_cached' : 'count_unit_ai';
                // Panel-less record (no serving grams, no panel): give its macro
                // serving a weight so step 4 can scale its macros by these grams.
                // Declared units per serving: the serving weighs that many
                // estimated units. A measure label: the label states the weight.
                // Without either, step 4 drops the record.
                const servingGrams = declaredUnitsPerServing != null
                    ? declaredUnitsPerServing * ambiguous.grams
                    : panellessCountUnit && macroServingPick
                        ? measureLabelGrams(macroServingPick) : null;
                if (servingGrams != null) {
                    pickedServing = { ...macroServingPick!, grams: servingGrams };
                    logger.info('fs.build_result.panelless_serving_weighed', {
                        foodId: candidate.id, unit, servingGrams,
                        unitsPerServing: declaredUnitsPerServing,
                        serving: macroServingPick!.description,
                    });
                }
                logger.info('fs.build_result.unit_serving_resolved', {
                    foodId: candidate.id,
                    unit,
                    perUnitGrams: ambiguous.grams,
                    status: ambiguous.status,
                });
            } else {
                logger.warn('fs.build_result.unit_serving_unresolved', {
                    foodId: candidate.id,
                    unit,
                    error: ambiguous.error,
                });
                // No estimate: a record that declared its units per serving
                // still bills its own macros, on the macro-only fallback's
                // fabricated weight, rather than dropping out.
                if (declaredUnitsPerServing != null) {
                    macroServingsBilled = qty / declaredUnitsPerServing;
                }
            }
        }

        // Default-serving fallback for serving-billed requests the noun match
        // couldn't resolve (bare qty-1, "1 serving", unmatched nouns).
        //
        // BAND ON THE BARE PATH. A record's declared default is not necessarily
        // single-serving-scale: FatSecret's own `defaultServingId` for `Almonds`
        // (fs_37040) is the 1.2g "1 almond" row, so suppressing the count branch
        // above changed only which TIER billed 1.2g, not the number — measured
        // by the winner-gate, 2026-08-01. OFF gates its equivalent step on
        // `usableBareLabelServing()` and routes onward when it fails; this
        // cascade had no band and no successor, so an out-of-band serving was
        // simply billed.
        //
        // AND THE FALLBACK BELOW THE DECLARED DEFAULT WAS A COIN FLIP, with a
        // measurable population. `defaultServingId` resolves for 23,837 of
        // 23,837 FatSecret foods, so `?? usableServings[0]` fires in exactly
        // one situation: the declared default IS the per-100g panel row that
        // `isPer100gPanelServing` demotes out of `usableServings` above. That is
        // 569 foods, 568 of which have another serving to land on positionally
        // (measured 2026-08-02, box). `Chicken` (fs_1623) is one: its declared
        // default is the shared "100 g" row, and the positional pick billed
        // whichever serving the include happened to return first — 85g before
        // this branch was ordered, 7g ("1 thin slice") after. Ordering made it
        // reproducible without making it right; reproducible-and-wrong is worse,
        // because it stops being noticed.
        //
        // 278 of those 569 records answer the question themselves with an
        // explicit "1 serving (Xg)" row, and 3,422 of the 3,565 such rows
        // corpus-wide are inside the 3-400g band. Preferring it is the record's
        // own statement of what a serving is, which is the whole hierarchy this
        // branch implements; position is not evidence of anything.
        //
        // No lexicon rescue exists for this class, which is why it matters:
        // `getBareQueryDefault` returns NOTHING for chicken, beef, steak,
        // salmon, pork, turkey, rice, pasta, bread, egg, ham or sausage
        // (measured 2026-08-02). The staple proteins and grains have no category
        // default, so falling through to the bare-query guard would not have
        // corrected `chicken` either — it would have billed the flat 100g.
        //
        // Reject, do NOT substitute. Picking "the next in-band serving" looks
        // better and is not safe: `usableServings` comes from an unordered
        // include, and fs_37040's other in-band servings are 28.35g AND 143g.
        // Falling through is deterministic — the request lands on the fabricated
        // per-100g tier, which the bare-query guard REPLACEs with the category
        // default (`almonds` -> 28g, `coca cola` -> 355g). That only ever fires
        // where the current answer is already outside 3–400g or is the flat-100g
        // placeholder, i.e. exactly the answers that were wrong.
        const bareServingUsable = (s: FsServingView): boolean =>
            !bareSingular && !barePlural
                ? true
                : usableBareLabelServing(s.grams, extractLabelServingUnit(s.description)) != null;
        if (grams == null) {
            const declaredDefault =
                (row?.defaultServingId
                    ? usableServings.find(s => s.servingId === row!.defaultServingId)
                    : undefined)
                ?? usableServings.find(s => EXPLICIT_ONE_SERVING_RE.test(s.description))
                ?? usableServings[0];
            const pourRow = !unit ? spiritPourRow(usableServings, declaredDefault, foodName, per100) : undefined;
            if (pourRow) {
                logger.info('fs.build_result.spirit_pour_row', {
                    foodId: candidate.id, from: declaredDefault?.description, to: pourRow.description,
                });
            }
            const pickedDefault = pourRow ?? declaredDefault;
            const defaultServing = pickedDefault && bareServingUsable(pickedDefault)
                ? pickedDefault
                : undefined;
            if (declaredDefault && !defaultServing) {
                logger.info('fs.build_result.bare_default_serving_out_of_band', {
                    foodId: candidate.id,
                    serving: declaredDefault.description,
                    grams: declaredDefault.grams,
                });
            }
            if (defaultServing) {
                grams = qty * defaultServing.grams!;
                servingDescription = qty === 1
                    ? `${defaultServing.description} (${defaultServing.grams}g)`
                    : `${qty} x ${defaultServing.description} (${defaultServing.grams}g each)`;
                servingTier = 'fs_default_serving';
                pickedServing = defaultServing;
            }
        }

        // Macro-only-serving fallback: FatSecret's generic "1 serving"
        // restaurant records carry per-serving macros but no gram weight and no
        // per-100g panel, so every gram-anchored path above found nothing. The
        // serving IS the unit the user is logging, so bill its macros directly.
        // The reported grams is a secondary energy-density estimate anchored on
        // the serving so the per-serving macro scaling below bills exactly
        // `qty x` this serving's authoritative macros.
        if (grams == null) {
            // THE SYNTHETIC `100 g` PANEL ROW IS DEMOTED HERE TOO, for the same
            // reason `usableServings` above demotes it: it is a per-100g panel,
            // not a portion anyone eats. Before A8 row 1 this branch could never
            // see it — the lane dropped serving macros wholesale, so on the live
            // path nothing here carried `nutrients` at all. Now that it does, a
            // record shipping BOTH a `100 g` row and a real gram-less `1 serving`
            // would otherwise bill the panel row as if it were the serving, which
            // is the flat-100g class the comment on `isPer100gPanelServing`
            // describes and this builder already refuses one branch up. Demote,
            // never drop: when the panel row is the ONLY thing carrying macros it
            // is still the record's whole nutrition and billing it beats
            // returning nothing.
            const macroServing = macroServingPick;
            if (macroServing) {
                const m = servingMacros(macroServing.nutrients)!;
                // Invert the record's own per-100g panel when it has one: that
                // recovers the real weight instead of estimating it, so a tall
                // flat white bills 340g rather than the 85g a 2.0 kcal/g solid
                // -food density implies, and a brewed coffee ~477g rather than
                // 2.5g. Falls back to the estimate for records with no panel at
                // all (Impossible Whopper and friends), which is what it was
                // written for.
                const fromPanel = per100 ? gramsFromPer100gPanel(m, per100) : null;
                const estPerServingGrams = fromPanel ?? estimateServingGrams(m);
                // FLOOR ONLY — not the label band. This tier is the next thing
                // to catch a bare request the default-serving band just
                // rejected, and it reaches the identical answer by a different
                // route: inverting the 1-almond serving's 7 kcal against a 578
                // kcal/100g panel is 1.2g again. Banding one branch and not the
                // other would have made the fix inert while looking like it
                // worked.
                //
                // But only the FLOOR transfers. The first version applied the
                // full 3–400g label band here and the existing panel-inversion
                // tests killed it: a brewed coffee legitimately inverts to
                // ~477g, and a 400g ceiling sent it to the flat 100g default.
                // These grams are not a label — they are arithmetic on the
                // record's own panel, validated at 98.1% within 5% — so the
                // upper bound has no basis on this tier. The defect being fixed
                // is a 1.2g UNDER-bill.
                if ((bareSingular || barePlural) && estPerServingGrams < BARE_LABEL_MIN_GRAMS) {
                    logger.info('fs.build_result.bare_macro_serving_out_of_band', {
                        foodId: candidate.id,
                        serving: macroServing.description,
                        estGrams: estPerServingGrams,
                    });
                } else {
                macroServing.grams = estPerServingGrams;
                // `macroServingsBilled` is set only when a panel-less record
                // declared its units per serving and the (c2) estimate failed
                // (qty / units-per-serving); otherwise qty.
                const servingsBilled = macroServingsBilled ?? qty;
                grams = servingsBilled * estPerServingGrams;
                servingDescription = macroServingsBilled != null
                    ? `${qty} ${unit} (${+servingsBilled.toFixed(3)} x ${macroServing.description})`
                    : qty === 1
                        ? macroServing.description
                        : `${qty} x ${macroServing.description}`;
                // TWO BRANCHES, TWO TIERS. `fromPanel` recovered a REAL weight by
                // inverting the record's own panel; the fallback FABRICATED one at a
                // flat 2.0 kcal/g. They are stamped separately so the fabricated half
                // is queryable — and so no consumer has to pattern-match its way to
                // the distinction, which the single name made impossible. Measured on
                // the 76 tier-firing records that carry a panel (so true grams are
                // recoverable): the estimate lands within +-25% of the truth on 11,
                // and its median est/true is 0.273 — it under-states weight by 3.7x,
                // p10 0.033 / p90 1.105. See the owner report.
                // Membership predicate: `isSyntheticGramsTier()` in ./serving-ai-tiers.
                servingTier = fromPanel != null
                    ? 'fs_serving_macros_only'
                    : FS_SERVING_MACROS_ONLY_EST_TIER;
                pickedServing = macroServing;
                logger.info('fs.build_result.serving_macros_only', {
                    foodId: candidate.id,
                    serving: macroServing.description,
                    kcalPerServing: m.kcal,
                    estGrams: estPerServingGrams,
                    gramsSource: fromPanel != null ? 'per100g_panel_inversion' : 'energy_density',
                });
                }
            }
        }
    }

    // (d) Per-100g fallback — no serving data usable for this request.
    if (grams == null || servingDescription == null) {
        if (!per100) {
            logger.warn('fs.build_result.no_usable_serving_or_per100g', { foodId: candidate.id });
            return null;
        }
        grams = 100 * qty;
        servingDescription = `${grams.toFixed(1)}g`;
        servingTier = 'fs_per100g_fallback';
        pickedServing = null;
    }

    // A FRACTION OF ONE ITEM, THE FATSECRET TWIN (s462 WHOLE-ONE-FS; the rule and its
    // predicates: serving/fraction-whole-item.ts, which buildOffResult() also asks).
    // `half a rotisserie chicken` on fs_2314048 (Wal-Mart, default `3 oz` 84 g) billed
    // 0.5 x 84 = 42 g. When the line says `half a <item>`, the record is the item, and
    // the "one" it billed is a portion by FatSecret's label convention (no serving, a bare
    // mass, or `1 serving (N g)`: fsFractionOneIsPortion()), bill qty x the item's `whole`
    // weight, with the OFF rule's class guards. A branded `1 serving` is the menu item and
    // keeps today's bill; so does every label naming the item, a size or a piece. r2 adds the
    // FatSecret half's own guards (fsFractionWholeDecline()): a branded bare mass is a portion of
    // one item only above 2 oz and up to 4 oz (a slice of deli ham below, a 6 oz acai bowl above),
    // and a dried form is not the fresh item. s463 (fsFractionCutUnit()): a large fish's whole is the fish or a side,
    // so `half a salmon` asks the `fillet`, as `half a small fries` asks `small`.
    // NOT PERSISTED: an `fs_` id has no serving table (hasServingWriteTarget() in
    // ambiguous-unit-backfill.ts, DNB-1/DNB-2), so the estimate is asked on every request,
    // exactly as `1/2 whole <item>` on a FatSecret record already is (`count_unit_ai`).
    // Kill switches: SERVING_FRACTION_WHOLE_FS="0" (this half), SERVING_FRACTION_WHOLE="0" (both).
    if ((servingTier === 'fs_default_serving' || servingTier === 'fs_per100g_fallback')
        && !unit && fractionWholeFsEnabled() && isFractionOfAnItem(parsed, rawLine)) {
        const label = servingTier === 'fs_default_serving' ? (pickedServing?.description ?? null) : null;
        const oneGrams = servingTier === 'fs_default_serving' && pickedServing?.grams ? pickedServing.grams : 100;
        if (fsFractionOneIsPortion(label) && recordIsTheItem(foodName, parsed?.name)) {
            const declined = fsFractionWholeDecline({
                itemName: parsed?.name, recordName: foodName, brandName, label, oneGrams,
            }) ?? fractionWholeDecline({
                itemName: parsed?.name, recordName: foodName, rawLine, per100: per100 ? { ...per100 } : null,
            });
            if (declined) {
                logger.info('fs.build_result.fraction_whole_item', {
                    foodId: candidate.id, qty, oneGrams, label, declined, taken: false,
                });
            } else {
                const askUnit = fractionSizeUnit(parsed) ?? fsFractionCutUnit(foodName) ?? 'whole';
                const whole = await getOrCreateAmbiguousServing(candidate.id, foodName, askUnit, brandName);
                const wholeGrams = (whole.status === 'success' || whole.status === 'cached') ? whole.grams : null;
                const taken = wholeAccepted(wholeGrams, oneGrams, label);
                if (taken) {
                    grams = qty * wholeGrams!;
                    servingDescription = `${qty} ${askUnit} (${wholeGrams!.toFixed(1)}g each)`;
                    servingTier = 'fraction_whole_item';
                }
                logger.info('fs.build_result.fraction_whole_item', {
                    foodId: candidate.id, qty, oneGrams, label, askUnit, wholeGrams, status: whole.status, taken,
                });
            }
        }
    }

    // Bare-query guard parity (PR D pt3 Lever A, reused generically): the
    // guard's entry point is tier-keyed on the OFF tier names, so map the two
    // fs tiers it should police onto their OFF semantic twins —
    //   fs_default_serving  → 'label_serving_default' (CAP-only: fires when the
    //     default serving is package-scale, >2x the category default);
    //   fs_per100g_fallback → 'flat_100g_default' (REPLACE: a fabricated 100g
    //     yields to the category default / discrete-piece floor).
    // Guard eligibility (bare unitless qty-1, digitless raw line) is checked
    // inside applyOffBareQueryGuard itself; non-bare requests pass through.
    const GUARD_TIER_ALIAS: Record<string, string> = {
        'fs_default_serving': 'label_serving_default',
        'fs_per100g_fallback': 'flat_100g_default',
    };
    if (servingTier && GUARD_TIER_ALIAS[servingTier]) {
        const bareOverride = applyOffBareQueryGuard({
            grams,
            servingTier: GUARD_TIER_ALIAS[servingTier],
            parsed,
            rawLine,
            queryName: parsed?.name || '',
            foodName,
            servingDescription: pickedServing?.description ?? servingDescription,
        });
        if (bareOverride) {
            logger.info('fs.build_result.bare_category_default', {
                foodId: candidate.id,
                previousTier: servingTier,
                previousGrams: grams,
                grams: bareOverride.grams,
            });
            grams = bareOverride.grams;
            servingDescription = bareOverride.servingDescription;
            servingTier = bareOverride.servingTier;
        }
    }

    // A cup word bills the record's OWN size row (s459 LATTE-b; the rule and its guards:
    // drinkCupSizeRow() in bare-query-guard). `a grande chai latte` on fs_10975795 billed the
    // `1 cup` 204 g default because `grande` is no unit; the record's `1 medium` row (408 g) is
    // the cup it names. After every rung and the bare guard, so it is raise-only against all
    // of them; a record without the row keeps today's bill. The tier is the one `a medium chai
    // latte` already takes on the same row.
    const cupRow = drinkCupSizeRow({ parsed, rawLine, foodName, kcalPer100g: per100?.kcal ?? null });
    const cupRowServing = cupRow ? usableServings.find(s => servingMatchesNoun(s, cupRow)) : undefined;
    if (cupRowServing && cupRowServing.grams! > grams) {
        logger.info('fs.build_result.drink_cup_size_row', {
            foodId: candidate.id, row: cupRowServing.description, previousTier: servingTier, previousGrams: grams,
        });
        grams = cupRowServing.grams!;
        servingDescription = `1 ${cupRow} (${grams.toFixed(1)}g each)`;
        servingTier = 'fs_label_count';
        pickedServing = cupRowServing;
    }

    // 4. Macros: per-serving macros scaled by grams are the most accurate
    // (they ARE this serving's label panel); per-100g rescale is the fallback.
    const pickedMacros = pickedServing?.grams && pickedServing.grams > 0
        ? servingMacros(pickedServing.nutrients) : null;
    let macros: Macros;
    if (pickedMacros) {
        const factor = grams / pickedServing!.grams!;
        macros = {
            kcal: pickedMacros.kcal * factor,
            protein: pickedMacros.protein * factor,
            carbs: pickedMacros.carbs * factor,
            fat: pickedMacros.fat * factor,
        };
    } else if (per100) {
        const factor = grams / 100;
        macros = {
            kcal: per100.kcal * factor,
            protein: per100.protein * factor,
            carbs: per100.carbs * factor,
            fat: per100.fat * factor,
        };
    } else {
        logger.warn('fs.build_result.no_macros_for_serving', { foodId: candidate.id });
        return null;
    }

    return {
        source: 'fatsecret',
        foodId: `fs_${fsId}`,
        foodName,
        brandName,
        servingId: pickedServing?.servingId ?? null,
        servingDescription,
        grams,
        kcal: macros.kcal,
        protein: macros.protein,
        carbs: macros.carbs,
        fat: macros.fat,
        confidence,
        quality: confidence >= 0.8 ? 'high' : confidence >= 0.6 ? 'medium' : 'low',
        rawLine,
        servingTier,
    };
}
