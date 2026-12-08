/**
 * spanish-trailing-amount.ts - a Spanish amount said AFTER the food folds into that food (s483 SEG-ES-AMOUNT).
 *
 * MECHANISM. `arroz, como una taza` / `leche, un vaso` / `pan, dos rebanadas`: the segmenter either
 *   A. splits the amount off as its OWN item (`un vaso`, `dos rebanadas`, `un plato`), which the mapper
 *      bills as a second food (a glass record, a bread-slice record, an AI plate), or
 *   C. DROPS it (`como una taza`, `como un plato`), so the food bills its default amount.
 * foldTrailingQuantityClauses() repairs both shapes for English (`rice, about a cup`); its grammar is
 * English-only, so the Spanish twin lives here and runs FIRST, from inside that function. The amount is
 * written onto the food as a Spanish prefix the parser already reads (`1 taza de arroz`, `1 vaso de leche`,
 * `2 rebanadas de pan`, `200 gramos de pollo`, `2 tortillas` for `piezas`).
 *
 * THE CLAUSE is a WHOLE comma piece (shape C) or a WHOLE item (shape A): optional lead words (`como`,
 * `unos`, `más o menos`, `casi`, ...), one amount (`un/una/uno`, `dos`..`diez`, `media/medio`, a number,
 * `N y media`), one Spanish unit word (SPANISH_UNIT_TOKENS in parse/unit.ts, or `pieza(s)`), and an
 * optional `y media`. Nothing else: `una taza de frijoles` names a food and is its own item.
 * THE TARGET is the item right before the clause, alone in its comma piece, stating no amount of its own
 * (no digit, no count word, no unit the parser reads). A leading article or hedge (`un poquito de`,
 * `unas`, `el`) gives way to the stated amount: `un poquito de arroz, como una taza` -> `1 taza de arroz`.
 *
 * GATES: isSpanishLine(lineKey) (an English line is never read here, so English is byte-identical),
 * and at most one fold per target. foldTrailingQuantityClauses() runs its English passes on THIS result,
 * so an English clause on the same line still folds (`pollo, 200 g, y arroz, una taza`; refute-es10).
 * Never folds (refute-es10): a clause item that does not end its comma piece (`leche, un vaso de jugo`
 * cut as `un vaso` + `jugo`, or as `un vaso` alone: the glass is the juice's); a target that is a
 * modifier or a correction word (`sin crema`, `no`, `perdon`); any line with a lone correction piece
 * (`arroz, una taza, no, dos tazas`); a gap fold when any item is not found on the line (an item the
 * segmenter rewrote, `1 taza` for `una taza`, may hold that piece).
 * NAMED MISSES: a one-item line without a comma never reaches the segmenter or this fold (`arroz como una
 * taza`, the route's fast path); an amount inside the food's own piece (`arroz como una taza, y frijoles`).
 *
 * NO prompt edit, NO version bump: the SegmentationCache keeps the unfolded split and this pass reads
 * lineKey, the same contract as the English fold. Pure.
 */
import type { TrailingQuantityFold } from './trailing-quantity-fold';
import { parseIngredientLine } from '@/lib/parse/ingredient-line';
import { SPANISH_UNIT_TOKENS } from '@/lib/parse/unit';
import { isSpanishLine } from '@/lib/mapping/spanish-detect';

interface Item {
  rawText: string;
  normalizedForm?: string;
  brand?: string;
}

const LEAD_ES = new Set(['como', 'unos', 'unas', 'aproximadamente', 'aprox', 'casi', 'tipo', 'más', 'mas', 'o', 'menos', 'y', 'alrededor', 'de', 'fue', 'fueron']);
const NUM_ES: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, media: 0.5, medio: 0.5,
};
Object.setPrototypeOf(NUM_ES, null); // a user word never reads an inherited key
const PIECE_WORDS = new Set(['pieza', 'piezas']);
/** Words that state an amount on the TARGET itself: then the clause is not its amount. */
const TARGET_COUNT_WORDS = new Set([...Object.keys(NUM_ES).filter((w) => w !== 'un' && w !== 'una' && w !== 'uno'), 'par', 'docena', 'mitad', 'cuarto']);
/** A leading article or hedge the stated amount replaces. */
/** A target whose first word is one of these is a modifier or a correction, never a food (refute-es10). */
const TARGET_STOP = new Set(['sin', 'con', 'no', 'ni', 'perdon', 'perdón', 'digo', 'mejor', 'bueno', 'pero']);
/** A comma piece that is only these words corrects what came before it: the whole line is left alone (refute-es10). */
const CORRECTION_PIECES = new Set(['no', 'perdon', 'perdón', 'digo', 'mejor', 'bueno', 'o sea', 'mas bien', 'más bien', 'mejor dicho', 'no no']);
const TARGET_LEAD_RE = /^\s*(?:(?:un|una|unos|unas|el|la|los|las|mi|mis)\s+)?(?:(?:poco|poquito|poquitito|poquita|tantito)\s+(?:de\s+)?)?/i;

/** Lowercase words of a piece; letters (accents kept), digits and a decimal point inside a number. */
function wordsEs(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/[^\p{L}\p{N}.\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

interface Amount { value: number; unit: string | null }

/** The whole token list as a Spanish amount clause, or null. */
export function parseSpanishAmountClause(t: string[]): Amount | null {
  let i = 0;
  while (i < t.length && LEAD_ES.has(t[i])) i++;
  if (i >= t.length) return null;
  let value: number | undefined = NUM_ES[t[i]];
  if (value === undefined && /^\d+(?:\.\d+)?$/.test(t[i])) value = Number(t[i]);
  if (value === undefined || !(value > 0)) return null;
  i++;
  if (t[i] === 'y' && (t[i + 1] === 'media' || t[i + 1] === 'medio') && value >= 1) { value += 0.5; i += 2; }
  const u = t[i];
  if (!u || !(SPANISH_UNIT_TOKENS.has(u) || PIECE_WORDS.has(u))) return null;
  i++;
  if (t[i] === 'y' && (t[i + 1] === 'media' || t[i + 1] === 'medio') && value >= 1 && Number.isInteger(value)) { value += 0.5; i += 2; }
  if (i !== t.length) return null;
  return { value, unit: PIECE_WORDS.has(u) ? null : u };
}

function formatValue(v: number): string {
  return v === 0.5 ? '1/2' : String(v);
}

/** The rewritten target text, or null when the target already states an amount. */
function rewriteTarget(item: Item, a: Amount): string | null {
  const raw = item.rawText.trim();
  if (!raw || /\d/.test(raw)) return null;
  const w = wordsEs(raw);
  if (w.length === 0 || TARGET_STOP.has(w[0]) || w.some((x) => TARGET_COUNT_WORDS.has(x))) return null;
  const parsed = parseIngredientLine(raw);
  if (!parsed || parsed.unit || parsed.qty !== 1 || (parsed.multiplier ?? 1) !== 1) return null;
  const food = raw.replace(TARGET_LEAD_RE, '').trim();
  if (!food || wordsEs(food).every((x) => LEAD_ES.has(x) || x in NUM_ES)) return null;
  return a.unit ? `${formatValue(a.value)} ${a.unit} de ${food}` : `${formatValue(a.value)} ${food}`;
}

export function foldSpanishTrailingAmounts<T extends Item>(
  lineKey: string,
  items: T[],
): { items: T[]; folds: TrailingQuantityFold[] } {
  const folds: TrailingQuantityFold[] = [];
  const n = items.length;
  if (n === 0 || !isSpanishLine(lineKey)) return { items: items.slice(), folds };
  if (lineKey.split(/[,;]/).some((p) => CORRECTION_PIECES.has(wordsEs(p).join(' ')))) return { items: items.slice(), folds };

  const toks: Array<{ w: string; piece: number }> = [];
  lineKey.split(/[,;]/).forEach((piece, p) => { for (const w of wordsEs(piece)) toks.push({ w, piece: p }); });
  const spans: Array<{ start: number; end: number } | null> = [];
  let cursor = 0;
  for (const it of items) {
    const w = wordsEs(it.rawText);
    let found: { start: number; end: number } | null = null;
    for (let s = cursor; w.length > 0 && s + w.length <= toks.length; s++) {
      if (w.every((x, k) => toks[s + k].w === x)) { found = { start: s, end: s + w.length }; break; }
    }
    spans.push(found);
    if (found) cursor = found.end;
  }
  const pieceOf = (k: number): number | null => (spans[k] ? toks[spans[k]!.start].piece : null);
  const aloneInPiece = (t: number, skip: number): boolean => {
    const p = pieceOf(t);
    if (p === null || toks[spans[t]!.end - 1].piece !== p) return false;
    for (let k = 0; k < n; k++) if (k !== t && k !== skip && pieceOf(k) === p) return false;
    return true;
  };

  const removed = new Set<number>();
  const folded = new Map<number, string>();
  // Shape A: a whole item is the clause; it folds into the item right before it.
  for (let j = 1; j < n; j++) {
    const t = j - 1;
    if (folded.has(t) || removed.has(t)) continue;
    const a = parseSpanishAmountClause(wordsEs(items[j].rawText));
    if (!a || !spans[t] || !spans[j] || spans[t]!.end > spans[j]!.start || !aloneInPiece(t, j)) continue;
    if (toks.slice(spans[t]!.end, spans[j]!.start).some((x) => !LEAD_ES.has(x.w))) continue;
    const e = spans[j]!.end;
    if (e < toks.length && toks[e].piece === toks[e - 1].piece) continue; // the clause item ends its piece (refute-es10)
    const after = rewriteTarget(items[t], a);
    if (!after) continue;
    folds.push({ kind: 'segment', targetIndex: t, clause: items[j].rawText, before: items[t].rawText, after });
    folded.set(t, after);
    removed.add(j);
  }
  // Shape C: the comma piece right after the target is a clause no item holds. Only when every item is found on the
  // line: an item the segmenter rewrote (`1 taza`) may hold that piece, and folding it too would bill it twice (refute-es10).
  if (spans.some((s) => s === null)) return finish();
  for (let t = 0; t < n; t++) {
    if (folded.has(t) || removed.has(t) || !spans[t] || !aloneInPiece(t, -1)) continue;
    const p = pieceOf(t)!;
    const next = toks.filter((x) => x.piece === p + 1);
    if (next.length === 0) continue;
    const held = spans.some((s, k) => k !== t && s && toks[s.start].piece === p + 1);
    if (held) continue;
    const a = parseSpanishAmountClause(next.map((x) => x.w));
    if (!a) continue;
    const after = rewriteTarget(items[t], a);
    if (!after) continue;
    folds.push({ kind: 'gap', targetIndex: t, clause: next.map((x) => x.w).join(' '), before: items[t].rawText, after });
    folded.set(t, after);
  }

  return finish();

  function finish(): { items: T[]; folds: TrailingQuantityFold[] } {
    const out: T[] = [];
    items.forEach((it, idx) => {
      if (removed.has(idx)) return;
      const after = folded.get(idx);
      out.push(after !== undefined ? { ...it, rawText: after } : it);
    });
    return { items: out, folds };
  }
}
