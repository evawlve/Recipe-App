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
