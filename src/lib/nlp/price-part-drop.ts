/**
 * price-part-drop.ts - s490 PRICE-ITEM: a price the segmenter cut off as an item of its own (`20 pesos`) is no food.
 *
 * MECHANISM (live probes, deploy 90, 2026-12-11). A line of more than six words reaches the AI segmenter, and when a
 * size stands between the food and its price the segmenter can cut the price off as its own item:
 * `una coca de 600 de 20 pesos` -> `una coca de 600` + `20 pesos` (a new AI estimate with an empty panel, 2,000 g);
 * `una coca de 2 litros de 35 pesos` -> `una coca de 2 litros` + `35 pesos` (the segmenter's form named a meat the user
 * never typed; a cache hit billed 35 servings of it). The mapper's own strip (stripPricePhrase() in src/lib/mapping/price-phrase.ts,
 * s490 PRICE-STRIP-ES) keeps a line that is ONLY a price by design, so it cannot see this item.
 *
 * RULE. An item is DROPPED when its rawText is only a price - a number then `peso` / `pesos` / `mxn`, or `$` then a
 * number, behind at most the function words `de`, `por`, `a`, `y`, `son`, `en`, with an optional `cada uno` / `c/u`
 * and one trailing `.` or `!` - and at least one item of the line is NOT a price (a line of prices alone is left as the
 * segmenter returned it). The segmenter's normalizedForm is never read: it can name a food the user never typed.
 * s490 PRICE-WORDS widens the same rule: the money words `pesito(s)`, `varo(s)` / `baro(s)`; a Spanish number word for
 * the number (`veinte pesos`, `treinta y cinco pesos`; never `un` / `una`: `un peso` stays out); a thousands group
 * (`2,000 pesos`); the lead words `con`, `unos`, `total` (`unos 20 pesos`, `en total 50 pesos`); a trailing `en total`;
 * one trailing `,` or `?`. A number word or a money word ALONE is still no price (`veinte`, `pesitos`).
 * NEVER: a number with no price word (`600`, `2 litros`: a size or a count); a price with a food in it (`20 pesos de
 * tacos`, `tacos de 20 pesos`: the mapper's strip owns a trailing price); a bare number.
 *
 * PASS ORDER. Right after dropSeasoningParts(), before every pass that reads an item's words (the fold could join a
 * price to the item before it as a quantity). The SegmentationCache keeps the undropped answer: no SEG_PARSER_VERSION bump.
 * A drop removes an item, so no re-cap is needed. Pure; never mutates its input; untouched items are the same objects.
 */

const NUM = String.raw`(?:\d{1,3}(?:[.,]\d{3})+|\d{1,5})(?:[.,]\d{1,2})?`;
/** One Spanish number word, 2 to 999 and `mil` (`un` / `uno` only after `y`: `treinta y un pesos`). */
const WORD = String.raw`(?:dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci(?:s[eé]is|siete|ocho|nueve)`
    + String.raw`|veinte|veinti(?:[uú]n|uno|d[oó]s|tr[eé]s|cuatro|cinco|s[eé]is|siete|ocho|nueve)|treinta|cuarenta|cincuenta|sesenta|setenta`
    + String.raw`|ochenta|noventa|cien|ciento|doscientos|trescientos|cuatrocientos|quinientos|seiscientos|setecientos|ochocientos|novecientos|mil)`;
const NUM_WORDS = String.raw`${WORD}(?:\s+(?:y\s+(?:un|uno)\b|(?:y\s+)?${WORD}))*`;
const MONEY = String.raw`(?:pesos?|pesitos?|[vb]aros?|mxn)`;
const PRICE_ONLY_RE = new RegExp(
    String.raw`^(?:(?:de|por|a|y|son|en|con|unos|total)\s+)*(?:\$\s*${NUM}(?:\s*${MONEY})?|${NUM}\s*${MONEY}|${NUM_WORDS}\s+${MONEY})`
    + String.raw`(?:\s+(?:cada\s+un[oa]|c/u|en\s+total))?\s*[.,!?]?$`,
    'iu',
);

export interface PriceDrop {
    /** Index in the input array of the dropped item. */
    index: number;
    /** The dropped item's rawText. */
    rawText: string;
}

/** True when the text is only a price (`20 pesos`, `de $35`, `$20 c/u`). */
export function isPriceOnly(text: string): boolean {
    return PRICE_ONLY_RE.test(text.trim());
}

/** Drops the price-only items of a split that holds at least one other item. */
export function dropPriceParts<T extends { rawText: string }>(items: T[]): { items: T[]; drops: PriceDrop[] } {
    const price = items.map(it => isPriceOnly(it.rawText));
    if (!price.some(Boolean) || price.every(Boolean)) return { items, drops: [] };
    const drops: PriceDrop[] = [];
    const out: T[] = [];
    items.forEach((it, index) => {
        if (price[index]) drops.push({ index, rawText: it.rawText });
        else out.push(it);
    });
    return { items: out, drops };
}
