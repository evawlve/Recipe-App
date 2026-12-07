/**
 * s483 ES-VESSELS: `tazón`/`tazon`/`tazones` (the bowl), `plato(s)` (the plate) and `puño(s)`/`puno(s)` (a fistful, as `puñado`)
 * are Spanish unit words (SPANISH_UNIT_TOKENS in unit.ts) and the COUNT units `bowl`, `plate`, `handful`,
 * so `un tazon de avena` reads exactly as its English twin `1 bowl of avena`: the unit, the `de` dropped, the food as the name.
 * Before, none was a unit: `un plato de arroz` kept the whole line as the name, `1 plato de arroz` kept `plato de arroz`, and
 * `dos platos de arroz` read ONE of `dos platos de arroz`. NOT `bolsa(s)` (refute-esvessel): English `a bag of chips` bills a
 * 150-200 g bag, and which bag `una bolsa de papitas` means is unmeasured, so it stays in the name (pinned below). The set's parse consumers then apply as for `taza` and `vaso`: the
 * article, the numerals (`dos`, `medio` = 0.5, `veinte`), `y medio` and the word fraction (`tres cuartos de plato de`).
 * No gram number: the serving layer bills each unit exactly as it does in English (`a bowl of chili`, `a plate of nachos`).
 *
 * Guards: the diminutives (`platito`, `tazoncito`, `bolsita`), `platón`, `platillo`, a word mid-line (`arroz en un plato`) and a
 * unit that names its own measure (`un plato de 300 g de arroz`) are unchanged. KNOWN COST, the shape `un vaso grande de leche`
 * and English `plate lunch` have today: a word after the unit with no `de` is read as the food (`plato fuerte` = 1 plate of
 * `fuerte`), and a size between the unit and `de` stays in the name (`un plato hondo de pozole` = 1 plate of `hondo de pozole`).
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
  test.each<[string, string]>([
    ['tazón', 'bowl'], ['tazon', 'bowl'], ['tazones', 'bowl'], ['plato', 'plate'], ['platos', 'plate'],
    ['puño', 'handful'], ['puños', 'handful'], ['puno', 'handful'], ['punos', 'handful'],
  ])('%s is a Spanish unit word and the count unit %s', (t, unit) => {
    expect(SPANISH_UNIT_TOKENS.has(t)).toBe(true);
    expect(normalizeUnitToken(t)).toEqual({ kind: 'count', unit });
  });
  test('the diminutives, the near words and the cut words are not', () => {
    for (const t of ['platito', 'platitos', 'platillo', 'platón', 'platon', 'tazoncito', 'bolsita', 'copa', 'pieza', 'porción',
      'orden', 'paquete', 'cuchara', 'trozo', 'pedazo', 'rodaja', 'bolsa', 'bolsas']) {
      expect(SPANISH_UNIT_TOKENS.has(t)).toBe(false);
      expect(normalizeUnitToken(t).kind).toBe('unknown');
    }
  });
});

describe('each line parses as its English twin `N <unit> of X` (qty, unit, name)', () => {
  test.each<[string, string, number, string, string]>([
    ['un tazon de avena', '1 bowl of avena', 1, 'bowl', 'avena'],
    ['un tazón de avena', '1 bowl of avena', 1, 'bowl', 'avena'],
    ['Un tazón de arroz', '1 bowl of arroz', 1, 'bowl', 'arroz'],
    ['tazon de avena', '1 bowl of avena', 1, 'bowl', 'avena'],
    ['dos tazones de cereal', '2 bowls of cereal', 2, 'bowl', 'cereal'],
    ['medio tazón de avena', '0.5 bowl of avena', 0.5, 'bowl', 'avena'],
    ['un tazón de cereal raisin bran', '1 bowl of cereal raisin bran', 1, 'bowl', 'cereal raisin bran'],
    ['un plato de arroz', '1 plate of arroz', 1, 'plate', 'arroz'],
    ['1 plato de arroz', '1 plate of arroz', 1, 'plate', 'arroz'],
    ['plato de arroz', '1 plate of arroz', 1, 'plate', 'arroz'],
    ['dos platos de arroz', '2 plates of arroz', 2, 'plate', 'arroz'],
    ['veinte platos de arroz', '20 plates of arroz', 20, 'plate', 'arroz'],
    ['medio plato de arroz', '0.5 plate of arroz', 0.5, 'plate', 'arroz'],
    ['un plato y medio de arroz', '1.5 plate of arroz', 1.5, 'plate', 'arroz'],
    ['tres cuartos de plato de arroz', '0.75 plate of arroz', 0.75, 'plate', 'arroz'],
    ['un plato de caldo de pollo', '1 plate of caldo de pollo', 1, 'plate', 'caldo de pollo'],
    ['un plato de pozole con dos tostadas', '1 plate of pozole con dos tostadas', 1, 'plate', 'pozole con dos tostadas'],
    ['un plato de arroz con pollo', '1 plate of arroz con pollo', 1, 'plate', 'arroz con pollo'],
    ['un puño de cacahuates', '1 handful of cacahuates', 1, 'handful', 'cacahuates'],
    ['un puno de almendras', '1 handful of almendras', 1, 'handful', 'almendras'],
    ['tres puños de cacahuates', '3 handfuls of cacahuates', 3, 'handful', 'cacahuates'],
  ])('%s = %s', (es, en, qty, unit, name) => {
    expect(core(es)).toEqual(core(en));
    expect(core(es)).toMatchObject({ qty, unit, name });
  });

  test('the raw unit keeps the user word', () => {
    expect(parseIngredientLine('un tazon de avena')).toEqual(
      { qty: 1, multiplier: 1, unit: 'bowl', rawUnit: 'tazon', name: 'avena', notes: null, unitHint: null });
    expect(parseIngredientLine('dos platos de arroz')).toEqual(
      { qty: 2, multiplier: 1, unit: 'plate', rawUnit: 'platos', name: 'arroz', notes: null, unitHint: null });
  });
});

// Byte-identical to base 9562780e (parseIngredientLine() output pinned).
describe('GUARDS: unchanged lines', () => {
  test.each<[string, unknown]>([
    ['un platito de frijoles', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un platito de frijoles', notes: null, unitHint: null }],
    ['un platito de caldo de pollo', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un platito de caldo de pollo', notes: null, unitHint: null }],
    ['un platón de fruta', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un platón de fruta', notes: null, unitHint: null }],
    ['un platillo de frijoles', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un platillo de frijoles', notes: null, unitHint: null }],
    ['un tazoncito de arroz', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un tazoncito de arroz', notes: null, unitHint: null }],
    ['una bolsita de papitas', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'una bolsita de papitas', notes: null, unitHint: null }],
    ['arroz en un plato', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'arroz en un plato', notes: null, unitHint: null }],
    ['cereal en tazón', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'cereal en tazón', notes: null, unitHint: null }],
    ['un plato de 300 g de arroz', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'un plato de 300 g de arroz', notes: null, unitHint: null }],
    ['una pieza de pan dulce', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'una pieza de pan dulce', notes: null, unitHint: null }],
    ['una orden de enchiladas rojas', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'una orden de enchiladas rojas', notes: null, unitHint: null }],
    ['una copa de vino', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'una copa de vino', notes: null, unitHint: null }],
    ['1 bowl of oatmeal', { qty: 1, multiplier: 1, unit: 'bowl', rawUnit: 'bowl', name: 'oatmeal', notes: null, unitHint: null }],
    ['una bolsa de papitas', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'una bolsa de papitas', notes: null, unitHint: null }],
    ['dos bolsas de papitas', { qty: 2, multiplier: 1, unit: null, rawUnit: null, name: 'bolsas de papitas', notes: null, unitHint: null }],
    ['una bolsa de té', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'una bolsa de té', notes: null, unitHint: null }],
  ])('%s', (line, expected) => {
    expect(parseIngredientLine(line)).toEqual(expected);
  });

  test('KNOWN COST: a word after the unit with no `de` is the food, and a size before `de` stays in the name', () => {
    expect(core('plato fuerte')).toMatchObject({ qty: 1, unit: 'plate', name: 'fuerte' });
    expect(core('plate lunch')).toMatchObject({ qty: 1, unit: 'plate', name: 'lunch' });
    expect(core('un plato hondo de pozole')).toMatchObject({ qty: 1, unit: 'plate', name: 'hondo de pozole' });
    expect(core('un vaso grande de leche')).toMatchObject({ qty: 1, unit: 'glass', name: 'grande de leche' });
  });
});

describe('the Spanish-line reading is unchanged (tazon and plato were already markers; the new forms add none on a logged line)', () => {
  test.each<[string, boolean]>([
    ['un tazon de avena', true],
    ['un plato de caldo de pollo', true],
    ['un plato de menudo', false],
    ['un tazon de chili con carne', false],
    ['dos platos de arroz', true],
    ['una bolsa de papitas', false],
  ])('%s -> %s', (line, want) => {
    expect(isSpanishLine(line)).toBe(want);
  });
});
