/**
 * spanish-con-split.ts - a Spanish `X con Y` item is two foods unless the phrase names one dish.
 *
 * MECHANISM. The fast path already routes a short `con` line to the segmenter (MULTI_ITEM_SIGNALS in the parse route,
 * masked by KEPT_DISH_NAMES). The segmenter prompt (seg-v2) has no Spanish rule, so it keeps `huevos con chorizo`,
 * `pan con mantequilla` and `cereal con leche` at ONE item (8 of 8 routed `con` lines, s453 A1m; s473 re-measure). The
 * mapper then bills a dish record, an AI dish or a wrong record (`Pan con salvado` for bread with butter).
 * Diego's ruling (2026-12-01, "yes on con"): split into two foods, keeping real dish names whole.
 *
 * RULE. For each item with no brand, every standalone `con` OUTSIDE a kept name is a split point:
 * - Kept names: KEPT_DISH_NAMES (the fast-path list, kept-dish-names.ts) plus CON_KEEP_WHOLE below, read with each
 *   listed Spanish diminutive as its base word (`una lechita con chocolate` is kept as `leche con chocolate` is).
 * - A `con` right after a `made with` word (hecho, preparado, relleno, bañado, cubierto, hice, preparé, cociné, ...)
 *   keeps the whole item (a dish named with its parts or its filling).
 * - A `con` whose next part is a zero-calorie seasoning or garnish (sal, pimienta, hielo, canela, cilantro, `todo` as in
 *   `tacos con todo`, ...) is not a split point: the part stays attached, as the segmenter's English rule keeps "never
 *   split off zero-calorie seasonings".
 * - Every part must be non-empty, else the item is left as it is (`con refresco`, a fragment the segmenter cut).
 * - A part that another item already carries (same words) leaves the item as it is: the segmenter split it AND echoed it.
 * Each part keeps the item's mealType and brand and gets normalizedForm '', so it reaches the mapper exactly as the same
 * words typed alone on the fast path do.
 *
 * RE-JOIN (s485 SEG-REJOIN, Diego's daily list 85c / item 86). The segmenter itself cuts some kept names at their `con`
 * (live, deploy 81, warm: every avena member and `burrito de frijoles con queso` reached the mapper as two items, e.g.
 * `una taza de avena` + `leche`; 15 sends of other kept names came back whole). So when the route passes the line, two
 * ADJACENT unbranded items `<a>`, `<b>` become ONE item `<a> con <b>` when (1) the line reads `<a> con <b>` (folded words,
 * single-spaced, at word edges: a `y`, a comma or a rewritten part never joins) and (2) that `con` lies inside a REJOIN_WHOLE
 * name (the cup, bowl and plate avena names and the atoles, diminutives folded) and (3) the staple door names `<noun> con <b>`
 * (<noun> = the last word of `<a>`) as it names `<noun> con leche`: so `<b>` is `leche` or `leche` with a #906 milk word, and
 * `leche de vainilla`, `leche condensada` or `leche de vaca` never joins (s485 REJOIN-2: whole, such a line bills a vanilla
 * milk with no atole, an oat waffle, a chickpea milk or 80 g of dry oats; live, deploy 82, item sends). A part the segmenter
 * cut WITH its `con` (`dos tazas de avena` + `con leche light`, live, deploy 82) reads as `<b>` with that `con` in the gap.
 * A part with its own amount (`con un vaso de leche`) never makes one, so it stays its own item.
 * The joined item keeps `<a>`'s mealType and brand and gets normalizedForm '' (the parts' forms are the segmenter's
 * English for avena), so the parser reads the joined words and their amount (`dos tazas de avena con leche` -> 2 cups)
 * and the staple door names the food. Then the split runs as before.
 *
 * CHEESE-IN-DISH (s490 SPLIT-EXTRA, esaudit class 9). A quesadilla or a mollete holds its cheese: its record bills it. Live, deploy 83,
 * warm (s490 seat-splitextra), `dos quesadillas de harina con queso`, `quesadilla con queso`, `quesadilla de pollo con queso` and
 * `molletes con queso` each reach the mapper as the dish plus a bare `queso` part billed 30 g on top (off_9339687266388), whether
 * the segmenter or the split above cut it (`un burrito de frijoles con queso`, a CON_KEEP_WHOLE name, arrives cut: the segmenter
 * cuts such a line itself, so a kept-whole entry alone is inert; whole, the phrase keys an AI or macros-only record). So, last,
 * an unbranded item whose words are only CHEESE_TAILS (`queso`, `quesito`, a leading `con` allowed) is DROPPED when the item right
 * before it is a CHEESE_DISH_HEADS dish (an article or a count, then the head noun, then any words) and the line reads
 * `<dish> con <tail>`. The dish item is untouched (its key, its count, its card). Closed lists, Diego reviews them: a cheese
 * tail with any other word (`queso extra`, `mucho queso`, `queso oaxaca`) is real added cheese and stays an item, and a dish
 * whose cheese is optional (`burrito`, `tacos`, `enchiladas`, `tostadas`, `frijoles`) keeps its cheese item.
 *
 * PASS ORDER. Runs FIRST after the split is known (cache hit, fresh LLM, or heuristic fallback) and before every other
 * pass, so they read what a splitting segmenter would have returned. The SegmentationCache keeps the unsplit answer, so
 * no SEG_PARSER_VERSION bump. The route re-caps the result at MAX_SEGMENTED_ITEMS (review H1): a split adds items.
 *
 * Pure; never mutates its input; untouched items are returned as the same objects.
 */

import { maskKeptDishNames, maskPhrases } from './kept-dish-names';
import { foldSpanishDiminutives } from '../mapping/spanish-detect';
import { rewriteSpanishStapleNames } from '../mapping/spanish-staple-names';

/**
 * Phrases kept whole beyond KEPT_DISH_NAMES: each names ONE food with its own record and portion. DRAFT (s476), for
 * Diego's review. Not on the fast path (KEPT_DISH_NAMES is, with a mobile twin); these only stop the split.
 */
export const CON_KEEP_WHOLE: readonly string[] = [
  'arroz con frijoles', 'hamburguesa con queso', 'hamburguesa doble con queso', 'cuarto de libra con queso',
  'chocolate con leche', 'agua con gas', 'esquites con queso', 'media luna con jamon y queso', 'medialuna con jamon y queso',
  'galletas con chispas', 'pan con pasas', 'pan con salvado',
  'agua con azucar', 'agua con miel', 'pollo con mole', 'mole con pollo',
  // s485 SPLIT-EXTRA: the `con` part is inside the dish (Diego's daily list 85c: avena con leche is ONE food). Each kept line
  // reaches the mapper whole and the staple door (spanish-staple-names.ts) names it: `avena con leche` -> cooked oatmeal,
  // `atole(s) con leche` -> the atole drink, `burrito(s) de frijol(es) con queso` -> a bean and cheese burrito. The avena
  // names carry their cup, bowl, plate or article: a bare `avena con leche` also sits inside `galletas de avena con leche`
  // (cookies AND a glass of milk), which kept whole bills 100 g to 300 g of oat cookies and drops the milk (measured), so the bare name stays split.
  'una avena con leche', 'taza de avena con leche', 'tazas de avena con leche', 'tazon de avena con leche', 'plato de avena con leche',
  'atole con leche', 'atoles con leche',
  'burrito de frijoles con queso', 'burritos de frijoles con queso', 'burrito de frijol con queso', 'burritos de frijol con queso',
];

/**
 * RE-JOIN members (module header): the CON_KEEP_WHOLE names the live segmenter cuts at their `con` AND that bill a cup, bowl
 * or plate of oatmeal, or the atole drink, once whole. Not `una avena con leche` or the bean-and-cheese burritos: whole, a bare `un`/`una` count reaches
 * applyOffBareQueryGuard() with the staple door's English name and bills the category lexicon's default (40 g of oatmeal,
 * 28 g for a burrito), so those stay cut until a portion row fixes the bare count. Each member is in CON_KEEP_WHOLE too.
 */
const REJOIN_WHOLE: readonly string[] = [
  'taza de avena con leche', 'tazas de avena con leche', 'tazon de avena con leche', 'plato de avena con leche',
  // s485 REJOIN-2: the atole bills its one drink record whole, bare, counted, in a cup or a glass, with a milk word or not
  // (live, deploy 82, item sends); the segmenter cut `dos atoles con leche de soya` (2 of 2 sends), `un atole con leche entera` (1 of 2).
  'atole con leche', 'atoles con leche',
];

/** CHEESE-IN-DISH (module header): dishes whose record holds the cheese, and the bare tails they make redundant. Diego reviews both. */
const CHEESE_DISH_HEADS: ReadonlySet<string> = new Set(['quesadilla', 'quesadillas', 'quesadillita', 'quesadillitas', 'mollete', 'molletes']);
const CHEESE_TAILS: ReadonlySet<string> = new Set(['queso', 'quesito']);
const COUNT_WORDS = new Set(['un', 'una', 'unos', 'unas', 'dos', 'tres', 'cuatro', 'cinco', 'media', 'medio', 'mi', 'mis']);

const MADE_WITH = new Set(['hecho', 'hecha', 'hechos', 'hechas', 'preparado', 'preparada', 'preparados', 'preparadas',
  'relleno', 'rellena', 'rellenos', 'rellenas', 'banado', 'banada', 'banados', 'banadas', 'cubierto', 'cubierta', 'cubiertos',
  'cubiertas', 'hice', 'hizo', 'prepare', 'preparo', 'cocine', 'cocino']);

const SEASONINGS: readonly string[] = [
  'sal', 'pimienta', 'sal y pimienta', 'hielo', 'canela', 'limon', 'chile', 'chile en polvo', 'tajin', 'especias', 'oregano',
  'todo', 'cilantro', 'cebolla y cilantro', 'cilantro y cebolla',
];

export interface ConSplit {
  /** Index of the split item in the input array (after the RE-JOIN when a line is passed). */
  index: number;
  /** The item's rawText before the split. */
  rawText: string;
  /** The parts, in order. */
  parts: string[];
}

interface Item {
  rawText: string;
  normalizedForm?: string;
  brand?: string;
}

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const ACCENTS: Partial<Record<string, string>> = { a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uúü]', n: '[nñ]' };
const phraseRe = (phrases: readonly string[]): RegExp => new RegExp('(^|[^\\p{L}\\p{N}_])(' + phrases.map(p => p.split(' ')
  .map(w => [...w].map(c => ACCENTS[c] ?? c).join('')).join(' ')).join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');
const KEEP_RE = phraseRe(CON_KEEP_WHOLE);
const REJOIN_RE = phraseRe(REJOIN_WHOLE);
const CON_RE = /(^|[^\p{L}\p{N}_])con(?![\p{L}\p{N}_])/giu;

/**
 * Single-spaced text with every kept name's spaces turned to `_` (same length, so offsets map back). A listed Spanish
 * diminutive counts as its base word (s483 CON-DIM, maskPhrases()): `un arrocito con frijolitos` is `arroz con frijoles`.
 */
function mask(text: string): string {
  return maskPhrases(maskKeptDishNames(text), KEEP_RE);
}

function splitParts(rawText: string): string[] | null {
  const text = rawText.trim().replace(/\s+/g, ' ');
  const masked = mask(text);
  const cuts: Array<[number, number]> = [];
  for (const m of masked.matchAll(CON_RE)) {
    const start = (m.index ?? 0) + m[1].length;
    const before = fold(text.slice(0, start)).trim().split(' ').pop() ?? '';
    if (MADE_WITH.has(before)) return null;
    const after = fold(text.slice(start + 3)).trim();
    if (SEASONINGS.some(s => after === s || after.startsWith(`${s} con `))) continue;
    cuts.push([start, start + 3]);
  }
  if (cuts.length === 0) return null;
  const parts: string[] = [];
  let from = 0;
  for (const [s, e] of cuts) {
    parts.push(text.slice(from, s).trim());
    from = e;
  }
  parts.push(text.slice(from).trim());
  return parts.every(p => p.length > 0) ? parts : null;
}

const WORD = /[\p{L}\p{N}_]/u;

/** True when `needle` occurs in `hay` with no letter or digit right before or after it. */
function hasWords(hay: string, needle: string): boolean {
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    if (!WORD.test(hay.charAt(at - 1)) && !WORD.test(hay.charAt(at + needle.length))) return true;
  }
  return false;
}

/**
 * RE-JOIN condition (3): the staple door names `<noun> con <tail>` (<noun> = the head's last word) as it names `<noun> con leche`,
 * both read with the parser's diminutive fold, as the door reads parsed.name (`con lechita` is `con leche`).
 */
function doorNamesTail(head: string, tail: string): boolean {
  const door = (words: string): string => rewriteSpanishStapleNames(foldSpanishDiminutives(words.split(' ')).join(' '));
  const noun = fold(head).split(' ').pop() ?? '';
  return door(`${noun} con ${fold(tail)}`) === door(`${noun} con leche`);
}

/** RE-JOIN (module header): adjacent `<a>` + `<b>` -> `<a> con <b>` when the line reads so, the `con` is inside a REJOIN_WHOLE name and the door names the tail. */
function joinKeptCon<T extends Item>(items: T[], line: string): { items: T[]; joins: string[] } {
  const lineF = fold(line).replace(/\s+/g, ' ');
  const out: T[] = [];
  const joins: string[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    const head = prev ? prev.rawText.trim().replace(/\s+/g, ' ') : '';
    const tail = item.rawText.trim().replace(/\s+/g, ' ').replace(/^con /i, '');
    const text = `${head} con ${tail}`;
    if (prev && !prev.brand && !item.brand && head && tail && hasWords(lineF, fold(text)) && maskPhrases(text, REJOIN_RE).charAt(head.length) === '_'
      && doorNamesTail(head, tail)) {
      out[out.length - 1] = { ...prev, rawText: text, normalizedForm: '' };
      joins.push(text);
      continue;
    }
    out.push(item);
  }
  return { items: out, joins };
}

/** CHEESE-IN-DISH (module header): the first word after any count words is the head (`dos quesadillas de harina`, never `tacos de quesadilla`). */
function isCheeseDish(text: string): boolean {
  const w = fold(text).trim().split(/\s+/);
  let i = 0;
  while (i < w.length && (COUNT_WORDS.has(w[i]) || /^\d+$/.test(w[i]))) i++;
  return CHEESE_DISH_HEADS.has(w[i] ?? '');
}

/** CHEESE-IN-DISH (module header): drop a bare cheese tail right after a cheese dish, when the line reads `<dish> con <tail>`. */
function dropCheeseInDish<T extends Item>(items: T[], line: string): { items: T[]; drops: string[] } {
  const lineF = fold(line).replace(/\s+/g, ' ');
  const out: T[] = [];
  const drops: string[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    const tail = fold(item.rawText).trim().replace(/\s+/g, ' ').replace(/^con /, '');
    if (prev && !prev.brand && !item.brand && CHEESE_TAILS.has(tail) && isCheeseDish(prev.rawText)
      && hasWords(lineF, `${fold(prev.rawText).trim().replace(/\s+/g, ' ')} con ${tail}`)) {
      drops.push(item.rawText);
      continue;
    }
    out.push(item);
  }
  return drops.length > 0 ? { items: out, drops } : { items, drops };
}

/**
 * The con split. With `line` (the route passes its lineKey) the RE-JOIN runs first, so `splits[].index` counts the
 * re-joined items, and the CHEESE-IN-DISH drop runs last; without it (offline callers) the items are split exactly as before
 * and `joins` and `drops` are empty.
 */
export function splitSpanishCon<T extends Item>(input: T[], line?: string): { items: T[]; splits: ConSplit[]; joins: string[]; drops: string[] } {
  const { items, joins } = line === undefined ? { items: input, joins: [] } : joinKeptCon(input, line);
  const out: T[] = [];
  const splits: ConSplit[] = [];
  const texts = items.map(it => fold(it.rawText).trim().replace(/\s+/g, ' '));
  items.forEach((item, index) => {
    const parts = item.brand ? null : splitParts(item.rawText);
    const echoed = parts?.some(p => texts.some((t, j) => j !== index && t === fold(p)));
    if (!parts || echoed) {
      out.push(item);
      return;
    }
    for (const p of parts) out.push({ ...item, rawText: p, normalizedForm: '' });
    splits.push({ index, rawText: item.rawText, parts });
  });
  if (line === undefined) return { items: out, splits, joins, drops: [] };
  const cd = dropCheeseInDish(out, line);
  return { items: cd.items, splits, joins, drops: cd.drops };
}
