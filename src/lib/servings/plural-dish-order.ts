// A PLURAL DISH WITH NO NUMBER IS AN ORDER OF THREE (s487 PLURAL-3; Diego's daily list 2026-12-07, item 85a, default yes:
// "a plural dish with no number (taquitos, tamales) logs an order of 3").
// A bare plural line (`taquitos`, `taquitos dorados`, `tamales`, `unos tacos`) is a qty-1 request with no unit and no digit,
// so buildOffResult() bills one LABEL serving (`bare_plural_serving`: one 15 g piece, two 48 g taquitos), the record's
// package (`tamales` 113 g) or a sibling median: one or two pieces where the user asked for a plate of them.
// Placement: buildOffResult() calls this after floorSpoonGrams() (a floor-tier rung that never fires on a qty-1 dish
// line); it only ever RAISES grams. OFF-only by structure (bareDrinkCupOverride()'s reason): a FatSecret, FDC or
// AiGeneratedFood record never reaches it (`tamales de pollo`, `flautas de pollo`, `enchiladas` on FDC are queued).
// One piece, in this order:
// - the record's OWN label piece (its serving grams / its label count) when the label counts the dish itself
//   (`2 TAQUITOS (96 g)` -> 48 g), or counts generic pieces (`piece`, `pieza`) at or above the row's p10;
// - else the row's seed: the median per-piece grams of OFF labels that count that dish (read-only SQL on the box,
//   2026-12-10, seat s487 plural3 q4: OffFood names naming the dish, a `N <dish|piece|pieza> (G g)` label, N 1-12, G / N;
//   sauces, shells, chips, kits, soups, bowls, cheeses and tortillas removed). n is that record count.
// - TAMAL is owner-ruled: golden n-s429-03 prices `dos tamales de pollo` at [91, 189] g (Diego, 2026-12-01), so a tamal
//   label piece is admitted only inside [45.5, 94.5] g and the seed is the band's middle, 70 g (the OFF median, 113 g,
//   sits above the ruling).
// Guards:
// - isBareUnitlessQty1(): qty 1, no unit, no digit (`3 tacos`, `dos tamales`, `un plato de enchiladas` keep their bill);
// - the LINE starts with the plural dish word (a leading `unos` / `unas` dropped), and what follows is nothing, a Spanish
//   connector (`de`, `con`, `sin`, `al`, `a la`, `en`) or a Spanish dish adjective (`dorados`, `verdes`, `suizas`...), so
//   `una orden de taquitos`, `chicken enchiladas`, `tacos no onions` and `tacos with cheese` keep their bill. A bare
//   one-word line (`tacos`, `enchiladas`) is the same word in English: it moves for every user;
// - the RECORD names the dish and is not a sauce, shell, seasoning, kit, filling, chip, dip, soup or bowl
//   (PLURAL_DISH_NOT_THE_DISH), so `tacos de papa` on a potato bread or `tacos de oreja` on taco shells keep their bill.
export const PLURAL_DISH_COUNT = 3;

export interface PluralDishOrder {
    key: string;
    /** Folded first words of the line. */
    heads: readonly string[];
    /** The RECORD name must match (folded). */
    recordRe: RegExp;
    /** Label unit words (extractLabelServingUnit(), singular) that count this dish. */
    labelWords: readonly string[];
    /** Lowest admitted label piece (a generic-piece label; for tamal every label). */
    lo: number;
    /** Highest admitted label piece; only the owner-ruled tamal row has one. */
    hi: number | null;
    /** One piece when the record's own label does not give one. */
    seed: number;
}

export const PLURAL_DISH_ORDERS: readonly PluralDishOrder[] = Object.freeze([
    // q4: n 72, p10 28.0, median 28.3.
    { key: 'taquito', heads: ['taquitos'], recordRe: /\btaquitos?\b/, labelWords: ['taquito'], lo: 28.0, hi: null, seed: 28.3 },
    // q4: n 73, p10 20.0, median 64.0.
    { key: 'taco', heads: ['tacos'], recordRe: /\btacos?\b/, labelWords: ['taco'], lo: 20.0, hi: null, seed: 64.0 },
    // q4: n 5, p10 71.0, median 78.0 (a small set; the one live record states its own 100 g flauta).
    { key: 'flauta', heads: ['flautas', 'flautitas'], recordRe: /\bflaut(?:a|as|ita|itas)\b/, labelWords: ['flauta', 'flautita'], lo: 71.0, hi: null, seed: 78.0 },
    // q4: n 33, p10 73.9, median 135.0.
    { key: 'enchilada', heads: ['enchiladas'], recordRe: /\benchiladas?\b/, labelWords: ['enchilada'], lo: 73.9, hi: null, seed: 135.0 },
    // q4: n 77, p10 22.9, median 71.0.
    { key: 'empanada', heads: ['empanadas'], recordRe: /\bempanadas?\b/, labelWords: ['empanada'], lo: 22.9, hi: null, seed: 71.0 },
    // q4: n 36, p10 63.0, median 113.0.
    { key: 'quesadilla', heads: ['quesadillas'], recordRe: /\bquesadillas?\b/, labelWords: ['quesadilla'], lo: 63.0, hi: null, seed: 113.0 },
    // Owner band (golden n-s429-03, two tamales [91, 189] g): one tamal 45.5-94.5 g, seed the middle.
    { key: 'tamal', heads: ['tamales'], recordRe: /\btamal(?:es|e)?\b/, labelWords: ['tamal', 'tamale'], lo: 45.5, hi: 94.5, seed: 70 },
]);

/** Label words that count generic pieces, not the dish: admitted at or above the row's `lo`. */
const PLURAL_DISH_GENERIC_PIECE_WORDS = new Set(['piece', 'pieza', 'pc', 'pcs', 'unidad']);

// A record that is a sauce, a shell, a seasoning, a kit or a filling is part of the dish, not a piece of it; a chip, a
// dip, a soup, a bowl, a candy (`Hot tamales`) or a quesadilla cheese is another food that carries the dish's name;
// `mini` / `bites` are another piece. Plurals and the other foods that carry a dish's name in OffFood (refuter s487
// plural3, read-only SQL 2026-12-10: taco blend / taco cheese, taco meat, taco pizza, enchilada burrito, wraps, rolls,
// cups, sticks, jerky, crisps, crackers, pies, casseroles) keep their bill too.
const PLURAL_DISH_NOT_THE_DISH = /\b(sauces?|seasonings?|sazonador|spice|mix(?:es)?|kits?|shells?|filling|relleno|masa|harina|flour|dough|discos?|chips?|totopos|crisps?|crackers?|dips?|soups?|sopa|caldo|consome|bowls?|salad|ensalada|tortillas?|minis?|bites?|snacks?|candy|candies|hot tamales|quesadilla cheese|queso quesadilla|queso para|taco cheese|blend|meat|jerky|sticks?|strips?|pizza|flatbread|burritos?|wraps?|rolls?|cups?|pie|casserole|pasta|skillet|curds?)\b|^salsa\b/;

const PLURAL_DISH_ARTICLE = /^(?:unos|unas)\s+/;
const PLURAL_DISH_TAIL = /^(?:$|(?:de|del|con|sin|al|a la|en)\b|(?:dorad[oa]s|verdes|rojas|rojos|suizas|potosinas|mineras|placeras|fritas|fritos|ahogad[oa]s|caser[oa]s|nortenas|nortenos)\b)/;

function dishFold(text: string): string {
    return (text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface PluralDishOrderInput {
    grams: number;
    /** isBareUnitlessQty1(parsed, rawLine), computed by the caller. */
    bareRequest: boolean;
    rawLine: string;
    foodName: string;
    /** extractLabelServingUnit() of the record's serving description. */
    labelUnitWord: string | null;
    /** The record's serving grams / its label count, or null. */
    perLabelUnitGrams: number | null;
}

/** The plural dish row a line names, or null. Exported for the replay. */
export function pluralDishRowForLine(rawLine: string): PluralDishOrder | null {
    const line = dishFold(rawLine).replace(PLURAL_DISH_ARTICLE, '');
    const sp = line.indexOf(' ');
    const head = sp < 0 ? line : line.slice(0, sp);
    const tail = sp < 0 ? '' : line.slice(sp + 1);
    const row = PLURAL_DISH_ORDERS.find((r) => r.heads.includes(head));
    if (!row || !PLURAL_DISH_TAIL.test(tail)) return null;
    return row;
}

function pieceGrams(row: PluralDishOrder, labelUnitWord: string | null, perPiece: number | null): { grams: number; source: 'label' | 'seed' } {
    if (perPiece != null && perPiece > 0 && labelUnitWord) {
        const word = labelUnitWord.toLowerCase();
        const dishWord = row.labelWords.includes(word);
        const inBand = perPiece >= row.lo && (row.hi == null || perPiece <= row.hi);
        if (dishWord && (row.hi == null || inBand)) return { grams: perPiece, source: 'label' };
        if (PLURAL_DISH_GENERIC_PIECE_WORDS.has(word) && inBand) return { grams: perPiece, source: 'label' };
    }
    return { grams: row.seed, source: 'seed' };
}

/** An order of three pieces of a plural Spanish dish line when the cascade billed less, else null. */
export function pluralDishOrderGrams(input: PluralDishOrderInput): { grams: number; key: string; pieceGrams: number; source: 'label' | 'seed' } | null {
    if (process.env.OFF_BARE_SERVING_GUARD === '0') return null;
    if (!input.bareRequest) return null;
    const row = pluralDishRowForLine(input.rawLine);
    if (!row) return null;
    const record = dishFold(input.foodName);
    if (!row.recordRe.test(record) || PLURAL_DISH_NOT_THE_DISH.test(record)) return null;
    const piece = pieceGrams(row, input.labelUnitWord, input.perLabelUnitGrams);
    const grams = Math.round(PLURAL_DISH_COUNT * piece.grams * 10) / 10;
    if (!(input.grams < grams)) return null;
    return { grams, key: row.key, pieceGrams: piece.grams, source: piece.source };
}
