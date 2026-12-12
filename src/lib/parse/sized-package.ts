/**
 * sized-package.ts - a SIZED PACKAGE named with an article is the amount (s481 HALF-2-LITER).
 *
 * MECHANISM. `a 2 liter of root beer`, `a 20 oz bottle of coke`, `half a 2 liter of mountain dew`, `a third of a 12 oz
 * steak`: the line names ONE package by its size, and that size is the amount eaten (times the fraction before it).
 * parseIngredientLine() read none of it: the article (or the fraction word) took the quantity slot, so the line parsed as
 * qty 1 (or 0.5) with NO unit and the whole size phrase stayed in the name (`a 2 liter of mountain dew`). Downstream the
 * mapper's AI parse fallback (`looksLikeHasUnit` in map-ingredient-with-fallback.ts) re-parses such a line with a model,
 * but only for `oz|ml|g|cup|tbsp|tsp|lb|floz|serving`, never `liter`/`l`/`pint`/`quart`/`gallon`, and it replaces the
 * parser's fraction wholesale. So the litre family billed the record's own label serving times the fraction (`half a 2
 * liter of mountain dew` = 0.5 x a 355 ml can = 177.5 g; `a 2 liter of root beer` 473 g; `a 2 liter bottle of water`
 * one cup, 237 g), and the fraction-of-a-sized-item lines billed whatever the model drew (`a third of a 12 oz steak`
 * 113.4 g on 6 draws, the whole 340.2 g on 1; MEL, measured 2026-12-05).
 *
 * RULE. A LEADING `[<fraction> [of]] a|an|one <number> <unit> [<container>] [of] <food>` is rewritten to its digit twin
 * `<fraction x number> <unit> <food>`, which the parser already reads (`1 l mountain dew`: qty 1, unit l). The unit
 * is a volume or a mass the unit table owns (normalizeUnitToken() kind `volume` / `mass`) EXCEPT the gram family: `a 30 g
 * protein bar` and `a 20 g protein shake` name a nutrient, not a package (nutrient-claim.ts owns those). The container word
 * (bottle, can, glass, cup, ...) and the `of` are dropped: the size already says how much, and the food is what follows.
 * No new gram number: volume -> grams is the serving layer's own table and density class (`Mountain Dew` reads `beverage`,
 * 1 g/ml; `l` = 1,000 ml).
 *
 * WHAT IT NEVER TOUCHES (each pinned in sized-package.test.ts):
 *   - a line without the article: `2 liter coke`, `2 l of coke`, `20 oz coke` already parse (a number then its unit), and
 *     `2 liter` is never read as a count of 2 of anything: the rule needs `a|an|one` right before the number;
 *   - a count of packages (`2 2 liter bottles of coke`, `two 2 liters of coke`): queued, not this rule;
 *   - a size that is not first (`coca cola 2 litros`, `a double ipa 16 oz`, `una botella de 1 litro de agua`);
 *   - a word between the size and `of` that is not a container (`a 4 oz ramekin of rice pudding`): the rest is not the food;
 *   - a mixed or slashed number after the article (`a 1/2 cup of rice` has its own rules).
 *
 * READERS OF THE PARSE THAT MOVE WITH IT: the mapper's AI parse fallback no longer fires on these lines (a unit is parsed),
 * the fraction-of-one-item rule (fraction-whole-item.ts) never did (it needs no unit). restaurant-brand-fill.ts's
 * measuredAs() calls resolveSizedPackage() first and keeps its old reading (no measure) for these lines, so a chain
 * order's `a 20 oz lemonade` or `a 6 oz sirloin` still takes the chain's fill and never blocks it.
 * Pure. Runs in parseIngredientLine()'s string pre-pass, before resolvePackageMultipliers().
 */

import { normalizeUnitToken } from './unit';

const FRACTIONS: ReadonlyArray<[RegExp, number]> = [
  [/^(?:a |one )?half$/, 1 / 2],
  [/^(?:a |one )?quarter$/, 1 / 4],
  [/^(?:a |one )?third$/, 1 / 3],
  [/^two thirds$/, 2 / 3],
  [/^three (?:quarters|fourths)$/, 3 / 4],
  [/^½$/, 1 / 2], [/^¼$/, 1 / 4], [/^¾$/, 3 / 4], [/^⅓$/, 1 / 3], [/^⅔$/, 2 / 3],
];
const FRACTION_SOURCE = String.raw`(?:a |one )?(?:half|quarter|third)|two thirds|three (?:quarters|fourths)|[½¼¾⅓⅔]|\d+\/\d+|\d*\.\d+`;
// Any word; normalizeUnitToken() decides (one spelling table). Two-word spellings first.
const UNIT_SOURCE = String.raw`fl\.?\s?oz|fluid\s+ounces?|\p{L}+`;
/** Units a nutrient claim is written in (`a 30 g protein bar`): never a package size here. */
const GRAM_FAMILY = new Set(['g', 'mg', 'mcg']);
const CONTAINER_SOURCE = String.raw`bottles?|cans?|jugs?|cartons?|glass(?:es)?|cups?|mugs?|pours?|bags?|box(?:es)?|packages?|packs?|containers?|tubs?|jars?|pouch(?:es)?|tallboys?|growlers?|pitchers?|servings?|portions?`;

const SIZED_PACKAGE_RE = new RegExp(
  String.raw`^(\s*)(?:(${FRACTION_SOURCE})\s+(?:of\s+)?)?(?:a|an|one)\s+(\d+(?:\.\d+)?)\s*-?\s*(${UNIT_SOURCE})(?![\p{L}\d])`
  + String.raw`(?:\s+(?:${CONTAINER_SOURCE})(?![\p{L}\d]))?(?:\s+of)?\s+(?=\p{L})`,
  'iu',
);

function fractionValue(word: string | undefined): number | null {
  if (word == null) return 1;
  const w = word.toLowerCase().replace(/\s+/g, ' ').trim();
  const slash = /^(\d+)\/(\d+)$/.exec(w);
  if (slash) return Number(slash[2]) > 0 ? Number(slash[1]) / Number(slash[2]) : null;
  if (/^\d*\.\d+$/.test(w)) return Number(w);
  for (const [re, v] of FRACTIONS) if (re.test(w)) return v;
  return null;
}

/** `half a 2 liter of mountain dew` -> `1 l mountain dew`; any other line is returned unchanged. */
export function resolveSizedPackage(line: string): string {
  const m = SIZED_PACKAGE_RE.exec(line);
  if (!m) return line;
  const rest = line.slice(m[0].length);
  // `a 4 oz ramekin of rice pudding`: a non-container word, then `of` - the first word is not the food. Keep today's parse.
  if (/^\p{L}+\s+of\b/iu.test(rest)) return line;
  // `a 12 oz can` (nothing after the container but the container): no food named. Keep today's parse.
  if (new RegExp(String.raw`^(?:${CONTAINER_SOURCE})\s*$`, 'iu').test(rest)) return line;
  const rawUnit = m[4].toLowerCase().replace(/\s+/g, ' ').replace(/^fl\.? ?oz$/, 'fl oz').replace(/^fluid ounces?$/, 'fl oz');
  const u = normalizeUnitToken(rawUnit);
  if (u.kind !== 'volume' && u.kind !== 'mass') return line;
  if (GRAM_FAMILY.has(u.unit)) return line;
  const f = fractionValue(m[2]);
  const size = Number(m[3]);
  if (f == null || !(f > 0 && f <= 1) || !(size > 0)) return line;
  return `${m[1]}${Number((f * size).toFixed(3))} ${u.unit} ${rest}`;
}

/*
 * s490 MEASURE-WORD: a Spanish drink whose size FOLLOWS it after `de` is the amount. `una coca de 600` is the Mexican 600 ml
 * bottle, but parseIngredientLine() read the whole line as the name (qty 1, no unit), so the serving layer billed a 100 g
 * floor (deploy 83: `una coca de 600` and `una coca de 355` 100 g, `una coca de 2 litros` 240 g, `un agua de 1 litro` 237 g,
 * `coca de medio` a flatbread). resolveSizedPackage() needs the size FIRST; this is the Spanish order.
 *
 * RULE. A WHOLE line `[un|una|uno] <drink> [<one or two words, never de>] de <size>` is rewritten to `<amount> <unit> <drink ...>`,
 * which the parser already reads (`600 ml coca`, `2 l coca`). <size> is one of:
 *   - a number then a volume unit the unit table owns (`2 litros`, `600 ml`, `1,5 litros`; any number > 0);
 *   - a BARE number 100..1500, read as ml (the bottle and can sizes: 235, 355, 500, 600, 1000); never a bare number under 100
 *     (`una coca de 20` is a price) or over 1500 (`una coca de 2024` is a year);
 *   - `litro` (1 l), `medio` or `medio litro` (0.5 l).
 * <drink> is a closed list of drink nouns (DRINK_HEADS). Food lines never fire: `pan de 3 leches`, `una pizza de 12`,
 * `huevos de 2`, `tacos de 3 quesos`, `sandwich de 2 pisos`, `2 de pollo` (no drink head, or a count before it).
 * s490 MEASURE-COUNT: a COUNT before the drink multiplies the size. `dos cocas de 600` is two 600 ml bottles, but deploy 86
 * billed 710 g (two of the record's 355 ml serving: the count read, the size not). The count (a digit 1..24 or `dos`..`diez`,
 * never `siete`, a brand) opens the line in the article's seat and the drink may be plural (`cocas`, `cervezas`); the line becomes
 * `<count> x <amount> <unit> <drink>`, the package-multiplier form the parser already reads (`2 x 600 ml coca` = 1200 ml).
 * The drink head is written back SINGULAR, the name the article's form already resolves: deploy 86 resolved
 * `2 x 600 ml refrescos` to another record than `600 ml refresco` (s490 refuter, warm nosave).
 * A count of 1 is the article's form.
 * s490 COCA-CONTAINER: a CONTAINER word. `una botella de agua de 1 litro` is one litre, but deploy 87 billed the bottle unit
 * (500 g) and `una botella de coca de 600` one 355 ml serving: the container led, so the drink head was never seen. A
 * `botella(s)` or `lata(s)` then `de` may sit between the article (or count) and the drink, and is dropped (the size says how
 * much). `de vidrio` (the glass bottle) is a size: 355 ml (Diego, 2026-12-10); deploy 87 drew 50, 355 or 369 g on three
 * records for `una coca de vidrio`, by the model's normalization of the whole line.
 * NEVER: a container with no size (`una botella de agua`, `una lata de coca`: their unit rules own them), `de lata` as a size
 * (`una coca de lata`, `3 cocas de lata`: right today, queued), a `de` inside the drink's own name (`jugo de naranja de 500`),
 * anything after the size (`una coca de 600 bien fria`).
 * s490 SIZE-NO-DE: the `de` may be left out when the size is a NUMBER. `una coca 600` and `coca 600` are the 600 ml bottle,
 * but deploy 91 billed 355 or 100 g (`coca 2 litros` 100 g, `coca 1.5 l` 500 g, `agua 1 litro` 237 g): with no `de` the drink
 * head never matched. A digit right after the drink (and its one or two words) now reads like `de <size>`, by the same size
 * rules: a bare number under 100 is still no size, so `coca 2` (a count?) and `coca 20` (a price) are unchanged; `medio`,
 * `litro` and `vidrio` still need their `de`.
 * s490 COCA-GRANDE: `grande` (or `grandes`) right after a SODA is the 500 ml bottle (Diego, 2026-12-11: `una coca grande` = the
 * 500 ml one). Deploy 92 billed the record's own serving: `una coca grande` 355 g, `coca grande` a cocoa record 100 g,
 * `dos cocas grandes` 60 g. The soda heads are every DRINK_HEADS entry but `agua`, `jugo` and `cerveza` (their grande is
 * another size, queued); `chica` and `mediana` are not sizes here.
 * Pure. Runs in parseIngredientLine()'s string pre-pass, right before resolveSizedPackage().
 */
const DRINK_HEADS = String.raw`coca(?:[\s-]?cola)?|cocacola|cola|pepsi|sprite|fanta|squirt|manzanita|7\s?up|refresco|soda|gaseosa|agua|jugo|cerveza`;
const DRINK_COUNT_WORDS = 'dos|tres|cuatro|cinco|seis|ocho|nueve|diez';
const DRINK_COUNT_VALUES: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, ocho: 8, nueve: 9, diez: 10 };
Object.setPrototypeOf(DRINK_COUNT_VALUES, null);
const SPANISH_DRINK_SIZE_RE = new RegExp(
  String.raw`^(\s*)(?:(?:un|una|uno|(\d{1,2}|${DRINK_COUNT_WORDS}))\s+)?(?:(?:botella|lata)s?\s+de\s+)?((?:${DRINK_HEADS}))(s?)((?:\s+(?!de\b)\p{L}+){0,2})\s+(?:de\s+|(?=\d|grandes?\s*$))`
  + String.raw`(?:(\d+(?:[.,]\d+)?)\s*(\p{L}+)?|(medio)(?:\s+(litro))?|(litro)|(vidrio)|(grandes?))\s*$`,
  'iu',
);

/** `una coca de 600` -> `600 ml coca`; `dos cocas de 600` -> `2 x 600 ml coca`; `una botella de agua de 1 litro` -> `1 l agua`;
 * `una coca de vidrio` -> `355 ml coca`; `una coca grande` -> `500 ml coca`; any other line is returned unchanged. */
export function resolveSpanishDrinkSize(line: string): string {
  const m = SPANISH_DRINK_SIZE_RE.exec(line);
  if (!m) return line;
  const [, lead, countWord, drinkHead, , drinkRest, num, unitWord, medio, , litro, vidrio, grande] = m;
  const drink = `${drinkHead}${drinkRest}`;
  const count = countWord == null ? 1 : (DRINK_COUNT_VALUES[countWord.toLowerCase()] ?? Number(countWord));
  if (!(count >= 1 && count <= 24)) return line;
  const head = `${lead}${count > 1 ? `${count} x ` : ''}`;
  if (medio || litro) return `${head}${medio ? 0.5 : 1} l ${drink}`;
  if (vidrio) return `${head}355 ml ${drink}`;
  if (grande) return /^(?:agua|jugo|cerveza)$/i.test(drinkHead) ? line : `${head}500 ml ${drink}`;
  const n = Number(num.replace(',', '.'));
  if (!(n > 0)) return line;
  if (unitWord == null) return n >= 100 && n <= 1500 ? `${head}${n} ml ${drink}` : line;
  const u = normalizeUnitToken(unitWord);
  return u.kind === 'volume' ? `${head}${n} ${u.unit} ${drink}` : line;
}
