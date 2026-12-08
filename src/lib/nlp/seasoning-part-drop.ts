/**
 * seasoning-part-drop.ts - s483 SEASON-DROP-ES: a Spanish seasoning part (`chile y limón`, `con tajín`, `y sal`) is no food.
 *
 * MECHANISM. A Mexican snack line names a food and what is sprinkled or squeezed on it: `jícama con chile y limón`,
 * `un mango con tajín`, `una cerveza con limón y sal`. Two passes cut the seasoning off as an item of its own:
 *  - the segmenter (live, deploy 80): `un elote` + `con chile` + `y limon`, `un mango` + `con tajin`, `pepino` + `limon y sal`;
 *  - splitSpanishCon() (spanish-con-split.ts): its SEASONINGS rule keeps `con chile` or `con limon` attached, but a LIST of
 *    them (`chile y limon`) is no listed seasoning, so `mango con chile y limon` splits into `mango` + `chile y limon`.
 * The mapper then bills that part as a food: OFF "Mango Chile Y Limon" (a candy, 250 kcal on the 100 g floor), `Chile con
 * queso` 28 g, a 28 g lime, a pink salt (s483 seat-es7 probes, 2026-12-08). A seasoning has no calories worth billing.
 *
 * RULE. In a line holding a Spanish joiner (`con` or `y` as a word), an item is DROPPED when, after its leading joiners,
 * its words are only SEASONINGS phrases joined by `y` / `e` / `con` / commas, it carries no brand, and at least one item
 * of the line is NOT such a part (a line of seasonings alone, `chile y limon`, is left as it is: it may be the candy).
 * Every word of the part must also stand in the line OUTSIDE a kept dish name (KEPT_DISH_NAMES, maskKeptDishNames()): the
 * `chile` of `chile con carne` or `chile con queso` is the dish, never a seasoning, however the segmenter cut it; and a
 * word the user never typed (a segmenter rewrite) is never dropped.
 * The list is closed: to widen it, add a phrase and a test, never a pattern. Out on purpose:
 *  - `salsa`, `crema`, `queso`, `mayonesa`, `chamoy`, `miel`, `azucar`, `mantequilla`, `aceite`: 10 kcal or more a spoon;
 *  - `hielo`: a drink's ice is owned by the drink passes;
 *  - `todo` (`tacos con todo` is a garnish rule of the con split, never an item of its own);
 *  - a count or a measure (`un limon`, `una pizca de sal`): an item with any other word is a food the user counted;
 *  - English (`with`, `and`, `lime`, `chili`): `chili` is a dish (`a hot dog with chili`), and no English line was measured.
 * NOT here: a seasoning still ATTACHED to its food (`pepinos con limon` kept whole) reaches the mapper as typed; cutting the
 * tail there moves the retrieval head (`pescado con limon` -> bare `pescado` bills a 10 g Fish record), a queued row.
 *
 * PASS ORDER. Right after splitSpanishCon(), which makes one of the two cut shapes, and before every other pass, so none of
 * them reads a seasoning part as a food. The SegmentationCache keeps the undropped answer: no SEG_PARSER_VERSION bump.
 * A drop removes an item, so no re-cap is needed. Pure; never mutates its input; untouched items are the same objects.
 */

import { maskKeptDishNames } from './kept-dish-names';

/**
 * Seasoning phrases, accent-folded, lowercase. Multi-word phrases are matched before their words. Each is under 10 kcal at
 * a typical sprinkle or squeeze (REASONING from USDA / OFF panels, s483 refute-es7): salt and pepper ~0; a lime squeezed
 * 1-11; chile powder about 8 a teaspoon; cinnamon about 6 a teaspoon; Tajin and Valentina about 2 a gram or teaspoon.
 */
export const SEASONING_PHRASES: readonly string[] = [
  'sal', 'pimienta', 'limon', 'chile', 'chile en polvo', 'chile piquin', 'tajin', 'oregano', 'cilantro', 'canela',
  'especias', 'valentina', 'salsa valentina', 'cebolla y cilantro', 'cilantro y cebolla',
];

/** Words joining two seasonings, or a seasoning to the food before it. */
const JOINERS = new Set(['con', 'y', 'e']);

export interface SeasoningDrop {
  /** Index in the input array of the dropped item. */
  index: number;
  /** The dropped item's rawText. */
  rawText: string;
}

interface Item {
  rawText: string;
  brand?: string;
}

const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const tokens = (s: string): string[] => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const PHRASES: readonly string[][] = SEASONING_PHRASES.map(p => p.split(' ')).sort((a, b) => b.length - a.length);

/** True when the text is only seasoning phrases, joiners and punctuation, and names at least one seasoning. */
export function isSeasoningPart(text: string): boolean {
  const t = tokens(text);
  let i = 0;
  let found = 0;
  while (i < t.length) {
    if (JOINERS.has(t[i])) {
      i++;
      continue;
    }
    const hit = PHRASES.find(p => p.every((w, k) => t[i + k] === w));
    if (!hit) return false;
    i += hit.length;
    found++;
  }
  return found > 0;
}

export function dropSeasoningParts<T extends Item>(lineKey: string, items: T[]): { items: T[]; drops: SeasoningDrop[] } {
  const lk = tokens(lineKey);
  if (!lk.some(w => w === 'con' || w === 'y')) return { items, drops: [] };
  // The line's words outside a kept dish name: a masked name is one `_`-joined word (`chile_con_carne`).
  const free = new Set(fold(maskKeptDishNames(lineKey)).split(/[^\p{L}\p{N}_]+/u).filter(Boolean));
  const typed = (text: string): boolean => tokens(text).every(w => JOINERS.has(w) || free.has(w));
  const part = items.map(it => !(it.brand && it.brand.trim()) && isSeasoningPart(it.rawText) && typed(it.rawText));
  if (!part.some(Boolean) || part.every(Boolean)) return { items, drops: [] };
  const drops: SeasoningDrop[] = [];
  const out: T[] = [];
  items.forEach((it, index) => {
    if (part[index]) drops.push({ index, rawText: it.rawText });
    else out.push(it);
  });
  return { items: out, drops };
}
