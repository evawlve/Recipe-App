/**
 * kept-seasoning.ts - s490 CON-SEASONING-KEPT: `mango con chile` is the mango, so the mapper retrieves `mango`.
 *
 * MECHANISM. splitSpanishCon() (spanish-con-split.ts) never cuts a `con` whose tail is a listed seasoning (`con chile`,
 * `con limon`, `con tajin`), so the item reaches the mapper whole and the whole phrase is the retrieval key. On a fruit or a
 * vegetable eaten as a snack the phrase names a PRODUCT, not the food: live, deploy 83, warm (s490 seat-conseason):
 * `mango con chile` -> a chile-mango candy 100 g, `fruta con chile` -> fruit candies 15 g, `pepino con chile` -> a
 * cucumber-lime agua fresca 71 g, `una pera con chile` -> a pear chocolate 100 g, `jicama con chile` -> a fava-bean snack,
 * `elote con chile` -> a chile con queso dip 28 g. The same head typed alone bills the fruit or the vegetable. A list of
 * seasonings (`chile y limon`) is already cut by the con split and dropped by dropSeasoningParts() (seasoning-part-drop.ts).
 *
 * RULE. The item is `<head> con <seasoning>` (its first `con`, accent-folded), where:
 *  - every head word is a HEAD_NOUN or a HEAD_WORD (an article or a count), and one is a HEAD_NOUN;
 *  - the seasoning is exactly one KEPT_TAILS phrase, each of which the con split keeps attached (a test pins that).
 * Then the mapper reads `<head>` as typed and NO segmenter form (the form keeps the phrase), exactly as the head typed alone.
 * The card, MappingEventLog.rawLine and every other pass keep the typed line (as stripAbsentAddin()'s head does).
 * Closed lists: to widen, add a word and a test, never a pattern. Out on purpose:
 *  - a dish or a meat (`chile con carne`, `huevos con chile`, `pollo con chile`, `pescado con limon`, `tacos con chile`): the
 *    chile is a sauce, or the bare head bills a scrap (`pescado` -> a 10 g Fish record, SEASON-DROP-ES digest);
 *  - a packaged snack (`cacahuates`, `papas`, `papitas`, `palomitas`): the phrase is often the product itself (s490 #917
 *    BARE-SNACK-FLOOR owns the `cacahuates con chile` portion);
 *  - a drink (`agua con limon`), a cooked or cut head (`elotes cocidos`, `fruta picada`): not measured, a later row;
 *  - a branded item (the route passes no brand line here) and any English line (`mango with chili` is SEASON-DROP-EN's).
 * Pure: no env, no I/O, never throws.
 */

export interface KeptSeasoning {
  /** The text the mapper sees: the item before ` con `, as typed. */
  head: string;
  /** The seasoning as typed, after ` con `. */
  seasoning: string;
}

/** Fruits and vegetables eaten with chile, lime or salt, each with a bare winner measured on deploy 83 (seat-conseason). */
export const HEAD_NOUNS: ReadonlySet<string> = new Set([
  'mango', 'fruta', 'pepino', 'pepinos', 'pera', 'jicama', 'elote', 'elotes', 'pina', 'melon',
]);
const HEAD_WORDS = new Set(['un', 'una', 'unos', 'unas', 'medio', 'media', 'dos', 'tres', 'mi']);
/** Each is in splitSpanishCon()'s SEASONINGS (the split keeps it attached) and in dropSeasoningParts()'s SEASONING_PHRASES. */
export const KEPT_TAILS: readonly string[] = ['chile', 'chile en polvo', 'tajin', 'limon', 'sal'];

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** `una pera con chile` -> { head: 'una pera', seasoning: 'chile' }; null keeps the line as typed. */
export function stripKeptSeasoning(text: string): KeptSeasoning | null {
  const raw = (text ?? '').trim().replace(/[\s.,;:!]+$/, '').split(/\s+/).filter(Boolean);
  const lw = raw.map(fold);
  const at = lw.indexOf('con');
  if (at < 1) return null;
  const head = lw.slice(0, at);
  if (!head.some(w => HEAD_NOUNS.has(w))) return null;
  if (!head.every(w => HEAD_NOUNS.has(w) || HEAD_WORDS.has(w) || /^\d+$/.test(w))) return null;
  if (!KEPT_TAILS.includes(lw.slice(at + 1).join(' '))) return null;
  return { head: raw.slice(0, at).join(' '), seasoning: raw.slice(at + 1).join(' ') };
}
