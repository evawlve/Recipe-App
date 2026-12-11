// A SPOONED CONDIMENT OR A BAG OF CHIPS ON THE FLOOR IS ONE SPOON OR ONE BAG (s483 FLOOR-SPOON).
// `count_unresolved_floor` bills ONE flat 100 g: the record has no label, no package, no seed, no sibling
// serving and no lexicon answer. For a food eaten by the spoon or by the snack bag that 100 g is several
// servings: `crema` on a banana billed 100 g of a 260 kcal/100 g crema (260 kcal for about two spoons), and
// `una bolsita de papitas` billed 100 g of 464 kcal/100 g chips (464 kcal for a small bag).
// Placement: buildOffResult() calls this AFTER rung (E), bareDrinkCupOverride(), floorDrinkCupGrams() and
// floorPieceGrams(), and BEFORE floorPieceSiblingGrams(), on the floor tier only, so it displaces nothing but
// the bare 100 g literal (and spares the sibling rung its read). OFF-only by structure.
// Why a table and not the record: the record has no serving at all; the grams are the median label serving of
// the OFF records whose WHOLE name is the row's word (`Crema`, `Mayonnaise`, `Salsa verde`), measured
// 2026-12-08 by read-only SQL (census/spoon.sql in the seat dir); every row's p75/p25 <= 1.5, the name-group
// bar of isTightNameGroup(). OUT on purpose: sugar (n=16, p25 4 g, p75 8 g: a teaspoon or a packet) and cajeta
// (p25 25 g, p75 50 g), each a wider group.
// Guards, each measured on the 365-day floor census (seat-floor fixture, 735 pairs) and the s483 unbiased day:
// - the LINE names the row's food and nothing else: every word of the line is a count, an article, a hedge or
//   bag word (FLOOR_SPOON_LINE_WORDS) or one of the row's own words, so `fresas con crema`, `pollo en salsa
//   verde`, `peanut butter` and `pan tostado con mantequilla` keep the floor;
// - the RECORD is that food: every word of the record name is one of the row's own words, so `Fresas con
//   Crema`, `Mochi ice cream`, `Iced Coffee with sugar and cream`, `Heavy cream` keep it;
// - the record's panel sits inside the row's kcal/100 g window: `Papas fritas` at 129 kcal/100 g is fries,
//   not chips, and keeps the floor;
// - the count is honoured up to FLOOR_SPOON_MAX_COUNT; a digit the parser did not read as the count and a
//   percent read as a count keep the floor;
// - only the chips row is sold by the bag: a bag or size word on any other row (`una bolsa de crema`, a pouch;
//   `una bolsita de salsa`, a to-go bag) keeps the floor, and a COUNT on a chips line names chips, not bags,
//   unless the line says the bag (`dos totopos` keeps the floor; `dos bolsitas de papitas` is two bags);
// - English `cream` alone, `light cream` and heavy, whipping or double cream are a 15 g label group (refute-es5,
//   read-only SQL 2026-12-08: heavy cream n=141 at 15/15/15 g, light cream n=15 at 15 g), not this 30 g row:
//   the line must say crema, or sour, clotted or Mexican cream.
// s490 BARE-SNACK-FLOOR: two SNACK rows (saltines, peanuts; sliced bread below) bill ONE serving, and only for a bare
// line: no count, no article that counts (`un`, `una`, `a`), no digit, no bag word. A counted line is the piece table's
// (`dos galletas saladas` = floorPieceGrams() in floor-piece-seed.ts, 3 g a cracker), and `una galleta salada` is one
// cracker, never a serving. These rows carry no energy window: the record-name check alone admits them (every word of the
// record name is a row word), so a record that is another food (`Crema de cacahuate`, `Pan dulce`) keeps the floor.
// Grams = the median label serving of the OFF records whose WHOLE name is the row's word, read-only SQL 2026-12-10
// (seat-snackfloor census3.sql): saltines n=58 (p25 15, p75 16); peanuts n=334 (p25 28, p75 30.8). Sliced bread is the
// exception: its label group (n=263, p25 35, p75 59.6) is WIDER than the 1.5 bar (a label serves one slice or two), so
// the row bills ONE slice, 30 g, the same answer a bare English `bread` gets from the 'bread slice' seed in
// default-count-grams.ts (one slice or two is Diego's call).
// s490 SNACK-FLOOR-2: a COUNTED slice and a counted piece of toast. The sliced-bread row is not bare-only: a slice IS
// its serving, so `un pan de caja` bills one 30 g slice and `dos panes de caja` two (a loaf is a package word the line
// would say). A `pan tostado` row bills a counted piece of the packaged crisp toast (`un pan tostado`, `dos panes
// tostados`), 9 g a piece: the median per-piece label of the OFF toast records in the dry crisp-toast energy band, n=31
// (p25 5.7, p75 27.8: wider than the 1.5 bar, so one piece is Diego's call; the sliced toast-bread band reads 35.8 g),
// read-only SQL 2026-12-11 (seat-snackfloor2 census4.sql); the whole-name `Pan tostado` labels are too few (n=3). It
// carries no energy window: the record name alone admits it (`Pan tostado`, not `Pan tostado con ajo`). A bare `pan
// tostado` reaches a FatSecret record today (fs_default_serving), never this floor; a count above four keeps the floor.
export interface FloorSpoonSeed {
    key: string;
    /** The LINE must name one of these (folded, word-bounded). */
    lineRe: RegExp;
    /** The RECORD name must name one of these (folded, word-bounded). */
    recordRe: RegExp;
    /** The row's own words: every other word of the line and of the record name must be one of them. */
    words: ReadonlySet<string>;
    /** The row is sold by the bag: bag and size words may name it, and a count above one must name the bag. */
    perBag?: boolean;
    /** A bare plural line only: no count, no counting article, no digit (the snack rows). */
    bareOnly?: boolean;
    grams: number;
    /** The record's energy-per-100 g window; a row without one admits on the record name alone. */
    minKcal?: number;
    maxKcal?: number;
}

const w = (s: string): ReadonlySet<string> => new Set(s.split(' '));

export const FLOOR_SPOON_SEEDS: readonly FloorSpoonSeed[] = Object.freeze([
    // n=133 (p25 30, p75 30), median 200 kcal/100 g
    { key: 'crema', lineRe: /\b(crema|(?:sour|clotted|mexican(?:\s+style)?)\s+cream)\b/, recordRe: /\b(crema|cream)\b/,
      words: w('crema cream sour agria acida mexicana mexican espesa fresca natural light salvadorena de mesa style estilo clotted'),
      grams: 30, minKcal: 120, maxKcal: 450 },
    // n=132 (p25 14, p75 15), median 692 kcal/100 g
    { key: 'mayonesa', lineRe: /\b(mayonesa|mayonnaise|mayo)\b/, recordRe: /\b(mayonesa|mayonnaise|mayo)\b/,
      words: w('mayonesa mayonnaise mayo real light classic original regular'),
      grams: 15, minKcal: 300, maxKcal: 800 },
    // n=79 (p25 10, p75 15), median 714 kcal/100 g
    { key: 'mantequilla', lineRe: /\b(mantequilla|butter|margarina|margarine)\b/, recordRe: /\b(mantequilla|butter|margarina|margarine)\b/,
      words: w('mantequilla butter margarina margarine salted unsalted sweet cream sin con sal light spread'),
      grams: 14, minKcal: 500, maxKcal: 800 },
    // n=221 (p25 14, p75 15), median 809 kcal/100 g
    { key: 'aceite', lineRe: /\b(aceite|oil)\b/, recordRe: /\b(aceite|oil)\b/,
      words: w('aceite oil de oliva olive extra virgin virgen vegetable vegetal canola soybean soya maiz corn sunflower girasol avocado aguacate cooking pure coconut coco'),
      grams: 15, minKcal: 700, maxKcal: 900 },
    // n=99 (p25 18, p75 20), median 250 kcal/100 g
    { key: 'mermelada', lineRe: /\b(mermelada|jam|jelly|preserves?)\b/, recordRe: /\b(mermelada|jam|jelly|preserves?)\b/,
      words: w('mermelada jam jelly preserve preserves de fresa strawberry grape uva durazno peach apricot chabacano zarzamora blackberry raspberry frambuesa pina pineapple mango guayaba guava naranja orange fruit spread'),
      grams: 20, minKcal: 120, maxKcal: 320 },
    // n=167 (p25 20, p75 21), median 310 kcal/100 g
    { key: 'miel', lineRe: /\b(miel|honey)\b/, recordRe: /\b(miel|honey)\b/,
      words: w('miel honey de abeja pure pura raw natural organic organica clover wildflower'),
      grams: 21, minKcal: 260, maxKcal: 340 },
    // n=307 (p25 29.5, p75 33), median 33 kcal/100 g
    { key: 'salsa', lineRe: /\bsalsa\b/, recordRe: /\bsalsa\b/,
      words: w('salsa verde roja rojo mexicana picante mild medium hot casera taquera de chile molcajete fresca pico gallo tomatillo red green chunky chipotle garlic ajo habanero jalapeno'),
      grams: 30, minKcal: 10, maxKcal: 150 },
    // n=571 (p25 28, p75 32.3), median 520 kcal/100 g. `papas` alone is a potato: the line must say chips.
    { key: 'papitas', lineRe: /\b(papitas|chips|totopos|crisps|papas fritas)\b/, recordRe: /\b(papitas|papas|chips|totopos|crisps)\b/,
      words: w('papitas papas fritas chips totopos crisps potato tortilla de maiz corn sal salt sea classic original natural'),
      perBag: true,
      grams: 28, minKcal: 430, maxKcal: 600 },
    // s490 BARE-SNACK-FLOOR. n=58 (p25 15, p75 16). Plural only: `galleta salada` is one cracker.
    { key: 'galletas saladas', lineRe: /\b(galletas saladas|saladitas|saltines|saltine crackers|soda crackers)\b/,
      recordRe: /\b(galletas?|saladas?|saladitas|saltines?|crackers?)\b/,
      words: w('galletas galleta saladas salada saladitas saltines saltine crackers cracker soda de integrales integral clasicas classic original'),
      bareOnly: true, grams: 15 },
    // s490 BARE-SNACK-FLOOR. One slice: the 'bread slice' seed's 30 g (the label group is wider than the bar).
    { key: 'pan de caja', lineRe: /\b(pan(?:es)? de caja|pan(?:es)? de molde|pan blanco|pan integral|sliced bread|white bread|sandwich bread)\b/,
      recordRe: /\b(pan|bread)\b/,
      words: w('pan panes de caja molde blanco integral bread sliced white sandwich whole wheat'),
      grams: 30 },
    // s490 BARE-SNACK-FLOOR. n=334 (p25 28, p75 30.8). Plural only: `cacahuate` alone is one nut.
    { key: 'cacahuates', lineRe: /\b(cacahuates|cacahuetes|peanuts|mani)\b/,
      recordRe: /\b(cacahuates?|cacahuetes?|peanuts?|mani)\b/,
      words: w('cacahuates cacahuate cacahuetes cacahuete peanuts peanut mani con chile y limon japoneses enchilados salados tostados sal salt salted roasted dry de'),
      bareOnly: true, grams: 28 },
    // s490 SNACK-FLOOR-2: one piece of packaged crisp toast, counted.
    { key: 'pan tostado', lineRe: /\bpan(?:es)? tostados?\b/, recordRe: /\bpan(?:es)? tostados?\b/,
      words: w('pan panes tostado tostados integral clasico blanco de trigo multigrano'),
      grams: 9 },
]);

/** The largest count billed as spoons or bags; above it the line keeps the floor. */
export const FLOOR_SPOON_MAX_COUNT = 4;

// Words a line may carry besides the row's own words: a count, an article, a hedge.
const FLOOR_SPOON_LINE_WORDS = new Set([
    'a', 'an', 'one', 'two', 'three', 'four', 'some', 'of', 'little', 'bit', 'my',
    'un', 'una', 'uno', 'unos', 'unas', 'dos', 'tres', 'cuatro', 'de', 'del', 'poco', 'poquito', 'poquitito', 'mi',
]);
// A bag, and the words that size it: a perBag row's line only.
const FLOOR_SPOON_BAG_WORDS = new Set(['bag', 'bags', 'bolsa', 'bolsas', 'bolsita', 'bolsitas']);
const FLOOR_SPOON_SIZE_WORDS = new Set(['small', 'chica', 'chico', 'pequena']);
// Words a bareOnly row's line may carry besides its own words: no count and no article that counts one.
const FLOOR_SPOON_BARE_WORDS = new Set(['some', 'of', 'my', 'unos', 'unas', 'de', 'del', 'poco', 'poquito', 'mi', 'mis']);

function spoonFold(text: string): string {
    return (text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function wordsOf(text: string): string[] {
    return text.split(/[^a-z0-9]+/).filter((x) => x !== '');
}

export interface FloorSpoonInput {
    servingTier: string | undefined;
    qty: number;
    rawLine: string;
    foodName: string;
    kcalPer100g: number | null;
}

/** qty x the row's measured spoon or bag weight for a condiment or chips the floor billed a flat 100 g, else null. */
export function floorSpoonGrams(input: FloorSpoonInput): { grams: number; key: string } | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    const { servingTier, qty } = input;
    if (servingTier !== 'count_unresolved_floor') return null;
    if (!Number.isInteger(qty) || qty < 1 || qty > FLOOR_SPOON_MAX_COUNT) return null;
    const line = spoonFold(input.rawLine);
    // A count the parser did not read (`pita chips 10` parses qty 1) keeps the floor.
    if (qty === 1 && /\d/.test(line) && !/^\s*1(?![\d.,/])/.test(line)) return null;
    // A percent is not a count.
    if (/\d\s*(?:%|percent\b|pct\b|por\s*ciento\b)/.test(line)) return null;
    const kcal = input.kcalPer100g == null ? NaN : Number(input.kcalPer100g);
    const record = spoonFold(input.foodName);
    const lineWords = wordsOf(line).filter((x) => !/^\d+$/.test(x));
    const recordWords = wordsOf(record);
    for (const seed of FLOOR_SPOON_SEEDS) {
        if (!seed.lineRe.test(line) || !seed.recordRe.test(record)) continue;
        const bagged = seed.perBag === true;
        if (seed.bareOnly === true) {
            // A bare plural: one serving. Any digit or a count above one is the piece table's or keeps the floor.
            if (qty !== 1 || /\d/.test(line)) continue;
            if (!lineWords.every((x) => seed.words.has(x) || FLOOR_SPOON_BARE_WORDS.has(x))) continue;
        } else if (!lineWords.every((x) => seed.words.has(x) || FLOOR_SPOON_LINE_WORDS.has(x)
            || (bagged && (FLOOR_SPOON_BAG_WORDS.has(x) || FLOOR_SPOON_SIZE_WORDS.has(x))))) continue;
        // A count on a chips line counts chips (`dos totopos`), not bags, unless the line names the bag.
        if (bagged && qty > 1 && !lineWords.some((x) => FLOOR_SPOON_BAG_WORDS.has(x))) continue;
        if (!recordWords.every((x) => seed.words.has(x))) continue;
        if (seed.minKcal != null && seed.maxKcal != null
            && (!Number.isFinite(kcal) || kcal < seed.minKcal || kcal > seed.maxKcal)) continue;
        return { grams: Math.round(qty * seed.grams * 10) / 10, key: seed.key };
    }
    return null;
}
