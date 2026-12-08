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
 * PASS ORDER. Runs FIRST after the split is known (cache hit, fresh LLM, or heuristic fallback) and before every other
 * pass, so they read what a splitting segmenter would have returned. The SegmentationCache keeps the unsplit answer, so
 * no SEG_PARSER_VERSION bump. The route re-caps the result at MAX_SEGMENTED_ITEMS (review H1): a split adds items.
 *
 * Pure; never mutates its input; untouched items are returned as the same objects.
 */

import { maskKeptDishNames, maskPhrases } from './kept-dish-names';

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

const MADE_WITH = new Set(['hecho', 'hecha', 'hechos', 'hechas', 'preparado', 'preparada', 'preparados', 'preparadas',
  'relleno', 'rellena', 'rellenos', 'rellenas', 'banado', 'banada', 'banados', 'banadas', 'cubierto', 'cubierta', 'cubiertos',
  'cubiertas', 'hice', 'hizo', 'prepare', 'preparo', 'cocine', 'cocino']);

const SEASONINGS: readonly string[] = [
  'sal', 'pimienta', 'sal y pimienta', 'hielo', 'canela', 'limon', 'chile', 'chile en polvo', 'tajin', 'especias', 'oregano',
  'todo', 'cilantro', 'cebolla y cilantro', 'cilantro y cebolla',
];

export interface ConSplit {
  /** Index in the ORIGINAL input array of the split item. */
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
const KEEP_RE = new RegExp('(^|[^\\p{L}\\p{N}_])(' + CON_KEEP_WHOLE.map(p => p.split(' ')
  .map(w => [...w].map(c => ACCENTS[c] ?? c).join('')).join(' ')).join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');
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

export function splitSpanishCon<T extends Item>(items: T[]): { items: T[]; splits: ConSplit[] } {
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
  return { items: out, splits };
}
