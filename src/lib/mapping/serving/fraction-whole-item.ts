/**
 * A FRACTION OF ONE ITEM BILLS A FRACTION OF THE WHOLE ITEM (s461 WHOLE-ONE).
 *
 * `half a rotisserie chicken` parses qty 0.5 with no unit, and buildOffResult()'s
 * count branch needs qty >= 1, so the line bills 0.5 x the record's "one": its label
 * serving, or the fabricated 100 g floor. That "one" is a WHOLE item on about half the winners (`1 muffin`,
 * `1 medium`, `1/8 pie`, a chain `1 serving`) and a PORTION on the rest (`3 oz`,
 * `100 g`, `1 portion (85 g)`, `1 | (123 g)`, no label at all), and the serving
 * tier cannot tell them apart (`label_serving_default` holds a 320 g burrito and a
 * 123 g pizza slice). MEASURED cold, deploy 46 (s461 pd-whole): `half a rotisserie
 * chicken` 50 g (no label), `half a sandwich` 18.5 g (`37.0g`), `quarter of a digiorno
 * pepperoni pizza` 30.75 g (`1 | (123 g)`). The `whole` unit already reaches whole-item
 * weights through `getOrCreateAmbiguousServing(..., 'whole')` (`1/2 whole rotisserie
 * chicken` 600 g), and that is the rung this rule takes.
 *
 * The rule, four predicates, all of which must hold:
 *   1. the LINE asks for a fraction of ONE item: no unit, 0 < qty < 1, and the raw
 *      text says so with an indefinite article (`half a`, `half an`, `a quarter of
 *      a`, `1/2 a`). The article is the item signal: `1/2 spaghetti`, `half the
 *      cream cheese`, `the remaining half of the lasagna`, `half sweet tea` and
 *      `1/2 dressing on the side` are fractions of a portion or of a container,
 *      and the `whole` estimate for those is a package. An `X of Y` item (`half a
 *      glass of milk`, `half an order of fries`) is declined too: the item is the
 *      container X and the record is Y, so the record's whole is not what was asked;
 *   2. the record's "one" is PORTION-shaped (`fractionOneShape()`): no label, a bare
 *      mass (`3 oz`, `177 g`), a generic portion word (`portion`, `serving`), no word
 *      at all (`1 | (123 g)`). A label naming the item or a size (`1 muffin`,
 *      `1 medium`, `1/8 pie`) is already a whole item and keeps today's bill; so does
 *      any other word, `slice` and `piece` included (a slice of cheese, a piece of
 *      cake: the record cannot say whether its slice is the item or a share of it).
 *      A VOLUME label (`1 cup`, `240 ml`) is a drink or a spoonable and keeps it too;
 *   3. RAISE-ONLY: the whole weight must exceed the portion it replaces. A whole
 *      item never weighs less than one portion of it, so a smaller answer is a bad
 *      estimate (`Cantaloupe` 1 whole = 69 g against a `177 g` label, measured) and
 *      today's bill stands;
 *   4. the RECORD is the item (`recordIsTheItem()`): the record and the line share
 *      their head word, so `Avocado Oil` for `half an avocado`, `Muffin mix`, `85% Lean
 *      Ground Beef` for `half a hamburger` and `Brisket` for `half a brisket plate` are
 *      never asked for a `whole` (the model answers the bottle, box, pack or cut).
 *      Checked before the estimate: a declined record costs no model call, writes no row.
 *
 * r2 (s461 pd-whole2): four classes the four predicates cannot see made held-out lines
 * WORSE (rf-whole: 576 twins of real one-item logs, 28 worse of 153 movers). Each guard
 * below is a class with a mechanism, and every decline keeps today's bill:
 *   5. PANEL (`fractionWholeDecline()`, before the estimate): a whole-item weight is a
 *      PREPARED, water-rich item (a sandwich, a bowl, a drink, a bird, a fruit), so it is
 *      billed only on a panel that can be that item. Declined: a panel above
 *      FRACTION_WHOLE_MAX_KCAL_PER_100G (300; a dry mix, a powder, a spread, an oil, a
 *      baked good, where the label portion is what is eaten or the panel is not the
 *      prepared item: `London Fog` 467, `Cafe Au Lait` 438, `Ranch` 467, `Olive oil` 900),
 *      and any panel the rank-time plausibility rules already call implausible for the
 *      item (assessRankTimePlausibility() `impossible` or `floorHit`: the prepared / brewed /
 *      diet / poured / made-drink ceilings, `Vietnamese iced coffee` at 220, AND every
 *      deterministic produce / protein floor, which also declines a few real items: s461
 *      pd-whole2 Q013 Chobani strawberry yogurt on `produce_protein_15_over_6`);
 *   6. SIZE (before the estimate): an item that names its size is not the generic whole.
 *      `small` / `medium` / `large` are units the estimator already answers per record
 *      (`1 small fries` bills its `small` row), so the fraction asks THAT unit; a
 *      below-standard size (`kid size`, `mini`, `little`, `snack size`, `fun size`) has
 *      no unit to ask and is declined;
 *   7. PACKAGE (before the estimate): a line naming a package (`container`, `jar`, `bag`,
 *      `box`, ...) or a bottle-sold pour (spirits, wine: ALCOHOL_PATTERN's pour subset)
 *      asks for a share of a package, and the `whole` of those is the package
 *      (`half a vodka` -> 375 g of a 750 ml bottle);
 *   8. MARGIN and CAP (after the estimate): a BARE MASS label (`173.0g`, `50.0g`, no word)
 *      may itself be one whole item (`Baked potato` 173 g), and the estimator's `whole`
 *      repeats within 1.5x on 170 of 186 records drawn twice (rf-whole), so a whole within
 *      BARE_MASS_WHOLE_MARGIN (1.5x) of a bare-mass label cannot be told from "the label is
 *      the item" and the label stands. A `portion` / `serving` word says the label is a
 *      share, so no margin there. Any whole above FRACTION_WHOLE_MAX_GRAMS (2,000 g; a
 *      roast, a holiday bird, a multipack: prod holds `Roast Turkey` whole = 3,000 g) is
 *      not one item a person logs a fraction of, and is declined.
 *      The cap and the margin bound THIS rule's bill, not the saved row: getOrCreateAmbiguousServing()
 *      persists a model or sibling answer (OffServing `whole` / `small` / `medium` / `large`; nosave=1 refuses it)
 *      BEFORE wholeAccepted() reads it, so a refused or over-cap answer is saved too, and `whole` has no
 *      getAmbiguousUnitBounds() entry to reject it later. Seed answers are never saved. A bad row is
 *      removed by deleting that one OffServing row; the kill switch leaves saved rows in place.
 * Kill switch: SERVING_FRACTION_WHOLE="0" restores today's bill (no build needed).
 */
import { extractLabelServingUnit, labelPieceMatchesItem, singularizeUnit } from '../count-label';
import { assessRankTimePlausibility } from '../macro-plausibility';
import type { ParsedIngredient } from '../../parse/ingredient-line';

/** A fraction of ONE item, said with an indefinite article (predicate 1). */
const FRACTION_OF_AN_ITEM_RE = new RegExp(
    String.raw`^\s*(?:about |maybe |like |around |roughly |approx\.? )?`
    + String.raw`(?:(?:a |one )?half|(?:a |one )?quarter|(?:a |one )?third|(?:two|three) (?:thirds|quarters)`
    + String.raw`|\d+\s*\/\s*\d+|\d*\.\d+|[½¼¾⅓⅔])`
    + String.raw`\s+(?:of\s+)?(?:a|an)\s+\S`,
    'i',
);

const MASS_WORDS = new Set(['g', 'gr', 'gram', 'grams', 'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds', 'kg', 'mg']);
const VOLUME_WORDS = new Set([
    'ml', 'l', 'cl', 'dl', 'liter', 'litre', 'fl', 'floz', 'cup', 'cups', 'tbsp', 'tablespoon', 'tsp', 'teaspoon',
    'pint', 'quart', 'gallon',
]);
/** Words that name a share of the food, never the whole item. */
const PORTION_WORDS = new Set(['portion', 'serving', 'servings', 'svg', 'porcion', 'porción']);

export type FractionOneShape = 'whole' | 'portion' | 'volume';

/**
 * What the record's "one" is, read from the serving label that would bill it.
 * `description` null = no label (the fabricated 100 g floor) = a portion.
 */
export function fractionOneShape(description: string | null | undefined, itemName: string): FractionOneShape {
    if (!description || !description.trim()) return 'portion';
    const word = extractLabelServingUnit(description);
    if (word == null) return 'portion';
    if (MASS_WORDS.has(word)) return 'portion';
    if (VOLUME_WORDS.has(word)) return 'volume';
    if (labelPieceMatchesItem(word, itemName)) return 'whole';
    if (PORTION_WORDS.has(word)) return 'portion';
    return 'whole';
}

/** Predicate 1: a unit-less fraction 0 < q < 1 of one item, said with `a`/`an`. */
export function isFractionOfAnItem(parsed: ParsedIngredient | null, rawLine: string): boolean {
    if (!parsed || parsed.unit) return false;
    const q = parsed.qty * (parsed.multiplier ?? 1);
    if (!(q > 0 && q < 1)) return false;
    if (!FRACTION_OF_AN_ITEM_RE.test(rawLine ?? '')) return false;
    // `half a glass of milk`, `half an order of fries`, `half a 2 liter of mountain dew`:
    // the item is the CONTAINER, and the record is what is in it, so the record's
    // whole is not the item asked for (a whole `Milk` is a gallon). Declined.
    const item = (parsed.name ?? '').replace(/^\s*(?:of\s+)?(?:a|an|the)\s+/i, '');
    return !/\bof\b/i.test(item);
}

/**
 * Predicate 1, SPANISH, for a short HEAD LIST, with a SEEDED whole (s483 FRACTION-ES-HEADS). `medio pollo`, `media
 * pizza` and `media baguette` carry no article for FRACTION_OF_AN_ITEM_RE to read, so they bill half the record's
 * portion (MEASURED warm, deploy 80: 50 g, 106 g and 37 g). A Spanish fraction word carries no item signal of its own
 * (`medio kilo`, `media taza`, `media pechuga`), so the signal is the HEAD NOUN right after the fraction, from a list
 * of items a person halves whole, and the parser's item must start on it. Word forms only: `medio | media`, `un
 * tercio | dos tercios | tres cuartos de un | una`. A numeral (`1/2 pollo`, `½ pizza`) is not read (`1/2 pizza` is an
 * English line too); `la mitad de un pollo` and `un cuarto de pollo` parse qty 1 and never reach here.
 * THE WHOLE IS A SEED, NEVER THE MODEL (s483 refute-es11): getOrCreateAmbiguousServing()'s `whole` is a gpt-4o-mini
 * draw that the first non-nosave request SAVES for the record for good; on `Pollo` it drew as-sold bone-in birds
 * (1,200-1,600 g) on 7 of 22 read-only draws, so half the time-of-first-use luck would bill 600-800 g for good. A
 * Spanish head line asks no model and saves nothing: its whole is FRACTION_ES_WHOLE_GRAMS, capped at the record's own
 * gram package (a 350 g frozen pizza is that pizza). Predicates 2-8 apply unchanged (margin, cap, raise-only).
 * English lines keep the English rule and its model rung, byte-identical. buildFatSecretResult() asks none of this.
 */
export const FRACTION_ES_WHOLE_GRAMS: ReadonlyMap<string, number> = new Map([
    // USDA SR 171450 (roasted broiler, meat and skin) `0.5 chicken, bone removed` 299 g: the whole bird eaten.
    ['pollo', 600],
    // A 10-12 in pie; a bare-mass label of 400 g or more keeps today's bill by the 1.5x margin (a frozen pizza
    // labelled by its own weight), and a gram package below 600 g is the pizza.
    ['pizza', 600],
    // A standard French baguette; gpt-4o-mini answered 250 g on 24 of 24 read-only draws (s483).
    ['baguette', 250],
]);
/** The English head-final twin of each head (`Pepperoni Pizza`); a `pollo` line reaches `chicken` only through a style tail. */
const FRACTION_ES_TWIN: ReadonlyMap<string, string> = new Map([['pollo', 'chicken'], ['pizza', 'pizza'], ['baguette', 'baguette']]);
/** Spanish puts the head FIRST: a record whose head word comes after one of these (`Arroz con pollo`, `Salsa para pizza`) is another food. */
const FRACTION_ES_LINKS = new Set(['de', 'del', 'para', 'con', 'en', 'al', 'a', 'sabor']);
const FRACTION_OF_A_HEAD_ES_RE = new RegExp(
    String.raw`^\s*(?:medio|media|(?:un|una)\s+tercio\s+de\s+(?:un|una)|dos\s+tercios\s+de\s+(?:un|una)`
    + String.raw`|tres\s+cuartos\s+de\s+(?:un|una))\s+([^\s,.;:!?()]+)`,
    'i',
);
/**
 * A product, a part or a cut MADE FROM the head, after it on the line or the record (one folded word; stems end open).
 * A topping (`de jamon`, `de chorizo`) is not one.
 */
const FRACTION_ES_NOT_THE_ITEM = new RegExp('^(?:' + [
    'roll', 'bite', 'sauc', 'salsa', 'crust', 'corteza', 'dough', 'masa', 'base', 'kits?$', 'mix$', 'mixes$', 'season',
    'sazon', 'condiment', 'caldo', 'consom', 'sopa', 'soup', 'broth', 'stock', 'cubito', 'bouillon', 'nugget', 'tender',
    'strip', 'wing', 'alita', 'alas$', 'pechug', 'breast', 'muslo', 'thigh', 'pierna', 'jamoncito', 'filete', 'fillet',
    'solomillo', 'drumstick', 'sandwich', 'torta', 'burrito', 'pocket', 'bagel', 'slice', 'rebanad', 'pedazo', 'porci',
    'snack', 'chips?$', 'crisps?$', 'crips$', 'cracker', 'stick', 'empanad', 'rebozad', 'empanizad', 'cheese', 'sabor',
    'flavo', 'ramen',
].join('|') + ')');
/** A smaller-than-standard item: its whole is not the seed (`media pizza chica` keeps today's bill). */
const FRACTION_ES_SMALL = new Set(['chica', 'chico', 'chicas', 'chicos', 'pequena', 'pequeno', 'personal', 'individual', 'mini']);

function foldedWords(s: string | null | undefined): string[] {
    return (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/** The listed Spanish head a unit-less fraction 0 < q < 1 names (`medio pollo` -> `pollo`), or null. */
export function spanishFractionHead(parsed: ParsedIngredient | null, rawLine: string): string | null {
    if (!parsed || parsed.unit) return null;
    const q = parsed.qty * (parsed.multiplier ?? 1);
    if (!(q > 0 && q < 1)) return null;
    const head = FRACTION_OF_A_HEAD_ES_RE.exec(rawLine ?? '')?.[1]?.toLowerCase();
    if (!head || !FRACTION_ES_WHOLE_GRAMS.has(head)) return null;
    const item = foldedWords(parsed.name);
    if (item[0] !== head) return null;
    if (fractionSizeUnit(parsed) || parsed.unitHint) return null; // `media pizza slice`: the parser lifts `slice` into unitHint
    const rest = [...item.slice(1), ...(parsed.qualifiers ?? []).flatMap((w) => foldedWords(w))];
    if (rest.some((w) => FRACTION_ES_NOT_THE_ITEM.test(w) || FRACTION_ES_SMALL.has(w))) return null;
    return head;
}

/**
 * The RECORD is the head itself: Spanish head-first (`Pollo`, `Pizza Salami`, `PIZZA DE QUESO`) with no product word
 * after the head (`Pizza Rolls`, `Pollo Jamoncitos`), or English head-final on the twin (`Thin Crust Pizza`) with no
 * Spanish link word before it (`Arroz con pollo`, `Salsa para pizza`, `Rebanada de pizza` are other foods).
 */
export function spanishHeadRecordIsTheItem(head: string, recordName: string | null | undefined): boolean {
    const w = foldedWords(recordName);
    if (!w.length) return false;
    if (w[0] === head) return !w.slice(1).some((x) => FRACTION_ES_NOT_THE_ITEM.test(x));
    return singularizeUnit(w[w.length - 1]) === FRACTION_ES_TWIN.get(head) && !w.some((x) => FRACTION_ES_LINKS.has(x));
}

/**
 * A WHOLE-BIRD STYLE after `pollo` (s483 FRACTION-ES-STYLE). `medio pollo rostizado` names half of one whole roast
 * bird, yet predicate 4 reads the line's LAST word (`rostizado`) against the record's (`Chicken`), so it billed half
 * the record's portion: MEASURED warm, deploy 80, 50 g on off_5000129373936 (`Rotisserie Chicken`, no label); `medio
 * pollo a la leña` 100 g on off_2200308004160 (`Pollo`, `200.0g`); `medio pollo al horno` 20 g on off_5022977009225
 * (`Roast chicken`, `40.0g`). When the WHOLE tail after the head is one of these styles, the line names the bird
 * itself, and the caller reads predicate 4 on the head instead, through spanishStyleRecordIsTheBird(): the record must
 * be the bird in either language, every other word of its name from a short list (`Pollo`, `Pollo frito` by `Día`,
 * `Rotisserie Chicken`, `Roast chicken`, `Whole Fryer Chicken`). A dish or a product named on the head (`Pollo curry`,
 * `Pollo con Mole`, `Orange Chicken`, `Popcorn Chicken`, `Cup A Soup Chicken`) keeps today. Exact tails only: a store, a sauce, a second style or anything else after the head keeps predicate 4 as it
 * was (`medio pollo rostizado de costco`, `medio pollo en mole`). `pollo` only: a pizza style (`media pizza hawaiana`)
 * lands on a record named after the style or labelled as the whole pie, and predicate 4 already serves `pizza
 * pepperoni` / `PIZZA DE QUESO` records. Spanish head lines only: English lines never reach either function.
 */
const FRACTION_ES_STYLE_TAILS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
    ['pollo', new Set([
        'rostizado', 'rostisado', 'asado', 'horneado', 'al horno', 'frito', 'entero', 'adobado', 'ahumado', 'a la lena',
        'al carbon', 'a la brasa', 'a la parrilla',
    ])],
]);
/** The words a head-first Spanish record may carry after `pollo` and still be the bird. */
const FRACTION_ES_STYLE_BIRD_ES = new Set([
    'rostizado', 'rostisado', 'asado', 'asada', 'horneado', 'al', 'horno', 'frito', 'entero', 'adobado', 'ahumado', 'a',
    'la', 'lena', 'carbon', 'brasa', 'parrilla', 'bio', 'biologico', 'organico', 'casero', 'fresco', 'troceado',
]);
/** The words an English record may carry before `chicken` and still be the bird. */
const FRACTION_ES_STYLE_BIRD_EN = new Set([
    'rotisserie', 'roast', 'roasted', 'baked', 'fried', 'grilled', 'smoked', 'whole', 'fryer', 'broiler', 'roaster',
    'organic', 'free', 'range', 'natural', 'cooked',
]);

/** The words after the listed head are exactly one whole-item style of that head (`medio pollo rostizado`). */
export function spanishHeadStyleTail(head: string, parsed: ParsedIngredient | null): boolean {
    const styles = FRACTION_ES_STYLE_TAILS.get(head);
    if (!styles || !parsed) return false;
    const item = foldedWords(parsed.name);
    if (item[0] !== head) return false;
    const tail = [...item.slice(1), ...(parsed.qualifiers ?? []).flatMap((w) => foldedWords(w))].join(' ');
    return styles.has(tail);
}

/**
 * The seed is a roasted bird WITH its skin (USDA SR 171450, meat and skin), so the record's panel must be one: under
 * this much fat per 100 g it is skinless meat, a deli slice or no meat at all (s483 refute-es13: `Rotisserie Chicken`
 * deli slices, a `Pollo` breast pack, a `Pollo` noodle cup, `Roast chicken` slices on 40-50 g labels).
 */
const FRACTION_ES_STYLE_MIN_FAT_100G = 5;
/** The bird carries no carbohydrate (SR 171450: 0 g): above this, a breading, a sauce, a meal's sides, noodles or a plant protein. */
const FRACTION_ES_STYLE_MAX_CARBS_100G = 4;

/**
 * The record is the whole bird of a styled head: `Pollo asado`, `Rotisserie Chicken`; never a dish, a product, a cut or
 * a slice. The brand is read, never trusted to delete words: a brand that names the bird (`Aldi Chicken Breast`,
 * `Hart Orange Chicken`, `JRs Ground Chick`) is a product name, so its own words must be bird words too; a maker's name
 * is removed only where it stands, leading the record (`Kirkland Organic Chicken`) or ending it (`Pollo frito día` by
 * `Día`), never through the head, and a maker's name over the bare head (`Like Chicken` by `Like Meat`, `Dawg Food -
 * Chicken`) is not the bird. A label of 2 oz or less (FS_BRANDED_SLICE_LABEL_MAX_GRAMS) is a slice of a package.
 */
export function spanishStyleRecordIsTheBird(
    head: string, recordName: string | null | undefined, brandName: string | null | undefined,
    per100: Record<string, number> | null | undefined, labelGrams: number | null,
): boolean {
    const twin = FRACTION_ES_TWIN.get(head);
    if (!FRACTION_ES_STYLE_TAILS.has(head) || !twin) return false;
    if (/\d/.test(recordName ?? '')) return false; // `80% Chicken`, a pack count or a weight: a product, never the bird
    if (labelGrams != null && labelGrams <= FS_BRANDED_SLICE_LABEL_MAX_GRAMS) return false;
    const fat = Number(per100?.fat), carbs = Number(per100?.carbs);
    if (!(fat >= FRACTION_ES_STYLE_MIN_FAT_100G) || !(carbs <= FRACTION_ES_STYLE_MAX_CARBS_100G)) return false;
    const isHead = (x: string) => x === head || x === twin;
    const bird = (x: string) => isHead(x) || FRACTION_ES_STYLE_BIRD_ES.has(x) || FRACTION_ES_STYLE_BIRD_EN.has(x);
    const b = foldedWords(brandName);
    if (b.some(isHead) && !b.every(bird)) return false;
    const all = foldedWords(recordName);
    let i = 0;
    while (i < b.length && i < all.length && all[i] === b[i] && !isHead(all[i])) i++;
    let j = 0;
    while (j < b.length && j < all.length - i && all[all.length - 1 - j] === b[b.length - 1 - j] && !isHead(all[all.length - 1 - j])) j++;
    const w = all.slice(i, all.length - j);
    if (!w.length || ((i > 0 || j > 0) && w.length === 1)) return false;
    if (w[0] === head) return w.slice(1).every((x) => FRACTION_ES_STYLE_BIRD_ES.has(x));
    return singularizeUnit(w[w.length - 1]) === twin && w.slice(0, -1).every((x) => FRACTION_ES_STYLE_BIRD_EN.has(x));
}

/** The seeded whole of a listed head, capped at the record's own gram package. */
export function spanishHeadWholeGrams(head: string, packageQuantity: number | null | undefined, packageUnit: string | null | undefined): number | null {
    const seed = FRACTION_ES_WHOLE_GRAMS.get(head);
    if (seed == null) return null;
    return packageUnit === 'g' && packageQuantity != null && packageQuantity > 0 ? Math.min(seed, packageQuantity) : seed;
}

/**
 * Predicate 4 (s461 rf-whole): the RECORD is the item. The `whole` estimate is asked of
 * the record's own name, so when the winner is a product MADE FROM the item, or the item
 * is a dish built on the record, the model answers a bottle, a box, a pack or a whole cut:
 * replay (MEASURED, rf-whole) `half an avocado` on `Avocado Oil` 7.5 -> 250 g / 2,000 kcal,
 * `half a muffin` on `Muffin mix` 225 g, `half a hamburger` on `85% Lean Ground Beef`
 * 56 -> 250 g (a 1 lb pack), `half a brisket plate` on `Brisket` 42.5 -> 850 g (a whole
 * brisket), `half a beef and bean chili dog` on `Beef Chili and Beans` 212.5 g (a can).
 * So the two names must share their HEAD word: the last word before any `with` / `on` /
 * `from` / `w/` clause, singular. `Rotisserie Chicken` / `costco rotisserie chicken`,
 * `Pepperoni Pizza` / `digiorno pepperoni pizza`, `Original Bagels With Cream Cheese` /
 * `bagel with cream cheese` pass; `oil` / `avocado`, `beef` / `hamburger`, `brisket` /
 * `plate` do not. A miss keeps today's bill (the safe direction).
 */
function headWord(name: string | null | undefined): string | null {
    const clause = (name ?? '').toLowerCase().replace(/['’]/g, '').split(/\s(?:with|on|from)\s|\sw\//)[0];
    const words = clause.split(/[^a-z&]+/).filter(Boolean);
    return words.length ? singularizeUnit(words[words.length - 1]) : null;
}

export function recordIsTheItem(recordName: string | null | undefined, itemName: string | null | undefined): boolean {
    const record = headWord(recordName);
    return record != null && record === headWord(itemName);
}

export function fractionWholeEnabled(): boolean {
    return process.env.SERVING_FRACTION_WHOLE !== '0';
}

/**
 * THE FATSECRET TWIN (s462 WHOLE-ONE-FS): buildFatSecretResult() asks the same rule, behind
 * its own switch as well as this module's. SERVING_FRACTION_WHOLE_FS="0" turns the FatSecret
 * half off and leaves the OFF half on; SERVING_FRACTION_WHOLE="0" turns both off.
 */
export function fractionWholeFsEnabled(): boolean {
    return fractionWholeEnabled() && process.env.SERVING_FRACTION_WHOLE_FS !== '0';
}

/** FatSecret's generic nominal serving states its own weight: `1 serving (85 g)`. */
const FS_GRAM_SERVING_RE = /^\s*1\s+(?:serving|portion)\s*\(\s*\d+(?:\.\d+)?\s*(?:g|ml)\s*\)\s*$/i;

/**
 * Predicate 2 for a FATSECRET record (s462 WHOLE-ONE-FS). FatSecret writes its labels by a
 * convention OFF does not share, so fractionOneShape() is not reused: a BRANDED FatSecret
 * record's `1 serving` (no stated weight) is the brand's declared serving, which on a menu or
 * a single-item product IS the item (`Chick-fil-A Chicken Sandwich` `1 serving` 183 g,
 * `Cheeseburger with Onion` In-N-Out 229 g, `Kale Caesar Salad` Sweetgreen 447 g; s461 pd-whole
 * r0 billed half a Chick-fil-A sandwich 210 -> 253 kcal by reading it as a portion). Measured
 * over every FatSecretFood default serving (s462, 2026-11-17): `1 serving` with no weight is
 * branded on 4,613 of 4,620 records; `1 serving (N g)` is the generic nominal portion. So the
 * FatSecret "one" is a PORTION only when it is:
 *   - absent (the per-100 g floor, `fs_per100g_fallback`),
 *   - a bare mass (`3 oz`, `100 g`, `4.5 oz`: 1,893 defaults), or
 *   - a `serving` / `portion` that states its own weight (`1 serving (85 g)`).
 * Every other label (`1 serving`, `1 sandwich`, `1 piece`, `1 medium`, `1/8 pie`, `8 pieces`,
 * `1 cup`) keeps today's bill.
 */
export function fsFractionOneIsPortion(description: string | null | undefined): boolean {
    if (!description || !description.trim()) return true;
    const word = extractLabelServingUnit(description);
    if (word != null && MASS_WORDS.has(word)) return true;
    return FS_GRAM_SERVING_RE.test(description);
}

/** Predicate 3: take the whole weight only when it is more than the portion it replaces. */
export function wholeBeatsPortion(wholeGrams: number | null | undefined, portionGrams: number): boolean {
    return wholeGrams != null && Number.isFinite(wholeGrams) && wholeGrams > portionGrams;
}

/** Predicate 5: above this energy density a panel is a dry mix, a powder, a spread, an oil or a baked good, never a prepared whole item. */
export const FRACTION_WHOLE_MAX_KCAL_PER_100G = 300;
/** Predicate 8: no single item a person logs a fraction of weighs more (a roast or a multipack does). */
export const FRACTION_WHOLE_MAX_GRAMS = 2000;
/** Predicate 8: the estimator's `whole` repeats within 1.5x (170 of 186 records drawn twice, rf-whole). */
export const BARE_MASS_WHOLE_MARGIN = 1.5;

/** Predicate 6: the standard sizes the estimator answers as units, and below-standard sizes it cannot. */
const SIZE_UNIT: Readonly<Record<string, 'small' | 'medium' | 'large'>> = {
    small: 'small', sm: 'small', medium: 'medium', med: 'medium', large: 'large', lg: 'large',
};
Object.setPrototypeOf(SIZE_UNIT, null); // s483 PROTO-KEY: a user word never reads an inherited key
const BELOW_STANDARD_SIZE = new Set(['kid', 'kids', 'kiddie', 'child', 'mini', 'little', 'snack', 'fun', 'junior', 'jr']);
/** Predicate 7: words that name a PACKAGE of the food, not one item of it. */
const PACKAGE_WORDS = new Set([
    'container', 'jar', 'tub', 'bag', 'box', 'carton', 'packet', 'pack', 'package', 'pkg', 'sleeve', 'tray', 'case',
]);
/** Predicate 7: drinks sold by the bottle and drunk by the pour (ALCOHOL_PATTERN's pour subset): their `whole` is the bottle. */
const BOTTLE_POUR_RE = /\b(?:wine|vodka|whiske?y|rum|gin|tequila|mezcal|liqueur|brandy|cognac|sake|champagne|prosecco|bourbon|scotch|soju|spirits?|vermouth|schnapps|absinthe|amaretto|kahlua|baileys?)\b/i;

function itemWords(itemName: string | null | undefined): string[] {
    return (itemName ?? '').toLowerCase().replace(/['’]/g, '').split(/[^a-z&]+/).filter(Boolean);
}

/**
 * Predicate 6: the size unit the fraction asks instead of `whole` (`half a small fries` -> `small`), or null.
 * The parser lifts `small` / `medium` / `large` out of the name into `qualifiers` (`a fries` + ['small']), and
 * leaves `med` / `lg` in the name, so both are read.
 */
export function fractionSizeUnit(parsed: Pick<ParsedIngredient, 'name' | 'qualifiers'> | null | undefined): 'small' | 'medium' | 'large' | null {
    const words = [...(parsed?.qualifiers ?? []).flatMap((q) => itemWords(q)), ...itemWords(parsed?.name)];
    for (const w of words) if (SIZE_UNIT[w]) return SIZE_UNIT[w];
    return null;
}

export type FractionWholeDecline = 'dense_panel' | 'implausible_panel' | 'below_standard_size' | 'package' | 'bottle_pour';

/**
 * Predicates 5-7, read BEFORE the estimate (a declined record costs no model call and writes
 * no row). `per100` is the record's panel; a missing panel declines nothing here.
 */
export function fractionWholeDecline(args: {
    itemName: string | null | undefined;
    recordName: string | null | undefined;
    rawLine: string;
    per100: Record<string, number> | null | undefined;
}): FractionWholeDecline | null {
    const words = itemWords(args.itemName);
    if (words.some((w) => BELOW_STANDARD_SIZE.has(w))) return 'below_standard_size';
    if (words.some((w) => PACKAGE_WORDS.has(w))) return 'package';
    if (BOTTLE_POUR_RE.test(args.itemName ?? '')) return 'bottle_pour';
    const kcal = args.per100 ? Number(args.per100.calories ?? args.per100.kcal) : NaN;
    if (Number.isFinite(kcal) && kcal > FRACTION_WHOLE_MAX_KCAL_PER_100G) return 'dense_panel';
    if (args.per100) {
        const item = (args.itemName ?? '').replace(/^\s*(?:of\s+)?(?:a|an|the)\s+/i, '');
        const rank = assessRankTimePlausibility(item, args.recordName ?? '', args.per100, args.rawLine);
        if (rank.impossible || rank.floorHit) return 'implausible_panel';
    }
    return null;
}

/**
 * Predicates 3 and 8, read AFTER the estimate: raise-only, under the cap, and on a BARE MASS
 * label (or no word: `1 | (123 g)`) more than BARE_MASS_WHOLE_MARGIN x the label. No label
 * (the fabricated 100 g floor) and a `portion` / `serving` label need only raise-only.
 */
export function wholeAccepted(
    wholeGrams: number | null | undefined, oneGrams: number, labelDescription: string | null | undefined,
): boolean {
    if (wholeGrams == null || !wholeBeatsPortion(wholeGrams, oneGrams)) return false;
    if (wholeGrams > FRACTION_WHOLE_MAX_GRAMS) return false;
    if (!labelDescription || !labelDescription.trim()) return true;
    const word = extractLabelServingUnit(labelDescription);
    // normalizeServingDescription() (openfoodfacts/serving-resolver.ts, NOT changed here) rewrites a bare gram label
    // (`173.0g`, `50.0g`, `37.0g`) to exactly `1 serving`: that `serving` is the normalizer's word, not the label's.
    // It also yields `1 serving` for `1 serving (85g)` (9 OffFood rows, s461 rf-whole2) and for a quantity with no
    // label text, so those take the margin too; `1 portion (85 g)` keeps its word and takes none.
    const bareMass = word == null || MASS_WORDS.has(word) || /^\s*1 serving\s*$/i.test(labelDescription);
    return !bareMass || wholeGrams > BARE_MASS_WHOLE_MARGIN * oneGrams;
}

/**
 * THE FATSECRET HALF'S OWN GUARDS (s462 WHOLE-ONE-FS r2, pd-wholefs2). buildOffResult() does not ask
 * these; the OFF half is unchanged. Each is a class with a mechanism, read BEFORE the estimate (a declined
 * record costs no model call), and every decline keeps today's bill.
 *   - A BRANDED bare mass is the brand's Nutrition Facts serving, and US serving sizes are set per food
 *     class. MEASURED (rf-wholefs, 2026-11-17): 1,142 of the 1,893 FatSecret bare-mass defaults are branded.
 *     Only the band FS_BRANDED_SLICE_LABEL_MAX_GRAMS < label <= FS_BRANDED_PORTION_LABEL_MAX_GRAMS (more than
 *     2 oz, at most 4 oz: the cooked / raw meat, poultry and fish serving, 85 g / 112 g) is a portion of ONE
 *     item: a rotisserie chicken, a roast, a ribeye, a chicken breast (378 records at <= 300 kcal/100 g; head
 *     words steak, breast, fillets, chicken, strips, tenderloins, ribs, tofu, roast). Outside it:
 *       * 2 oz or less is a SLICE OF A PACKAGE (`branded_slice_label`): deli meats, jerky, cheese, smoked fish,
 *         jarred peppers (325 records). The `whole` of those is the package or the ham:
 *         `half an applegate farms natural uncured black forest ham` (`2 oz` 56 g) 28 -> 113-850 g (s462).
 *       * more than 4 oz is a PACKAGED SERVING (`branded_package_label`): a single-serve bowl, cup, tray or
 *         prepared dish, whose label is the item itself, or a share of a multi-serving pack the model cannot
 *         see (111 records: yogurts, salads, soups, bowls, prepared meals). `half a dole acai bowl` (`6 oz`
 *         170 g = the bowl) 85 -> 150-225 g (model whole 200-450 g; no margin separates it from a ribeye).
 *   - A DRIED FORM (`dried_form`, any record): the line or the record names a dried / dehydrated form, and the
 *     word-matched count seed and the model answer the FRESH item: `half a dried apple` on `Dried Apple`
 *     (`1 serving (22 g)`) 11 -> 91 g from the `apple` seed (182 g). (The OFF half reads the same seed;
 *     changing it changes OFF bills, so it is a separate row.)
 */
export const FS_BRANDED_SLICE_LABEL_MAX_GRAMS = 57;
export const FS_BRANDED_PORTION_LABEL_MAX_GRAMS = 114;
const DRIED_FORM_RE = /\b(?:dried|dehydrated|freeze[- ]?dried|sun[- ]?dried|jerky)\b/i;

export type FsFractionWholeDecline = 'branded_slice_label' | 'branded_package_label' | 'dried_form';

/**
 * A FISH SOLD AS A FILLET (s463 WHOLE-FS-UNBRANDED-FILLET, pd-fillet). The `whole` of a large fish's NAME is the fish
 * or a side of it, never one item a person eats a fraction of: replay of the shipped FatSecret rule (deploy 51,
 * 3 draws, identity pinned) asked `whole` of `Sockeye Salmon` 300-907 g, `Salmon` 200-1,500 g, `Wild Atlantic Salmon`
 * 900-1,500 g and `Atlantic and Pacific Halibut` 1,500-2,270 g, so `half a halibut` billed 750-1,000 g. The one
 * that is eaten is a FILLET (or a steak), a unit the estimator already answers per record (`fillet` is an
 * ambiguous unit), so the fraction asks THAT unit, as fractionSizeUnit() asks `small` / `medium` / `large`.
 * Same replay with this rule: `half a salmon` 75-85 g, `half a halibut` 204 g (the estimator's FDC rung answers
 * USDA's `fillet`, 396 g sockeye / 408 g halibut; the model answers 113-200 g for other names).
 * The class is the record's HEAD word, not a word anywhere in it (`Salmon Burger`, `Tuna Salad` keep `whole`),
 * plus `Steelhead Trout` (a 2-5 kg sea-run trout whose names end in `trout`: rf-fillet live `half a steelhead trout`
 * billed 300 g). Fish often served whole are NOT in it: mackerel, pompano, perch, flounder, catfish, other trout and
 * squid drew a `whole` of 100-500 g in the same replay; sea bass (a whole branzino) 500-900 g. Two shapes keep the
 * `whole` ask (rf-fillet): a fish sold in a CAN or pouch, whose `whole` is the can (`Canned Tuna` 140 g, `Canned
 * Salmon` 213 g) and whose `fillet` the model answers below it (60-120 g); and a DISH named `<fish> with ...`, whose
 * `whole` is the plate. A miss keeps the `whole` ask.
 */
const FILLET_FISH_HEADS = new Set([
    'salmon', 'halibut', 'tuna', 'swordfish', 'cod', 'haddock', 'pollock', 'grouper', 'hake', 'marlin', 'sturgeon',
    'monkfish', 'steelhead', 'mahi', 'wahoo',
]);
const FILLET_FISH_TWO_WORD_HEADS = new Set(['steelhead trout']);
const CANNED_FISH_RE = /\b(?:canned|can|tinned|pouch)\b/i;

/** The unit a fraction of this FatSecret record asks instead of `whole`: `fillet` for a fillet-fish head, else null. */
export function fsFractionCutUnit(recordName: string | null | undefined): 'fillet' | null {
    const name = recordName ?? '';
    if (headClause(name) !== name || CANNED_FISH_RE.test(name)) return null;
    const head = headWord(name);
    if (head == null) return null;
    const words = name.toLowerCase().split(/[^a-z&]+/).filter(Boolean);
    const lastTwo = words.length >= 2 ? `${words[words.length - 2]} ${head}` : '';
    return FILLET_FISH_HEADS.has(head) || FILLET_FISH_TWO_WORD_HEADS.has(lastTwo) ? 'fillet' : null;
}

/** The words before any `with` / `on` / `from` clause: `Cake with Dried Beans` is not a dried form. */
function headClause(name: string | null | undefined): string {
    return (name ?? '').split(/\s(?:with|on|from)\s|\sw\//i)[0];
}

export function fsFractionWholeDecline(args: {
    itemName: string | null | undefined;
    recordName: string | null | undefined;
    brandName: string | null | undefined;
    label: string | null | undefined;
    oneGrams: number;
}): FsFractionWholeDecline | null {
    if (DRIED_FORM_RE.test(headClause(args.itemName)) || DRIED_FORM_RE.test(headClause(args.recordName))) return 'dried_form';
    const branded = !!args.brandName && args.brandName.trim().length > 0;
    const word = args.label && args.label.trim() ? extractLabelServingUnit(args.label) : null;
    if (branded && word != null && MASS_WORDS.has(word)) {
        if (args.oneGrams <= FS_BRANDED_SLICE_LABEL_MAX_GRAMS) return 'branded_slice_label';
        if (args.oneGrams > FS_BRANDED_PORTION_LABEL_MAX_GRAMS) return 'branded_package_label';
    }
    return null;
}
