/**
 * SERVING-WORDS (s481): `amountAssumed` on a parse item is TRUE when the line stated no amount at all,
 * so the pipeline picked the portion (`some scrambled eggs`, `hashbrowns`, `a little rice`,
 * `un poco de arroz`, `arroz`). Read off what the route already holds (the user's own `rawText` and
 * its `parseIngredientLine()`), so no serving builder, cache or bill changes.
 *
 * OMITTED when false (the #314 / portionProvenance convention): an app build that predates the field
 * reads every row exactly as before. Conservative on purpose: a word that MIGHT state an amount makes
 * the flag absent, never present, because a wrong "amount assumed" on `3 chicken fingers` is worse
 * than a missing one.
 */
import type { ParsedIngredient } from '@/lib/parse/ingredient-line';
import { normalizeUnitToken } from '@/lib/parse/unit';
import { splitLeadingPour } from '@/lib/parse/loose-measures';

/**
 * Words that STATE an amount wherever they sit in the line (`dunkin medium iced coffee`, `raising canes 3
 * chicken fingers`, `jersey mikes regular`): numbers, fractions, sizes, and portion or container measures.
 * Food nouns the unit table also holds (`egg`, `bar`, `breast`, `wing`, `strip`) are NOT here: `scrambled eggs`
 * and `granola bar` state no amount. The Spanish number words are listed whole because the parser reads only
 * some of them (`seis huevos` is qty 6, `once huevos` qty 11 on a Spanish line; `siete huevos` and `cuarto de pollo` parse as qty 1).
 */
const AMOUNT_WORDS = new Set([
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'dozen',
  'couple', 'few', 'several', 'half', 'halves', 'quarter', 'third', 'double', 'triple', 'single', 'both',
  'small', 'medium', 'large', 'regular', 'kid', 'kids', 'mini', 'jumbo', 'venti', 'grande', 'tall', 'trenta',
  'footlong', 'big', 'med', 'lg', 'sm',
  'slice', 'slices', 'piece', 'pieces', 'scoop', 'scoops', 'serving', 'servings', 'portion', 'portions', 'side',
  'order', 'bowl', 'bowls', 'plate', 'plates', 'glass', 'glasses', 'mug', 'mugs', 'can', 'cans', 'bottle', 'bottles',
  'bag', 'bags', 'box', 'packet', 'packets', 'pack', 'handful', 'handfuls', 'shot', 'shots', 'loaf', 'wedge',
  'stick', 'sticks', 'container', 'carton', 'jar', 'pouch', 'sleeve', 'cupful', 'spoonful', 'spoon',
  'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce',
  'quince', 'veinte', 'treinta', 'media', 'medio', 'mitad', 'cuarto', 'par', 'docena', 'vaso', 'vasos', 'plato',
  'platos', 'tazón', 'rebanada', 'rebanadas', 'pieza', 'piezas', 'pedazo', 'trozo', 'porción',
]);
/** Single-count articles: `a banana`, `grabbed a granola bar`, `un plátano`, `una manzana`. */
const ARTICLES = new Set(['a', 'an', 'un', 'una', 'uno']);
/** An article followed by one of these is vague, not one: `a little rice`, `a bit of cheese`, `un poquito de arroz`. */
const VAGUE_AFTER_ARTICLE = new Set([
  'little', 'bit', 'lot', 'tad', 'touch', 'splash', 'dash', 'drizzle',
  'poco', 'poquito', 'poquitito', 'chorrito', 'montón',
]);

/**
 * TRUE when the line states no amount anywhere. A parsed number, fraction, multiplier or weight / volume
 * unit returns false first; a parsed COUNT unit at qty 1 is not enough on its own (`egg`, `chicken breast`:
 * the unit is the food), so those lines fall through to the word scan. `to taste` is the parser's own
 * estimate: true. A percentage (`2% milk`) and a word that names a variety (`whole milk`) state nothing.
 */
export function amountAssumedFor(rawText: string, parsed: ParsedIngredient | null): boolean {
  if (!parsed) return false;
  if (parsed.isEstimatedQuantity) return true;
  // s483 CHORRITO: a Spanish pour (`un chorrito de leche`) arrives rewritten to fl oz (qty 0.5, unit floz: resolveLoosePourMeasures()
  // in loose-measures.ts). That qty is a conversion, not an amount the words stated, so its words are judged as before the rewrite.
  // English pours (`a splash of milk`) keep today's reading.
  const pour = splitLeadingPour(rawText);
  const spanishPour = pour != null && /\sde\s+$/i.test(rawText.slice(0, rawText.length - pour.rest.length));
  if (!spanishPour) {
    if (parsed.qty !== 1 || (parsed.multiplier ?? 1) !== 1) return false;
    if (parsed.unit && normalizeUnitToken(parsed.unit).kind !== 'count') return false;
  }
  const tokens = rawText.toLowerCase().replace(/\d+(?:\.\d+)?\s*%/g, ' ').split(/[^a-z0-9áéíóúüñ]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/\d/.test(t) || AMOUNT_WORDS.has(t)) return false;
    const kind = normalizeUnitToken(t).kind;
    if (kind === 'mass' || kind === 'volume') return false;
    if (ARTICLES.has(t) && i + 1 < tokens.length && !VAGUE_AFTER_ARTICLE.has(tokens[i + 1])) return false;
  }
  return true;
}
