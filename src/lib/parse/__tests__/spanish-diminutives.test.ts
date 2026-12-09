/**
 * s483 ES-DIMINUTIVE pins. SPANISH_DIMINUTIVES (spanish-detect.ts) is an explicit list of Mexican diminutives and their base
 * words; isSpanishLine() counts a listed diminutive beside a Spanish marker, and parseIngredientLine() rewrites it in place on
 * a Spanish line, so `tres tortillitas de harina` parses exactly as `tres tortillas de harina`. Measured on the live box
 * 2026-12-07 (seat-es3): 11 of 39 diminutive lines were wrong (Tortillitas chips, Manzanita Sol, plantain chips, dry noodles
 * for `una sopita de fideo`). refute-es3: a suffix rule also rewrote `coquita` (a Coke), `sopecitos`, `piquito`, `puerquitos`,
 * `churritos` and `pollitos`, so the list is explicit and those words are pinned NEVER.
 */
import { foldsSpanishFoodDiminutive, parseIngredientLine } from '../ingredient-line';
import { foldSpanishDiminutive, isSpanishLine } from '../../mapping/spanish-detect';

const FOLDS: Array<[string, string]> = [
  ['cafecito', 'cafe'], ['pancito', 'pan'], ['panecito', 'pan'], ['tecito', 'te'], ['tacita', 'taza'], ['tacitas', 'tazas'],
  ['cervecita', 'cerveza'], ['juguito', 'jugo'], ['agüita', 'agua'], ['tortillitas', 'tortillas'], ['frijolitos', 'frijoles'],
  ['huevitos', 'huevos'], ['sopita', 'sopa'], ['caldito', 'caldo'], ['platanito', 'platano'],
  ['manzanita', 'manzana'], ['bolillito', 'bolillo'], ['arrocito', 'arroz'], ['lechita', 'leche'], ['jamoncito', 'jamon'],
  ['puñito', 'puno'], ['cafecitos', 'cafe'], ['camaroncitos', 'camarones'], ['pechuguita', 'pechuga'], ['Cafecito', 'cafe'],
];

// Not on the list: their diminutive names another food, a quantity, a size, or a product (refute-es3 word census).
const NEVER = [
  'coquita', 'coquitas', 'sopecito', 'sopecitos', 'piquito', 'puerquito', 'puerquitos', 'cerdito', 'churrito', 'churritos',
  'pollito', 'pollitos', 'gallito', 'donitas', 'pescaditos', 'latita', 'bizcochitos', 'pastelito', 'morita', 'platanitos',
  'taquito', 'taquitos', 'tostaditas', 'carnitas', 'calabacitas', 'cucharadita', 'cucharita', 'vasito', 'burrito', 'fajitas',
  'margarita', 'mojito', 'pita', 'papitas', 'tortitas', 'pancita', 'coquito', 'platito', 'tazoncito', 'doritos', 'tostitos',
  'fritos', 'galletita', 'galletitas', 'gordita', 'cochinita', 'palomitas', 'pepitas', 'poquito', 'pedacito', 'quesito', 'constructor', '__proto__',
];

// Each diminutive line parses exactly as its base-word twin.
const TWINS: Array<[string, string]> = [
  ['tres tortillitas de harina', 'tres tortillas de harina'],
  ['dos tortillitas de maiz', 'dos tortillas de maiz'],
  ['una tacita de cafe', 'una taza de cafe'],
  ['un caldito de pollo', 'un caldo de pollo'],
  ['un cafecito de olla', 'un cafe de olla'],
  ['unos frijolitos', 'unos frijoles'],
  ['un platanito', 'un platano'],
  ['una sopita de fideo', 'una sopa de fideo'],
  ['un tecito de manzanilla', 'un te de manzanilla'],
  ['un puñito de nueces', 'un puno de nueces'],
  ['dos huevitos estrellados', 'dos huevos estrellados'],
  ['una manzanita', 'una manzana'],
  // s485 HUEVITOS: a digit count or no count at all (SPANISH_STRONG_DIMINUTIVES); `un huevito frito` folded before
  ['2 huevitos fritos', '2 huevos fritos'],
  ['3 huevitos fritos', '3 huevos fritos'],
  ['huevitos fritos', 'huevos fritos'],
  ['un huevito frito', 'un huevo frito'],
  ['2 huevitos estrellados', '2 huevos estrellados'],
  ['huevitos revueltos', 'huevos revueltos'],
];

// Not a Spanish line, a brand line, or an unlisted word: the line parses as it did before this row.
const KEPT_LINES: Array<[string, string]> = [
  ['taquitos', 'taquitos'],
  ['un taquito de huevo', 'un taquito de huevo'],
  ['quince pollitos', 'pollitos'],
  ['una coquita', 'una coquita'],
  ['unos sopecitos de pollo', 'unos sopecitos de pollo'],
  ['unas papitas', 'unas papitas'],
  ['una manzanita sol', 'una manzanita sol'],
  ['manzanita soda', 'manzanita soda'],
  ['unos platanitos', 'unos platanitos'],
  ['unos huevitos kinder', 'unos huevitos kinder'],
  ['huevitos kinder', 'huevitos kinder'],
];

describe('foldSpanishDiminutive()', () => {
  it.each(FOLDS)('%s -> %s', (dim, base) => {
    expect(foldSpanishDiminutive(dim)).toBe(base);
  });
  it.each(NEVER)('%s is never folded', (w) => {
    expect(foldSpanishDiminutive(w)).toBeNull();
  });
});

describe('isSpanishLine() counts a listed diminutive beside a marker', () => {
  it.each(['un cafecito', 'unos frijolitos', 'un tecito de manzanilla', 'una cervecita', 'un platanito'])('%s is Spanish', (l) => {
    expect(isSpanishLine(l)).toBe(true);
  });
  it.each([
    'taquitos', '5 beef taquitos', 'chicken carnitas', '2 doritos', 'a margarita', 'manzanita soda', 'platanitos',
    'goya platanitos', 'una manzanita sol', 'frijolitos', 'una coquita', '2 frijolitos', '2 huevitos fritos with toast',
    'huevitos de chocolate', '2 huevitos de chocolate',
  ])('%s stays not Spanish', (l) => {
    expect(isSpanishLine(l)).toBe(false);
  });
});

// s485 HUEVITOS: `huevito(s)` counts alone, as a STRONG noun does (SPANISH_STRONG_DIMINUTIVES); no other diminutive does.
describe('isSpanishLine() counts huevito(s) with no marker', () => {
  it.each(['2 huevitos fritos', '3 huevitos fritos', 'huevitos fritos', 'huevitos', '2 huevitos estrellados', 'huevitos revueltos'])('%s is Spanish', (l) => {
    expect(isSpanishLine(l)).toBe(true);
  });
});

describe('parseIngredientLine() folds a listed diminutive on a Spanish line', () => {
  it.each(TWINS)('%s parses as %s', (dim, twin) => {
    expect(parseIngredientLine(dim)).toEqual(parseIngredientLine(twin));
  });
  it('una tacita de cafe reads the cup unit', () => {
    expect(parseIngredientLine('una tacita de cafe')).toMatchObject({ qty: 1, unit: 'cup', name: 'cafe' });
  });
  it.each(KEPT_LINES)('%s keeps its word', (line, name) => {
    expect(parseIngredientLine(line)?.name).toBe(name);
  });
});

// s483 DIM-HINT: the parse route drops a segmented item's normalizedForm when this predicate holds, so the item reads as
// the same words typed alone. It is the parser's own fold rule (no brand, a listed diminutive changes, isSpanishLine()), on the
// parser's own words, and on FOOD words only: a line where a measure word folds (tacita -> taza) leaves the name to the segmenter,
// even when a food word folds too (r2: `un sobrecito de cafecito` is instant coffee only in the hint).
const MEASURE_ONLY = ['una tacita de cafe', 'una tacita de chocolate', 'un puñito de nueces', 'un sobrecito de azucar', 'dos tacitas de te', 'una rebanadita de pan'];
const MEASURE_AND_FOOD = ['un sobrecito de cafecito', 'una tacita de lechita', 'un puñito de frijolitos', 'dos tacitas de tecito', 'una rebanadita de jamoncito'];
// The parser leaves a word with `.`, `!` or a quote attached unfolded, so the predicate does too (r2, refute-dimhint).
const UNFOLDED_BY_PARSER = ['un pancito.', 'un pancito!', '"un pancito"', 'unos frijolitos.', 'una sopita de fideo y un pancito.'];
const hasListedDiminutive = (name: string | undefined) => (name ?? '').toLowerCase().split(/[^\p{L}]+/u).some((w) => w !== '' && foldSpanishDiminutive(w) !== null);

describe('foldsSpanishFoodDiminutive() is the parser fold of a food word, read on an item', () => {
  it.each(TWINS.filter(([dim]) => !MEASURE_ONLY.includes(dim)))('%s folds; its twin %s does not', (dim, twin) => {
    expect(foldsSpanishFoodDiminutive(dim)).toBe(true);
    expect(foldsSpanishFoodDiminutive(twin)).toBe(false);
  });
  it.each([
    'un pancito', 'un pancito,', 'una sopita de fideo.', 'desayune un cafecito', 'cene una sopita de fideo', 'unos frijolitos de la olla',
    'un licuadito de fresa', 'una lechita', 'UN CAFECITO', '(un cafecito)', 'un platito de frijolitos', 'un pedacito de pancito',
  ])('%s folds', (l) => {
    expect(foldsSpanishFoodDiminutive(l)).toBe(true);
  });
  it.each(MEASURE_ONLY)('%s folds a measure word only: false', (l) => {
    expect(parseIngredientLine(l)?.name).not.toMatch(/tacita|puñito|sobrecito|rebanadita/);
    expect(foldsSpanishFoodDiminutive(l)).toBe(false);
  });
  it.each(MEASURE_AND_FOOD)('%s folds a measure word and a food word: false', (l) => {
    expect(hasListedDiminutive(parseIngredientLine(l)?.name)).toBe(false);
    expect(foldsSpanishFoodDiminutive(l)).toBe(false);
  });
  it.each(UNFOLDED_BY_PARSER)('%s: the parser keeps the diminutive, so false', (l) => {
    expect(hasListedDiminutive(parseIngredientLine(l)?.name)).toBe(true);
    expect(foldsSpanishFoodDiminutive(l)).toBe(false);
  });
  it.each([
    ...TWINS.map(([dim]) => dim), ...MEASURE_ONLY, ...MEASURE_AND_FOOD, ...UNFOLDED_BY_PARSER, 'un pancito,', 'una sopita de fideo.',
    '(un cafecito)', 'UN CAFECITO', 'un cafecito, sin azucar', 'una cervecita tecate', 'dos pancitos', 'medio pancito', 'un cafécito',
  ])('%s: when the predicate holds, the parser name holds no listed diminutive', (l) => {
    expect(foldsSpanishFoodDiminutive(l) && hasListedDiminutive(parseIngredientLine(l)?.name)).toBe(false);
  });
  it.each([
    ...KEPT_LINES.map(([l]) => l),
    'un cafecito nescafe', '3 tortillitas', 'tres tortillitas with butter', 'una aguita de jamaica', 'cafecito', 'frijolitos',
    'a cafecito', 'coffee', 'chicken soup', '2 eggs', 'una sopa de fideo', '', '   ',
  ])('%s does not fold', (l) => {
    expect(foldsSpanishFoodDiminutive(l)).toBe(false);
  });
});
