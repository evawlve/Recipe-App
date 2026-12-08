/**
 * s483 TORTILLITA pins. `tortillita(s)` (its base `tortilla` is an EXCLUDED menu word) makes a line Spanish only right after a
 * Spanish count, `una(s)` or `de`, beside a non-weak marker, on a line with no English anchor (isSpanishLine() in
 * spanish-detect.ts). Before this row `tres tortillitas` read as English, the parser kept the word, and retrieval won a chip
 * product named Tortillitas (live, deploy 80); its twin `tres tortillas` is a tortilla. `aguita` is left out: `una aguita
 * fresca` would read as plain water, and `una aguita (de jamaica)` already bills the right drink (refute-es12).
 */
import { foldsSpanishFoodDiminutive, parseIngredientLine } from '../../parse/ingredient-line';
import { isSpanishLine } from '../spanish-detect';

// Spanish lines that read as English before this row.
const NOW_SPANISH = [
  'tres tortillitas', 'unas tortillitas', 'una tortillita', 'cinco tortillitas', 'dos tortillitas', 'seis tortillitas',
  'cuatro tortillitas', 'una bolsa de tortillitas', 'un plato de tortillitas', 'un paquete de tortillitas',
  'unas tortillitas con queso', 'dos tortillitas recalentadas', 'Tres Tortillitas', 'TRES TORTILLITAS', 'tres tortillitas.',
];

// Named costs: a non-anchor English word does not block (`chips`, `organic`), and a brand line reads Spanish while the
// parser keeps its word (a detected brand is never folded).
const NAMED_COSTS = ['tres tortillitas chips', 'dos tortillitas organic', 'dos tortillitas mission', 'tres tortillitas guerrero'];

// English, mixed, or Spanish lines this row leaves as they read before.
const STAYS_ENGLISH = [
  'tortillitas', '3 tortillitas', '2 tortillitas', 'two tortillitas', 'tortillitas chips', 'a bag of tortillitas',
  'tia rosa tortillitas', '30 gr tortillitas', 'tortillitas 30 gr', 'dos equis tortillitas', 'dos equis and tortillitas',
  'plato tortillitas', 'tortillitas plato', 'un-salted tortillitas', 'tres tortillitas with butter', 'dos tortillitas and coffee',
  'de tortillitas', 'media tortillita', 'del rancho de tortillitas', 'once tortillitas', 'quince tortillitas', 'ocho tortillitas',
  // named misses, other rows: a menu word that leads its own amount (ES-GATE-CLAUSE), Spanish `a` is an English anchor
  'tortillitas, dos piezas', 'unas tortillitas hechas a mano',
  // `aguita` is not a menu-word diminutive that counts (refute-es12)
  'una aguita', 'una aguita fresca', 'una aguita de jamaica', 'un vaso de aguita de jamaica', 'dos aguitas', 'una aguita and a burrito',
  'an aguita de jamaica', 'aguita drink',
  // the base words and English look-alikes stay as they were (none is a listed diminutive)
  'tres tortillas', 'unas tortillas', 'una agua de jamaica', 'dos taquitos', 'tres burritos', 'un mosquito', 'dos doritos',
  'tres fritos', 'dos cheetos', 'un bonito', 'una orden de taquitos', 'dos banditos',
  // a measure diminutive never counts by itself
  'una tacita de coffee', 'un sobrecito de splenda',
];

describe('isSpanishLine: a menu-word diminutive (s483 TORTILLITA)', () => {
  it.each(NOW_SPANISH)('TRUE: %s', (line) => {
    expect(isSpanishLine(line)).toBe(true);
  });

  it.each(NAMED_COSTS)('TRUE (named cost): %s', (line) => {
    expect(isSpanishLine(line)).toBe(true);
  });

  it.each(STAYS_ENGLISH)('FALSE: %s', (line) => {
    expect(isSpanishLine(line)).toBe(false);
  });
});

describe('the parser folds a menu-word diminutive once the line is Spanish (s483 TORTILLITA)', () => {
  it.each([
    ['tres tortillitas', 3, null, 'tortillas'],
    ['cinco tortillitas', 5, null, 'tortillas'],
    ['un plato de tortillitas', 1, 'plate', 'tortillas'],
    ['tres tortillitas de harina', 3, null, 'tortillas de harina'],
    ['dos tortillitas de maiz', 2, null, 'tortillas de maiz'],
  ] as const)('%s parses as qty %s, unit %s, name %s', (line, qty, unit, name) => {
    const p = parseIngredientLine(line);
    expect([p?.qty, p?.unit ?? null, p?.name]).toEqual([qty, unit, name]);
  });

  it.each(['tres tortillitas', 'una bolsa de tortillitas', 'unas tortillitas', 'tres tortillitas chips'])(
    '%s: the route drops the segmenter form (foldsSpanishFoodDiminutive)',
    (line) => {
      expect(foldsSpanishFoodDiminutive(line)).toBe(true);
    },
  );

  it.each(['3 tortillitas', 'tres tortillitas with butter', '30 gr tortillitas', 'tres tortillitas.', 'dos tortillitas mission',
    'una aguita de jamaica'])(
    '%s: no fold, the line keeps its words',
    (line) => {
      expect(foldsSpanishFoodDiminutive(line)).toBe(false);
    },
  );
});
