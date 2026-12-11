/**
 * s490 MEASURE-WORD: a Spanish drink whose size follows it after `de` is the amount (resolveSpanishDrinkSize() in
 * src/lib/parse/sized-package.ts). Every FIRE row parses exactly as its digit twin; every DECLINE row is unchanged.
 */
import { parseIngredientLine } from '../ingredient-line';
import { resolveSpanishDrinkSize } from '../sized-package';

describe('FIRE: the drink line parses as its digit twin (amount, unit, drink)', () => {
  test.each<[string, string, number, string, string]>([
    ['una coca de 600', '600 ml coca', 600, 'ml', 'coca'],
    ['una coca de 355', '355 ml coca', 355, 'ml', 'coca'],
    ['un refresco de 600', '600 ml refresco', 600, 'ml', 'refresco'],
    ['una coca de 2 litros', '2 l coca', 2, 'l', 'coca'],
    ['un agua de 1 litro', '1 l agua', 1, 'l', 'agua'],
    ['coca de medio', '0.5 l coca', 0.5, 'l', 'coca'],
    ['una coca de medio litro', '0.5 l coca', 0.5, 'l', 'coca'],
    ['una coca de litro', '1 l coca', 1, 'l', 'coca'],
    ['una coca de 600 ml', '600 ml coca', 600, 'ml', 'coca'],
    ['Una Coca de 600', '600 ml Coca', 600, 'ml', 'Coca'],
    ['una coca light de 600', '600 ml coca light', 600, 'ml', 'coca light'],
    ['una coca cola de 600', '600 ml coca cola', 600, 'ml', 'coca cola'],
    ['un agua mineral de 355', '355 ml agua mineral', 355, 'ml', 'agua mineral'],
    ['una cerveza de 355', '355 ml cerveza', 355, 'ml', 'cerveza'],
    ['un jugo de 250', '250 ml jugo', 250, 'ml', 'jugo'],
    ['una pepsi de 600', '600 ml pepsi', 600, 'ml', 'pepsi'],
    ['una coca de 2.5 litros', '2.5 l coca', 2.5, 'l', 'coca'],
    // were CONTROLS in spanish-litro-units.test.ts (s461): the size after `de` now reads as the amount
    ['coca cola de 2 litros', '2 l coca cola', 2, 'l', 'coca cola'],
    ['refresco de litro', '1 l refresco', 1, 'l', 'refresco'],
  ])('%s == %s', (line, twin, qty, unit, name) => {
    expect(parseIngredientLine(line)).toEqual(parseIngredientLine(twin));
    expect(parseIngredientLine(line)).toMatchObject({ qty, multiplier: 1, unit, name });
  });
});

describe('DECLINE: the rewrite returns the line unchanged', () => {
  test.each([
    // not a drink: the over-reach list
    'pan de 3 leches', 'pastel de 3 leches', 'tacos de 3 quesos', 'una pizza de 12', 'huevos de 2', 'sandwich de 2 pisos', '2 de pollo',
    'una torta de 2 huevos', 'leche de 250', 'un cafe de 355',
    // a bare number that is not a bottle size: a price, a year, a bare small number
    'una coca de 20', 'una coca de 2024', 'una coca de 2', 'una coca de 20 pesos',
    // a size that is a mass, a container, a count, a `de` inside the name, words after the size
    'un agua de 600 gramos', 'una coca de lata', 'una botella de coca de 600', 'dos cocas de 600', 'jugo de naranja de 500',
    'agua de jamaica de 500', 'una coca de 600 bien fria', 'una coca de 600 ml bien fria',
    // English and the size-first Spanish forms other rules own
    'a 20 oz coke', 'a 2 liter of coke', 'coca cola 2 litros', 'una botella de 1 litro de agua',
  ])('%s', (line) => {
    expect(resolveSpanishDrinkSize(line)).toBe(line);
  });
});
