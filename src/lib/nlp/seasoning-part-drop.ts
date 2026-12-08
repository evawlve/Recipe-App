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
 *  - English here: s483 SEASON-DROP-EN (ENGLISH_SEASONING_PHRASES below) is the same rule with its own joiners and list.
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

/**
 * s483 SEASON-DROP-EN: the English twin. The segmenter cuts `jicama with chili and lime` into `jicama` + `chili` + `lime`, and
 * the parts bill a 236 g can of chili and a 67 g lime; `mango with tajin` bills a 100 g part, `salmon with lemon` a
 * 58 g lemon, `eggs with salt and pepper` two extra cards (seat-es9 probes, deploy 80). Same rule as the Spanish list, read only
 * on a line holding an English joiner (`with`, `and`, `w/`, `plus`), so a Spanish line keeps its list and an English line never
 * reads the Spanish one (`enchiladas with chile`: the chile there is a sauce). Each phrase is under 10 kcal a use (REASONING:
 * salt 0, black pepper about 2 a pinch, a lime or lemon squeezed 1-11, chili powder about 8 a teaspoon, hot sauce about 1 a
 * teaspoon, cinnamon about 6 a teaspoon, Tajin about 1 a gram). Out on purpose: `mustard`, `ketchup`, `salsa`, `butter`,
 * `honey`, `sugar`, `garlic` (a food or 10 kcal and more), and a count or a measure (`a lime`, `a pinch of salt`).
 * Two words are FOODS alone and count only beside another listed seasoning in the LINE (contextWordAllowed()): `chili` is the
 * dish (`a hot dog with chili`, `fries with chili and cheese`) and a seasoning in `chili and lime`, `chili lime`, `lime and
 * chili`; `pepper` is the vegetable (`sausage and pepper hero`) and a seasoning in `salt and pepper` only.
 */
export const ENGLISH_SEASONING_PHRASES: readonly string[] = [
  'salt', 'sea salt', 'black pepper', 'lime', 'lemon', 'lime juice', 'lemon juice', 'chili powder', 'chile powder',
  'chili flakes', 'red pepper flakes', 'tajin', 'hot sauce', 'cinnamon', 'cilantro', 'oregano', 'paprika', 'cumin',
];
/** A context word and the listed words that make it a seasoning when they stand next to it in the line (`and` skipped). */
const CONTEXT_WORDS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze(Object.assign(Object.create(null), {
  chili: new Set(['salt', 'lime', 'lemon', 'tajin']),
  pepper: new Set(['salt']),
}));
const ENGLISH_JOINERS = new Set(['with', 'and', 'w', 'plus']);
/**
 * The joiners a context word looks across for its neighbour: `and` / `plus` only. `with` attaches a garnish to a DISH, so
 * `chili with lime` is the dish with a lime (`cornbread and chili with lime` keeps the chili), never `chili and lime`.
 */
const CONTEXT_JOINERS = new Set(['and', 'plus']);
/**
 * A dish name goes on past a cut: when the item right after an English part starts with one of these words and is no part
 * itself, the part is the head of that name (`rice and salt and pepper shrimp` cut as `salt` + `pepper shrimp`, `a sandwich and
 * salt and vinegar chips`, `chicken, cilantro and lime rice`), so it is kept. `tea with lemon and honey` still drops the lemon.
 */
const NAME_GOES_ON = new Set(['pepper', 'vinegar', 'lime', 'lemon', 'chili']);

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

const byLength = (list: readonly string[]): readonly string[][] => list.map(p => p.split(' ')).sort((a, b) => b.length - a.length);
const PHRASES: readonly string[][] = byLength(SEASONING_PHRASES);
const ENGLISH_PHRASES: readonly string[][] = byLength(ENGLISH_SEASONING_PHRASES);

/** The line's word next to position i, the given joiners skipped (`salt and pepper`: `salt` is next to `pepper`). */
function neighbour(line: readonly string[], i: number, step: number, joiners: ReadonlySet<string>): string | null {
  let k = i + step;
  while (k >= 0 && k < line.length && joiners.has(line[k])) k += step;
  return line[k] ?? null;
}

/** A context word (`chili`, `pepper`) is a seasoning when, somewhere in the line, a word it names stands next to it. */
function contextWordAllowed(word: string, line: readonly string[], joiners: ReadonlySet<string>): boolean {
  const near = CONTEXT_WORDS[word];
  if (!near) return false;
  return line.some((w, i) => w === word
    && [neighbour(line, i, -1, joiners), neighbour(line, i, 1, joiners)].some(n => n != null && near.has(n)));
}

/**
 * True when the text is only seasoning phrases, joiners and punctuation, and names at least one seasoning. Spanish by
 * default; `english` reads the English joiners and list, and the context words against `line` (the line's tokens).
 */
export function isSeasoningPart(text: string, english = false, line: readonly string[] = []): boolean {
  const t = tokens(text);
  const joiners = english ? ENGLISH_JOINERS : JOINERS;
  const phrases = english ? ENGLISH_PHRASES : PHRASES;
  let i = 0;
  let found = 0;
  while (i < t.length) {
    if (joiners.has(t[i])) {
      i++;
      continue;
    }
    const hit = phrases.find(p => p.every((w, k) => t[i + k] === w));
    if (hit) i += hit.length;
    else if (english && contextWordAllowed(t[i], line, CONTEXT_JOINERS)) i++;
    else return false;
    found++;
  }
  return found > 0;
}

export function dropSeasoningParts<T extends Item>(lineKey: string, items: T[]): { items: T[]; drops: SeasoningDrop[] } {
  const lk = tokens(lineKey);
  const spanish = lk.some(w => w === 'con' || w === 'y');
  const english = lk.some(w => ENGLISH_JOINERS.has(w));
  if (!spanish && !english) return { items, drops: [] };
  // The line's words outside a kept dish name: a masked name is one `_`-joined word (`chile_con_carne`).
  const free = new Set(fold(maskKeptDishNames(lineKey)).split(/[^\p{L}\p{N}_]+/u).filter(Boolean));
  const typed = (text: string, joiners: ReadonlySet<string>): boolean => tokens(text).every(w => joiners.has(w) || free.has(w));
  const unbranded = (it: T): boolean => !(it.brand && it.brand.trim());
  const es = items.map(it => unbranded(it) && spanish && isSeasoningPart(it.rawText) && typed(it.rawText, JOINERS));
  const en = items.map(it => unbranded(it) && english && isSeasoningPart(it.rawText, true, lk) && typed(it.rawText, ENGLISH_JOINERS));
  // English adds a seasoning AFTER its food (`fries with salt`); a line LED by one is a name (`salt and vinegar chips`,
  // `salt and pepper shrimp` cut as `salt` + `pepper shrimp`), so an English part drops only after the line's first food.
  const firstFood = items.findIndex((_, i) => !es[i] && !en[i]);
  const nameGoesOn = (i: number): boolean => i + 1 < items.length && !es[i + 1] && !en[i + 1]
    && NAME_GOES_ON.has(tokens(items[i + 1].rawText).find(w => !ENGLISH_JOINERS.has(w)) ?? '');
  const part = items.map((_, i) => es[i] || (en[i] && firstFood >= 0 && i > firstFood && !nameGoesOn(i)));
  if (!part.some(Boolean) || part.every(Boolean)) return { items, drops: [] };
  const drops: SeasoningDrop[] = [];
  const out: T[] = [];
  items.forEach((it, index) => {
    if (part[index]) drops.push({ index, rawText: it.rawText });
    else out.push(it);
  });
  return { items: out, drops };
}
