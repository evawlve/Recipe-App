/**
 * topping-portion.ts - a bare topping named after `con` / `with` bills a topping portion, not the record's default (s490 TOPPING-PORTION).
 *
 * MECHANISM. The segmenter (and splitSpanishCon()) hands a line's `con` / `with` part to the mapper as its bare words: `un cuernito con
 * jamon y queso` reaches the mapper as `jamon`, exactly as the same word typed alone does, so it bills the record's bare default (live,
 * deploy 83, warm: ham off_0728012527918 100 g, avocado fdc_171705 150 g, pineapple off_10410127 146 g, lettuce off_0033383650708 100 g,
 * chorizo off_9367930502662 100 g). The part's topping status lives only in the LINE; no rung below the route can read it.
 *
 * RULE. An item after the first whose whole folded rawText is a TOPPING_PORTIONS word, in a line that holds that word right after a
 * connector (`con`, `with`, `w`, `y`, `e`, `and`, or a comma) that itself follows the line's first `con` / `with`, is mapped as
 * `<grams> g <rawText>`: the mapper keys the same name (the segmenter's form or the parser's name) and bills the weight. The card,
 * MappingEventLog.rawLine and every other pass keep the typed words (as stripAbsentAddin()'s mapLine does).
 * NOT: an item with its own amount (`con 2 rebanadas de jamon`: its rawText is not a bare word); a word right after an amount, `de` /
 * `of` or a size word in the line (`con un aguacate`, `con mucho jamon`); a word with a number right after it in the line (`con
 * jamon, 100 g`: live, deploy 83, the split leaves `100 g` an orphan item and `jamon` bare); a word that also appears BEFORE the line's first `con` /
 * `with`; a line with no `con` / `with` (`huevos y jamon`); item-form input and the single-item fast path (no split, no line).
 * Grams: the home-week audit's sane topping table (s483 seat-esaudit, Rubric E): ham 30, chorizo 40, avocado as a garnish 35, pineapple 20,
 * lettuce 15, dry oats in a drink or on fruit 30. Beans, cheese, crema, yogurt and milk are OUT on purpose (module digest: a bean side
 * is a plate portion; cheese and crema already bill 30 g; yogurt and milk are a main as often as a topping).
 * s490 SIDE-SALAD: a bare salad after the con is the plate's side salad, 120 g (the audit's side salad). The same rule, one more
 * table row: `milanesa de pollo con ensalada` and `pollo asado con papas y ensalada` reached the mapper as a bare `ensalada` and
 * billed a packaged salad's whole label serving (live, deploy 83: 300 g, 361 g or 100 g, whichever record retrieval picked). A salad
 * the line OPENS with (`ensalada de pollo`, `una ensalada con pollo`, `ensalada cesar con pollo`) is never item 1+ as a bare word.
 *
 * Pure; never mutates its input.
 */

export const TOPPING_PORTIONS: Readonly<Record<string, number>> = Object.freeze({
  jamon: 30, ham: 30,
  chorizo: 40,
  aguacate: 35, avocado: 35,
  pina: 20, pineapple: 20,
  lechuga: 15, lettuce: 15,
  avena: 30, oats: 30,
  ensalada: 120, salad: 120,
});

const CON = new Set(['con', 'with', 'w']);
const CONNECTORS = new Set(['con', 'with', 'w', 'y', 'e', 'and']);

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const tokens = (s: string): string[] => fold(s).replace(/,/g, ' , ').split(/[^a-z0-9,]+/).filter(x => x !== '');

interface Item { rawText: string; brand?: string }

/** `{ mapLine, key, grams }` when item `index` is a bare topping named after the line's `con` / `with`, else null. */
export function toppingPortion(line: string, items: readonly Item[], index: number): { mapLine: string; key: string; grams: number } | null {
  if (index < 1 || index >= items.length) return null;
  const item = items[index];
  if (item.brand) return null;
  // s490 TOPPING-CON-ITEM: the segmenter can keep the connector on the part (`un cuernito con jamon y queso` -> `con jamon`, `y
  // queso`: live, deploy 86), so the part's words are the connector and the topping. One leading connector is read past.
  const all = tokens(item.rawText).filter(x => x !== ',');
  const glued = all.length === 2 && CONNECTORS.has(all[0]);
  const word = glued ? all.slice(1) : all;
  if (word.length !== 1) return null;
  const key = word[0];
  const grams = TOPPING_PORTIONS[key];
  if (grams === undefined) return null;
  const t = tokens(line);
  const firstCon = t.findIndex(x => CON.has(x));
  if (firstCon < 0) return null;
  if (t.slice(0, firstCon).includes(key)) return null;
  for (let i = firstCon + 1; i < t.length; i++) {
    if (t[i] !== key) continue;
    if (CONNECTORS.has(t[i - 1]) || t[i - 1] === ',') {
      // The user's own amount right AFTER the word (`huevos con jamon, 100 g`): the live split orphans `100 g` as its own item
      // and hands the mapper a bare `jamon`, so a topping weight would overwrite the amount the user typed.
      const next = t.slice(i + 1).find(x => x !== ',');
      if (next !== undefined && /^[0-9]/.test(next)) return null;
      const words = glued ? item.rawText.trim().replace(/^[^\p{L}\p{N}]*\p{L}+[^\p{L}\p{N}]+/u, '') : item.rawText.trim();
      return { mapLine: `${grams} g ${words}`, key, grams };
    }
  }
  return null;
}
