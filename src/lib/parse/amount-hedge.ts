/**
 * Amount hedge reader: a LEADING `(a) (little) bit of <food>`.
 *
 * "a bit of onion" names no quantity, and `parseIngredientLine()` reads none
 * (qty stays 1, unit stays null), so the bare cascade bills a FULL serving of
 * the food. This reader only DETECTS the hedge; it never touches the parse, the
 * identity or the cache key. The mapper applies the fraction AFTER it has
 * picked a serving (see `mapIngredientWithFallback()` in
 * `mapping/map-ingredient-with-fallback.ts`).
 *
 * Pure, positional, no mapping import (parse imports nothing from mapping).
 * It declines (returns null) when the hedge is not the whole story:
 *  - the remainder has a digit (`a bit of 2 cups of rice`);
 *  - the hedge repeats (`a bit of a little bit of rice`);
 *  - the remainder parses its own quantity or unit (`a bit of a cup of rice`,
 *    `a bit of a dozen eggs`);
 *  - the remainder opens with a quantity word the parser leaves unread
 *    (`a bit of a few almonds`, `a bit of some rice`, `a little bit of a lot
 *    of cheese`): two hedges stacked through an unread quantity are not "a
 *    fraction of a serving".
 *
 * s483 VAGUE-ES: the Spanish hedge words are the same hedge (`un poquito de
 * arroz` billed 150 g of rice, a full serving, where `a bit of chicken` already
 * bills half). Same fraction, same exit, same declines; only the vocabulary is
 * new (HEDGE_ES_RE, UNREAD_QUANTITY_ES_RE). `poco` counts only as `un poco de`:
 * product names start with `poco` (`Poco Loco` tortillas, a `Poco de gallo`
 * salsa). Not here: `chorrito` (a pour, the Spanish `splash`, loose-measures.ts),
 * `pizca` and `pedacito` (a pinch and a piece already bill small amounts).
 * Two Spanish declines English does not need (refute-es6, 2026-12-08):
 *  - the remainder STATES an amount the parser does not read (`un poquito de
 *    arroz, una taza`, `un poco de leche, un vaso`, `un poquito de pan, una
 *    pieza`): the user's words win, so the hedge declines whenever
 *    `amountAssumedFor()` (the wire's own owner of "this line stated no
 *    amount") reads the remainder as stating one;
 *  - without `de`, a degree word follows (`un poquito picante la salsa`,
 *    `poquito a poquito`): the hedge is on the adjective, not the food.
 * The English branch runs exactly the checks it ran before this row.
 */
import { parseIngredientLine } from './ingredient-line';
import { amountAssumedFor } from '@/lib/nlp/amount-assumed';

/** The fraction of the picked serving a hedge bills. Diego's anchor: three user re-logs, all exactly half. */
export const AMOUNT_HEDGE_FRACTION = 0.5;

const HEDGE_RE = /^\s*(?:a\s+)?(?:little\s+)?bit\s+of\s+(?=\p{L})/iu;

/** `un poco de`, `(un|una) poquito|poquitito|tantito (de)` and their feminine forms. Group 1 = the `de` after poquito / tantito. */
const HEDGE_ES_RE = /^\s*(?:un\s+poco\s+de|(?:una?\s+)?(?:poquit(?:it)?[oa]|tantit[oa])(\s+de)?)\s+(?=\p{L})/iu;

/** Quantity words the parser leaves unread when they open the remainder. */
const UNREAD_QUANTITY_RE =
    /^(?:a\s+lot\s+of|lots\s+of|a\s+few|few|several|a\s+couple|couple|(?:a\s+)?pair\s+of|(?:a\s+)?(?:half|third|quarter)\s+of|more|some|each|both|all)\b/iu;

/** The Spanish quantity words that would stack on a Spanish hedge (`un poquito de unos frijoles`, `un poquito más`). */
const UNREAD_QUANTITY_ES_RE =
    /^(?:unos|unas|algunos|algunas|algo|varios|varias|mucho|mucha|muchos|muchas|m[aá]s|todo|toda|todos|todas|cada|(?:un\s+)?par\s+de|(?:la\s+)?mitad|medio|media|bastantes?|hart[oa]s?|demasiad[oa]s?|suficientes?|poc[oa]s?|otr[oa]s?|amb[oa]s|nada|cualquiera?|ning[uú]n[oa]?|doble|triple|bolsas?|paquetes?|raci[oó]n(?:es)?|orden(?:es)?|chorritos?|pizcas?)(?![\p{L}])/iu;

/** After a Spanish hedge WITHOUT `de`: a degree, not an amount (`un poquito picante`, `poquito a poquito`, `tantito y ya`). */
const DEGREE_ES_RE =
    /^(?:a|y|o|con|sin|menos|picante|picos[oa]|dulce|salad[oa]|quemad[oa]|cocid[oa]|crud[oa]|fr[ií][oa]|caliente|tibi[oa]|agri[oa]|amarg[oa]|tarde|temprano|antes|despu[eé]s|cansad[oa]|llen[oa])(?![\p{L}])/iu;

/** The fraction (0.5) when `line` opens with a clean amount hedge, else null. */
export function readLeadingAmountHedge(line: string): number | null {
    if (typeof line !== 'string') return null;
    const en = HEDGE_RE.exec(line);
    const es = en ? null : HEDGE_ES_RE.exec(line);
    const m = en ?? es;
    if (!m) return null;
    const rest = line.slice(m[0].length).trim();
    if (!rest || /\d/.test(rest)) return null;
    if (HEDGE_RE.test(rest)) return null;
    if (UNREAD_QUANTITY_RE.test(rest)) return null;
    if (es && (HEDGE_ES_RE.test(rest) || UNREAD_QUANTITY_ES_RE.test(rest))) return null;
    if (es && !es[1] && !/^un\s+poco\s+de\b/iu.test(es[0].trim()) && DEGREE_ES_RE.test(rest)) return null;
    const p = parseIngredientLine(rest);
    if (!p || p.qty !== 1 || p.multiplier !== 1 || p.unit != null || p.unitHint != null) return null;
    if (es && !amountAssumedFor(rest, p)) return null;
    return AMOUNT_HEDGE_FRACTION;
}
