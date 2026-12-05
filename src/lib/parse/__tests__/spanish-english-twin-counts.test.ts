/**
 * s481 ES-NUMBERS: `once` (11) and `quince` (15) are English words, so s457 P4 left them out of the noun-led count
 * (`once huevos` parsed qty 1 and billed one egg, 50 g; its twin `11 huevos` bills 550 g on build 8JW8Kir52am4DYCu9ODET).
 * They read as the count only when the line is Spanish (isSpanishLine()) AND the word right after the count is a Spanish
 * lexicon word. The digit twin is the contract, as in spanish-count-before-noun.test.ts. Census: 0 movers over 14,125 lines
 * (13,729 MappingEventLog raw lines, the golden set, the Spanish corpus, the coverage and triage seeds), s481 seat-es-numbers.
 */
import { parseIngredientLine } from '../ingredient-line';

const KEYS = ['qty', 'multiplier', 'unit', 'rawUnit', 'name', 'unitHint', 'qualifiers'] as const;
function core(line: string) {
  const r: any = parseIngredientLine(line);
  expect(r).not.toBeNull();
  return Object.fromEntries(KEYS.map((k) => [k, r[k] ?? null]));
}

describe('`once` and `quince` before a Spanish noun on a Spanish line == the digit twin', () => {
  test.each([
    ['once huevos', '11 huevos', 11], ['Once huevos', '11 huevos', 11], ['once huevos revueltos', '11 huevos revueltos', 11],
    ['quince almendras', '15 almendras', 15], ['QUINCE ALMENDRAS', '15 ALMENDRAS', 15], ['quince uvas', '15 uvas', 15],
    ['quince galletas', '15 galletas', 15], ['once cerezas', '11 cerezas', 11],
    ['quince tortillas de harina', '15 tortillas de harina', 15], ['once tacos de pollo', '11 tacos de pollo', 11],
    ['once piezas de pollo', '11 piezas de pollo', 11], ['once fresas con crema', '11 fresas con crema', 11],
    ['once y media galletas', '11.5 galletas', 11.5],
  ])('%s == %s', (word, twin, qty) => {
    expect(core(word)).toEqual(core(twin));
    expect(core(word).qty).toBe(qty);
  });
});

describe('English lines, mixed lines and `siete` are byte-identical to base: qty 1, the whole line is the name', () => {
  test.each([
    'once upon a farm', 'once upon a farm con avena', 'once upon a farm de fresa', 'once again peanut butter',
    'once a day oatmeal', 'once in a while treat', 'once', 'quince', 'a quince', 'quince paste', 'quince jam',
    'quince paste con queso', 'quince salsa', 'quince con manzana', 'quince membrillo', 'pastel de quince años',
    'once tacos', 'quince tortillas',
    'siete huevos', 'siete papas', 'siete tortillas', 'siete leguas',
  ])('%s unchanged', (line) => {
    expect(core(line)).toEqual({ qty: 1, multiplier: 1, unit: null, rawUnit: null, name: line, unitHint: null, qualifiers: null });
  });
});
