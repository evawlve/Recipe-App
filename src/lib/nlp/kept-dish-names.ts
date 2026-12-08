import { foldSpanishDiminutives, isSpanishLine } from '../mapping/spanish-detect';

// Named dishes whose `con` is part of the name, not a joiner. The mask feeds ONLY the MULTI_ITEM_SIGNALS test in
// singleItemFromText(); it never alters rawText, and the six-word count stays on rawText.
// Mobile isShortLine() copies this list and function verbatim (the diminutive fold below is server-only so far).
export const KEPT_DISH_NAMES: readonly string[] = ['arroz con pollo', 'arroz con leche', 'arroz con gandules', 'leche con chocolate',
  'cafe con leche', 'chile con carne', 'chili con carne', 'chile con queso', 'chili con queso', 'salsa con queso', 'fresas con crema'];
const ACCENTS: Partial<Record<string, string>> = { a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uúü]', n: '[nñ]' };
// `[^\S\n]` = whitespace except a newline: a newline is a MULTI_ITEM_SIGNALS separator, so the mask must never swallow one.
const KEPT_DISH_RE = new RegExp('(^|[^\\p{L}\\p{N}_])(' + KEPT_DISH_NAMES.map(p => p.split(' ')
  .map(w => [...w].map(c => ACCENTS[c] ?? c).join('')).join('[^\\S\\n]+')).join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');

/**
 * `text` with the spaces inside every match of `re` (a global regex whose group 2 is the name) turned to `_`.
 * s483 CON-DIM: a listed Spanish diminutive (SPANISH_DIMINUTIVES in spanish-detect.ts, `foldSpanishDiminutives()`)
 * stands for its base word, so `un cafecito con leche` and `una lechita con chocolate` mask as `cafe con leche` and
 * `leche con chocolate` do: one food, never a split. The names are read on the folded words and the mask is laid on
 * the user's own words, so the result keeps the input's words. Only on a line isSpanishLine() calls Spanish: the same
 * gate rewriteSpanishDiminutives() in parse/ingredient-line.ts uses, so a name is kept whole only when the parser will
 * read the base word downstream (`lechita con chocolate`, with no Spanish marker, is not folded there and stays split;
 * kept whole it retrieved a mint chocolate bar, seat-condim). Not mirrored: the parser's brand skip (a line with a
 * detected brand keeps its diminutive there, so `un cafecito con leche lala` is kept whole here and maps unfolded,
 * refute-condim). A text with no listed diminutive is masked exactly as before (the early return), so every other
 * line is byte-identical.
 */
export function maskPhrases(text: string, re: RegExp): string {
  const plain = text.replace(re, (_m: string, pre: string, dish: string) => pre + dish.replace(/[^\S\n]+/g, '_'));
  const pieces = text.split(/([^\S\n]+)/);
  const words = pieces.filter((_p, i) => i % 2 === 0);
  const folded = foldSpanishDiminutives(words);
  if (folded.every((w, i) => w === words[i]) || !isSpanishLine(text)) return plain;
  const foldedPieces = pieces.map((p, i) => (i % 2 === 0 ? folded[i / 2] : p));
  const starts: number[] = [];
  let at = 0;
  for (const p of foldedPieces) { starts.push(at); at += p.length; }
  const inside = new Set<number>();
  for (const m of foldedPieces.join('').matchAll(re)) {
    const s = (m.index ?? 0) + m[1].length;
    const e = s + m[2].length;
    for (let i = 1; i < foldedPieces.length; i += 2) if (starts[i] > s && starts[i] < e) inside.add(i);
  }
  return pieces.map((p, i) => (inside.has(i) ? '_' : p)).join('');
}

export function maskKeptDishNames(text: string): string {
  return maskPhrases(text, KEPT_DISH_RE);
}
