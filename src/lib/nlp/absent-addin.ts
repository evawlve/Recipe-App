/**
 * absent-addin.ts - s483 WITHOUT-ADDIN: `a latte without sugar` is the plain latte, so the mapper retrieves the head only.
 *
 * MECHANISM. On a brewed drink or a bowl of oats, sugar, cream, milk, ice and the like are ADD-INS: the generic record
 * (Latte, Coffee, Tea, Rolled Oats) carries none of them, so the line's absence clause names nothing the record has.
 * Kept in the retrieval query, the clause's noun pulls its own records in: `a latte without sugar` -> FDC dried apricots
 * "without added sugar", `coffee no cream` -> a 500 kcal/100 g coffee creamer, `oatmeal without sugar` -> sweetened
 * granola clusters (s483 seat-without census and probes). `stripSoloRemoval()` (negated-part-drop.ts) keeps every
 * absence noun as typed on purpose (`a coke without sugar` is a product claim, Diego 2026-12-01: no sugar = sugar free),
 * and it never strips `no`. This module is the narrow exception: ONLY a head this file lists, ONLY add-in parts.
 *
 * SCOPE (closed lists below; to widen, add a word and a test, never a pattern):
 *  - head: every word is a HEAD_NOUN, a HEAD_WORD or a count, and one is a HEAD_NOUN. So `iced coffee`, `vanilla latte`,
 *    `chai latte`, `mocha`, `starbucks latte`, `coffee mate`, `instant coffee`, `iced tea` are out: their records can
 *    carry sugar, and there `no sugar` is the product claim. `espresso`, `americano` and `porridge` are out too: their
 *    own head records bill more than the clause line does today (s483 refute-without: a sweetened canned americano,
 *    a 71-241 kcal/100 g espresso, a dry porridge at 587 kcal), so cutting the clause would make those lines worse.
 *  - milk on a milk drink: `latte no milk` keeps the line as typed. Milk IS a latte, cappuccino, cortado or macchiato,
 *    so the head's record would bill exactly what the user said is absent.
 *  - negator: without | no | w/o | minus | sans | hold the | skip the, after the head (an optional with / w / and / but
 *    before it is trimmed from the head). English only: a Spanish `sin` line is not touched (its normalize call drops
 *    `sin azucar` today; see the s483 seat-without digest).
 *  - tail: one or more ADDIN parts, joined by or / nor / and / & / a repeated negator, an optional the / any / my / a / an
 *    first; NOTHING else (a size, a count, another food keeps the line as typed).
 * The caller keeps the typed line on the card, in MappingEventLog.rawLine and for the billing passes; only the mapper's
 * input (its line and the segmenter's normalizedForm) becomes the head. Calories: the head's own record, unchanged by
 * the clause (nothing is subtracted: the record never held the add-in). Pure: no env, no I/O, never throws.
 */

export interface AbsentAddin {
  /** The text the mapper sees: everything before the clause, trailing punctuation and a trailing with / and trimmed. */
  head: string;
  /** The clause as typed, from the negator on. */
  clause: string;
}

const HEAD_NOUNS = new Set([
  'coffee', 'coffees', 'latte', 'lattes', 'cappuccino', 'cappuccinos',
  'cortado', 'cortados', 'macchiato', 'macchiatos', 'tea', 'teas', 'oatmeal', 'oats',
]);
// Drinks made of milk: `milk` is never an add-in on these.
const MILK_DRINKS = new Set(['latte', 'lattes', 'cappuccino', 'cappuccinos', 'cortado', 'cortados', 'macchiato', 'macchiatos']);
// Counts, sizes, vessels and plain-brew words only. Never a flavour, a temperature-of-serving word (`iced`) or a brand.
const HEAD_WORDS = new Set([
  'a', 'an', 'one', 'two', 'three', 'my', 'the', 'of', 'some', 'cup', 'cups', 'mug', 'mugs', 'bowl', 'bowls',
  'small', 'medium', 'large', 'lg', 'sm', 'md', 'med', 'grande', 'venti', 'tall', 'short', 'regular',
  'hot', 'black', 'brewed', 'drip', 'plain', 'decaf', 'filtered', 'fresh', 'double', 'single', 'triple', 'shot', 'shots',
  'green', 'herbal', 'chamomile', 'mint', 'peppermint', 'jasmine', 'oolong', 'earl', 'grey', 'gray',
  'rolled', 'steel', 'cut', 'quick', 'old', 'fashioned', 'cooked',
]);
const ADDINS = new Set([
  'sugar', 'sugars', 'added sugar', 'added sugars', 'sweetener', 'sweeteners', 'splenda', 'stevia', 'honey', 'syrup',
  'cream', 'creamer', 'milk', 'ice', 'whip', 'whipped cream',
]);
const NEGATORS: string[][] = [['hold', 'the'], ['skip', 'the'], ['without'], ['no'], ['w/o'], ['minus'], ['sans']];
const HEAD_TRIM = new Set(['with', 'w/', 'w', 'and', 'but']);
const TAIL_DETS = new Set(['the', 'any', 'my', 'a', 'an']);
const PART_JOIN = new Set(['or', 'nor', 'and', '&', 'no', 'without']);

// One token as compared: lowercase, edge punctuation off (`coffee,` -> coffee), `w/o` kept whole.
const tok = (t: string): string => t.toLowerCase().replace(/[’‘]/g, "'").replace(/^[^a-z0-9/&]+|[^a-z0-9/&]+$/g, '');
const isCount = (w: string): boolean => /^\d+(?:[./]\d+)?(?:oz|ml)?$/.test(w);

function negatorAt(lw: string[], k: number): number {
  for (const n of NEGATORS) {
    if (n.every((x, j) => lw[k + j] === x)) return n.length;
  }
  return 0;
}

/** The tail's add-in parts, or null when any part is not an add-in (or the tail is empty / too long). */
function addinParts(tail: string[]): string[] | null {
  let t = tail.filter(Boolean);
  if (t.length > 0 && TAIL_DETS.has(t[0])) t = t.slice(1);
  if (t.length < 1 || t.length > 8) return null;
  const parts: string[] = [];
  let cur: string[] = [];
  for (const w of t) {
    if (PART_JOIN.has(w)) {
      if (cur.length === 0) return null;
      parts.push(cur.join(' '));
      cur = [];
    } else if (!(cur.length === 0 && TAIL_DETS.has(w))) {
      cur.push(w);
    }
  }
  if (cur.length === 0) return null;
  parts.push(cur.join(' '));
  return parts.length <= 4 && parts.every(p => ADDINS.has(p)) ? parts : null;
}

/** `a latte without sugar` -> { head: 'a latte', clause: 'without sugar' }; null keeps the line as typed. */
export function stripAbsentAddin(text: string): AbsentAddin | null {
  const raw = (text ?? '').trim().split(/\s+/).filter(Boolean);
  if (raw.length < 3) return null;
  const lw = raw.map(tok);
  // The FIRST negator decides; a negator inside the head (`no`) is not possible because every head word is listed.
  let k = -1;
  let len = 0;
  for (let i = 1; i < lw.length; i++) {
    len = negatorAt(lw, i);
    if (len > 0) { k = i; break; }
  }
  if (k < 1) return null;
  let headEnd = k;
  while (headEnd > 0 && HEAD_TRIM.has(lw[headEnd - 1])) headEnd--;
  const headWords = lw.slice(0, headEnd).filter(Boolean);
  if (headWords.length === 0) return null;
  if (!headWords.some(w => HEAD_NOUNS.has(w))) return null;
  if (!headWords.every(w => HEAD_NOUNS.has(w) || HEAD_WORDS.has(w) || isCount(w))) return null;
  const parts = addinParts(lw.slice(k + len));
  if (!parts) return null;
  if (parts.includes('milk') && headWords.some(w => MILK_DRINKS.has(w))) return null;
  const head = raw.slice(0, headEnd).join(' ').replace(/[\s,;:(\-]+$/, '');
  return head ? { head, clause: raw.slice(k).join(' ') } : null;
}
