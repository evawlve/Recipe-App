/**
 * price-phrase.ts - `de 20 pesos` written after a food is what the user PAID. It is never the amount, and never part of the
 * food's name.
 *
 * MECHANISM (s490 PRICE-STRIP-ES, measured 2026-12-11). `una coca de 20 pesos` billed 100 g (count_unresolved_floor) on the
 * same record `una coca` bills 355 g (bare_category_default): parseIngredientLine() keeps the whole line as the name, and the
 * bare-request guard (isBareUnitlessQty1() in servings/bare-query-guard.ts) refuses any line holding a digit, so the price's
 * number sent the line to the floor. On other sends the model normalized the whole line to another key (`Coca-Cola`, 355 g;
 * a 500 g package), so deploys 87-89 billed 500, 355 or 100 g for one line.
 *
 * RULE. A TRAILING price phrase is removed: a number then `peso` / `pesos` / `mxn` (`20 pesos`, `de 20 pesos`,
 * `por 20 pesos`, `de a 10 pesos`, `de $20 pesos`), or `$` then a number after `de` / `por` (`de $20`, `por $15`). The
 * number may carry two decimals (`25.50`, `25,50`). The line then reads EXACTLY as its price-free twin (`una coca`).
 * NEVER: a number with no price word, which is a size or a count (`una coca de 600`, `una coca de 2 litros`,
 * `una torta de 50`); a `$` with no `de` / `por` before it (`coffee $5`); a line that is only a price (`20 pesos`), or only
 * a price behind function words (`de 20 pesos`, `una de 20 pesos`: no food is left to read); a price that is not at the end
 * (`una coca de 20 pesos y un pan` on the solo path: a known miss). One trailing `.` or `!` after the price goes with it.
 * The segmenter's normalizedForm follows the line: a form that held the price loses it the same way.
 *
 * SEAT. mapIngredientWithFallback()'s door, beside readNutrientClaim(): every later stage (the parser, the bare guard, the
 * AI normalizer, the cache key, retrieval) reads the price-free line. The route's MappingEventLog row keeps what the user
 * typed, and the route's own parse of the wire quantity is unchanged. Pure; returns the input object when nothing moves.
 */

const NUM = String.raw`\d{1,5}(?:[.,]\d{1,2})?`;
const PRICE_PHRASE_RE = new RegExp(
    String.raw`\s+(?:(?:(?:de|por)\s+(?:a\s+)?)?\$?\s*${NUM}\s*(?:pesos?|mxn)|(?:de|por)\s+(?:a\s+)?\$\s*${NUM})\s*[.!]?\s*$`,
    'iu',
);

/** What a lone price leaves when only function words stood before it (`de 20 pesos` -> `de`): no food, so no strip. */
const NO_FOOD_RE = /^(?:(?:de|del|por|a|al|el|la|los|las|un|una|uno|unos|unas|y|con|son|x|media|medio|mitad)\s*)+$/iu;

/** `una coca de 20 pesos` -> `una coca`; any other text is returned unchanged. */
export function stripPricePhrase(text: string): string {
    const out = text.replace(PRICE_PHRASE_RE, '');
    return out !== text && /\p{L}/u.test(out) && !NO_FOOD_RE.test(out.trim()) ? out : text;
}

/** The line with its trailing price removed, and the segmenter's form to match. When the line does not move, the same object. */
export function readPricePhrase<T extends { rawLine: string; normalizedForm?: string }>(typed: T): T {
    const rawLine = stripPricePhrase(typed.rawLine);
    if (rawLine === typed.rawLine) return typed;
    return { ...typed, rawLine, normalizedForm: typed.normalizedForm && stripPricePhrase(typed.normalizedForm) };
}
