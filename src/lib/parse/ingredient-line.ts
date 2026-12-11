import { parseQuantityTokens } from './quantity';
import { normalizeUnitToken, convertUnit, HEDGEABLE_UNIT_SOURCE, SPANISH_UNIT_TOKENS } from './unit';
import { extractQualifiers, extractQualifiersFromParentheses } from './qualifiers';
import { extractUnitHint } from './unit-hint';
import { expandUnitAbbreviation, expandLeadingAbbreviation } from './unit-abbreviations';
import { resolveArticleMeasureNouns, resolveLoosePourMeasures } from './loose-measures';
import { resolveCountTag, splitTrailingCountTag } from './count-tag';
import { resolveSizedPackage, resolveSpanishDrinkSize } from './sized-package';
import { isDigitBrandToken, matchDigitBrandTokens } from '../mapping/digit-brands';
import { detectBrandInQuery } from '../mapping/brand-detector';
import { isIdentityWholePhrase } from '../mapping/normalization-rules';
import { foldSpanishDiminutive, foldSpanishDiminutives, isSpanishLine, SPANISH_EXCLUDED_WORDS, SPANISH_MARKER_WORDS, SPANISH_STRONG_NOUNS } from '../mapping/spanish-detect';

/**
 * Flavor/product words that mark "rocket" as part of a branded product name
 * (e.g. "rocket pop", a red-white-and-blue popsicle flavor) rather than the
 * British produce term for arugula.
 */
const ROCKET_FLAVOR_ADJACENT = new Set([
  'pop', 'pops', 'popsicle', 'popsicles', 'freeze', 'fuel', 'blast', 'candy',
]);

/**
 * Apply the British "rocket" -> "arugula" produce synonym, guarded against
 * branded/flavor contexts. Returns the line unchanged when the query names a
 * known brand (the whole line is a product name, not produce), and keeps
 * "rocket <flavor-word>" intact ("rocket pop"). Genuine produce phrasing
 * ("rocket salad", "wild rocket", "rocket leaves") is rewritten as before.
 */
export function guardedRocketToArugula(text: string): string {
  if (!/\brocket\b/i.test(text)) return text;
  // A brand anywhere in the line means "rocket" is almost certainly a product
  // or flavor name, not the salad green — leave it untouched.
  if (detectBrandInQuery(text).isBranded) return text;
  return text.replace(/\brocket\b(\s+([a-z]+))?/gi, (match, _spaceWord, nextWord) => {
    if (nextWord && ROCKET_FLAVOR_ADJACENT.has(nextWord.toLowerCase())) {
      return match; // "rocket pop"/"rocket popsicle" flavor — keep as-is
    }
    // Preserve whatever trailing word/space the regex captured after "rocket".
    return 'arugula' + match.slice('rocket'.length);
  });
}

export type ParsedIngredient = {
  qty: number;
  multiplier: number;
  unit?: string | null;
  rawUnit?: string | null;
  name: string;
  notes?: string | null;
  qualifiers?: string[];
  unitHint?: string | null;
  isEstimatedQuantity?: boolean;  // True when qty is AI-estimated (e.g., "to taste" -> 1 tsp)
};

function resolvePackageMultipliers(line: string): string {
  // Pattern to match: qty1 [delimiter] ( qty2 unit ) [package_type]
  // e.g. 1/2 (12 oz) package, 2 x 15-ounce cans, 3 (4 oz) containers, 2 15 oz cans
  //
  // TWO GUARDS, both load-bearing — removing either one reopens a live defect:
  //
  //   (a) `(?:\s*[-x×*(]\s*|\s+)` — the qty1/qty2 separator is REQUIRED. It used to
  //       be `\s*[-x×*(\s]?\s*`, fully optional, so a single contiguous number was
  //       split against itself: "100" became qty1="10" x qty2="0" = 0.
  //
  //   (b) the trailing `\b` after the container alternation. Without it, `can`
  //       matched the first three letters of `canned`/`cantaloupe`/`candy`/`canola`,
  //       `bag` matched `baguette`, `box` matched `boxed`, `bottle` matched
  //       `bottled`, `tub` matched `tube`.
  //
  // Together they billed silently wrong. "100g canned tuna in water" parsed as
  // { qty: 0, unit: null, name: "gned tuna in water" } — a garbage name that
  // poisons deriveMustHaveTokens, plus qty 0 that starves serving selection.
  // Live examples: "150g cantaloupe" -> "gtaloupe", "100g candy" -> "gdy",
  // "340g bottled water" -> "gd water", "30g packet oatmeal" -> 0 g.
  //
  // Each guard alone is insufficient: (a) alone still corrupts "100g cans of tuna";
  // (b) alone still corrupts "2 15 oz canned tomatoes". Keep both.
  const packageRegex = /\b(\d+(?:\s+(?:and\s+)?\d+\/\d+|\/\d+|\.\d+)?)(?:\s*[-x×*(]\s*|\s+)(\d+(?:\/\d+|\.\d+)?)\s*-?(oz|ounce|ounces|g|gram|grams|ml|milliliter|milliliters|floz|fl\s*oz|fluid\s*oz|fluid\s*ounces?|lb|lbs|pound|pounds|kg|kgs|kilo|kilos|kilogram|kilograms)\b(?:\s*\))?\s*(?:cans|can|packages|package|containers|container|pouches|pouch|boxes|box|bags|bag|bottles|bottle|packets|packet|envelopes|envelope|sachets|sachet|jars|jar|tubs|tub|cartons|carton)\b/gi;

  return line.replace(packageRegex, (match, qty1Str, qty2Str, unit) => {
    const qty1 = parseFraction(qty1Str);
    if (qty1 === 1) {
      return match; // Do not resolve if quantity is 1 to preserve package count structure (e.g. 1 (14 oz) can)
    }
    const qty2 = parseFraction(qty2Str);
    const product = qty1 * qty2;
    const formattedProduct = Number(product.toFixed(3));
    return `${formattedProduct} ${unit}`;
  });
}

function parseFraction(str: string): number {
  const trimmed = str.trim().toLowerCase();
  if (trimmed.includes('and')) {
    const parts = trimmed.split(/\s+and\s+/);
    return parseFraction(parts[0]) + parseFraction(parts[1]);
  }
  if (trimmed.includes(' ') && trimmed.includes('/')) {
    const parts = trimmed.split(/\s+/);
    return parseFraction(parts[0]) + parseFraction(parts[1]);
  }
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/');
    const num = parseFloat(parts[0]);
    const den = parseFloat(parts[1]);
    if (!isNaN(num) && !isNaN(den) && den !== 0) {
      return num / den;
    }
  }
  const parsed = parseFloat(trimmed);
  return isNaN(parsed) ? 1 : parsed;
}

/**
 * Tokens classified as count units that are really HINTS about the food, not
 * portions ("3 egg whites" — `white` describes the egg, it is not a measure).
 *
 * Hoisted to module scope because `parseIngredientLine()` consumes count units
 * at THREE separate sites and two of them carried byte-identical private copies
 * of this list. A hint added to one copy and not the other silently changes
 * behaviour depending on which site a given line happens to reach.
 */
const POSSIBLE_UNIT_HINTS = [
  'cloves', 'clove', 'leaves', 'leaf', 'yolks', 'yolk',
  'whites', 'white', 'sheets', 'sheet', 'stalks', 'stalk',
];

// `egg` leading a unit-less line is almost always an ADJECTIVE naming a
// product ("egg noodles", "egg salad sandwich", "egg drop soup"), not a count
// of eggs: 16 of the 17 `egg `-leading corpus seeds are adjectival, and eating
// the word bills ~50 g whatever the food is AND drops `egg` from the derived
// cache key ("egg salad sandwich" -> key "salad sandwich"). Same defect shape
// as `whole` (#242), commoner word. The EXCEPTION is the egg-part lines
// ("egg whites", "egg yolk"): there the count-unit reading is load-bearing —
// extractUnitHint()'s egg-scoped 'white'/'yolk' gates rebuild name='egg' from
// the consumed unit, and suppressing it would push those lines into the
// token-side white-hint path that produces the "pasteurized egg whites" ->
// "pasteurized white" misroute (a separate, unfixed mechanism). The denylist
// is exactly the egg-part subset of POSSIBLE_UNIT_HINTS, kept a separate
// const: the hint list also carries cloves/leaves/etc., which must NOT exempt.
// Owner: sync-docs/reports/2026-08-09_egg-is-eaten-as-a-count-unit.md.
const EGG_PART_TOKENS = new Set(['white', 'whites', 'yolk', 'yolks']);
function leadingEggIsAdjectival(mergedTokens: string[]): boolean {
  if (mergedTokens.length < 2) return false;           // bare "egg"/"eggs" keep the count reading
  const t0 = mergedTokens[0].toLowerCase();
  if (t0 !== 'egg' && t0 !== 'eggs') return false;     // an explicit qty ("2 eggs", "3 egg whites")
                                                       // puts a number at [0] -> unaffected
  return !EGG_PART_TOKENS.has(mergedTokens[1].toLowerCase());
}

// Leading hedge words that a prose log puts IN FRONT of the quantity: "about 1
// cup of egg whites", "roughly 2 tbsp olive oil", "like 3 eggs". Every arm of
// parseQuantityTokens() reads tokens[0], so a hedge at [0] costs the line its
// quantity AND its unit (name becomes "about 1 cup of"), and the mapper then
// spends a `parse` model call to recover what the line already said.
//
// The strip is POSITIONAL and NUMBER-GATED: only mergedTokens[0], and only when
// the owner (parseQuantityTokens) recognises the rest as opening with a
// quantity. That keeps "about time seasoning" (no number follows) and every
// food whose name merely contains one of these words intact, and it keeps
// `roughly` in QUALIFIERS for "roughly chopped" — no number follows, so the
// strip never sees it. Not a numeric regex: the owner decides what a quantity
// is (word numbers, fractions, ranges), so the two cannot drift apart.
//
// Lives here, not in quantity.ts: parseQuantityTokens() has a second consumer
// (build-fatsecret-result.ts runs it on FatSecret serving descriptions) that
// must not learn to swallow leading words.
// Owner: mobile sync-docs/reports/2026-08-17_the-prose-log-is-clean-at-the-split-and-lost-at-the-portion.md §2.
const LEADING_HEDGES = new Set([
  'about', 'around', 'roughly', 'approximately', 'approx',
  'nearly', 'almost', 'like', 'maybe',
]);
function leadingHedgePrecedesQuantity(mergedTokens: string[]): boolean {
  if (mergedTokens.length < 2) return false;
  if (!LEADING_HEDGES.has(mergedTokens[0].toLowerCase())) return false;
  return parseQuantityTokens(mergedTokens.slice(1)) !== null;
}

// The partitive "of" in "<portion> of <food>" belongs to the MEASURE, not to
// the food: once the unit token is consumed the "of" is a leftover that lands
// at the front of `parsed.name`. That name is the search query
// (preflightIngredientLine -> normalizeIngredientName -> gatherCandidates) AND
// the input to canonicalizeCacheKey(), which sorts and singularises with no
// stopword list — so the stray token survives into the FoodMapping key and
// forks the cache ("of bacon" -> key "bacon of", a different row from "bacon").
// It also breaks preflight's zero-calorie fast path, a whole-string
// ZERO_CALORIE_INGREDIENTS.includes(baseName) test: "1 cup of water" arrives as
// "of water" and misses it.
//
// Two guards, both load-bearing:
//   - AT MOST ONE. A single non-looping skip, so "1 cup of cream of wheat"
//     keeps the food's own "of" ("cream of wheat", not "cream wheat").
//   - ONLY WITH A FOLLOWER. "2 slices of" is a truncated line with no food in
//     it; skipping there would empty the name and change what the line means.
//
// Hoisted because parseIngredientLine() consumes units at several independent
// sites and only two of them carried this skip inline — the same
// copy-drift shape as POSSIBLE_UNIT_HINTS above.
function consumePartitiveOf(tokens: string[], i: number): number {
  if (i >= tokens.length) return i;
  // C6970 D29: `de`/`del` is the Spanish `of`, but ONLY directly after a Spanish unit word
  // (SPANISH_UNIT_TOKENS): `1 can del monte corn` and `2 oz de cecco spaghetti` keep their brand.
  const t = tokens[i].toLowerCase();
  const es = (t === 'de' || t === 'del') && i > 0 && SPANISH_UNIT_TOKENS.has(tokens[i - 1].toLowerCase());
  if (t !== 'of' && !es) return i;
  if (i + 1 >= tokens.length) return i;   // "2 slices of" — nothing follows
  return i + 1;
}

// Indefinite article standing in for the quantity: "a slice of texas toast",
// "a handful of almonds", "an ounce of cheese". Every arm of
// parseQuantityTokens() reads tokens[0] and none of them reads a bare article,
// so the article costs the line its unit exactly as a leading hedge did — the
// unit is demoted to a unitHint (or left in the name outright) and the name
// comes back as "a of texas toast".
//
// Same POSITIONAL + OWNER-GATED discipline as leadingHedgePrecedesQuantity
// above: only mergedTokens[0], and only when the unit table (normalizeUnitToken,
// the owner of what a measure word is) recognises what follows as a real
// portion. That keeps "a couple of eggs" (couple is not a unit — quantity.ts
// owns that line and reads it as 2) and every food merely containing the word.
// Deliberately NOT global: "half a cup of rice" puts the article at [1], and
// that shape has its own one-slot-later rule (normalizeFractionalMeasure below).
//
// Unlike the hedge strip this REMOVES the token rather than advancing `i`: the
// three decide-once reads below (wholeIsIdentity, eggIsAdjectival,
// startsWithUnit) all read mergedTokens[0] literally, and the whole point here
// is that they must see the UNIT. Once they do, startsWithUnit turns true and
// the partitive skip already living in that branch handles the "of" for free.
/**
 * The number words `parseQuantityTokens()` reads as quantities — the keys of its
 * function-local `WORD_NUMBERS` map. Restated here rather than exported from
 * quantity.ts on purpose: this guard must fire on exactly the tokens that
 * function would consume, so the two lists being separate is the bug, not the
 * design. `__tests__/word-number-brand.test.ts` holds the two together in both
 * directions: it reads both literals and asserts they name the same words, that
 * `parseQuantityTokens()` consumes every member of this set as a count, and that
 * `matchWordNumberBrandTokens()` keeps every `WORD_NUMBERS` key out of the
 * quantity parse when a multi-token brand opening with it is detected.
 * NOT covered: `parseQuantityTokens()` also consumes `half`, `quarter` and
 * `third` through its separate `wordFractions` map, and this set holds none of
 * them, so a brand opening with one would still lose that word (no brand in
 * `brand-lexicon.json` or `brand-detector.ts` does, 2026-09-14; Lane A S50 report).
 */
const QUANTITY_WORD_NUMBERS = new Set([
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'dozen', 'couple', 'few',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
  'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred',
]);

/**
 * Returns how many tokens starting at `startIdx` form a detected MULTI-token
 * brand whose first token is a quantity word (0 when none do) — the "five
 * guys" / "two good" / "six star" class.
 *
 * `detectedBrand` is the line-level detection, passed in rather than re-run:
 * the lexicon already knows these brands, so the only question here is whether
 * the brand it found actually STARTS at `startIdx` and opens with the number
 * word. A single-token brand can never qualify, which is what leaves the
 * genuine count in `one bar birthday cake` alone.
 */
function matchWordNumberBrandTokens(
  tokens: string[],
  startIdx: number,
  detectedBrand: string | null
): number {
  if (!detectedBrand || startIdx >= tokens.length) return 0;
  const brandTokens = detectedBrand.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (brandTokens.length < 2) return 0;
  if (!QUANTITY_WORD_NUMBERS.has(brandTokens[0])) return 0;
  if (startIdx + brandTokens.length > tokens.length) return 0;
  for (let k = 0; k < brandTokens.length; k++) {
    if (tokens[startIdx + k].toLowerCase() !== brandTokens[k]) return 0;
  }
  return brandTokens.length;
}

/**
 * The unit-map members that name a PART of a plant or animal rather than a
 * container or a portion. Every one of them is an ordinary noun that can open
 * a product name — `crown royal`, `breast`, `strip steak` — which containers
 * (`can`, `bottle`, `scoop`, `bar`) are not: nobody sells a product called
 * "Scoop Something".
 *
 * That asymmetry is why P1(c) below is scoped to this list. A leading `scoop`
 * on a brand-led line ("scoop optimum nutrition whey") really is a measure and
 * must keep parsing as one; a leading `crown` ("crown royal") is the whisky.
 */
const PRODUCE_ANATOMY_UNITS = new Set([
  'bunch', 'bunches', 'head', 'heads', 'stalk', 'stalks', 'sprig', 'sprigs',
  'clove', 'cloves', 'leaf', 'leaves', 'ear', 'ears', 'rib', 'ribs',
  'bulb', 'bulbs', 'crown', 'crowns', 'floret', 'florets', 'strip', 'strips',
  'breast', 'breasts', 'thigh', 'thighs',
]);

const LEADING_ARTICLES = new Set(['a', 'an']);
function leadingArticlePrecedesUnit(mergedTokens: string[]): boolean {
  if (mergedTokens.length < 2) return false;
  if (!LEADING_ARTICLES.has(mergedTokens[0].toLowerCase())) return false;
  const next = normalizeUnitToken(mergedTokens[1]);
  return next.kind === 'mass' || next.kind === 'volume' || next.kind === 'count';
}

// C6970 D30: a leading Spanish numeral directly before a Spanish unit word becomes its digit, IN PLACE, so
// `dos tazas de leche` reads exactly as `2 tazas de leche`. Gated on SPANISH_UNIT_TOKENS: noun-led lines
// (`dos huevos`) are rewriteSpanishCountBeforeNoun()'s (s457 P4); `tres leches` and `pieza` are not touched. NOT `siete` (a single-token brand;
// detectBrandInQuery() reads the pre-rewrite line, so parity would break on brandLed).
// s459 ES-ART: `un/una/uno` ARE rewritten to `1` here, before a unit word only: the article is the line's only quantity, and
// left in place it costs the unit (`una cucharada de crema de cacahuate` billed the 588 g jar, 3,457 kcal, where `1 cucharada`
// bills 16 g). The Spanish twin of leadingArticlePrecedesUnit(). Before a NOUN they stay untouched (pd-p4: `una manzana`).
const SPANISH_NUMERAL_DIGITS: Record<string, string> = {
  dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', ocho: '8', nueve: '9', diez: '10',
  media: '0.5', medio: '0.5',
  un: '1', una: '1', uno: '1',
};
Object.setPrototypeOf(SPANISH_NUMERAL_DIGITS, null); // s483 PROTO-KEY: a user word never reads an inherited key
// s459 rf-esart: `una botella de 600 ml de coca cola` names its OWN measure after the unit word, so the article stays untouched
// there: base bills the in-name volume (cold: 600 g, 473 g, 372 g) where the unit bills the record's package (500 g, 355 g, 900 g).
// Article only: the numeral-led form (`dos botellas de 600 ml`, #630) is unchanged.
const SPANISH_ARTICLE_ONE: ReadonlySet<string> = new Set(['un', 'una', 'uno']);
function articleNamesOwnMeasure(first: string, t: string[]): boolean {
  if (!SPANISH_ARTICLE_ONE.has(first)) return false;
  let i = 2;   // skip a `de`/`del` and a `(` (the tokenizer splits parentheses off): `una taza (240 ml) de leche`
  while (i < 4 && t[i] !== undefined && (t[i] === '(' || /^(de|del)$/i.test(t[i]))) i += 1;
  return t[i] !== undefined && /^\d+(?:[.,]\d+)?[a-z]*$/i.test(t[i]);
}
function rewriteSpanishNumeral(mergedTokens: string[], detectedBrand: string | null = null): void {
  if (mergedTokens.length < 2) return;
  const first = mergedTokens[0].toLowerCase();
  const d = SPANISH_NUMERAL_DIGITS[first];
  // s459 ES-YMEDIA (numeral first): `una y media tazas de arroz`, `1 y media tazas` -> `1.5 tazas` (`dos y media tazas` already
  // reads 2.5 through readSpanishCount()). Only a whole number and `y media|medio` directly before a SPANISH_UNIT_TOKENS word.
  const whole = /^\d+$/.test(first) ? Number(first) : (d !== undefined && first !== 'media' && first !== 'medio' ? Number(d) : NaN);
  if (!Number.isNaN(whole) && mergedTokens.length >= 4 && mergedTokens[1].toLowerCase() === 'y'
      && ES_Y_FRACTIONS[mergedTokens[2].toLowerCase()] === 0.5 && SPANISH_UNIT_TOKENS.has(mergedTokens[3].toLowerCase())) {
    mergedTokens.splice(0, 3, String(whole + 0.5));
    return;
  }
  if (d !== undefined && SPANISH_UNIT_TOKENS.has(mergedTokens[1].toLowerCase()) && !articleNamesOwnMeasure(first, mergedTokens)) { mergedTokens[0] = d; return; }
  // s462 ES-TEEN-UNIT: every other count readSpanishCount() reads (11-999, `treinta y dos`, `once`, `quince`) directly before a unit
  // word, so `doce onzas de cerveza` reads as `12 onzas de cerveza`. The noun branch below stopped these at SPANISH_COUNT_STOP_NEXT
  // (`onza`/`litro`, listed there before they were unit words) or SPANISH_COUNT_EXCLUDED (`once`/`quince` are English words; before a
  // unit word they are not). NOT a count that opens a detected brand: detectBrandInQuery() reads every `siete <unit> de ...` as Siete.
  if (d === undefined && !(detectedBrand && foldEs(detectedBrand.trim().split(/\s+/)[0] ?? '') === foldEs(first))) {
    const r = readSpanishCount(mergedTokens);
    if (r && r.consumed < mergedTokens.length && SPANISH_UNIT_TOKENS.has(mergedTokens[r.consumed].toLowerCase())) {
      mergedTokens.splice(0, r.consumed, String(r.qty));
      return;
    }
  }
  rewriteSpanishCountBeforeNoun(mergedTokens, detectedBrand);
}

// s459 ES-YMEDIA: `una taza y media de arroz` is 1.5 cups. The Spanish twin of the English same-unit continuation
// (`a cup and a half of rice`, SAME_UNIT_FRACTIONS in parseIngredientLine()): after a SPANISH_UNIT_TOKENS word, `y media` /
// `y medio` adds 0.5, `y [un] cuarto` 0.25 and `y tres cuartos` 0.75 -- ONLY when `de`/`del` and a word follow the fraction.
// That anchor is the whole food-name guard: `una taza y media luna`, `y media crema`, `y media taza de leche`, `y media
// noche`, `y media docena de huevos` all decline (no `de` after the fraction), and `media luna`/`medianoche`/`half and half`
// never reach it (no unit before the `y`). KNOWN COST, pinned: the anchor admits the `[un] cuarto de <food>` dish names when a unit
// word sits right before the `y` -- `una taza y cuarto de libra` reads 1.25 cups of `libra`, `una taza y un cuarto de pollo` 1.25
// cups of `pollo`. Lines with `y` reach the AI segmenter first, which split or rewrote those in 4 of 4 draws (s459 rf-ymedia).
// MEASURED (s459 pd-ymedia): organic Spanish population 0 (MEL noCache=false, SegmentationCache, s457/s459 organic sets).
const ES_Y_FRACTIONS: Record<string, number> = { media: 0.5, medio: 0.5, cuarto: 0.25 };
Object.setPrototypeOf(ES_Y_FRACTIONS, null); // s483 PROTO-KEY: a user word never reads an inherited key
/** At tokens[k] === `y`: the fraction and the index of the food word after `de`/`del`, or null. */
function spanishFractionAfterY(tokens: string[], k: number): { frac: number; end: number } | null {
  const at = (j: number): string => tokens[j]?.toLowerCase() ?? '';
  if (at(k) !== 'y') return null;
  let j = k + 1;
  let frac: number | undefined;
  if (at(j) === 'tres' && at(j + 1) === 'cuartos') { frac = 0.75; j += 2; }
  else if (at(j) === 'un' && at(j + 1) === 'cuarto') { frac = 0.25; j += 2; }
  else { frac = ES_Y_FRACTIONS[at(j)]; j += 1; }
  if (frac === undefined || (at(j) !== 'de' && at(j) !== 'del') || !/^\p{L}/u.test(at(j + 1))) return null;
  return { frac, end: j + 1 };
}

// s457 P4: a leading Spanish count word before a NOUN becomes its digit, so `dos huevos` parses exactly as `2 huevos`
// (2-999, `N y medio`, `medio/media` = 0.5, `una docena de` = 12, `media docena de` = 6, `un par de` = 2).
// NOT rewritten: un/una/uno (numerically inert; stripping the article moves the ES: key onto worse answers, pd-p4),
// siete (a brand), once and quince (English words: `once upon a farm`, `quince paste`), a numeral that opens a
// detected brand (`dos equis`), a next token in SPANISH_COUNT_STOP_NEXT or `d'…`, and the food names in
// SPANISH_COUNT_STOP_PAIRS (OffFood/FatSecretFood name census). Measurement: s457 pd-p4, carried in this PR's body.
const foldEs = (t: string): string => t.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
const ES_ONES: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
Object.setPrototypeOf(ES_ONES, null); // s483 PROTO-KEY: a user word never reads an inherited key
const ES_TEENS: Record<string, number> = {
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
Object.setPrototypeOf(ES_TEENS, null); // s483 PROTO-KEY: a user word never reads an inherited key
const ES_TENS: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
Object.setPrototypeOf(ES_TENS, null); // s483 PROTO-KEY: a user word never reads an inherited key
const ES_HUNDREDS: Record<string, number> = {
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400,
  quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800,
  ochocientas: 800, novecientos: 900, novecientas: 900,
};
Object.setPrototypeOf(ES_HUNDREDS, null); // s483 PROTO-KEY: a user word never reads an inherited key
const SPANISH_COUNT_EXCLUDED: ReadonlySet<string> = new Set(['un', 'una', 'uno', 'siete', 'once', 'quince']);
// s481 ES-NUMBERS: `once` (11) and `quince` (15) are excluded above because they are English words. They ARE the count when
// BOTH hold: isSpanishLine() calls the line Spanish, and the word right after the count is a Spanish lexicon word (a STRONG
// noun, a menu word, a marker): `once huevos`, `quince tortillas de harina`, `once piezas de pollo` (qty 1 before). The line gate
// keeps `once upon a farm`, `quince paste`, `quince salsa`, `a quince` names; the next-word gate keeps `once upon a farm con avena`
// (a Spanish line, but `upon` is not a Spanish word). `siete` stays excluded: it is ALSO the Siete brand, which
// detectBrandInQuery() finds on every `siete ...` line, here and again in the mapper (queued, its own row).
const SPANISH_COUNT_ENGLISH_TWINS: ReadonlySet<string> = new Set(['once', 'quince']);
const SPANISH_LEXICON_NEXT: ReadonlySet<string> = new Set([...SPANISH_STRONG_NOUNS, ...SPANISH_EXCLUDED_WORDS, ...SPANISH_MARKER_WORDS]);
// s481 ES-PLURALS: after 11 or 15 the noun is PLURAL, and the lexicon above is mostly singular, so `once naranjas`, `quince pepinos`,
// `once pechugas de pollo`, `once galletitas` and `once huevos.` still read qty 1. A trailing `.`/`!`/`?` is dropped, and a word
// outside the lexicon still counts when it is a Spanish-only noun: itself, its diminutive (`galletitas` -> `galletas`) or its
// `-s` singular (`naranjas` -> `naranja`) is a STRONG noun or in SPANISH_COUNT_NOUNS. The line gate then counts THAT word as a
// STRONG noun (isSpanishLine(line, word)), so `once naranjas` is a Spanish line and `once naranjas and coffee` is not.
// Menu words are never folded (`once tacos`, `once tamales`, `quince tostadas` stay qty 1), nor English-shared ones (`once mangos`).
// SPANISH_COUNT_NOUNS are Spanish-only foods the detector does not list; here they only license the count. Moving them into
// SPANISH_STRONG_NOUNS would change the mapper's Spanish routing of every line that holds them: a spanish-detect row, not this one.
const SPANISH_COUNT_NOUNS: readonly string[] = ['alitas', 'mandarinas', 'pasas', 'aceitunas', 'nopales', 'totopos', 'claras'];
const SPANISH_ONLY_NOUNS: ReadonlySet<string> = new Set([...SPANISH_STRONG_NOUNS, ...SPANISH_COUNT_NOUNS]);
function isSpanishOnlyNoun(w: string): boolean {
  const dim = w.replace(/it([oa]s?)$/u, '$1');
  return [w, dim].some((x) => SPANISH_ONLY_NOUNS.has(x) || (x.endsWith('s') && SPANISH_ONLY_NOUNS.has(x.slice(0, -1))));
}
/** `next` is the folded word right after the whole count (`once y media huevos`: `huevos`). */
function englishTwinIsCount(next: string | undefined, line: string): boolean {
  const w = (next ?? '').replace(/[.!?]+$/u, '');
  if (SPANISH_LEXICON_NEXT.has(w)) return isSpanishLine(line);
  return isSpanishOnlyNoun(w) && isSpanishLine(line, w);
}
const SPANISH_COUNT_STOP_NEXT: ReadonlySet<string> = new Set(['de', 'del', 'y', 'o', 'con', 'sin', 'onza', 'onzas', 'litro', 'litros', 'plato', 'platos']);
const SPANISH_COUNT_STOP_PAIRS: ReadonlySet<string> = new Set([
  'tres leches', 'tres leche', 'tres leched', 'tres leghes', 'tres estrellas', 'tres monjitas', 'tres amigos', 'tres marias',
  'cuatro leches', 'cuatro chiles', 'cuatro quesos', 'cinco jotas', 'cinco lanzas', 'dos compadres', 'dos padres',
  'dos amigos', 'dos rios', 'dos quesos', 'media crema', 'media noche', 'media luna', 'ocho rios', "ocho rio's",
  // s457 rf-p4: brands led by a count word (OffFood/FatSecretFood "brandName" census) + three US brands.
  'dos pinos', 'dos ranchitos', 'dos hermanos', 'dos anclas', 'dos banditos', 'dos bandits', 'dos hombres', 'dos toros',
  'tres agaves', 'tres generaciones', 'tres hermanas', 'tres picosos', 'tres mentes', 'tres karkade', 'tres lecheria', 'tres latin',
  'tres pontas', 'ocho candy', 'ocho organic', 'ocho coconut', 'ocho caramel', 'ocho peanut',
]);
// s483 ES-DIMINUTIVE: on a Spanish line, a LISTED diminutive becomes its base word IN PLACE (SPANISH_DIMINUTIVES in
// spanish-detect.ts owns the list), so `tres tortillitas de harina` parses exactly as `tres tortillas de harina`, `una tacita
// de cafe` as `una taza de cafe` (the unit), and `un caldito de pollo` reaches the staple table as `caldo de pollo`. The
// line gate is isSpanishLine(), where a listed diminutive counts only beside a Spanish marker, so `manzanita soda` and
// `platanitos` (not Spanish) keep their word. A line with a detected brand is never folded: product names keep their
// diminutives (`unos huevitos kinder`). Runs first, so the numeral, count and unit readers below see the base word. The
// wire's rawText keeps the user's words.
function rewriteSpanishDiminutives(mergedTokens: string[], line: string, detectedBrand: string | null): void {
  const folded = spanishDiminutiveFold(mergedTokens, line, detectedBrand);
  if (folded) folded.forEach((t, i) => { mergedTokens[i] = t; });
}
/** The fold rewriteSpanishDiminutives() makes: `tokens` with each listed diminutive folded, or null when it does not apply. */
function spanishDiminutiveFold(tokens: readonly string[], line: string, detectedBrand: string | null): string[] | null {
  if (detectedBrand) return null;
  const folded = foldSpanishDiminutives(tokens);
  if (folded.every((t, i) => t === tokens[i]) || !isSpanishLine(line)) return null;
  return folded;
}
/**
 * s483 DIM-HINT: true when this parser folds a listed diminutive of a FOOD word on `line` (spanishDiminutiveFold(), the rule
 * above, read on the line's own words). The parse route reads it on each segmented item: the segmenter's normalizedForm hint
 * keeps the diminutive (`sopita de fideo`, `frijolitos`) or mistranslates it (`pancito` -> pancake), and the mapper builds its
 * retrieval query and cache key from the hint before this parser's name, so the fold never reached a `y` or comma line.
 * A fold that changes a MEASURE word (SPANISH_UNIT_TOKENS: `una tacita de chocolate`, `un sobrecito de cafecito`) is false
 * even when a food word folds too: the parser reads that word into the unit on both paths, and what the measure makes of
 * the food is the hint's to give (measured: the hint bills `una tacita de chocolate` as hot chocolate and `un sobrecito de
 * cafecito` as instant coffee; the folded names `chocolate` / `cafe` bill a chocolate bar and brewed coffee).
 * The words are the parser's own: whitespace-split after `(`, `)` and `,` are set apart. A word with `.`, `!` or a quote
 * attached (`un pancito.`) is not folded by the parser, so the line is false whenever such a word is a listed diminutive:
 * the hint would go and the unfolded diminutive would become the mapper's query and cache key (refute-dimhint).
 */
export function foldsSpanishFoodDiminutive(line: string): boolean {
  const words = line.trim().replace(/[(),]/g, ' ').split(/\s+/).filter(Boolean);
  const folded = spanishDiminutiveFold(words, line, detectBrandInQuery(line).matchedBrand);
  return folded !== null
    && folded.every((t, i) => t === words[i] || !SPANISH_UNIT_TOKENS.has(t))
    && folded.every((t) => foldSpanishDiminutive(t.replace(/[^\p{L}]/gu, '')) === null);
}
/** The count at mergedTokens[0..consumed), or null. Reads 1-999 plus `N y medio/media`. */
function readSpanishCount(t: string[]): { qty: number; consumed: number } | null {
  const f = t.map(foldEs);
  let k = 0; let qty = 0;
  if (ES_HUNDREDS[f[0]] !== undefined) {
    qty = ES_HUNDREDS[f[0]]; k = 1;
    if (f[0] === 'cien') return { qty, consumed: 1 };
  }
  if (ES_TENS[f[k]] !== undefined) {
    qty += ES_TENS[f[k]]; k += 1;
    if (f[k] === 'y' && ES_ONES[f[k + 1]] !== undefined && f[k + 1] !== 'un' && f[k + 1] !== 'una') { qty += ES_ONES[f[k + 1]]; k += 2; }
  } else if (ES_TEENS[f[k]] !== undefined) { qty += ES_TEENS[f[k]]; k += 1; }
  else if (ES_ONES[f[k]] !== undefined) { qty += ES_ONES[f[k]]; k += 1; }
  if (k === 0) return null;
  if (f[k] === 'y' && (f[k + 1] === 'medio' || f[k + 1] === 'media')) { qty += 0.5; k += 2; }
  return { qty, consumed: k };
}
function rewriteSpanishCountBeforeNoun(mergedTokens: string[], detectedBrand: string | null): void {
  const f = mergedTokens.map(foldEs);
  if (detectedBrand && foldEs(detectedBrand.trim().split(/\s+/)[0] ?? '') === f[0]) return;
  // `una docena de huevos` -> 12, `media docena de huevos` -> 6, `un par de huevos` -> 2 (the `de` goes too).
  let qty: number | null = null; let consumed = 0;
  if ((f[0] === 'una' || f[0] === 'media') && f[1] === 'docena') { qty = f[0] === 'una' ? 12 : 6; consumed = f[2] === 'de' ? 3 : 2; }
  else if (f[0] === 'docena') { qty = 12; consumed = f[1] === 'de' ? 2 : 1; }
  else if (f[0] === 'un' && f[1] === 'par' && f[2] === 'de') { qty = 2; consumed = 3; }
  else if (f[0] === 'medio' || f[0] === 'media') { qty = 0.5; consumed = 1; }
  else if (!SPANISH_COUNT_EXCLUDED.has(f[0]) || SPANISH_COUNT_ENGLISH_TWINS.has(f[0])) {
    const r = readSpanishCount(mergedTokens);
    if (r && (!SPANISH_COUNT_ENGLISH_TWINS.has(f[0]) || englishTwinIsCount(f[r.consumed], mergedTokens.join(' ')))) {
      qty = r.qty; consumed = r.consumed;
    }
  }
  if (qty === null || consumed >= mergedTokens.length) return;
  const next = f[consumed];
  if (!/^\p{L}/u.test(next) || SPANISH_COUNT_STOP_NEXT.has(next) || /^d['’]/.test(next)) return;
  if (SPANISH_COUNT_STOP_PAIRS.has(`${f[consumed - 1]} ${next}`)) return;
  mergedTokens.splice(0, consumed, String(qty));
}

// A spoken fraction of a measure: "half a cup of rice", "a half cup of egg
// whites", "one half cup of milk", "maybe half a cup of rice". parseQuantityTokens()
// reads `half` through its wordFractions map, and then the stray article (or the
// leading `a`/`one`) sits between the fraction and the unit, so the unit is never
// found. The name came back as "a cup of rice" and that string reached the cache
// key: "half a cup of milk" resolved a different Milk record at 50 g, and "a half
// cup of egg whites" resolved Cream (Half & Half) at 242 g.
//
// Same POSITIONAL + OWNER-GATED discipline as leadingArticlePrecedesUnit, one
// slot later: the fraction sits at [0], or at [1] behind a leading hedge, and the
// token after the stray word must be a measure the unit table recognises. The
// three shapes collapse to the plain "half cup of rice", which already parses as
// 0.5 cup. The fraction is lowercased in the collapsed form because
// parseQuantityTokens() matches wordFractions case-sensitively, and dictation
// capitalises the first word ("Half a cup of raw spinach" parsed as 1 cup).
//
// Two exclusions, both load-bearing:
//   - SIZE WORDS are count units in the table but not measures: "half a medium
//     onion" keeps its reading (qty 0.5, name "a onion"), which bills half of a
//     medium onion today.
//   - A NON-MEASURE after the stray word: "half a banana", "half an avocado",
//     "a third of a large pizza" are untouched.
// Lives here, not in quantity.ts: parseQuantityTokens() also parses FatSecret
// serving descriptions (see LEADING_HEDGES above), which must not change.
// Owner: mobile sync-docs/reports/2026-09-28_lane-a-s61-half-a-cup-reads-its-unit.md, ROW 2.
const WORD_FRACTIONS = new Set(['half', 'quarter', 'third']);
const SIZE_WORDS = new Set(['small', 'medium', 'large', 'whole']);
function isMeasureToken(token: string | undefined): boolean {
  if (!token || SIZE_WORDS.has(token.toLowerCase())) return false;
  const u = normalizeUnitToken(token);
  return u.kind === 'mass' || u.kind === 'volume' || u.kind === 'count';
}
function normalizeFractionalMeasure(mergedTokens: string[]): void {
  const f = mergedTokens.length > 0 && LEADING_HEDGES.has(mergedTokens[0].toLowerCase()) ? 1 : 0;
  const at = (k: number) => mergedTokens[f + k]?.toLowerCase() ?? '';
  // "a half cup", "one half cup", and "a half a cup" (which then falls to the next rule)
  if ((LEADING_ARTICLES.has(at(0)) || at(0) === 'one') && WORD_FRACTIONS.has(at(1)) &&
      (isMeasureToken(mergedTokens[f + 2]) ||
       (LEADING_ARTICLES.has(at(2)) && isMeasureToken(mergedTokens[f + 3])))) {
    mergedTokens.splice(f, 2, at(1));
  }
  // "half a cup" ("quarter of a cup" is not this shape: [1] is `of`, not an article)
  if (WORD_FRACTIONS.has(at(0)) && LEADING_ARTICLES.has(at(1)) && isMeasureToken(mergedTokens[f + 2])) {
    mergedTokens.splice(f, 2, at(0));
  }
}

// s459 QTY-34. A spoken fraction WITH a numerator (or a bare fraction word) before a measure: `three quarters of a cup of
// blueberries`, `two thirds of a cup`, `a third of a pound of ground beef`, `quarter of a cup of milk`, `two-thirds cup of
// greek yogurt`, and the Spanish `tres cuartos de taza de leche`, `un cuarto de cucharadita de sal`. parseQuantityTokens()
// read the numerator as a count and the fraction word as an unknown unit (`3 quarters` of `a cup of blueberries`: three
// berries, 4.5 g, MEL noCache=false 2026-10-18), or read nothing and kept the whole line as the name (`a third of a cup of
// rice`). The shape collapses to its digit twin (`3/4 cup of blueberries`, `3/4 taza de leche`), which already parses right.
//
// Same POSITIONAL + OWNER-GATED discipline as normalizeFractionalMeasure() above (same hedge offset): the fraction sits at
// [0], or at [1] behind a leading hedge, and a measure the unit table owns must follow it. English: `of a|an` + a measure
// or, only after a numerator, the measure directly (isMeasureToken(), so size words decline: `three quarters of a large
// pizza`). A bare fraction word before a bare measure is left to parseQuantityTokens(): `half cup` / `third slice` already
// read there, and `fourth slice of pizza` / `fourth bowl of cereal` are ordinals (my fourth slice), not a quarter. Spanish: `de` + a
// SPANISH_UNIT_TOKENS word + `de|del` + a word. Those anchors are the whole food-name guard: `quarter pounder (with
// cheese)`, `third street bagel`, `chicken quarters` and `three musketeers bar` have no measure after the fraction word, and
// `cuarto de libra (con queso)` has no `de <word>` after its unit word (`libra` is one since s459 ES-UNITSET-KILO) and `un
// cuarto de pollo` has no Spanish unit word after `de`.
// Singular and plural are not policed (dictation writes `three quarter of a cup`, `tres cuarto de taza`), and neither is
// a numerator at or above the denominator: the arithmetic stays right (`two halves of a cup` is one cup).
// s463 WORD-FRACTION-COUNT-NOUN: a fraction WITH a numerator before `of a|an` + a FOOD (`a third of a burrito`, `three
// quarters of a banana`, `a quarter of a costco rotisserie chicken`) collapses to its digit twin WITHOUT the article (`1/3
// burrito`: qty 1/3, name `burrito`), so the retrieval query and the cache key are the food's own and not the article key
// `a burrito` that `half a burrito` writes (s463 rf-wordfrac: the article lost the canonical warm rows and drew a label-less
// pizza), and it still reaches fraction-whole-item.ts, whose predicate reads the RAW line (`a third of a`). Before, the line
// kept qty 1 and its whole text as the name (the whole item: 455 g for `a third of a chipotle carnitas burrito`), or read
// the numerator as a count of the unit `thirds`/`quarters` (`three quarters of a banana` = 3 bananas, 354 g; cold, deploy 51).
// The numerator is required (`third of a bagel` already reads 1/3 through parseQuantityTokens()), and so is the INDEFINITE
// article (`a quarter of the pizza`, `a quarter of it` are shares of a container or a referent, and keep their parse).
// Spanish: `tercio(s)` and `tres cuartos` + `de` + a food word (`un tercio de burrito`, `tres cuartos de pizza`); a lone
// `cuarto(s)` is also a dish or a quart (`un cuarto de pollo`, `dos cuartos de pollo`, `un cuarto de leche`) and declines.
// Runs before rewriteSpanishNumeral(), which would otherwise read `tres cuartos` as the count 3 of `cuartos`.
// Measurement: s459 pd-qty34 (organic members, the adversarial list, the replay), carried in this PR body.
const EN_FRACTION_NUMERATORS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3 };
Object.setPrototypeOf(EN_FRACTION_NUMERATORS, null); // s483 PROTO-KEY: a user word never reads an inherited key
const EN_FRACTION_WORDS: Record<string, number> = {
  half: 2, halves: 2, third: 3, thirds: 3, quarter: 4, quarters: 4, fourth: 4, fourths: 4,
};
Object.setPrototypeOf(EN_FRACTION_WORDS, null); // s483 PROTO-KEY: a user word never reads an inherited key
const ES_FRACTION_NUMERATORS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3 };
Object.setPrototypeOf(ES_FRACTION_NUMERATORS, null); // s483 PROTO-KEY: a user word never reads an inherited key
const ES_FRACTION_WORDS: Record<string, number> = { cuarto: 4, cuartos: 4, tercio: 3, tercios: 3 };
Object.setPrototypeOf(ES_FRACTION_WORDS, null); // s483 PROTO-KEY: a user word never reads an inherited key
/** `<numerator> <fraction word>`, or a bare fraction word (numerator 1). */
function readWordFraction(
  w0: string, w1: string, nums: Record<string, number>, words: Record<string, number>,
): { n: number; d: number; words: number } | null {
  if (nums[w0] !== undefined && words[w1] !== undefined) return { n: nums[w0], d: words[w1], words: 2 };
  if (words[w0] !== undefined) return { n: 1, d: words[w0], words: 1 };
  return null;
}
function rewriteWordFractionOfMeasure(mergedTokens: string[]): void {
  const f = mergedTokens.length > 0 && LEADING_HEDGES.has(mergedTokens[0].toLowerCase()) ? 1 : 0;
  const at = (k: number) => mergedTokens[k]?.toLowerCase() ?? '';
  const hy = /^([a-z]+)-([a-z]+)$/.exec(at(f));   // `three-quarters`, `two-thirds`: one token, the same two words
  const en = hy ? readWordFraction(hy[1], hy[2], EN_FRACTION_NUMERATORS, EN_FRACTION_WORDS)
    : readWordFraction(at(f), at(f + 1), EN_FRACTION_NUMERATORS, EN_FRACTION_WORDS);
  if (en && (!hy || en.words === 2)) {
    const k = f + (hy ? 1 : en.words);   // the first token after the fraction
    if (at(k) === 'of' && LEADING_ARTICLES.has(at(k + 1)) && isMeasureToken(mergedTokens[k + 2])) {
      mergedTokens.splice(f, k + 2 - f, `${en.n}/${en.d}`);
    } else if (en.words === 2 && isMeasureToken(mergedTokens[k])) {   // a numerator is required here (ordinal `fourth slice`)
      mergedTokens.splice(f, k - f, `${en.n}/${en.d}`);
    } else if (en.words === 2 && at(k) === 'of' && LEADING_ARTICLES.has(at(k + 1)) && mergedTokens[k + 2] !== undefined) {
      // s463 rf-wordfrac: a fraction of a FOOD drops `of a|an` too (`1/3 burrito`), so the name, the retrieval query and the
      // cache key are the food's own (`burrito`), not the article key `a burrito`; fraction-whole-item.ts reads the RAW line.
      // A quantity right after the article keeps it (`a third of a 12 oz steak`, `two thirds of a 1/2 cup of rice`, `a
      // quarter of a quarter pounder`): without it `2/3 1/2` reads as one number.
      const keepArticle = parseQuantityTokens([at(k + 2)]) !== null;
      mergedTokens.splice(f, k + (keepArticle ? 1 : 2) - f, `${en.n}/${en.d}`);
      rewriteDozenCount(mergedTokens);   // it ran before this rule: `a quarter of a dozen eggs` -> `1/4 a dozen eggs` -> `3 eggs`
    }
    return;
  }
  if (hy) return;
  const es = readWordFraction(at(f), at(f + 1), ES_FRACTION_NUMERATORS, ES_FRACTION_WORDS);
  if (!es) return;
  const k = f + es.words;
  if (at(k) === 'de' && SPANISH_UNIT_TOKENS.has(at(k + 1)) && (at(k + 2) === 'de' || at(k + 2) === 'del')
      && mergedTokens[k + 3] !== undefined) {
    mergedTokens.splice(f, k + 1 - f, `${es.n}/${es.d}`);
  } else if ((es.d === 3 || (es.n === 3 && es.d === 4)) && at(k) === 'de') {   // s463: a fraction of a FOOD
    const art = at(k + 1) === 'un' || at(k + 1) === 'una' ? 1 : 0;
    const food = at(k + 1 + art);
    if (/^\p{L}/u.test(food) && !SPANISH_UNIT_TOKENS.has(food)) mergedTokens.splice(f, k + 1 + art - f, `${es.n}/${es.d}`);
  }
}

// A spoken multiplier on a portion: "a double portion of mashed potatoes".
//
// Nothing read `double`/`triple`, so the line parsed as qty 1, no unit, name
// "a double portion of mashed potatoes" and billed ONE portion. The shape
// collapses to its numeric twin, "2 servings of mashed potatoes", which already
// parses as qty 2 of the count unit `serving` through the partitive `of` path.
//
// Same POSITIONAL discipline as normalizeFractionalMeasure above (same hedge
// offset `f`): (a|an|one) + (double|triple) + a portion noun + `of` + a
// FOLLOWER token (a truncated "a double portion of" is left alone, mirroring
// consumePartitiveOf()'s only-with-a-follower guard). The portion nouns are
// portion/serving/helping only: `order` is deliberately absent ("a double order
// of fries" would land on a 250 g package and bill 500 g, while "half an order"
// bills 50 g on another rung), and `shot` is absent so "a double shot of
// espresso" keeps its product reading.
//
// Lives here, not in unit.ts: its multipliers block is a held PR's hunk, and a
// unit-table `double` would also fire on "a double cheeseburger", "a double
// espresso", "double chocolate muffin" (controls pinned in double-portion.test.ts).
// Owner: C70 S239 flag (1), snapshots/s239/flags/design.md.
const PORTION_MULTIPLIERS = new Map([['double', '2'], ['triple', '3']]);
const PORTION_NOUNS = new Set(['portion', 'portions', 'serving', 'servings', 'helping', 'helpings']);
function rewriteDoublePortion(mergedTokens: string[]): void {
  const f = mergedTokens.length > 0 && LEADING_HEDGES.has(mergedTokens[0].toLowerCase()) ? 1 : 0;
  const at = (k: number) => mergedTokens[f + k]?.toLowerCase() ?? '';
  if ((LEADING_ARTICLES.has(at(0)) || at(0) === 'one') && PORTION_MULTIPLIERS.has(at(1)) &&
      PORTION_NOUNS.has(at(2)) && at(3) === 'of' && mergedTokens[f + 4] !== undefined) {
    mergedTokens.splice(f, 3, PORTION_MULTIPLIERS.get(at(1))!, 'servings');
  }
}

// s461 DOZEN. `dozen` after a stated quantity multiplies it: `half dozen wings` is 6 wings, `2 dozen cookies` 24, `1 doz eggs`
// 12, `half a dozen eggs` / `a half dozen eggs` 6, `one and a half dozen eggs` 18, `a couple dozen wings` 24, `dos docenas de
// huevos` 24. parseQuantityTokens() reads `dozen` as 12 only where it OPENS the line (`a dozen eggs`, `dozen eggs`); after a
// quantity the word stayed in the name, so the line billed that quantity of a `dozen <food>` record: `1 doz eggs` Eggs
// Benedict 300 g (MEL noCache=false, 2026-10-18 x2), `1 dozen eggs` one egg (50 g), `half dozen chicken wings` 21.5 g, `half a
// dozen oysters` 24 g, `dos docenas de huevos` 100 g (s461 pd-dozen, live cold). The shape collapses to its digit twin
// (`6 wings`, `12 eggs`, `24 huevos`), which already parses right.
// Same POSITIONAL discipline as rewriteDoublePortion() (same hedge offset): a quantity at [0] (at [1] behind a hedge, or
// behind `a|an` before a word fraction: `a half dozen`) that parseQuantityTokens() reads -- or readSpanishCount(), for a
// Spanish numeral -- then a DOZEN_WORDS word, directly or after one article (`half a dozen`); an `of`/`de` after it goes too,
// and a food must follow. NOT this rule, each keeps its parse: no food after the dozen word (`half dozen`, `2 dozen`), a
// dozen and a half (`a dozen and a half eggs`, `una docena y media de huevos`), the one token `half-dozen`, `a baker's
// dozen`, `dozens of cookies` (no quantity).
// Runs before rewriteSpanishNumeral(), so a Spanish numeral before `docenas` is read here. trailing-quantity-fold.ts's stock
// cap reads this parse (replaceStock(): it multiplies by 12 only while a dozen word is still in the name).
const DOZEN_WORDS: ReadonlySet<string> = new Set(['dozen', 'dozens', 'doz', 'docena', 'docenas']);
function rewriteDozenCount(mergedTokens: string[]): void {
  const low = mergedTokens.map((t) => t.toLowerCase());
  const f = low.length > 0 && LEADING_HEDGES.has(low[0]) ? 1 : 0;
  const a = LEADING_ARTICLES.has(low[f] ?? '') && WORD_FRACTIONS.has(low[f + 1] ?? '') ? 1 : 0;   // `a half dozen`
  const q = parseQuantityTokens(low.slice(f + a)) ?? (a === 0 ? readSpanishCount(mergedTokens.slice(f)) : null);
  if (!q || !(q.qty > 0)) return;
  let k = f + a + q.consumed;
  if (LEADING_ARTICLES.has(low[k] ?? '') && DOZEN_WORDS.has(low[k + 1] ?? '')) k += 1;   // `half a dozen`
  if (!DOZEN_WORDS.has(low[k] ?? '')) return;
  k += 1;
  if (low[k] === 'and' || low[k] === 'y') return;   // `a dozen and a half`, `una docena y media`: not read here
  if (low[k] === 'of' || low[k] === 'de') k += 1;
  if (k >= mergedTokens.length) return;
  mergedTokens.splice(f, k - f, String(Math.round(q.qty * 12 * 1000) / 1000));
}

// s459 AL-b2. `shot` became a count unit in #688 (normalizeUnitToken()), which is right for the pour (`a shot of
// tequila`, `2 shots vodka`) and wrong for the two shapes below. Organic MEL (noCache=false, all time, 20 lines with
// `shot`/`jigger`): every MEASURE use carries `of` or the plural (`a shot of X` x6 lines, `two shots of X` x2, `1 shot of
// gin`), and every singular `shot` with no `of` names the drink (`a double shot latte`, `a triple shot americano`,
// `starbucks triple shot energy`, `an extra shot`).
//
// (1) A COUNT above one, then a SINGULAR `shot`, then a word that is not `of` -- `2 shot latte`, `3 shot americano`,
// `two shot latte`, `2shot latte`. English pluralises the measure after a count above one (`2 shots of vodka`), so the
// singular there is the compound modifier of a 2-shot latte: ONE drink. #688 read 2 shots (60 g) of latte; before
// #688 it read 2 lattes. Decided ONCE, before the quantity parse, and honoured at the quantity gate only -- the same
// contract as startsWithDigitBrand: the count is not consumed, the line parses as its article twin `a 2 shot latte`
// does (qty 1, the count kept in the name), and a digit at the cursor is no unit to any consumption site below.
// `shot` only: `jigger` has no drink-size idiom. An INTEGER count >= 2, so `1 shot gin`, `1.5 shot vodka`, `half shot
// espresso` keep the pour; a following WORD, so `2 shot` keeps it. KNOWN COST (0 organic): the sloppy singular `2 shot
// vodka` now reads one drink named `2 shot vodka`; its grammatical forms `2 shots vodka` / `2 shots of vodka` do not move.
// The follower is not a partitive (`of`, Spanish `de`: `2 shot de tequila` is a measure; its own row owns the `de`) and
// not the vessel (`glass`/`glasses`: a bare `2 shot glasses` stays a measure like `a shot glass`, see rewriteShotGlassOf).
const SHOT_NOT_MODIFIED = new Set(['of', 'de', 'glass', 'glasses']);
function countIsShotModifier(tokens: string[], i: number): boolean {
  const q = parseQuantityTokens(tokens.slice(i));
  if (!q || !Number.isInteger(q.qty) || q.qty < 2) return false;
  if (tokens[i + q.consumed]?.toLowerCase() !== 'shot') return false;
  const next = tokens[i + q.consumed + 1];
  return next !== undefined && !SHOT_NOT_MODIFIED.has(next.toLowerCase()) && /^\p{L}/u.test(next);
}

// (2) A pour measured in a shot glass: `a shot glass of whiskey`, `2 shot glasses of tequila` collapse IN PLACE to
// their twins `a shot of whiskey` / `2 shots of tequila` (the unit read the shot and left `glass of whiskey` as the
// food). Only with the partitive `of` AND a follower, like consumePartitiveOf(). A bare `shot glass` / `a shot glass`
// is untouched. KNOWN COST (0 organic): it still reads unit `shot`, name `glass`.
const SHOT_GLASS = new Map([['glass', 'shot'], ['glasses', 'shots']]);
function rewriteShotGlassOf(tokens: string[]): void {
  for (let k = 0; k + 3 < tokens.length; k++) {
    const t = tokens[k].toLowerCase();
    const glass = SHOT_GLASS.get(tokens[k + 1].toLowerCase());
    if ((t === 'shot' || t === 'shots') && glass && tokens[k + 2].toLowerCase() === 'of') {
      tokens.splice(k, 2, glass);
      return;
    }
  }
}

// "a stack of pancakes" is a COUNT of pancakes, not one: it parsed as qty 1,
// name "a stack of pancakes" and billed ONE 30 g pancake while its numeric twin
// "3 pancakes" bills 114 g (measured, MEL). The shape collapses to that twin.
//
// Same POSITIONAL discipline and hedge offset `f` as rewriteDoublePortion above:
// (a|an|one) + [short|full|tall] + stack + `of` + only pancake modifiers + the
// noun `pancakes`/`pancake` as the LAST token (end-anchored, so "a stack of
// pancakes with syrup" keeps its dish reading). PANCAKES ONLY: flapjacks resolve
// to an oat bar, hotcakes and crepes have no count seed, and their digit twins
// mis-bill (the same exclusion #529 made).
//
// DEFAULTS, stated as defaults: a bare stack = 3 is a convention; IHOP's full
// stack is 5 (FS "Original Buttermilk Pancakes (3)" and "(5)"), so
// short = 3, full = tall = 5. `tall` has no record behind it and is read as full.
// PANCAKE_STACK_MODS restates PANCAKE_MODS in servings/bare-query-guard.ts (#529);
// keep the two in step. Owner: C70 S239 run-5 row (7), snapshots/s239/run5/stack-refute.md.
const PANCAKE_STACK_MODS = new Set([
  'buttermilk', 'blueberry', 'chocolate', 'chip', 'banana', 'strawberry', 'protein',
  'whole', 'wheat', 'gluten', 'free', 'gluten-free', 'homemade', 'plain', 'frozen',
  'fluffy', 'vegan', 'oatmeal', 'pumpkin',
]);
const PANCAKE_STACK_COUNTS = new Map([['', '3'], ['short', '3'], ['full', '5'], ['tall', '5']]);
function rewriteStackOfPancakes(mergedTokens: string[]): void {
  const f = mergedTokens.length > 0 && LEADING_HEDGES.has(mergedTokens[0].toLowerCase()) ? 1 : 0;
  const at = (k: number) => mergedTokens[f + k]?.toLowerCase() ?? '';
  if (!(LEADING_ARTICLES.has(at(0)) || at(0) === 'one')) return;
  // The diner idiom: the WHOLE line `a short stack` / `a full stack` (sized, end-anchored, no `of`) is pancakes.
  // A bare `a stack` (no size word) stays as is: ambiguous. Must run before the qualifier strip eats `short`.
  if (mergedTokens.length === f + 3 && at(2) === 'stack' && PANCAKE_STACK_COUNTS.has(at(1)) && at(1) !== '') {
    mergedTokens.splice(f, 3, PANCAKE_STACK_COUNTS.get(at(1))!, 'pancakes');
    return;
  }
  const size = PANCAKE_STACK_COUNTS.has(at(1)) && at(1) !== '' ? 1 : 0;
  if (at(1 + size) !== 'stack' || at(2 + size) !== 'of') return;
  const nounAt = mergedTokens.length - 1;
  const noun = mergedTokens[nounAt]?.toLowerCase();
  const first = f + 3 + size;
  if ((noun !== 'pancakes' && noun !== 'pancake') || nounAt < first) return;
  // A STATED count wins over the stack default: "a stack of three buttermilk
  // pancakes" drops the stack prefix and keeps "three" (its twin bills 3 pieces).
  const stated = parseQuantityTokens(mergedTokens.slice(first, nounAt));
  const modsFrom = first + (stated ? stated.consumed : 0);
  for (let k = modsFrom; k < nounAt; k++) {
    if (!PANCAKE_STACK_MODS.has(mergedTokens[k].toLowerCase())) return;
  }
  if (stated) { mergedTokens.splice(f, 3 + size); return; }
  mergedTokens.splice(f, 3 + size, PANCAKE_STACK_COUNTS.get(size ? at(1) : '')!);
}

// A leading mass/volume word that OPENS A FOOD NAME rather than measuring one:
// `pound cake`, `cup noodles`. The line has no quantity and no article, so the
// word sits at mergedTokens[0], and until this guard every one of the three
// consumption sites below took it as the unit: `pound cake slice` parsed to
// qty 1, unit lb, name `cake` and billed a pound (453.6 g) of whatever `cake`
// resolved to; `cup noodles` came back as a cup of `noodles`.
//
// Four conditions, all required:
//   - the leading word is a MASS or VOLUME unit word. Count words are left alone
//     on purpose: `squirt`, `scoop`, `slice` lead real portions ("squirt soda"
//     is a control, not a target), and the anatomy count words already have
//     their own brand-led guard (leadingIsBrandedAnatomy).
//   - NO ARTICLE preceded it. leadingArticlePrecedesUnit() shifts `a`/`an` off
//     mergedTokens before this is read, so the caller passes what that strip
//     decided: "an ounce of cheese" and "a cup and a half of teriyaki chicken"
//     are measures, and after the shift they look article-less.
//   - a follower EXISTS and is not the partitive `of` ("cup of egg whites",
//     "pinch of salt" are measures, and consumePartitiveOf owns that reading).
//   - the follower is a WORD and not a connector. `cup and a half of rice` is
//     read by the same-unit continuation branch as 1.5 cups, and `cup, packed,
//     brown sugar` / `cup (8 oz) milk` by the comma and parenthesis paths — none
//     of those opens a food name, and each parses correctly today.
//
// KNOWN COST, accepted and pinned (leading-measure-is-name.test.ts): a digitless,
// article-less measure line with no `of` now keeps the word in the name —
// `pound ground beef`, `ounce cheese`. 0 of the 6,980-line organic census reads
// that way (Lane A S58); the census's five digitless article-less mass/volume-led
// lines are `pound cake`, `pound cake slice`, `cup noodles` (fixed) and
// `cup of egg whites`, `pinch of salt` (unchanged, the `of` exemption).
// Owner: mobile plans/v1/alpha-punch-list.md row #307.
const LEADING_MEASURE_CONNECTORS = new Set(['and', '&', '+', 'plus']);
function leadingMeasureWordIsName(mergedTokens: string[], hadLeadingArticle: boolean): boolean {
  if (hadLeadingArticle) return false;
  if (mergedTokens.length < 2) return false;           // bare "pound" keeps the unit-as-name reading
  const lead = normalizeUnitToken(mergedTokens[0]);
  if (lead.kind !== 'mass' && lead.kind !== 'volume') return false;
  const next = mergedTokens[1].toLowerCase();
  if (next === 'of' || LEADING_MEASURE_CONNECTORS.has(next)) return false;
  if (SPANISH_UNIT_TOKENS.has(mergedTokens[0].toLowerCase()) && spanishFractionAfterY(mergedTokens, 1)) return false;   // s459 ES-YMEDIA
  return /^\p{L}/u.test(next);                         // not `(`, `,`, a digit or a symbol
}

// `half and half` (the dairy) is a FOOD NAME, not "half" of something. Every
// consumption site below reads `half` as a quantity, a fraction or a 0.5
// multiplier, so a bare "half and half" parsed as qty 0.5 / name "and half"
// ("Half and Half" as qty 1 x 0.5), and the line billed 0.5 x the 100 g floor.
//
// Decided ONCE, here, on the same contract as wholeIsIdentity /
// leadingMeasureWordIsName, and honoured at every site that would otherwise
// consume `half`: the predicate is read at the line's QUANTITY CURSOR k — 0, or
// 1 when tokens[0] is a leading hedge (`about half and half`) or a quantity
// token (`2 half and half`, `1/2 half and half`, `one half and half`), whose
// quantity is kept as parsed. At k the three words stay in the name verbatim.
// The article and hedge strips need no guard of their own: they read only
// tokens[0], which is the hedge/quantity or `half` itself, never a thing they
// consume here. Mid-line and already-quantified-by-a-unit lines (`2 tbsp half
// and half`, `half a cup of half and half`) never match: positional by
// construction. KNOWN GAP (design r2): a TRAILING quantity (`half and half 2
// tbsp`) parses as qty 1 with the tail in the name. Not quantity.ts (a HELD PR
// edits it). Owner: S202 row HH, design r2 (mobile sync-docs write-off).
const HALF_AND_HALF_CONNECTORS = new Set(['and', '&', 'n', "'n", "'n'", "n'", '’n’']);
function isHalfAndHalfAt(tokens: string[], k: number): boolean {
  if (k < 0 || tokens.length < k + 3) return false;
  return tokens[k].toLowerCase() === 'half'
    && HALF_AND_HALF_CONNECTORS.has(tokens[k + 1].toLowerCase())
    && tokens[k + 2].toLowerCase() === 'half';
}
// s461 QP-LEAD: a fraction word that OPENS a food name is the same class as `half and half`. `quarter pounder` parsed as
// qty 0.25 of `pounder` (25 g / 64 kcal for a ~200 g burger: MEL noCache=false 2026-07-24 and 08-12), `half moon cookie`
// as 0.5 of `moon cookie`, `third street lemonade` as 1/3 of `street lemonade`, and after a quantity normalizeUnitToken()
// read the word as a multiplier (`2 quarter pounders` = 0.5 of `pounders`, `1/4 quarter pounder` = 1/16). The table holds
// whole NAMES (two or three words) whose words after the fraction are no food on their own (`pounder`, `smoke`, `moonies`)
// or a brand (`third street`, a drinks brand; `half street taco` is still half a taco). Source: the OffFood/FatSecretFood
// census of names led by a fraction word (s461 pd-qplead, 2026-11-16). `half moon` is NOT a pair: `moon` opens food names
// (`moon pie`, `moon cake`, `moon cheese`), and as a pair it billed `half moon pie` 507 kcal (a whole 113 g package) for
// half a MoonPie, and `half moon cake` a whole mooncake (s461 rf-qplead full-mapper replay); only the cookie is listed.
// Absent on purpose: the real fractions in that census (`half chicken`, `half rack`, `half loaf`, `quarter chicken`,
// `half sub`), the drinks the segmenter splits (`half sweet tea`, `half lemonade`), and ADJECTIVES -- `half baked` is the
// ice cream but `half baked potato` is half a potato; reading the adjective pairs as names billed 6 adversarial lines
// worse (`half baked potato`, `half fat milk`, `half dipped strawberries`; s461 pd-qplead full-mapper replay, arm A).
// Read at the same cursor as `half and half` (fractionNameCursor()), honoured through hhCursor at every site that consumes it.
const FRACTION_NAMES: ReadonlySet<string> = new Set([
  'quarter pounder', 'quarter pounders', 'third pounder', 'third pounders', 'half pounder', 'half pounders',
  'half moon cookie', 'half moon cookies', 'half moonies', 'third street', 'half smoke', 'half smokes',
]);
function isFractionNameAt(tokens: string[], k: number): boolean {
  if (k < 0) return false;
  for (let n = 2; n <= 3 && k + n <= tokens.length; n++) {
    if (FRACTION_NAMES.has(tokens.slice(k, k + n).join(' ').toLowerCase())) return true;
  }
  return false;
}
/** The cursor k at which `half and half` or a FRACTION_NAMES name opens the name (0 or 1), or -1. */
function fractionNameCursor(tokens: string[]): number {
  const opensName = (k: number): boolean => isHalfAndHalfAt(tokens, k) || isFractionNameAt(tokens, k);
  if (opensName(0)) return 0;
  if (tokens.length === 0) return -1;
  const lead = tokens[0].toLowerCase();
  const leadIsQuantity = LEADING_HEDGES.has(lead)
    || /^[\d¼-¾⅐-⅞]/.test(lead)
    || QUANTITY_WORD_NUMBERS.has(lead);
  return leadIsQuantity && opensName(1) ? 1 : -1;
}

// S202 (route 25): a quantity HEDGE never changes the quantity or the unit. A tilde RANGE (`2~3 eggs`) becomes the dash range the
// parser already reads (refute r1 F1: stripping it concatenated `2~3` into 23); a leading `~` and an `-ish` on a number or a known unit go.
const HEDGED_NUMBER_UNIT_RE = new RegExp(`(\\d)\\s*(${HEDGEABLE_UNIT_SOURCE})[-\\s]?ish\\b`, 'gi');
// S202 (route 37): a leading approximator before an ARTICLE-led measure (`roughly a pound of strawberries`,
// `about a cup of rice`) goes, so the line parses as its un-hedged form. leadingHedgePrecedesQuantity() handles a digit or word
// number. Gated on an explicit unit list followed by `of`, a comma, `(` or the end (refute A1-A3): `like a pound cake`,
// `about a cup or two of rice`, `like a second helping` and `about a dozen eggs` stay as they were.
const LEADING_HEDGE_PREFIX_RE = /^(\s*)(?:about|around|roughly|approximately|approx|nearly|almost|like|maybe)\s+(?=\S)/i;
function stripHedgeBeforeArticleMeasure(line: string): string {
  const m = LEADING_HEDGE_PREFIX_RE.exec(line);
  if (!m) return line;
  const rest = line.slice(m[0].length);
  return articleMeasureFollows(rest) ? m[1] + rest : line;
}
// C70 row (viii)-A: a qualifier that never changes the measure is dropped before parsing. Two shapes, one rule.
// Shape 2 (filler adjective): `a good pound of pasta`, `a full cup of milk` -> the article-led measure without the adjective. Only
// after an article and before the SAME unit list + tail #518 uses; fires at the line start or right after ONE approximator /
// LEADING_HEDGES word (`about a good pound of pasta`). `heaping` is deliberately absent: it changes the dose.
// Shape 1 (multi-word approximator): `just over a pound of shrimp`, `a bit over 2 cups of popcorn`. Stripped ONLY when an
// article-led measure follows, or a quantity that parseQuantityTokens() reads and that is itself followed by a measure token
// (refute A1: `under 100 calorie bar` and `at least 85 percent dark chocolate` must stay). `just` alone is never a qualifier.
const APPROXIMATOR_SOURCE =
  'just\\s+over|just\\s+under|just\\s+shy\\s+of|a\\s+bit\\s+over|a\\s+bit\\s+under|a\\s+little\\s+over|a\\s+little\\s+under|' +
  'slightly\\s+over|slightly\\s+under|a\\s+tad\\s+over|a\\s+tad\\s+under|a\\s+touch\\s+over|a\\s+touch\\s+under|' +
  'upwards\\s+of|at\\s+least|at\\s+most|close\\s+to|over|under';
// D12 (the #518/#537/#555 family: a qualifier that never changes the count is dropped): an approximator before a bare COUNT
// (`at least a dozen wings`, `upwards of 3 beers`) parsed as qty 1 with the whole line as the name, because the count noun is no
// measure token. The strip now also fires there, so the line parses as its twin. The exception is a CLAIM: when the word right after the
// quantity is a nutrient, percent, price, time, size or component noun (`under 140 mg sodium soup`, `under 10 minute meal`), the number
// describes the food and is not a count, so the line stays whole. Matched case-insensitively after trailing punctuation is trimmed.
const COUNT_CLAIM_NOUN_RE = /^(?:calories?|cals?|kcal|kj|percent|pct|%|proof|abv|carbs?|net|protein|sugars?|fat|fib(?:er|re)|sodium|mg|mcg|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|yrs?|dollars?|bucks?|cents?|inch(?:es)?|points?|pts?|grain|layer|ingredients?|star|alarm|spice|pack|pk|ct|count)$/i;
const ARTICLE_MEASURE_UNIT_SOURCE =
  `(?:${HEDGEABLE_UNIT_SOURCE}|tablespoons?|teaspoons?|pints?|quarts?|gallons?|liters?|litres?)\\.?` +
  '(?:\\s+of\\b|\\s*[,(]|\\s*$)';
const FILLER_ADJECTIVE_RE = new RegExp(
  `^(\\s*(?:(?:${APPROXIMATOR_SOURCE}|about|around|roughly|approximately|approx|nearly|almost|like|maybe)\\s+)?(?:a|an)\\s+)` +
    '(?:good|full|solid|generous|scant)\\s+(?=\\S)',
  'i',
);
const APPROXIMATOR_RE = new RegExp(`^(\\s*)(?:${APPROXIMATOR_SOURCE})\\s+(?=\\S)`, 'i');
const ARTICLE_MEASURE_RE = new RegExp(`^(?:a|an)\\s+${ARTICLE_MEASURE_UNIT_SOURCE}`, 'i');
// An article-led measure: a listed unit (optionally with its abbreviating period) + the `of`/comma/`(`/end tail, or a COUNT-NOUN measure
// isMeasureToken() accepts (`a slice of pizza`) which must be followed by `of` (`maybe a slice` and `like a pound cake` stay as they were).
const ARTICLE_COUNT_MEASURE_RE = /^(?:a|an)\s+([a-z]+)\s+of\b/i;
function articleMeasureFollows(rest: string): boolean {
  if (ARTICLE_MEASURE_RE.test(rest)) return true;
  const c = ARTICLE_COUNT_MEASURE_RE.exec(rest);
  return c !== null && isMeasureToken(c[1]);
}
function stripFillerAdjective(line: string): string {
  const m = FILLER_ADJECTIVE_RE.exec(line);
  if (!m) return line;
  const rest = line.slice(m[0].length);
  return articleMeasureFollows(`a ${rest}`) ? m[1] + rest : line;
}
function stripApproximatorBeforeMeasure(line: string): string {
  const m = APPROXIMATOR_RE.exec(line);
  if (!m) return line;
  const rest = line.slice(m[0].length);
  if (articleMeasureFollows(rest)) return m[1] + rest;
  const tokens = rest.split(/\s+/);
  const q = parseQuantityTokens(tokens);
  if (!q) return line;
  let k = q.consumed;
  const attached = /^[\d.,/\u00BC-\u00BE\u2150-\u215E]+([a-z]+)$/i.exec(tokens[k - 1] ?? '');
  if (attached) return isMeasureToken(attached[1]) ? m[1] + rest : line;
  if (/^(?:a|an)$/i.test(tokens[k] ?? '')) k += 1;
  if (isMeasureToken(tokens[k])) return m[1] + rest;
  // D12: before a bare COUNT too, unless the "count" is a claim (a nutrient, percent, price, time, size or component number).
  const next = (tokens[q.consumed] ?? '').replace(/[.,;:!?)]+$/, '');
  if (!next) return line;
  if (tokens.slice(0, q.consumed).some((t) => t.includes('%'))) return line;
  return COUNT_CLAIM_NOUN_RE.test(next) ? line : m[1] + rest;
}
// C70 definite-frame row (the #518/#537 family: a qualifier that never changes the measure is dropped before parsing): a line-start DEFINITE
// FRAME `(the|my|our)? (last|remaining|other|final)` -- or a bare `last` / `remaining` -- before a COUNT. `the last 2 slices of pizza`
// parsed as qty 1 / name `the last 2 of pizza` (unitHint slice), because the frame sits at tokens[0] where parseQuantityTokens() reads
// no quantity, and the vanished pizza then resolved to "The Last Tradition - Machacado". Dropped ONLY when the very next tokens are a
// quantity that parseQuantityTokens() reads AND at least one more word follows it (`the last 2` has none and stays). Controls that
// stay: `the last tradition machacado`, `the other half`, `leftover pizza`, `last night's pizza`, `the last of the pizza`. Runs FIRST
// in stripQuantityHedges()'s chain; the other strips read the line after it. Tested in definite-frame.test.ts.
const DEFINITE_FRAME_RE = /^(\s*)(?:(?:the|my|our)\s+(?:last|remaining|other|final)|last|remaining)\s+(?=\S)/i;
function stripDefiniteFrameBeforeCount(line: string): string {
  const m = DEFINITE_FRAME_RE.exec(line);
  if (!m) return line;
  const rest = line.slice(m[0].length);
  const tokens = rest.split(/\s+/).filter((t) => t.length > 0);
  const q = parseQuantityTokens(tokens.map((t) => t.toLowerCase()));
  if (!q || q.consumed >= tokens.length) return line;
  return m[1] + rest;
}
// s453 (BUILD-CLOCK R2; known since s179): a CLOCK TIME is a timestamp, never a count and never part of the food. `11am snack:
// string cheese` reaches this function alone via the parse route's fast path; the tokenizer split `11am` into `11` + `am`, so it
// parsed as qty 11 / name `am snack: string cheese` (11 string cheeses). `6:30 oatmeal` read 6 (the quantity reader stops at the
// colon) and `2 eggs at 7am` kept the count but named the food `at 7 am`. A time is an hour 1-12 glued to (or one space before)
// am/pm/a.m./p.m., with optional `:mm`, or a bare `h:mm` / `hh:mm` (two-digit minutes, so `1:1 ratio` stays), plus a leading
// `at`/`around`/`about`/`by`/`@`. It is removed so the line parses EXACTLY as its time-free twin. A line that is ONLY a time
// (`2pm`) is left as it was: removing it would leave no food. `am`/`pm` must end the token (`2 amaretti`, `3 pmole` stay).
// Runs before every other strip. Tested in clock-time-is-not-a-quantity.test.ts.
// Refute r1 (s453): a time followed by `:` (`7am: 2 eggs`, `6:00 AM: 2 eggs`) is stripped too - only the bare `h:mm` arm refuses a
// following `:` (`10:30:45` stays); the ARCO brand `am/pm` / `am-pm` / `am pm` is never a time; `at around 9pm` loses both words.
const CLOCK_TIME_RE =
  /(?:\b(?:at|around|about|by)\s+(?:(?:around|about)\s+)?|@\s*)?(?<![\w.:/])(?:(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s?[ap]\.?m\.?(?![a-z0-9/]|-[a-z]|\s+[ap]\.?m\b)|(?:[01]?\d|2[0-3]):[0-5]\d(?![a-z0-9:]))/gi;
function stripClockTime(line: string): string {
  const stripped = line.replace(CLOCK_TIME_RE, ' ');
  if (stripped === line) return line;
  const out = stripped
    .replace(/\s+/g, ' ')
    .replace(/\s+([:,;])/g, '$1')
    .replace(/^[\s:,;–—-]+|[\s:,;–—-]+$/g, '');
  return /\p{L}/u.test(out) ? out : line;
}

function stripQuantityHedges(line: string): string {
  return stripHedgeBeforeArticleMeasure(stripApproximatorBeforeMeasure(stripFillerAdjective(stripDefiniteFrameBeforeCount(line))))
    .replace(/(\d)\s*~\s*(?=\d)/g, '$1-')
    .replace(/~\s*(?=\d)/g, '')
    .replace(HEDGED_NUMBER_UNIT_RE, '$1 $2')
    .replace(/(\d)-ish\b/gi, '$1');
}

export function parseIngredientLine(line: string): ParsedIngredient | null {
  if (!line || line.trim().length === 0) return null;

  // s459 X2/X2c: a trailing count tag on a quantity-led line multiplies the PARSED qty of the head (count-tag.ts,
  // splitTrailingCountTag()), so `2 shot latte x2` is two 2-shot lattes and `7 up x2` is two 7 Ups.
  const tagged = splitTrailingCountTag(stripClockTime(line));
  if (tagged) {
    const head = parseIngredientLine(tagged.head);
    return head ? { ...head, qty: head.qty * tagged.n } : null;
  }

  // Pre-process package multipliers (e.g. "1/2 (12 oz) package" -> "6 oz")
  // s481 HALF-2-LITER: `half a 2 liter of mountain dew` -> `1 l mountain dew` (sized-package.ts), before the package multiplier.
  // s490 MEASURE-WORD: `una coca de 600` -> `600 ml coca` (sized-package.ts), the Spanish order, right before it.
  const processedLine = resolveArticleMeasureNouns(resolveLoosePourMeasures(resolvePackageMultipliers(resolveSizedPackage(resolveSpanishDrinkSize(stripQuantityHedges(resolveCountTag(stripClockTime(line))))))));

  // Handle non-ingredient noise: separators, emojis, etc.
  const trimmed = processedLine.trim();
  if (trimmed === '---' || trimmed === '---' || trimmed.match(/^[-=]{3,}$/)) {
    return null; // Separator line
  }

  // Handle "to taste" specially for spices/seasonings - default to 1 tsp
  // This provides a reasonable nutritional estimate while flagging as estimated
  const isToTaste = trimmed.toLowerCase().includes('to taste');
  if (isToTaste) {
    // Extract ingredient name: remove "to taste", commas, and any leading qty patterns
    const cleaned = trimmed
      .replace(/,?\s*to taste/i, '')         // Remove "to taste"
      .replace(/^\d+[\s\/\.]*\d*\s*/, '')    // Remove leading numbers like "1 1" or "1.5"
      .trim();

    if (cleaned.length > 0) {
      return {
        qty: 1,
        multiplier: 1,
        unit: 'tsp',
        rawUnit: 'tsp',
        name: cleaned,
        notes: 'to taste (estimated as 1 tsp)',
        qualifiers: undefined,
        unitHint: null,
        isEstimatedQuantity: true,
      };
    }
    return null;
  }


  // Normalize unicode spaces (thin space, non-breaking space, etc.) to regular spaces
  // This handles cases like "2 ½" where there might be a thin space
  let normalizedLine = processedLine
    .replace(/\u2009/g, ' ') // thin space
    .replace(/\u00A0/g, ' ') // non-breaking space
    .replace(/\u2000/g, ' ') // en quad
    .replace(/\u2001/g, ' ') // em quad
    .trim();

  // Strip dimension patterns like 5", 7", 3/4" from ingredient names
  // These are physical size descriptors (e.g., "1 5" long sweet potato" means "1 five-inch-long sweet potato")
  // The dimension itself is not the food - "sweet potato" is the food
  // Pattern: number (optionally with fraction) followed by " or '
  // Examples: 5", 7", 3/4", 1/2", 10"
  normalizedLine = normalizedLine
    .replace(/\b\d+(?:\/\d+)?['"]\s*/g, '') // Remove "5" ", "3/4" ", etc.
    .replace(/\b\d+(?:\.\d+)?['"]\s*/g, '') // Remove "5.5" ", etc.
    .trim();

  // Tokenize the line (split on whitespace, but also separate commas, parentheses, and handle "x" multipliers)
  // This handles "1 cup, packed" -> ["1", "cup", ",", "packed"]
  // Also handles "2x200g" -> ["2", "x", "200g"] and "2 x 200g" -> ["2", "x", "200", "g"]
  // Normalize "x" multipliers: "2x200" or "2 x 200" -> "2 x 200"
  // Also handle "2x200g" -> "2 x 200g" (we'll split the number+unit later)
  // Separate parentheses: "1 (14 oz)" -> "1 ( 14 oz )"
  // IMPORTANT: Handle parentheses carefully to avoid splitting "oz)" incorrectly
  // Strategy: separate parentheses first, then split number+unit on remaining tokens

  // === NEW: Handle compound volume unit patterns like "5 floz" or "8 fl oz" ===
  // These need to be recognized as a single quantity+unit, not "qty=1" + "name=5 floz..."
  // Pattern: when we see "1 5 floz ...", the "5 floz" is the actual measure, "1" is serving count
  // Convert "N floz" -> join as compound for later parsing
  // Also normalize "fl oz" -> "floz" and "fl. oz" -> "floz"
  let unitNormalized = normalizedLine
    .replace(/\bfl\.?\s*oz\b/gi, 'floz')  // Normalize "fl oz" and "fl. oz" to "floz"
    .replace(/\bfluid\s+oz\b/gi, 'floz')  // Normalize "fluid oz" to "floz"
    .replace(/\bfluid\s+ounces?\b/gi, 'floz'); // Normalize "fluid ounce(s)" to "floz"

  // === NEW: Fix "1 5 floz serving X" pattern ===
  // When we have "N N unit serving", the first N is a recipe serving count, not ingredient qty
  // Pattern: "1 5 floz serving" -> strip the leading "1" to get "5 floz serving"
  // Also handles: "1 8 oz serving", "2 4 tbsp", etc.
  const servingCountPattern = /^(\d+)\s+(\d+(?:\.\d+)?)\s+(floz|oz|ml|cup|cups|tbsp|tsp|g|lb|lbs)\s+serving\b/i;
  const servingMatch = unitNormalized.match(servingCountPattern);
  if (servingMatch) {
    // Strip the leading serving count, keep the actual quantity+unit
    unitNormalized = unitNormalized.replace(servingCountPattern, '$2 $3');
  }

  // === NEW: British to American term normalization ===
  unitNormalized = unitNormalized
    .replace(/\btinned\b/gi, 'canned')     // British "tinned" -> American "canned"
    .replace(/\bcourgettes?\b/gi, 'zucchini')  // British "courgette(s)" -> American "zucchini"
    .replace(/\baubergines?\b/gi, 'eggplant')  // British "aubergine(s)" -> American "eggplant"
    // NOTE: rocket -> arugula is handled by guardedRocketToArugula() below so it
    // never fires inside a branded/flavor name ("bucked up rocket pop ...").
    .replace(/\bcoriander\b/gi, 'cilantro')
    .replace(/\bspring onions?\b/gi, 'green onion')  // British "spring onion(s)" -> American
    // Synonym: "calorie free" → "sugar free" (many products labeled as sugar free, not calorie free)
    .replace(/\bcalorie[- ]free\b/gi, 'sugar free');

  // rocket -> arugula (British produce term), context-guarded. The bare synonym
  // mis-fired inside branded flavor names: "bucked up rocket pop pre workout"
  // became "...arugula pop..." and then matched an "Arugula Lettuce" record.
  // Skip the rewrite when the line names a known brand, or when "rocket" is
  // immediately followed by a flavor/product word ("rocket pop"/"popsicle").
  // Genuine produce ("rocket salad", "wild rocket", "rocket leaves") is kept.
  unitNormalized = guardedRocketToArugula(unitNormalized);

  // === NEW: Spelling corrections for common misspellings ===
  // These would otherwise return 0 API results and fail with 0.00 confidence
  unitNormalized = unitNormalized
    .replace(/\bcanellini\b/gi, 'cannellini')   // "Canellini" → "Cannellini" (double-n)
    .replace(/\bchick\s+peas?\b/gi, 'chickpeas') // "chick pea(s)" → "chickpeas"
    .replace(/\bchilli\b/gi, 'chili')            // British "chilli" → American "chili"
    .replace(/\bjalape[nñ]o\b/gi, 'jalapeno');   // Accent variants → unaccented

  // === NEW: Compound word normalization ===
  // Some ingredients are written as one word but APIs expect two words
  unitNormalized = unitNormalized
    .replace(/\bsnowpeas?\b/gi, 'snow peas')         // "snowpeas" → "snow peas"
    .replace(/\bsugarsnaps?\b/gi, 'sugar snap peas')  // "sugarsnap" → "sugar snap peas"
    .replace(/\bmustardpowder\b/gi, 'mustard powder'); // "mustardpowder" → "mustard powder"

  // === NEW: Brand name → generic ingredient synonyms ===
  // Brand names that don't exist in FatSecret/FDC search results
  unitNormalized = unitNormalized
    .replace(/\bswerve\b/gi, 'erythritol sweetener')  // Swerve → erythritol sweetener
    .replace(/\bsplenda\b/gi, 'sucralose sweetener');  // Splenda → sucralose sweetener

  // === NEW: Normalize "juice/zest from N fruit" → "N fruit juice/zest" ===
  // Common recipe phrasing: "1 juice from 1 lemon" → "1 lemon juice"
  // Also handles: "juice from 2 limes", "zest from 1 orange", "juice of 1 lemon"
  // Pattern: (optional qty) (juice|zest) (from|of) (qty) (fruit name) → (qty) (fruit) (juice|zest)
  unitNormalized = unitNormalized
    .replace(/^(\d*\s*)(juice|zest)\s+(?:from|of)\s+(\d+)\s+(.+)$/i,
      (_, _leadingQty, type, fruitQty, fruit) => `${fruitQty} ${fruit.trim()} ${type}`)
    .trim();

  // === NEW: Strip "or N unit" alternative measurement patterns ===
  // Recipes sometimes offer alternatives: "1 tsp or 1 packet dry mustard"
  // The "or N unit" part is an alternative the cook can choose, not part of the ingredient name
  // Pattern: "or N unit" where unit is a measurement word
  unitNormalized = unitNormalized
    .replace(/\s+or\s+\d+(?:\.\d+)?\s+(?:packet|packets|package|packages|serving|servings|piece|pieces|envelope|envelopes|sachet|sachets|stick|sticks|tsp|tbsp|cup|cups|oz|g|ml|lb|lbs)\b/gi, '')
    .trim();

  // === NEW: Strip alternative measurement noise appended after a dash ===
  // Recipes sometimes include alternative measures like "2 cup water - 1 to 2 cups"
  // or cooking instructions like "1 tbsp parmesan - per serving sprinkle..."
  // Strip everything from " - " onwards when it looks like a range or instruction
  unitNormalized = unitNormalized
    // " - N to N unit" pattern → alternative quantity range (e.g. "- 1 to 2 cups")
    .replace(/\s+-\s+\d[\d\s\/]*to\s+\d[^,]*/gi, '')
    // " - N unit ..." pattern → single alternative (e.g. "- 1 teaspoon basil")
    .replace(/\s+-\s+\d+\s+(?:teaspoon|tablespoon|tsp|tbsp|cup|oz|g|ml)[^\w]*.*/gi, '')
    // " -per serving..." and other instruction fragments
    .replace(/\s+-\s*per\s+serving.*/gi, '')
    .trim();

  let preprocessed = unitNormalized
    .replace(/(\d+)\s*[x×]\s*(\d+[a-z]*)/gi, '$1 x $2') // Normalize "2x200" or "2x200g" or "2 x 200g" to "2 x 200g"
    .replace(/\(/g, ' ( ') // Separate opening parentheses
    .replace(/\)/g, ' ) ') // Separate closing parentheses
    .replace(/,/g, ' , ') // Separate commas
    .split(/\s+/)
    .filter(t => t.length > 0);

  // Post-process: split number+unit tokens (but preserve parentheses as separate tokens)
  const tokens: string[] = [];
  for (const token of preprocessed) {
    // Skip parentheses and commas - they're already separated
    if (token === '(' || token === ')' || token === ',') {
      tokens.push(token);
    } else {
      // Check if token is like "200g" (number+unit) — but NOT a digit-leading
      // brand token ("7up"): splitting that would turn the brand's digit into
      // a quantity ("7up" -> 7 x "up").
      const match = token.match(/^(\d+(?:\.\d+)?)([a-z]+)$/i);
      if (match && !isDigitBrandToken(token)) {
        tokens.push(match[1]); // number
        tokens.push(match[2]); // unit
      } else {
        tokens.push(token);
      }
    }
  }

  // Merge compound units like "fl" + "oz" → "floz", "fluid" + "ounce" → "floz"
  // This must happen before unit parsing
  const COMPOUND_UNITS: Array<{ parts: string[]; merged: string }> = [
    { parts: ['fl', 'oz'], merged: 'floz' },
    { parts: ['fluid', 'ounce'], merged: 'floz' },
    { parts: ['fluid', 'ounces'], merged: 'floz' },
  ];

  const mergedTokens: string[] = [];
  for (let j = 0; j < tokens.length; j++) {
    let merged = false;
    for (const compound of COMPOUND_UNITS) {
      if (j + compound.parts.length - 1 < tokens.length) {
        const match = compound.parts.every(
          (part, k) => tokens[j + k].toLowerCase() === part
        );
        if (match) {
          mergedTokens.push(compound.merged);
          j += compound.parts.length - 1; // Skip the merged tokens (loop will increment j)
          merged = true;
          break;
        }
      }
    }
    if (!merged) {
      mergedTokens.push(tokens[j]);
    }
  }


  if (mergedTokens.length === 0) return null;
  expandLeadingAbbreviation(mergedTokens);   // s461 ABBREV: `half a t butter` reads as `half a tsp butter`

  // Spoken fraction of a measure (see normalizeFractionalMeasure above). Runs
  // first so the article strip and the decide-once reads below see "half cup".
  const brandDetection = detectBrandInQuery(normalizedLine); // hoisted (s457 P4): a pure read of normalizedLine
  rewriteSpanishDiminutives(mergedTokens, normalizedLine, brandDetection.matchedBrand);   // s483 ES-DIMINUTIVE; first
  rewriteDozenCount(mergedTokens);   // s461 DOZEN; before rewriteSpanishNumeral() (`dos docenas de huevos`)
  rewriteWordFractionOfMeasure(mergedTokens);   // s459 QTY-34; before rewriteSpanishNumeral() (`tres cuartos`)
  rewriteSpanishNumeral(mergedTokens, brandDetection.matchedBrand);
  rewriteShotGlassOf(mergedTokens);   // s459 AL-b2 (2)
  const hhCursor = fractionNameCursor(mergedTokens);   // S202 row HH + s461 QP-LEAD, decided once
  if (hhCursor < 0) { normalizeFractionalMeasure(mergedTokens); rewriteDoublePortion(mergedTokens); rewriteStackOfPancakes(mergedTokens); }

  // Positional leading-article strip (see leadingArticlePrecedesUnit above).
  // Must run BEFORE the decide-once reads of mergedTokens[0] below, and must
  // remove the token rather than advance `i`, so those reads see the unit.
  // Captured before the shift: leadingMeasureWordIsName() must know an article
  // stood here, and after the shift the line no longer shows it.
  const hadLeadingArticle = leadingArticlePrecedesUnit(mergedTokens);
  if (hadLeadingArticle) {
    mergedTokens.shift();
  }

  let i = 0;
  let qty = 1; // Default quantity
  // True only when parseQuantityTokens actually consumed a quantity token —
  // NOT when qty merely holds its default of 1. The unknown-unit partitive
  // inference below is gated on this: "<qty> <unknown> of <food>" is a measure
  // signal, but on a quantity-less line the leading token is the food's own
  // first word ("chicken of the sea" -> name "the sea", "cream of mushroom
  // soup" -> name "mushroom soup") and consuming it destroys identity.
  let hadExplicitQty = false;

  // Positional leading-hedge strip (see leadingHedgePrecedesQuantity above):
  // advance past "about"/"roughly"/... when a quantity follows, so the line
  // parses exactly as its un-hedged form. The three decide-once reads of
  // mergedTokens[0] below (wholeIsIdentity, eggIsAdjectival, startsWithUnit)
  // are unaffected: on a stripped line [0] is the hedge, on the un-hedged form
  // [0] is the quantity token, and none of the three recognises either.
  if (leadingHedgePrecedesQuantity(mergedTokens)) {
    i = 1;
  }

  // Check if first token is a unit (e.g., "pinch of salt")
  // If so, we'll use default qty of 1
  // `whole` is classified as a count unit (alongside small/medium/large) so that
  // "1 whole banana" routes to the AI weight estimator. On a UNIT-LESS identity
  // line that is wrong: "whole milk" loses the word entirely, so it never reaches
  // extractQualifiers() and derives the same cache key as bare "milk".
  //
  // Decide once, here, and have ALL THREE consumption sites below honour it:
  // the `startsWithUnit` branch, the `kind === 'count'` branch, and the
  // after-parentheses check. They consume count units independently, so guarding
  // any subset leaves the defect intact — and the third is the one that actually
  // fires here, because it is gated on `!unit` and therefore reached precisely
  // when the first two decline. Measured while building this: guarding only the
  // first two left `whole milk` completely unchanged.
  // ---------------------------------------------------------------------------
  // A BRAND-LED LINE IS A PRODUCT NAME, NOT A RECIPE INGREDIENT.
  //
  // Every heuristic in this file was written for recipe prose, where a leading
  // word-number is a count and a word like `boneless`/`fresh`/`chunk` says how
  // the cook prepared the food. On a product name none of that holds: the
  // tokens ARE the identity. `zaxbys boneless wings` is a menu item, not wings
  // that happen to be boneless, and stripping the word deletes the only thing
  // separating it from `zaxbys traditional wings`.
  //
  // Decided ONCE here, on the same contract as wholeIsIdentity/eggIsAdjectival
  // below, and honoured at every recipe-ingredient site further down. Measured
  // 2026-08-26 on the 4,102-line coverage corpus: 1,770 lines are brand-led,
  // 46 of them lose an identity token today (44 to the qualifier/hint strips,
  // 2 to a count-unit consumption) and 11 lose their brand's own first token
  // to the word-number quantity parse.
  //
  // Deliberately gated on DETECTION, not on hasDecisiveBrandContext(): 21 of
  // the 44 are single-token brands and therefore never decisive, and they
  // include most of the chain rows this exists to fix (zaxbys, wingstop,
  // mcdonalds, hooters, dominos). Measured cost of the looser gate on a
  // 30-line genuine-recipe control set: 2 fire (`jumbo shrimp`, `fresh
  // sprouts`), both on a single-token junk lexicon entry, and both outcomes
  // are benign — the kept word is true of the food. Lexicon precision is
  // brand-detector work, not a reason to narrow this gate past its own rows.
  const brandLed = !!brandDetection.matchedBrand;

  const wholeIsIdentity =
    mergedTokens.length > 0 &&
    mergedTokens[0].toLowerCase() === 'whole' &&
    isIdentityWholePhrase(mergedTokens.join(' '));
  // Same decide-once/honour-at-all-three-sites contract as wholeIsIdentity,
  // for a leading adjectival `egg`/`eggs` (see leadingEggIsAdjectival above).
  const eggIsAdjectival = leadingEggIsAdjectival(mergedTokens);

  // P1(c). A leading produce-anatomy word on a brand-led line is the product's
  // first token, not a measure: `crown royal` parsed to unit=crown / name=royal
  // and billed a crown of broccoli's weight against the whisky. The partitive
  // `of` is the exemption, because it marks a genuine measure explicitly
  // ("crown of broccoli", "leaf of basil") — and the scope is deliberately the
  // anatomy list only, so containers keep measuring. Fires on 2 of the 4,102
  // corpus lines (`crown royal`, `crown royal peach`), measured 2026-08-26.
  const leadingIsBrandedAnatomy =
    brandLed &&
    mergedTokens.length > 1 &&
    PRODUCE_ANATOMY_UNITS.has(mergedTokens[0].toLowerCase()) &&
    mergedTokens[1].toLowerCase() !== 'of';

  // #307. A leading mass/volume word that opens a food name (`pound cake`,
  // `cup noodles`) — see leadingMeasureWordIsName above. Same decide-once /
  // honour-at-all-three-sites contract as leadingIsBrandedAnatomy: startsWithUnit
  // here, the `mass || volume` branch (whose own guard `!startsWithUnit || i > 0`
  // lets a declined startsWithUnit straight through), and the after-parentheses
  // `!unit` site. Guarding only the first two leaves `pound cake slice` -> `cake`.
  const leadingMeasureIsName = leadingMeasureWordIsName(mergedTokens, hadLeadingArticle);

  let startsWithUnit = false;
  if (mergedTokens.length > 0 && !wholeIsIdentity && !eggIsAdjectival && !leadingIsBrandedAnatomy
      && !leadingMeasureIsName && hhCursor !== 0) {
    const firstToken = mergedTokens[0];
    const firstNormalized = normalizeUnitToken(firstToken);
    if (firstNormalized.kind === 'mass' || firstNormalized.kind === 'volume' || firstNormalized.kind === 'count') {
      startsWithUnit = true;
    }
  }

  // Digit-leading brand guard ("7up", "7 up", "5 hour energy", "3 musketeers"):
  // when the line STARTS with a known digit-leading brand, the digits are part
  // of the food name — skip quantity extraction entirely (qty stays 1) and let
  // the brand tokens flow into the name. An explicit count before the brand
  // still parses normally ("2 7up" -> qty 2 of "7up"), because then the brand
  // no longer sits at the quantity position.
  const startsWithDigitBrand = matchDigitBrandTokens(mergedTokens, i) > 0;

  // Word-number-leading brand guard ("five guys", "two good", "six star"): the
  // same defect as the digit guard above, one spelling over. WORD_NUMBERS in
  // parseQuantityTokens() reads `five guys little cheeseburger` as 5 of
  // `guys little cheeseburger`, which then bills 5x the wrong record (1,135 g
  // / 1,169 kcal of Fries, Little, measured 2026-08-25).
  //
  // Only a MULTI-token brand qualifies, and that is what keeps the genuine
  // counts parsing: `one bar birthday cake` (n-brand-02) matches the
  // single-token lexicon entry `one` and is excluded by construction, while
  // `two eggs` / `three slices of bacon` match no brand at all. Fires on
  // exactly 11 of the 4,102 corpus lines (five guys x7, two good x3, six star
  // x1), measured 2026-08-26 — each one a brand whose first token IS the
  // number word. Not a digit-brands.ts list addition: the lexicon already
  // knows all three, and the defect is that the quantity parse runs first.
  const startsWithWordNumberBrand =
    matchWordNumberBrandTokens(mergedTokens, i, brandDetection.matchedBrand) > 0;
  // s459 AL-b2 (1): `2 shot latte` is one 2-shot latte (see countIsShotModifier above).
  const countIsDrinkSize = countIsShotModifier(mergedTokens, i);

  // Parse quantity (if not starting with a unit, or with a brand whose own
  // first token looks like a quantity)
  if (!startsWithUnit && !startsWithDigitBrand && !startsWithWordNumberBrand && !countIsDrinkSize && i !== hhCursor) {
    const qtyResult = parseQuantityTokens(mergedTokens.slice(i));
    if (qtyResult) {
      qty = qtyResult.qty;
      i += qtyResult.consumed;
      hadExplicitQty = true;
    }
    // If no quantity found, default to qty=1 and continue parsing
    // This handles cases like "egg" or "butter" from FatSecret API
  }

  // Unit-letter / container abbreviations (`3 c popcorn`, `2 T peanut butter`):
  // rewrite the token to the full unit word so the branch below reads it like
  // its spelled-out twin. Guards 1-2 live here, guard 3 in the table's owner.
  if (hadExplicitQty && i + 1 < mergedTokens.length && /^[a-z]/i.test(mergedTokens[i + 1])) {
    const expanded = expandUnitAbbreviation(mergedTokens[i], mergedTokens[i + 1]);
    if (expanded) mergedTokens[i] = expanded;
  }

  // Parse unit and multiplier
  let unit: string | null = null;
  let rawUnit: string | null = null;
  let multiplier = 1;

  // Check for "x" multiplier pattern: "2 x 200g" or "2x200g" (already normalized to "2 x 200")
  // Pattern: qty "x" number unit
  if (i < mergedTokens.length && mergedTokens[i].toLowerCase() === 'x') {
    // We have a quantity followed by "x", check if next token is a number
    if (i + 1 < mergedTokens.length) {
      const nextToken = mergedTokens[i + 1];
      const nextNum = parseFloat(nextToken);
      if (!isNaN(nextNum) && nextNum > 0) {
        // Found "qty x number", the number is the multiplier
        multiplier = nextNum;
        i += 2; // Consume "x" and the number

        // Check if there's a unit after the multiplier (e.g., "2 x 200g")
        if (i < mergedTokens.length) {
          const unitToken = mergedTokens[i];
          const unitNormalized = normalizeUnitToken(unitToken);
          if (unitNormalized.kind === 'mass' || unitNormalized.kind === 'volume') {
            unit = unitNormalized.unit;
            rawUnit = unitToken;
            if (i + 1 < mergedTokens.length) {
              i++; // Consume the unit
            }
            i = consumePartitiveOf(mergedTokens, i); // "2 x 200 g of flour"
          }
        }
      }
    }
  }

  // Check first token for multiplier or unit (if we haven't already handled "x" multiplier)
  // Also handle case where we start with a unit (e.g., "pinch of salt")
  // Skip parentheses when looking for units
  while (i < mergedTokens.length && multiplier === 1 && (mergedTokens[i] === '(' || mergedTokens[i] === ')')) {
    i++; // Skip parentheses
  }

  if (i < mergedTokens.length && multiplier === 1 && i !== hhCursor) {
    const firstToken = mergedTokens[i];
    const firstNormalized = normalizeUnitToken(firstToken);

    // If we started with a unit, consume it now
    if (startsWithUnit && (firstNormalized.kind === 'mass' || firstNormalized.kind === 'volume' || firstNormalized.kind === 'count')) {
      unit = firstNormalized.unit;
      rawUnit = firstToken;
      i++; // Consume the unit

      // Skip "of" if present (e.g., "pinch of salt", "a slice of texas toast"
      // once the leading article is gone). This site already had the skip
      // inline; consumePartitiveOf is that same code, now shared.
      i = consumePartitiveOf(mergedTokens, i);
    } else if (firstNormalized.kind === 'multiplier') {
      multiplier *= firstNormalized.factor;
      i++;

      // Look for unit in next mergedTokens (up to 2 more mergedTokens)
      for (let j = 0; j < 2 && i + j < mergedTokens.length; j++) {
        const token = mergedTokens[i + j];
        const normalized = normalizeUnitToken(token);
        if (normalized.kind === 'mass' || normalized.kind === 'volume' || normalized.kind === 'count') {
          unit = normalized.unit;
          rawUnit = token;
          // Only consume the unit token if it's not the last token (to preserve compound names)
          if (i + j + 1 < mergedTokens.length) {
            i = i + j + 1;
          }
          break;
        }
      }
      // "1 half of onion" (no unit found) and "1 half cup of milk" (unit found)
      // both leave the partitive at `i`.
      i = consumePartitiveOf(mergedTokens, i);
    } else if (firstNormalized.kind === 'mass' || firstNormalized.kind === 'volume') {
      // Only process if we didn't already handle it as a starting unit, and not
      // when the leading word is the food's own first word (#307, second site).
      if ((!startsWithUnit || i > 0) && !(i === 0 && leadingMeasureIsName)) {
        unit = firstNormalized.unit;
        rawUnit = firstToken;
        // Only consume the unit token if it's not the last token (to preserve compound names)
        if (i + 1 < mergedTokens.length) {
          i++;
        }
        i = consumePartitiveOf(mergedTokens, i); // "1 cup of milk", "4 oz of chicken breast"
      }
    } else if (firstNormalized.kind === 'count') {
      // For count units like "piece", "slice", "scoop", consume them as units
      // But we'll check later if they're actually unit hints (like "leaves", "cloves")
      // First check if it's a unit hint - if so, don't consume as unit
      const lowerToken = firstToken.toLowerCase();
      if (POSSIBLE_UNIT_HINTS.includes(lowerToken)
          || (lowerToken === 'whole' && wholeIsIdentity)
          || ((lowerToken === 'egg' || lowerToken === 'eggs') && eggIsAdjectival)
          || (i === 0 && leadingIsBrandedAnatomy)) {
        // Don't consume - it's a unit hint, `whole` acting as identity
        // ("whole milk"), or an adjectival `egg` ("egg noodles") — not a
        // portion. See wholeIsIdentity above: this is the SECOND branch that
        // consumes count units, and it is the one a unit-less line actually
        // reaches once startsWithUnit has been suppressed.
        //
        // A hint word can still take a partitive ("2 cloves of garlic" ->
        // name "of garlic", which canonicalises to the live forked key
        // "garlic of"). `i` cannot be advanced past the "of" here — the hint
        // token stays in the name on purpose, because extractUnitHint() is what
        // pulls it back out. So drop the "of" from the stream instead and leave
        // the hint word exactly where that owner expects it. Same two guards:
        // consumePartitiveOf decides, this only acts on its answer.
        if (consumePartitiveOf(mergedTokens, i + 1) > i + 1) {
          mergedTokens.splice(i + 1, 1);
        }
      } else {
        unit = firstNormalized.unit;
        rawUnit = firstToken;
        // Consume count units - we'll handle unit hints separately in name tokens
        if (i + 1 < mergedTokens.length) {
          i++;
        }
        i = consumePartitiveOf(mergedTokens, i); // "three slices of bacon", "1 sprig of rosemary"
      }
    } else if (firstNormalized.kind === 'unknown') {
      // Unknown tokens are normally left in the name (e.g. "5 romaine leaves" —
      // "romaine" is not a unit). BUT a partitive "of" is a reliable signal that
      // the unknown token IS a measure word: "1 knob of butter", "3 rashers of
      // bacon". In that case consume it as the (unknown) unit so serving
      // resolution routes it to AI estimation (isAmbiguousUnit now covers
      // unrecognised units) instead of swallowing the portion into the name.
      // Without a following "of" we keep the old name-token behavior.
      //
      // ONLY when an explicit quantity preceded (hadExplicitQty). The signal is
      // "<qty> <token> of" as a whole; on a quantity-less line "<token> of" is
      // just a food name that contains "of", and consuming the token eats the
      // food's identity: "chicken of the sea" parsed to name "the sea" and
      // "cream of mushroom soup" to name "mushroom soup" until this guard.
      const nextIsOf = hadExplicitQty
        && i + 1 < mergedTokens.length && mergedTokens[i + 1].toLowerCase() === 'of';
      if (nextIsOf) {
        unit = firstNormalized.raw;
        rawUnit = firstToken;
        i += 2; // consume the unknown unit token and the "of"
      }
    }
  }

  // Check for compound ingredients like "0.25 cup & 1 tbsp"
  // Must convert the second part to the first unit and add to qty
  if (unit && i < mergedTokens.length) {
    const connector = mergedTokens[i].toLowerCase();
    // s459 ES-YMEDIA: `<unit> y media de <food>` continues the SAME unit (spanishFractionAfterY() above).
    const esFraction = rawUnit && SPANISH_UNIT_TOKENS.has(rawUnit.toLowerCase()) ? spanishFractionAfterY(mergedTokens, i) : null;
    if (esFraction) {
      qty += esFraction.frac;
      i = esFraction.end;
    }
    if (connector === '&' || connector === '+' || connector === 'and' || connector === 'plus') {
      // SAME-UNIT FRACTIONAL CONTINUATION: "a scoop and a half of whey".
      //
      // The compound branch below handles "<qty> <unit> and <qty> <OTHER unit>"
      // — it requires a mass/volume unit after the second quantity, and calls
      // parseQuantityTokens() on tokens that here begin with an article it
      // never reads. So BOTH of its preconditions fail on this phrasing, and
      // the connector tokens then fell through into the NAME: measured on
      // 2026-08-26, `a scoop and a half of whey protein` parsed to qty 1,
      // unit scoop, name `and a half of whey protein` — under-billing by a
      // third AND corrupting the retrieval string. Diego reported it from the
      // device as "a scoop and a half bills one scoop".
      //
      // "and a half" / "and a quarter" after a unit continues the SAME unit, so
      // there is no conversion to do: add the fraction and consume. Anchored on
      // the optional article + an explicit fraction word so it cannot swallow a
      // genuine second ingredient ("rice and a banana" — `banana` is not a
      // fraction word, so this declines and the branch below runs unchanged).
      const fracIdx = mergedTokens[i + 1]?.toLowerCase() === 'a' ? i + 2 : i + 1;
      const SAME_UNIT_FRACTIONS: Record<string, number> = {
        half: 0.5, quarter: 0.25, third: 1 / 3,
      };
      Object.setPrototypeOf(SAME_UNIT_FRACTIONS, null); // s483 PROTO-KEY: a user word never reads an inherited key
      const sameUnitFraction = SAME_UNIT_FRACTIONS[mergedTokens[fracIdx]?.toLowerCase() ?? ''];
      if (sameUnitFraction !== undefined) {
        qty += sameUnitFraction;
        i = fracIdx + 1;
        // "of" after the fraction is partitive ("and a half OF whey"), not a name token.
        if (mergedTokens[i]?.toLowerCase() === 'of') i++;
      } else {

      // Look ahead for another quantity and unit
      const lookaheadTokens = mergedTokens.slice(i + 1);
      const nextQtyResult = parseQuantityTokens(lookaheadTokens);

      if (nextQtyResult && nextQtyResult.qty > 0) {
        const consumed = nextQtyResult.consumed;
        // Check for unit after the quantity
        if (i + 1 + consumed < mergedTokens.length) {
          const nextUnitToken = mergedTokens[i + 1 + consumed];
          const nextUnitNorm = normalizeUnitToken(nextUnitToken);

          if (nextUnitNorm.kind === 'mass' || nextUnitNorm.kind === 'volume') {
            // Try to convert
            const converted = convertUnit(nextQtyResult.qty, nextUnitToken, unit);
            if (converted !== null) {
              qty += converted;
              // Consume the connector, qty, and unit mergedTokens
              i += 1 + consumed + 1;

              // Skip "of" if present after the second unit
              if (i < mergedTokens.length && mergedTokens[i].toLowerCase() === 'of') {
                i++;
              }
            }
          }
        }
      }
      }
    }
  }

  // After processing units, skip any remaining parentheses before name mergedTokens
  // Also check if there's a unit after parentheses (e.g., "1 (14 oz) can tomatoes")
  while (i < mergedTokens.length && (mergedTokens[i] === '(' || mergedTokens[i] === ')')) {
    i++;
  }

  // Check if there's a unit right after parentheses (e.g., "can" in "1 (14 oz) can tomatoes")
  if (i < mergedTokens.length && !unit) {
    const afterParenToken = mergedTokens[i];
    const afterParenNormalized = normalizeUnitToken(afterParenToken);
    if (afterParenNormalized.kind === 'mass' || afterParenNormalized.kind === 'volume' || afterParenNormalized.kind === 'count') {
      // Check if it's not a unit hint
      const lowerToken = afterParenToken.toLowerCase();
      // THIRD count-unit consumption site. It is guarded on `!unit`, so it is
      // reached precisely when the two branches above declined — which makes it
      // the one that actually fires for a unit-less identity line.
      // leadingIsBrandedAnatomy is honoured HERE as well as at startsWithUnit,
      // for the reason the wholeIsIdentity comment above records: this site is
      // gated on `!unit`, so it fires precisely when the first branch declined
      // — guarding only the first leaves the defect fully intact.
      if (!POSSIBLE_UNIT_HINTS.includes(lowerToken)
          && !(lowerToken === 'whole' && wholeIsIdentity)
          && !((lowerToken === 'egg' || lowerToken === 'eggs') && eggIsAdjectival)
          && !(i === 0 && leadingIsBrandedAnatomy)
          && !(i === 0 && leadingMeasureIsName)   // #307, third site
          && i !== hhCursor) {   // S202 row HH
        unit = afterParenNormalized.unit;
        rawUnit = afterParenToken;
        i++; // Consume the unit
        i = consumePartitiveOf(mergedTokens, i);
      }
    }
  }

  // Remaining mergedTokens are the name (may contain qualifiers, unit hints, parentheses, commas)
  // Filter out standalone commas and parentheses (they're handled separately)
  let nameTokens = mergedTokens.slice(i).filter(t => t !== ',' && t !== '(' && t !== ')');

  // Special case: if no name tokens but we have a count unit (like "egg" or "eggs"),
  // use the raw unit as the name since it IS the ingredient
  if (nameTokens.length === 0 && unit && rawUnit) {
    nameTokens = [rawUnit];
  }

  if (nameTokens.length === 0) return null;

  // Join tokens and handle commas (e.g., "cilantro, finely chopped" or "1 cup, packed, brown sugar")
  const fullNameText = nameTokens.join(' ');

  // Extract qualifiers from parentheses first (e.g., "onion (diced)")
  const parenQualifiers = extractQualifiersFromParentheses(fullNameText);

  // Remove parentheses content from text for further processing
  let nameWithoutParens = fullNameText.replace(/\([^)]+\)/g, '').trim();

  // Handle comma-separated qualifiers (e.g., "cilantro, finely chopped" or "1 cup, packed, brown sugar")
  // Split by commas and identify qualifiers in later parts
  const commaParts = nameWithoutParens.split(',').map(p => p.trim()).filter(p => p.length > 0);
  let coreNamePart = commaParts[0] || '';
  const commaQualifiers: string[] = [];

  // Check parts after the first comma for qualifiers
  for (let j = 1; j < commaParts.length; j++) {
    const part = commaParts[j];
    const partTokens = part.split(/\s+/).filter(t => t.length > 0);
    const { qualifiers: partQualifiers, remainingTokens: partRemaining } = extractQualifiers(partTokens);

    if (partQualifiers.length > 0) {
      // This part contains qualifiers, add them
      commaQualifiers.push(...partQualifiers);
      // If there's remaining text, it might be part of the name (e.g., "brown sugar" in "1 cup, packed, brown sugar")
      if (partRemaining.length > 0) {
        coreNamePart += ' ' + partRemaining.join(' ');
      }
    } else {
      // No qualifiers found, treat as part of the name
      coreNamePart += ' ' + part;
    }
  }

  // Extract qualifiers from the core name part tokens
  // P1(a). On a brand-led line the qualifier strip is suppressed: `boneless`,
  // `fresh`, `frozen`, `shredded`, `large`, `short`, `jumbo` are the product's
  // own words there, and removing them is what turns `zaxbys boneless wings`
  // into `zaxbys wings` and `pure leaf iced tea` into `pure iced tea` — the
  // second deleting half the BRAND. See the brandLed read above for the
  // measured population and the false-positive cost.
  //
  // Scope note: the parenthetical and comma-part qualifier paths above are
  // deliberately NOT gated. A writer who set a word aside in `(...)` or after
  // a comma marked it as an aside themselves, and neither path appears in the
  // 46-line measured population.
  const coreTokens = coreNamePart.split(/\s+/).filter(t => t.length > 0);
  const { qualifiers: extractedQualifiers, remainingTokens } = brandLed
    ? { qualifiers: [] as string[], remainingTokens: coreTokens }
    : extractQualifiers(coreTokens);

  // Extract unit hint (e.g., "egg yolks" -> unitHint: "yolk", name: "egg")
  // This should happen after qualifier extraction
  // Pass the parsed unit as context: in "3 egg whites", "egg" was consumed as
  // a count unit above, so the egg-scoped 'white' gate needs it as context.
  // P1(b). Same reasoning as the qualifier strip: `chunk`, `piece`, `leaf`
  // and `stalk` are identity on a product name (`bumble bee chunk light
  // tuna`, `mcdonalds 10 piece chicken mcnuggets`, `pure leaf sweet tea`).
  const hintResult = brandLed
    ? { unitHint: null, coreName: remainingTokens.join(' ') }
    : extractUnitHint(
      remainingTokens,
      [unit, rawUnit].filter((t): t is string => typeof t === 'string' && t.length > 0)
    );
  const unitHint = hintResult.unitHint;
  let finalRemainingTokens = hintResult.coreName.split(/\s+/).filter(t => t.length > 0);

  // If we found a unit hint and we had a count unit that matches, clear the unit
  // (e.g., "1 piece bread" keeps unit="piece", but "5 romaine leaves" should have unitHint="leaf", no unit)
  if (unitHint && unit) {
    // If the unit hint matches a count unit pattern, clear the unit
    const hintToUnitMap: Record<string, string> = {
      'leaf': 'piece',
      'clove': 'piece',
      'sheet': 'piece',
      'stalk': 'piece',
      'slice': 'slice',
      'piece': 'piece'
    };
    if (hintToUnitMap[unitHint] === unit) {
      // The unit was actually a hint, clear it
      unit = null;
      rawUnit = null;
    }
  }

  // Combine all qualifiers: parentheses, comma-separated, and extracted
  const allQualifiers = [...parenQualifiers, ...commaQualifiers, ...extractedQualifiers];

  // Final name is the core name (after removing qualifiers and unit hints)
  const name = finalRemainingTokens.join(' ').trim();
  if (!name) return null;

  return {
    qty,
    multiplier,
    unit: unit || null,
    rawUnit: rawUnit || null,
    name,
    notes: null,
    qualifiers: allQualifiers.length > 0 ? allQualifiers : undefined,
    unitHint: unitHint || null
  };
}
