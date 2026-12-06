/**
 * nutrient-claim.ts - `21 g of protein` written after a food DESCRIBES that food. It is never the amount, and never a
 * food of its own.
 *
 * MECHANISM (s481 Q5, measured 2026-12-05). `a quest bar 21 g of protein` billed 21 g of "Protein", and every logged
 * `a chobani 20 g protein mixed berry yogurt` billed 20 g of yogurt. parseIngredientLine() reads no amount from either
 * (the line does not open with one: qty 1, unit null), so the mapper's AI-parse fallback fires on the `21 g` it finds
 * mid-line (`looksLikeHasUnit`) and takes the model's qty / unit / name: 21 g of `protein`. The segmenter's form for the
 * quest bar was `protein` too, so on the segmented path the bar is lost twice.
 *
 * RULE. A CLAIM is `<number> <g | gr | gram | grams> [of] <nutrient>`, with a food word somewhere before it in the line
 * (so a leading measure, `100g protein shake`, `a 20 g protein yogurt`, `about 30 g of protein`, is never one).
 * - TRAILING (nothing food-like after it): the claim goes, its `with` / `has` too. `a quest bar 21 g of protein` reads
 *   `a quest bar`; `premier protein shake 30g protein, 1g sugar` reads `premier protein shake`; a `per bar` / `each`
 *   right after it goes with it. An amount after it (`oats 5 g fiber 1/2 cup`) is not a food word: the claim goes and
 *   the amount stays (`oats 1/2 cup`). Punctuation the claim leaves behind (`quest bar (21 g of protein)`) goes too.
 * - MID-NAME without `of` (a food word follows): the number and unit go, the nutrient word stays, because it names the
 *   product line: `a chobani 20 g protein mixed berry yogurt` reads `a chobani protein mixed berry yogurt`.
 *   `<food> 20 g of protein <food>` and `<food> with 20 g protein <food>` are left as they are: they can measure a
 *   second food (`protein powder`).
 * - Sugar is a real food people add (`coffee 10 g of sugar`): a sugar claim counts only in a trailing run with another
 *   claim (`20 g protein, 1 g sugar`). `fat free`, `fat-free`, `sugar free` are modifiers, never claims.
 * The segmenter's normalizedForm follows the line: a form that held the claim loses it the same way, and a form left
 * with only nutrient words (`protein`) is dropped, so the mapper names the food from the line.
 *
 * SEAT. mapIngredientWithFallback()'s door, beside respellSpokenTripleZero(): every later stage (the parser, the
 * AI-parse fallback, the cache key, retrieval) reads the described line. The route's MappingEventLog row keeps what the
 * user typed. Pure; returns the input object when nothing moves.
 */

const NUTRIENT = String.raw`(?:protein|fib(?:er|re)|(?:net\s+)?carb(?:ohydrate)?s?|fats?|sugars?)`;
const CLAIM_RE = new RegExp(
    String.raw`(?<![\p{L}\p{N}.])((?:(?:with|has|that\s+has|containing)\s+)?)(\d+(?:\.\d+)?)\s*(?:g|gr|grams?)\.?\s+(of\s+)?(${NUTRIENT})(?![\p{L}\p{N}-])`,
    'giu',
);
/** A nutrient word followed by one of these is a modifier of the next food (`fat free milk`). */
const MODIFIER_AFTER = new Set(['free', 'reduced', 'less', 'low', 'lite', 'light']);
/** Words that are not a food word before a claim: articles, hedges, eating verbs, number words. */
const LEAD_STOP = new Set([
    'a', 'an', 'the', 'some', 'my', 'about', 'around', 'roughly', 'approximately', 'approx', 'like', 'maybe', 'just',
    'i', 'had', 'ate', 'eat', 'have', 'having', 'drank', 'drink', 'of', 'and', 'or', 'plus', 'x',
    'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'half',
]);
/** Words that may follow a trailing claim without making it mid-name (`21 g of protein per bar`). */
const TAIL_OK = new Set(['per', 'each', 'a', 'an', 'in', 'it', 'total', 'serving', 'and', 'only']);
/** What a trailing claim takes with it: `21 g of protein per bar`, `42 g of protein each`. Never a count (`x2`). */
const PER_TAIL = /^\s*(?:per\s+\p{L}+|each|total|in\s+it)(?![\p{L}\p{N}])/iu;
/** An amount after a claim is never the food word that makes it mid-name: `oats 5 g fiber 1/2 cup`, `chicken 40g protein 6 oz`. */
const AMOUNT_AFTER = /\d+(?:[./]\d+)?\s*(?:g|gr|grams?|oz|ounces?|cups?|tbsp|tsp|ml|lbs?|slices?|scoops?|servings?|pieces?)(?![\p{L}\p{N}])/giu;
const tailEnd = (text: string, end: number): number => end + (PER_TAIL.exec(text.slice(end))?.[0].length ?? 0);
const NUTRIENT_ONLY = new RegExp(String.raw`^(?:\s*(?:${NUTRIENT}|high|and|,)(?![\p{L}\p{N}]))*\s*$`, 'iu');

const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}'’&-]+/u).filter(Boolean);
const isFoodWord = (w: string): boolean => /^\p{L}[\p{L}'’&-]+$/u.test(w) && !LEAD_STOP.has(w);

interface Claim { start: number; end: number; strong: boolean; trailing: boolean; bare: boolean; nutrient: string }

function findClaims(text: string): Claim[] {
    const out: Claim[] = [];
    for (const m of text.matchAll(CLAIM_RE)) {
        const start = m.index ?? 0;
        const end = start + m[0].length;
        const nutrient = m[4];
        const after = words(text.slice(end));
        if (after.length > 0 && MODIFIER_AFTER.has(after[0])) continue;
        out.push({ start, end, nutrient, strong: !/^sugars?$/i.test(nutrient), bare: !m[1] && !m[3], trailing: false });
    }
    // TRAILING: no food word after the claim once the claims after it are set aside (`20 g protein 1 g sugar`).
    out.forEach((c, i) => {
        let rest = '';
        let at = tailEnd(text, c.end);
        for (const later of out.slice(i + 1)) { rest += ` ${text.slice(at, later.start)}`; at = tailEnd(text, later.end); }
        rest += ` ${text.slice(at)}`;
        c.trailing = words(rest.replace(AMOUNT_AFTER, ' ')).every(w => TAIL_OK.has(w) || !isFoodWord(w));
    });
    return out;
}

/** The text with its nutrient claims read as descriptions, or the same string when none is found. */
export function stripNutrientClaims(text: string): string {
    const claims = findClaims(text);
    if (claims.length === 0) return text;
    let result = '';
    let from = 0;
    claims.forEach((c, i) => {
        if (!words(text.slice(0, c.start)).some(isFoodWord)) return; // a leading measure, never a claim
        const prev = claims[i - 1];
        const next = claims[i + 1];
        const joined = (a: Claim | undefined, b: Claim | undefined) =>
            a !== undefined && b !== undefined && /^[\s,]*(?:and\s*)?$/i.test(text.slice(a.end, b.start));
        const inRun = (joined(prev, c) && prev!.strong) || (joined(c, next) && next!.strong);
        if (c.trailing || joined(c, next)) {
            if (!c.strong && !inRun) return; // `coffee 10 g of sugar`: the sugar is a food
            result += text.slice(from, c.start).replace(/[\s,]+$/, '');
            from = c.end + (PER_TAIL.exec(text.slice(c.end))?.[0].length ?? 0);
            return;
        }
        if (!c.bare || !c.strong) return; // mid-name `20 g of protein <food>` / `with 20 g protein <food>` may measure a second food
        result += text.slice(from, c.start);
        from = c.end - c.nutrient.length; // keep the nutrient word: it names the product line
    });
    if (from === 0) return text;
    return (result + text.slice(from)).replace(/\(\s*\)/g, ' ').replace(/[\s,:;\u2013\u2014-]+$/u, '')
        .replace(/\s{2,}/g, ' ').replace(/\s+([,.;!?])/g, '$1').trim();
}

/**
 * The line with its nutrient claims read as descriptions, and the segmenter's form to match. The LINE decides: when it
 * does not move, everything comes back as given (the same object).
 */
export function readNutrientClaim<T extends { rawLine: string; normalizedForm?: string; brand?: string }>(typed: T): T {
    const rawLine = stripNutrientClaims(typed.rawLine);
    if (rawLine === typed.rawLine) return typed;
    const form = typed.normalizedForm && stripNutrientClaims(typed.normalizedForm);
    return { ...typed, rawLine, normalizedForm: form && !NUTRIENT_ONLY.test(form) ? form : undefined };
}
