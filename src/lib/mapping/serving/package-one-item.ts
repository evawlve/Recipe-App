/**
 * ONE WHOLE ITEM ON A PACKAGE LABEL (s483 ES14, the `una hamburguesa` row).
 *
 * MECHANISM. A unitless count (`una hamburguesa`, `1 hamburger`, `un durazno`) that no per-piece rung answers falls
 * to label_serving_default, which bills qty x the record's label serving. When that "serving" is the whole package,
 * one item bills the package: OFF 9120018531462 (label `4009.0g`, the FoodMapping row at key `hamburger`) billed
 * 4,009 g for `una hamburguesa`, and OFF 9100000800158 (label `1000.0g`, key `peach`) 1,000 g for `un durazno`
 * (deploy 80, warm, 2026-12-08). It is not the article: `1 hamburger` and `hamburger` bill the same 4,009 g on that
 * record. For a count of 2 or more, rung (E) label_piece_estimate split the label by a MODEL `piece` answer
 * (`2 hamburgers` 229-243 g over three live draws), and billed qty x the package when the model call failed.
 *
 * THE RULE. On a real-GTIN OFF record whose label is a MASS of at least 1,000 g, that does not state one counted
 * unit (`1 burger (2271 g)` keeps its label), and that is not a volume (a 1 L drink is the bottle), bill qty x a
 * SEEDED whole item when the record's NAME, whole, is a seed (packageOneItemSeedGrams()): the shared count-seed table
 * by its exact key or alias (`Peach` 150 g), else PACKAGE_ONE_ITEM_SEEDS below (`Hamburger` 113 g). The seed must be at
 * least 20 g and the label must hold at least 5 of it, so a package that is one whole food keeps its label.
 * NO MODEL, NO SAVED ROW, NO OffServing READ: refute-es14 drew the model's `whole` 12 times for OFF 9120018531462
 * (113-150 g, a third at 150) and for four more records that reach this label class as winners or top candidates
 * (a 1,000 g bag 15-50 g, 2 of 5 under the 20 g floor; a 1,280 g melon 500-1,600 g), and the first real log would
 * have SAVED one draw for good. A record whose name is no seed keeps today's label.
 * The name must be the seed WHOLE: a word match inside a longer name reads a different food
 * (`Sweet Action, Ice Cream, Vegan Colorado Peach` -> the peach seed for a 2,091 g tub; `Turkey Breast` -> one
 * chicken breast).
 * A record of animal PARTS (`Chicken Breast`) is billed only when the line names that part: `un pollo` landing on it
 * would shrink a whole bird to one piece; `1 chicken breast` on a breast package still bills one breast.
 * A synthetic-barcode chain record keeps today's bill (its label is the menu item, fraction-whole-item.ts owns why).
 * Lower-only by construction (seed x 5 <= label). Bare plurals (`peaches`) and fractions keep theirs.
 */

import { MAX_REAL_GTIN_LENGTH } from '../corrupt-mark';
import { BARE_MIN_PIECE_SERVING_GRAMS } from '../../servings/bare-query-guard';
import { getDefaultCountServing, hasDefaultCountData } from '../../servings/default-count-grams';

/** A label at or above this mass is a package for any one counted item this rung serves. */
export const PACKAGE_ONE_ITEM_MIN_LABEL_GRAMS = 1000;

/** The label must hold at least this many whole items before one item replaces it. */
export const PACKAGE_ONE_ITEM_MIN_ITEMS = 5;

/**
 * Whole-item grams for a record NAME the shared count-seed table lacks, matched on the whole folded name only.
 * `hamburger`: a quarter-pound beef patty, 4 oz raw = 113 g. OFF 9120018531462 `Hamburger` is a raw patty pack (its
 * panel has no bun's carbohydrate), so one item is one patty; the model's 12 draws read
 * 113-150 g (median 120). Not a burger with a bun: that is a different food, not a serving of this one.
 */
export const PACKAGE_ONE_ITEM_SEEDS: ReadonlyMap<string, number> = new Map([
    ['hamburger', 113], ['hamburgers', 113], ['hamburguesa', 113], ['hamburguesas', 113],
]);

/** The seeded whole-item grams for a record whose WHOLE name is a seed, else null. Pure; never a model, never a row. */
export function packageOneItemSeedGrams(recordName: string | null | undefined): number | null {
    const name = (recordName || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ');
    if (!name) return null;
    const local = PACKAGE_ONE_ITEM_SEEDS.get(name);
    if (local != null) return local;
    if (!hasDefaultCountData(name)) return null;
    return getDefaultCountServing(name, 'whole')?.grams ?? null;
}

/** A label stated in volume: `1182.94mL`, `1 serving (1000 ml)`, `64 fl oz`, `2 l`. */
const VOLUME_LABEL_RE = /\d\s*(?:m?l|fl\.?\s*oz)\b|\b(?:ml|fl\.?\s*oz|liters?|litres?)\b/i;

/** A part of an animal: its `whole` is one piece of the animal, never the animal. */
const RECORD_PART_RE = /\b(wing|thigh|breast|tenderloin|tender|drumstick|leg|fillet|filet|cutlet|strip|chop|steak|loin|rib|nugget)s?\b/gi;

/** Does the record name a part (`thighs`) that the line does not (`un pollo`)? Pure. */
export function recordPartUnnamed(recordName: string | null | undefined, line: string): boolean {
    const said = line.toLowerCase();
    for (const m of (recordName || '').matchAll(RECORD_PART_RE)) {
        if (!new RegExp(`\\b${m[1].toLowerCase()}s?\\b`).test(said)) return true;
    }
    return false;
}

export interface PackageOneItemInput {
    /** The parsed count (unitless). */
    qty: number;
    /** The OFF record id (`off_<barcode>`). */
    foodId: string;
    /** hydrated.servingGrams. */
    labelGrams: number | null | undefined;
    /** hydrated.servingDescription (the label as stored). */
    labelDescription: string | null | undefined;
    /** hydrated.packageQuantityUnit. */
    packageQuantityUnit: string | null | undefined;
    /** The label states ONE counted unit (`1 burger (2271 g)`): buildOffResult()'s labelIsOneWholeUnit. */
    labelIsOneWholeUnit: boolean;
    /** hydrated.foodName. */
    recordName: string | null | undefined;
    /** The raw line. */
    line: string;
}

/** May this count bill a seeded whole item instead of its package-scale label? Pure. */
export function packageLabelAsksOneItem(input: PackageOneItemInput): boolean {
    const { qty, foodId, labelGrams, labelDescription, packageQuantityUnit, labelIsOneWholeUnit, recordName, line } = input;
    if (!Number.isFinite(qty) || qty < 1) return false;
    if (!foodId.startsWith('off_') || foodId.length - 4 > MAX_REAL_GTIN_LENGTH) return false;
    if (labelGrams == null || !(labelGrams >= PACKAGE_ONE_ITEM_MIN_LABEL_GRAMS)) return false;
    if (labelIsOneWholeUnit) return false;
    if ((packageQuantityUnit || '').toLowerCase() === 'ml') return false;
    if (VOLUME_LABEL_RE.test(labelDescription || '')) return false;
    if (recordPartUnnamed(recordName, line)) return false;
    return true;
}

/** One item's grams: the seed when it is >= 20 g and the label holds at least PACKAGE_ONE_ITEM_MIN_ITEMS of it, else null. Pure. */
export function oneItemFromPackageLabel(wholeGrams: number | null | undefined, labelGrams: number): number | null {
    if (wholeGrams == null || !Number.isFinite(wholeGrams) || wholeGrams < BARE_MIN_PIECE_SERVING_GRAMS) return null;
    if (wholeGrams * PACKAGE_ONE_ITEM_MIN_ITEMS > labelGrams) return null;
    return wholeGrams;
}
