/**
 * s483 ES-DIMINUTIVE pins. SPANISH_DIMINUTIVES (spanish-detect.ts) is an explicit list of Mexican diminutives and their base
 * words; isSpanishLine() counts a listed diminutive beside a Spanish marker, and parseIngredientLine() rewrites it in place on
 * a Spanish line, so `tres tortillitas de harina` parses exactly as `tres tortillas de harina`. Measured on the live box
 * 2026-12-07 (seat-es3): 11 of 39 diminutive lines were wrong (Tortillitas chips, Manzanita Sol, plantain chips, dry noodles
 * for `una sopita de fideo`). refute-es3: a suffix rule also rewrote `coquita` (a Coke), `sopecitos`, `piquito`, `puerquitos`,
 * `churritos` and `pollitos`, so the list is explicit and those words are pinned NEVER.
 */
import { parseIngredientLine } from '../ingredient-line';
import { foldSpanishDiminutive, isSpanishLine } from '../../mapping/spanish-detect';

const FOLDS: Array<[string, string]> = [
  ['cafecito', 'cafe'], ['pancito', 'pan'], ['panecito', 'pan'], ['tecito', 'te'], ['tacita', 'taza'], ['tacitas', 'tazas'],
  ['cervecita', 'cerveza'], ['juguito', 'jugo'], ['agüita', 'agua'], ['tortillitas', 'tortillas'], ['frijolitos', 'frijoles'],
  ['huevitos', 'huevos'], ['galletitas', 'galletas'], ['sopita', 'sopa'], ['caldito', 'caldo'], ['platanito', 'platano'],
  ['manzanita', 'manzana'], ['bolillito', 'bolillo'], ['arrocito', 'arroz'], ['lechita', 'leche'], ['jamoncito', 'jamon'],
  ['puñito', 'puno'], ['cafecitos', 'cafe'], ['camaroncitos', 'camarones'], ['pechuguita', 'pechuga'], ['Cafecito', 'cafe'],
];

// Not on the list: their diminutive names another food, a quantity, a size, or a product (refute-es3 word census).
const NEVER = [
  'coquita', 'coquitas', 'sopecito', 'sopecitos', 'piquito', 'puerquito', 'puerquitos', 'cerdito', 'churrito', 'churritos',
  'pollito', 'pollitos', 'gallito', 'donitas', 'pescaditos', 'latita', 'bizcochitos', 'pastelito', 'morita', 'platanitos',
  'taquito', 'taquitos', 'tostaditas', 'carnitas', 'calabacitas', 'cucharadita', 'cucharita', 'vasito', 'burrito', 'fajitas',
  'margarita', 'mojito', 'pita', 'papitas', 'tortitas', 'pancita', 'coquito', 'platito', 'tazoncito', 'doritos', 'tostitos',
  'fritos', 'gordita', 'cochinita', 'palomitas', 'pepitas', 'poquito', 'pedacito', 'quesito', 'constructor', '__proto__',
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
    'goya platanitos', 'una manzanita sol', 'frijolitos', 'una coquita',
  ])('%s stays not Spanish', (l) => {
    expect(isSpanishLine(l)).toBe(false);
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
