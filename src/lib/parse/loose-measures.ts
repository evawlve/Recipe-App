/**
 * loose-measures.ts - "a swig / gulp / sip / splash / drizzle of X" is a fluid-ounce measure.
 *
 * S202 design (row 5 = 8(g), design r2). The pour words are not units in normalizeUnitToken(), so
 * `a swig of soda` kept the whole phrase as the name (qty 1, no unit) and `2 swigs of soda` became
 * an unknown count unit; either way the mapper billed the record's default serving (369 g of soda
 * for one swig). The rewrite turns a LEADING `<count> <pour> of <food>` into canonical
 * `<n> floz of <food>`, a unit every downstream volume table already knows, so no new unit word
 * reaches serving code.
 *
 * The five amounts are CONVENTIONS, not measurements: swig 1.5 fl oz, gulp 1 fl oz, sip 0.5 fl oz,
 * splash 0.5 fl oz, drizzle 0.5 fl oz (about 1 tbsp).
 *
 * POSITIONAL: only at the line start, only with a count, the partitive `of`, and a letter or digit
 * after it. `a v8 splash`, `big gulp`, `splash of milk`, `a swig sugar cookie` and `a splash` stay
 * untouched. Known gaps: a non-leading pour (`had a swig of soda`), hedged pours (`half a splash`),
 * `one and a half swigs`, `a light drizzle of honey`, and a drizzle with no count.
 *
 * TWO JOBS, ONE FILE (C70 S239). POUR_RX is the LIQUID-ONLY class: it feeds the fl-oz rewrite
 * (resolveLoosePourMeasures / splitLeadingPour) and nothing else may widen it, because a sprinkle of
 * parmesan or a pat of butter is not fluid ounces (LOOSE_POUR_FLOZ has no entry for those words).
 * TOPPING_RX is the ROUTING class: POUR_RX's shape with the third group widened by solid topping
 * measures (spoonful, sprinkle, dollop, pat, smear, dash, pinch, dab, knob, squirt, squeeze, swirl;
 * NOT scoop - a main-food measure - and not handful). It feeds only isPourOntoSecondFood() (skip the
 * single-item shortcut so the second food survives) and restoreLeadingPour() (put the measure back on
 * the topping after a split). The restored segment bills as the standalone line does today.
 *
 * HEURISTIC SPLIT (C70 S239 C1, cloud-36). forceSegmentText() - the segmenter's fallback when the LLM errors or passes
 * its deadline - has no on/in split, so `a splash of syrup on pancakes` stays ONE item and the pancakes are never billed
 * (the cloud-35 F9 / #514 / #538 / #542 family closed this on the solo path and the LLM path only). So
 * restoreLeadingPour() also cuts such an item at the first POUR_VEHICLE_RX-accepted vehicle preposition into
 * `<pour> of <liquid>` + the vehicle food, every other field kept. Only an item with an EMPTY (or absent)
 * normalizedForm is cut: forceSegmentText always emits '' and 0 of 997 cached LLM segments carry one. The contract is
 * implicit and fail-soft: an LLM item with an empty normalizedForm would be split too, to the heuristic answer. `restored`
 * now counts these splits as well as restores. An LLM one-item echo WITH a normalizedForm (R2) is never split: 185 of
 * 198 one-item cache rows are exact echoes of the line, and splitting them would turn a latency-only cost into a billed
 * phantom on the happy path. Accepted fallback phantom: `a swig of beer in vegas` -> a `vegas` item (POUR_VEHICLE_RX
 * excludes non-food objects by list, and bare place/time nouns are not on it). Known misses: an article-led or
 * excluded object (`on a bagel`, `on total`) and a product name holding the preposition (`chipotle in adobo`).
 *
 * SPANISH POUR (s483 CHORRITO). `un chorrito de leche` kept the whole phrase as the name (qty 1, no unit), so the mapper billed
 * the record's default serving: 250 g of milk for a splash, `un chorrito de café` 237 g, `dos chorritos de leche` 500 g (deploy 80,
 * warm), where the English twin `a splash of milk` reads 0.5 floz = 15 g. POUR_ES_RX reads a LEADING `<count> chorrito / chorro /
 * splash de <food>` with the Spanish counts un / una / uno / dos / tres / cuatro / cinco or a digit, into the same fl-oz rewrite:
 * chorrito 0.5 fl oz (the splash), chorro 1 fl oz (twice it), splash 0.5. CONVENTIONS, like the English five. `of` is read too, so
 * the trailing-quantity fold's own rewrite (`2 chorrito of leche`) reads back. No count (`chorrito de leche`), no `de`
 * (`un chorrito leche`), an article (`el chorrito`) stay untouched, and so does a rest that goes on past the food (`en`, `sobre`,
 * `encima`, `con`, `y`, `e`, a comma or semicolon: `un chorrito de miel en los hotcakes`), which keeps today's parse exactly
 * (the route splits `con` / `y` lines before they get here). TOPPING_RX is unchanged.
 * A dry food is not poured (POUR_ES_DRY_RX): `un chorrito de sal` keeps today's parse (one 1.3 g serving, deploy 80 warm), not
 * 0.5 fl oz (15 g of salt: the OFF lane bills fl oz at water density). The wire's `amountAssumed` flag stays what the words gave
 * before this rewrite: amountAssumedFor() in src/lib/nlp/amount-assumed.ts judges a Spanish pour's words, not its 0.5 (refute-es8).
 *
 * Mobile parity: SHORT_LINE_POUR_RX in the mobile repo's src/lib/magic-flow-timing.ts mirrors this
 * regex for a cosmetic chip animation; it lags until the device day (MGR 2026-10-19), and by the
 * TOPPING_RX words besides - the mismatch is cosmetic only.
 */

import { MAX_SEGMENTED_ITEMS } from '../nlp/parse-bounds';

export const LOOSE_POUR_FLOZ: Record<string, number> = { swig: 1.5, gulp: 1, sip: 0.5, splash: 0.5, drizzle: 0.5 };

const WORD_COUNTS: Record<string, number> = {
  a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
Object.setPrototypeOf(WORD_COUNTS, null); // s483 PROTO-KEY: a user word never reads an inherited key

// s483 CHORRITO (header): the Spanish pour words and counts. Not in LOOSE_POUR_FLOZ, which holds the English five.
const SPANISH_POUR_FLOZ: Record<string, number> = { chorrito: 0.5, chorro: 1, splash: 0.5 };
Object.setPrototypeOf(SPANISH_POUR_FLOZ, null);
const SPANISH_WORD_COUNTS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 };
Object.setPrototypeOf(SPANISH_WORD_COUNTS, null);

const POUR_RX = new RegExp(
  '^(\\s*)' +
    '(a|one|two|three|four|five|six|seven|eight|nine|ten|\\d+ \\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)' +
    '\\s+(swigs?|gulps?|sips?|splash(?:es)?|drizzles?)\\s+of\\s+(?=[\\p{L}\\d])',
  'iu',
);

// s483 CHORRITO: the Spanish pour (header). LIQUID-ONLY like POUR_RX, and like it never used for routing.
const POUR_ES_RX = new RegExp(
  '^(\\s*)' +
    '(un|una|uno|dos|tres|cuatro|cinco|\\d+ \\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)' +
    '\\s+(chorritos?|chorros?|splash(?:es)?)\\s+(?:de|of)\\s+(?=[\\p{L}\\d])',
  'iu',
);

const POUR_ES_CLAUSE_RX = /[,;]|\s(?:en|sobre|encima|con|y|e)\s/i;
// s483 CHORRITO (header): a dry or powdered food after the pour keeps today's parse.
const POUR_ES_DRY_RX = /^(?:sal|az[uú]car|taj[ií]n|canela|pimienta|harina|polvo|chile\s+en\s+polvo|chile\s+piqu[ií]n|or[eé]gano|nescaf[eé]|caf[eé]\s+soluble)(?![\p{L}])/iu;

// ROUTING class (see the header): the pour words plus solid topping measures. Never used for the fl-oz rewrite.
const TOPPING_RX = new RegExp(
  '^(\\s*)' +
    '(a|one|two|three|four|five|six|seven|eight|nine|ten|\\d+ \\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)' +
    '\\s+(swigs?|gulps?|sips?|splash(?:es)?|drizzles?|' +
    'spoonfuls?|teaspoonfuls?|tablespoonfuls?|sprinkles?|dollops?|pats?|smears?|dash(?:es)?|pinch(?:es)?|' +
    'dabs?|knobs?|squirts?|squeezes?|swirls?)\\s+of\\s+(?=[\\p{L}\\d])',
  'iu',
);

export interface LeadingPour {
  count: number;
  /** Singular lowercase pour word. */
  word: string;
  /** The text after `of `. */
  rest: string;
  /** Leading whitespace of the input, kept by the rewrite. */
  lead: string;
}

function countValue(token: string): number {
  const t = token.toLowerCase();
  if (WORD_COUNTS[t] !== undefined) return WORD_COUNTS[t];
  if (SPANISH_WORD_COUNTS[t] !== undefined) return SPANISH_WORD_COUNTS[t];
  const mixed = /^(\d+) (\d+)\/(\d+)$/.exec(t);
  if (mixed) return Number(mixed[2]) > 0 && Number(mixed[3]) > 0 ? Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]) : NaN;
  const frac = /^(\d+)\/(\d+)$/.exec(t);
  if (frac) return Number(frac[2]) > 0 ? Number(frac[1]) / Number(frac[2]) : NaN;
  return Number(t);
}

function singular(word: string): string {
  const w = word.toLowerCase();
  if (w.endsWith('shes')) return w.slice(0, -2);
  return w.endsWith('s') ? w.slice(0, -1) : w;
}

// S202 (cloud-35 F9): a pour ONTO or INTO another food names two foods
// (`a splash of syrup on pancakes`, `a splash of rum in my coke`). The object is a bare or
// possessive noun; an article-led object (`in a glass`, `in the morning`, `on the side`) and a
// pronoun / `top` object are not a second food.
const POUR_VEHICLE_RX =
  /\s(?:on|onto|over|in|into)\s+(?!(?:(?:my|your|his|her|our|their)\s+)?(?:a|an|the|top|it|them|there|this|that|pan|pot|skillet|wok|bowl|cup|mug|glass|plate|jar|blender|total|cooking|everything|both|bed|vacation|holiday|break|work|school|class|office|car|train|plane|bus|one|go|morning|night|evening|lunch|dinner|breakfast|bulk)\b)(?:(?:my|your|his|her|our|their)\s+)?\p{L}/iu;

/** A leading pour whose rest pours it onto / into a second food. */
export function isPourOntoSecondFood(text: string): boolean {
  const m = TOPPING_RX.exec(text);
  return !!m && POUR_VEHICLE_RX.test(text.slice(m[0].length));
}

// s462 SMIDGE: ARTICLE-LED MEASURE NOUNS. The digit twin `1 dollop of sour cream` already reads unit `dollop` (the unknown-unit
// partitive path) and the serving layer estimates it per food (`count_unit_ai`, isEstimableUnknownUnit). `a dollop of sour cream`
// did not: the article path is gated on normalizeUnitToken() (leadingArticlePrecedesUnit() in ingredient-line.ts) and these words
// are not units there, so the whole phrase stayed the name, the measure word was lost downstream, and the bare cascade billed a
// whole serving or package (`a smidge of tamarind chutney` 226.8 g / 529 kcal package_count_own, its twin `1 smidge of` 3 g
// count_unit_ai; deploy 49 cold). The rewrite turns a LEADING `a|an <word> of <food>` into that digit twin, so the two lines parse
// identically. It adds NO gram number: the per-food estimate stays the serving layer's.
// Words: the measures that mean LESS than a serving -- smidge, smidgen, dab, pat, squeeze -- where the bare cascade's full serving is
// wrong by construction. HELD (not here): dollop, spoonful, knob, smear, swirl mean about a tablespoon, the bare serving is usually
// already that, and the per-food estimate only redraws it (pd-smidge mrep: 4 of 14 such organic lines read worse on one draw);
// sprinkle, because buildFdcResult() bills a parsed `sprinkle` at FDC_MICRO_VOLUME_GRAMS' spice constant (0.2 g of parmesan).
// NOT pinch/dash/squirt/scoop/handful (already units). Singular only: `a dabs of` is not English.
// s481 GLASS-ARTICLE: plus the drinking `glass`, for IDENTITY: `a glass of almond milk` kept the whole phrase as the name and retrieval
// drew Glass Noodles (140 g / 161 kcal, deploy 69 cold) where the twin `1 glass of almond milk` reads unit `glass` and bills 240 g of
// almond milk. Same contract: no gram number added; the per-drink estimate stays the serving layer's. HELD: `mug` (its twin bills a
// dry-mix or tea-bag record per packet: `1 mug of hot chocolate` 30 g, `1 mug of earl grey` 2 g, deploy 69 cold), a size word before
// the vessel (`a big glass of`), and Spanish `un vaso de` (`vaso` is no unit, see SPANISH_UNIT_TOKENS). Foods stay foods: `glass
// noodles`, `a glass noodle salad`, `a glass jar of honey` have no `glass of` after the article.
// DECLINES a rest that continues past the food (`on`/`onto`/`over`/`in`/`into`/`with`/`w/`/`and`/`for`/`plus`/`&`/`+`/a comma or
// semicolon): the whole line then names two foods or a composite, and the parsed name would carry the second one (with spoonful in
// the list, `a spoonful of jam on toast` -> `jam on toast` -> Zwieback Toast, pd-smidge mrep S14; `a pat of butter w/ toast` -> French
// Toast with Butter and `... for my toast` -> Nuts for butter, rf-smidge mrep B01/B02). A declined line keeps today's parse exactly.
// The route's segmenter splits a line on `,` `;` `+` `&` `and` `with` `plus` first, so each of those segments still rewrites.
const ARTICLE_MEASURE_RX = new RegExp(
  '^(\\s*)(?:a|an)\\s+(smidge|smidgen|dab|pat|squeeze|glass)\\s+of\\s+(?=[\\p{L}\\d])',
  'iu',
);
const ARTICLE_MEASURE_CLAUSE_RX = /[,;]|\sw\/|\s(?:on|onto|over|in|into|with|and|for|plus|&|\+)\s/i;

export function resolveArticleMeasureNouns(line: string): string {
  const m = ARTICLE_MEASURE_RX.exec(line);
  if (!m) return line;
  const rest = line.slice(m[0].length);
  if (ARTICLE_MEASURE_CLAUSE_RX.test(` ${rest} `)) return line;
  return `${m[1]}1 ${m[2].toLowerCase()} of ${rest}`;
}

function splitWithLead(text: string): LeadingPour | null {
  let m = POUR_RX.exec(text);
  if (!m) {
    m = POUR_ES_RX.exec(text);
    if (m && (POUR_ES_CLAUSE_RX.test(` ${text.slice(m[0].length)} `) || POUR_ES_DRY_RX.test(text.slice(m[0].length)))) return null;
  }
  if (!m) return null;
  const count = countValue(m[2]);
  if (!Number.isFinite(count) || count <= 0) return null;
  return { count, word: singular(m[3]), rest: text.slice(m[0].length), lead: m[1] };
}

export function splitLeadingPour(text: string): { count: number; word: string; rest: string } | null {
  const s = splitWithLead(text);
  return s ? { count: s.count, word: s.word, rest: s.rest } : null;
}

function fmt(x: number): string {
  return String(Number(x.toFixed(3)));
}

export function resolveLoosePourMeasures(line: string): string {
  const s = splitWithLead(line);
  if (!s) return line;
  return `${s.lead}${fmt(s.count * (LOOSE_POUR_FLOZ[s.word] ?? SPANISH_POUR_FLOZ[s.word]))} floz of ${s.rest}`;
}

// S202 (cloud-35 F9): refute MAJOR 1 - after the segmenter splits a pour onto/into a second food, put the
// line's own `<count> <pour> of` back on the liquid item when a draw lost it (`[syrup] [pancakes]`,
// `[splash of syrup] [pancakes]`), and drop a leading preposition a draw left on the second food (`on eggs`).
// Runs on every split (cache hit or fresh); the SegmentationCache keeps the segmenter's own split.
const LEADING_PREP_RX = /^\s*(?:on|onto|over|in|into)\s+(?:(?:my|your|his|her|our|their)\s+)?(?=\S)/i;
// C1 (cloud-36): see the header's HEURISTIC SPLIT paragraph. Splits ONE heuristic item (empty normalizedForm) holding
// a whole pour-onto phrase into the topping and the second food, each shaped as forceSegmentText emits an item.
function splitPourOntoItem<T extends { rawText: string }>(it: T): T[] | null {
  const rec = it as unknown as Record<string, unknown>;
  if (typeof rec.normalizedForm === 'string' && rec.normalizedForm.trim() !== '') return null;
  const text = it.rawText.replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '').trim();
  const m = TOPPING_RX.exec(text);
  if (!m) return null;
  const rest = ' ' + text.slice(m[0].length);
  const v = /\s(?:on|onto|over|in|into)\s/i.exec(rest);
  // The FIRST vehicle preposition (where the >=2-item path cuts) must be one POUR_VEHICLE_RX accepts.
  const ok = POUR_VEHICLE_RX.exec(rest);
  if (!v || !ok || ok.index !== v.index) return null;
  const liquid = rest.slice(0, v.index).trim();
  // Refute gate (e): strip every leading possessive (also a bare trailing `my`); refuse when no letter is left.
  const food = rest.slice(v.index + v[0].length).trim().replace(/^(?:(?:my|your|his|her|our|their)(?:\s+|$))+/i, '');
  if (!liquid || !/\p{L}/u.test(food)) return null;
  const half = (rawText: string): T => ({ ...it, rawText });
  return [half(`${m[0].trim()} ${liquid}`), half(food)];
}

export function restoreLeadingPour<T extends { rawText: string }>(lineKey: string, input: T[]): { items: T[]; restored: number } {
  let split = 0;
  const expanded: T[] = [];
  for (const it of input) {
    const parts = splitPourOntoItem(it);
    if (parts) { split++; expanded.push(...parts); } else expanded.push(it);
  }
  const items = split ? expanded.slice(0, MAX_SEGMENTED_ITEMS) : input;
  const m = TOPPING_RX.exec(lineKey);
  if (!m || items.length < 2) return { items, restored: split };
  const rest = lineKey.slice(m[0].length);
  const v = /\s(?:on|onto|over|in|into)\s/i.exec(' ' + rest);
  if (!v) return { items, restored: split };
  const liquid = rest.slice(0, Math.max(0, v.index - 1)).trim().toLowerCase();
  if (!liquid) return { items, restored: split };
  const word = m[3].toLowerCase();
  const bare = (t: string): string => t.trim().toLowerCase().replace(/^(?:a|an|the|some)\s+/, '');
  // The line's own second food: the text after the vehicle word, bare (articles / possessives dropped).
  // Cut at the first clause break (`,` `;` ` and ` ` with ` ` then ` ` plus ` ` & ` ` + `) so only the second food remains.
  const objectBare = ((' ' + rest).slice(v.index + v[0].length))
    .split(/\s*[,;]\s*|\s+(?:and|with|then|plus|&|\+)\s+/i)[0]
    .trim().toLowerCase().replace(/^(?:(?:my|your|his|her|our|their|a|an|the|some)\s+)+/, '');
  let restored = 0;
  let pourDone = false;
  const out = items.map(it => {
    const b = bare(it.rawText);
    if (!pourDone && (b === liquid || b === `${word} of ${liquid}`)) {
      pourDone = true;
      const rawText = `${m[0].trim()} ${liquid}`;
      if (rawText === it.rawText.trim()) return it;
      restored++;
      return { ...it, rawText };
    }
    if (!pourDone && TOPPING_RX.test(it.rawText)) pourDone = true;
    // M3 (C70 refute): strip a leading preposition only when what is left IS the line's own second food,
    // so `in n out burger` / `on the border queso` items are never touched.
    if (LEADING_PREP_RX.test(it.rawText)) {
      const stripped = it.rawText.replace(LEADING_PREP_RX, '');
      const strippedBare = stripped.trim().toLowerCase().replace(/^(?:(?:my|your|his|her|our|their|a|an|the|some)\s+)+/, '');
      if (objectBare && strippedBare === objectBare) {
        restored++;
        return { ...it, rawText: stripped };
      }
    }
    return it;
  });
  return { items: restored ? out : items, restored: restored + split };
}
