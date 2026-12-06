/**
 * s481 VASO-DE: `vaso(s)` (the glass) is a Spanish unit word (SPANISH_UNIT_TOKENS in unit.ts) and the COUNT unit `glass`, so
 * `un vaso de leche` reads exactly as its English twin `1 glass of leche`: unit `glass`, the `de` dropped, the food as the name.
 * Before, `vaso` was no unit at all: `un vaso de leche` kept the whole line as the name and `1 vaso de leche` kept `vaso de leche`.
 * The set's parse consumers then apply as for `taza`: the article (`un vaso`), the numerals (`dos vasos`, `medio vaso` = 0.5,
 * `doce vasos`), `y medio` and the word fraction (`tres cuartos de vaso de`). No gram number: the serving layer estimates a
 * glass per drink exactly as it does for `1 glass of milk` (isEstimableUnknownUnit), and plain water bills zeroCalorieResult()'s
 * default glass (water-product-zero-calorie.test.ts).
 *
 * Guards: `vasito(s)` is not a unit (the seat-2 water rows use it); a word that only CONTAINS `vaso` is not one either; a size
 * after the article keeps the article-names-its-own-measure reading. KNOWN COST, the same shape `una taza grande de leche` has
 * today: a size word between the unit and `de` stays in the name (`grande de leche`).
 */
import { parseIngredientLine } from '../ingredient-line';
import { SPANISH_UNIT_TOKENS, normalizeUnitToken } from '../unit';
import { isSpanishLine } from '../../mapping/spanish-detect';

const KEYS = ['qty', 'multiplier', 'unit', 'name', 'notes', 'unitHint'] as const;
function core(line: string) {
  const r: any = parseIngredientLine(line);
  expect(r).not.toBeNull();
  return Object.fromEntries(KEYS.map((k) => [k, r[k] ?? null]));
}

describe('membership', () => {
  test('vaso and vasos are Spanish unit words and the count unit glass', () => {
    for (const t of ['vaso', 'vasos']) {
      expect(SPANISH_UNIT_TOKENS.has(t)).toBe(true);
      expect(normalizeUnitToken(t)).toEqual({ kind: 'count', unit: 'glass' });
    }
  });
  test('vasito, vasitos and a word containing vaso are not', () => {
    for (const t of ['vasito', 'vasitos', 'vasoconstrictor', 'vasija']) {
      expect(SPANISH_UNIT_TOKENS.has(t)).toBe(false);
      expect(normalizeUnitToken(t).kind).toBe('unknown');
    }
  });
});

describe('each line parses as its English twin `N glass of X` (qty, unit, name)', () => {
  test.each<[string, string, number, string]>([
    ['un vaso de leche', '1 glass of leche', 1, 'leche'],
    ['Un vaso de leche', '1 glass of leche', 1, 'leche'],
    ['1 vaso de leche', '1 glass of leche', 1, 'leche'],
    ['vaso de leche', '1 glass of leche', 1, 'leche'],
    ['dos vasos de leche', '2 glass of leche', 2, 'leche'],
    ['2 vasos de leche', '2 glass of leche', 2, 'leche'],
    ['tres vasos de agua', '3 glass of agua', 3, 'agua'],
    ['doce vasos de agua', '12 glass of agua', 12, 'agua'],
    ['medio vaso de leche', '0.5 glass of leche', 0.5, 'leche'],
    ['medio vaso de agua', '0.5 glass of agua', 0.5, 'agua'],
    ['un vaso y medio de leche', '1.5 glass of leche', 1.5, 'leche'],
    ['tres cuartos de vaso de leche', '0.75 glass of leche', 0.75, 'leche'],
    ['un vaso de agua', '1 glass of agua', 1, 'agua'],
    ['un vaso de jugo de naranja', '1 glass of jugo de naranja', 1, 'jugo de naranja'],
    ['un vaso de leche con chocolate', '1 glass of leche con chocolate', 1, 'leche con chocolate'],
  ])('%s = %s', (es, en, qty, name) => {
    expect(core(es)).toEqual(core(en));
    expect(core(es)).toMatchObject({ qty, unit: 'glass', name });
  });

  test('the raw unit keeps the user word', () => {
    expect(parseIngredientLine('un vaso de leche')).toEqual(
      { qty: 1, multiplier: 1, unit: 'glass', rawUnit: 'vaso', name: 'leche', notes: null, unitHint: null });
    expect(parseIngredientLine('dos vasos de agua')).toEqual(
      { qty: 2, multiplier: 1, unit: 'glass', rawUnit: 'vasos', name: 'agua', notes: null, unitHint: null });
  });
});

// Byte-identical to base 0dc3b42f (parseIngredientLine() output pinned).
describe('GUARDS: unchanged lines', () => {
  test.each<[string, unknown]>([
    ['un vasito de leche', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un vasito de leche', notes: null, unitHint: null }],
    ['dos vasitos de agua', { qty: 2, multiplier: 1, unit: null, rawUnit: null, name: 'vasitos de agua', notes: null, unitHint: null }],
    ['vasoconstrictor tea', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'vasoconstrictor tea', notes: null, unitHint: null }],
    ['agua en vaso', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'agua en vaso', notes: null, unitHint: null }],
    ['un vaso de 16 oz de leche', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un vaso de 16 oz de leche', notes: null, unitHint: null }],
    ['1 glass of milk', { qty: 1, multiplier: 1, unit: 'glass', rawUnit: 'glass', name: 'milk', notes: null, unitHint: null }],
  ])('%s', (line, expected) => {
    expect(parseIngredientLine(line)).toEqual(expected);
  });

  test('KNOWN COST: a size word after the unit stays in the name, as with taza', () => {
    expect(core('un vaso grande de leche')).toMatchObject({ qty: 1, unit: 'glass', name: 'grande de leche' });
    expect(core('una taza grande de leche')).toMatchObject({ qty: 1, unit: 'cup', name: 'grande de leche' });
  });
});

describe('the Spanish-line reading is unchanged (vaso was already a marker)', () => {
  test.each<[string, boolean]>([
    ['un vaso de leche', true],
    ['un vaso de leche con chocolate', true],
    ['un vaso de agua', false],
    ['dos vasos de agua', false],
  ])('%s -> %s', (line, want) => {
    expect(isSpanishLine(line)).toBe(want);
  });
});
