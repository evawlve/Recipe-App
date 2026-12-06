/**
 * amount-of-split.ts - an `<amount> <unit> of <food>` written straight after another food starts a new item.
 *
 * MECHANISM. A dictated line often has no separator between foods: `three chocolate rice cakes one Oko 000 250 g of mixed
 * berries`. The LLM segmenter (seg-v2) then sometimes misplaces the boundary in front of the measure. Measured shapes
 * (s481 SPLIT-AMOUNT, live draws 2026-12-03 and 2026-12-05, and one organic SegmentationCache row):
 * - MERGE: one item holds both foods, `one Oko 000 250 g of mixed berries` (form `mixed berries`): the first food is lost.
 * - SHIFT: the measure lands on the food BEFORE it, [`one Oko 000 250 g` | `mixed berries`]: the first food is billed
 *   250 g and the second loses its amount (organic: [`real good chicken tenders 500 g` | `riced cauliflower`]).
 * The `of` settles the direction: `250 g of X` always measures X, never the food before it.
 *
 * RULE. A BOUNDARY is a mass or volume measure (`normalizeUnitToken()` kind `mass` or `volume`; `250 g`, `250g`, `1 cup`,
 * `8 oz`; a whole or decimal number, never a fraction) followed by `of`, whose previous word is a FOOD WORD: letters, not
 * in STOP (articles, hedges like `about` / `nearly`, connectors like `and` / `with` / `x` / `to`, number words, eating
 * verbs, units). A bare number directly before the measure (`Oko 000 250 g of`) counts when the word before IT is a food
 * word; a mixed number (`1 1/2 cups of`), a range (`6 to 8 oz of`) or `2 x 200 g of` never does.
 * - MERGE: an item whose rawText holds a boundary after its first word is cut there. Each part keeps the item's mealType;
 *   the brand and the normalizedForm stay only on the part whose words hold them, else ''.
 * - SHIFT: item i ending in a measure whose previous word is a food word, when the line reads `<item i> of <item i+1>`,
 *   gives the measure and its `of` to item i+1.
 * - RESTORE: an item with no leading measure, found ONCE in the line right after `<measure> of`, gets that measure back
 *   when no item holds it (organic: `17.1 ounces of real good chicken tenders` came back as `real good chicken tenders`).
 * MERGE does not fire when a new part repeats another item's rawText (the segmenter already split it).
 * A size or container word (`a large 32 oz of`, `a bottle 500 ml of`) is not a food word, and a nutrient that ends the
 * item (`a quest bar 21 g of protein`) is not a boundary: both are one food described by its measure.
 * MERGE cuts only when the part before the measure carries its OWN amount (a digit or a number word first, or a measure of
 * its own), so both parts are counted foods: `one oikos 220 g of mixed berries` cuts; `a Starbucks 16 oz of cold brew`,
 * `fage 0 170 g of greek yogurt` and `chicken breast 8 oz of it` stay one food. KNOWN COST: a head opening with a bare
 * digit that is part of a name (`7 up 12 oz of soda`) still cuts; a merge with no amount on its head (`rice cakes 200g of
 * mixed berries`) is left merged. Pinned in the unit suite.
 *
 * PASS ORDER. Runs right after splitSpanishCon (cache hit, fresh LLM, or heuristic fallback) and before every other pass,
 * so they read what a correctly splitting segmenter returns. The SegmentationCache keeps the unsplit answer, so no
 * SEG_PARSER_VERSION bump. A split adds items: the route re-caps at MAX_SEGMENTED_ITEMS (review H1).
 *
 * Pure; never mutates its input; untouched items are returned as the same objects.
 */

import { normalizeUnitToken } from '@/lib/parse/unit';

export interface AmountOfSplit {
  kind: 'merge' | 'shift' | 'restore';
  /** Index in the ORIGINAL input array of the item cut (merge), giving its trailing measure (shift) or given one back (restore). */
  index: number;
  /** The parts, in order. */
  parts: string[];
}

interface Item {
  rawText: string;
  normalizedForm?: string;
  brand?: string;
}

/** Words that may stand before a measure without being a food. */
const STOP: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'some', 'my', 'about', 'around', 'roughly', 'approximately', 'approx', 'abt', 'like', 'maybe', 'just',
  'under', 'over', 'nearly', 'almost', 'bit', 'little', 'least', 'most', 'only', 'another', 'extra', 'more', 'less',
  'additional', 'last', 'first', 'total', 'each', 'per', 'est', 'estimated', 'probably', 'also', 'then',
  'and', 'or', 'with', 'w', 'w/', 'plus', 'to', 'x', 'between', 'than', 'of', 'in', 'on', 'into', 'onto', 'from', 'for',
  'de', 'y', 'con',
  'half', 'quarter', 'third', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'dozen', 'couple', 'few', 'several',
  'i', 'we', 'had', 'have', 'ate', 'eat', 'eaten', 'drank', 'drink', 'added', 'add', 'used', 'use', 'put', 'poured',
  'got', 'grabbed', 'made', 'cooked', 'finished', 'snacked', "i'm", 'im', 'eating', 'having', 'drinking',
  'small', 'medium', 'large', 'big', 'tall', 'grande', 'venti', 'trenta', 'regular', 'jumbo', 'mini', 'whole', 'full', 'entire', 'single',
  'can', 'cans', 'bottle', 'bottles', 'glass', 'glasses', 'mug', 'mugs', 'carton', 'cartons', 'jar', 'jars', 'box', 'boxes', 'bag', 'bags',
  'pack', 'packs', 'packet', 'packets', 'package', 'pouch', 'container', 'tub', 'tray', 'sleeve', 'serving', 'servings', 'bowl', 'bowls',
  'plate', 'plates', 'cupful', 'shot', 'shots', 'slice', 'slices', 'piece', 'pieces', 'scoop', 'scoops', 'handful', 'portion', 'order',
]);

/** A nutrient after `<measure> of` describes the food before it when nothing food-like follows (`a quest bar 21 g of protein`). */
const NUTRIENT: ReadonlySet<string> = new Set([
  'protein', 'fiber', 'fibre', 'sugar', 'sugars', 'carb', 'carbs', 'carbohydrates', 'fat', 'fats', 'sodium', 'calories', 'cals', 'kcal', 'caffeine',
]);

const NUM_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const NUM_UNIT_RE = /^(?:\d+(?:\.\d+)?|\.\d+)([a-z]+)$/;
const WORD_RE = /^[a-z][a-z'’&-]*$/;

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const bare = (tok: string): string => tok.toLowerCase().replace(/^[("']+|[)"',.;:!?]+$/g, '');

function isMeasure(unit: string): boolean {
  const u = normalizeUnitToken(unit);
  return u.kind === 'mass' || u.kind === 'volume';
}

function isFoodWord(tok: string | undefined): boolean {
  if (tok === undefined) return false;
  const w = bare(tok);
  return WORD_RE.test(w) && !STOP.has(w) && !isMeasure(w);
}

/** Measure length (1 for `250g`, 2 for `250 g`) of a measure starting at token i, or 0. */
function measureAt(toks: string[], i: number): number {
  const t = bare(toks[i] ?? '');
  const glued = NUM_UNIT_RE.exec(t);
  if (glued && isMeasure(glued[1])) return 1;
  if (NUM_RE.test(t) && toks[i + 1] !== undefined && isMeasure(bare(toks[i + 1]))) return 2;
  return 0;
}

/** True when the words before token i end in a food word (or a food word and one bare whole number). */
function foodBefore(toks: string[], i: number): boolean {
  if (isFoodWord(toks[i - 1])) return true;
  return /^\d+$/.test(bare(toks[i - 1] ?? '')) && isFoodWord(toks[i - 2]);
}

/** Explicit amount words that may open a part (never `a` / `an` / `un` / `una`). */
const NUMBER_WORDS: ReadonlySet<string> = new Set([
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez',
]);

/** True when a part carries its OWN amount: it opens with a digit or a number word, or holds a measure of its own. */
function hasOwnAmount(head: string[]): boolean {
  const first = bare(head[0] ?? '');
  return /^\d/.test(first) || NUMBER_WORDS.has(first) || head.some((_, j) => measureAt(head, j) > 0);
}

/** Token indexes where a merged item is cut: a boundary measure followed by `of` and a word, when the part before it
 * carries its own amount (`one Oko 000 | 250 g of`), so both parts are counted foods. */
function mergeCuts(toks: string[]): number[] {
  const cuts: number[] = [];
  for (let i = 1; i < toks.length; i++) {
    const len = measureAt(toks, i);
    if (len === 0) continue;
    if (bare(toks[i + len] ?? '') !== 'of' || toks[i + len + 1] === undefined) continue;
    if (NUTRIENT.has(bare(toks[i + len + 1])) && !isFoodWord(toks[i + len + 2])) continue;
    if (!hasOwnAmount(toks.slice(cuts.length > 0 ? cuts[cuts.length - 1] : 0, i))) continue;
    if (foodBefore(toks, i)) cuts.push(i);
  }
  return cuts;
}

export function splitAmountOfBoundaries<T extends Item>(lineKey: string, items: T[]): { items: T[]; splits: AmountOfSplit[] } {
  const splits: AmountOfSplit[] = [];
  const texts = items.map(it => fold(it.rawText));
  const echoed = (part: string, self: number): boolean => texts.some((t, j) => j !== self && t === fold(part));

  // MERGE: cut inside one item.
  const merged: Array<{ item: T; from: number }> = [];
  items.forEach((item, index) => {
    const toks = item.rawText.trim().split(/\s+/);
    const cuts = mergeCuts(toks);
    const parts: string[] = [];
    let from = 0;
    for (const c of cuts) {
      parts.push(toks.slice(from, c).join(' '));
      from = c;
    }
    parts.push(toks.slice(from).join(' '));
    if (cuts.length === 0 || parts.some(p => echoed(p, index))) {
      merged.push({ item, from: index });
      return;
    }
    const keep = (value: string | undefined, part: string): string =>
      value && fold(part).includes(fold(value)) ? value : '';
    for (const p of parts) {
      merged.push({ item: { ...item, rawText: p, brand: keep(item.brand, p), normalizedForm: keep(item.normalizedForm, p) }, from: index });
    }
    splits.push({ kind: 'merge', index, parts });
  });

  // SHIFT: a trailing measure that the line gives to the next item.
  const line = fold(lineKey);
  const out = merged.map(m => m.item);
  for (let k = 0; k + 1 < out.length; k++) {
    const toks = out[k].rawText.trim().split(/\s+/);
    const n = toks.length;
    const len = n >= 2 && measureAt(toks, n - 1) === 1 ? 1 : n >= 3 && measureAt(toks, n - 2) === 2 ? 2 : 0;
    if (len === 0 || !foodBefore(toks, n - len)) continue;
    if (!line.includes(`${fold(out[k].rawText)} of ${fold(out[k + 1].rawText)}`)) continue;
    const head = toks.slice(0, n - len).join(' ');
    const tail = `${toks.slice(n - len).join(' ')} of ${out[k + 1].rawText.trim()}`;
    out[k] = { ...out[k], rawText: head };
    out[k + 1] = { ...out[k + 1], rawText: tail };
    splits.push({ kind: 'shift', index: merged[k].from, parts: [head, tail] });
  }

  // RESTORE: a measure the line puts right before an item that no item kept.
  for (let k = 0; k < out.length; k++) {
    const raw = fold(out[k].rawText);
    const toks = raw.split(' ');
    if (measureAt(toks, 0) > 0) continue;
    const at = line.indexOf(` of ${raw}`);
    if (at < 0 || line.indexOf(` of ${raw}`, at + 1) >= 0) continue;
    const before = line.slice(0, at).split(' ');
    const n = before.length;
    const len = n >= 1 && measureAt(before, n - 1) === 1 ? 1 : n >= 2 && measureAt(before, n - 2) === 2 ? 2 : 0;
    if (len === 0) continue;
    const measure = before.slice(n - len).join(' ');
    if (out.some(it => fold(it.rawText).includes(measure))) continue;
    const restored = `${measure} of ${out[k].rawText.trim()}`;
    out[k] = { ...out[k], rawText: restored };
    splits.push({ kind: 'restore', index: merged[k].from, parts: [restored] });
  }
  return { items: out, splits };
}
