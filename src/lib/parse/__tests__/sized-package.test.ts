/**
 * s481 HALF-2-LITER: a sized package named with an article is the amount (src/lib/parse/sized-package.ts).
 * Every FIRE row parses exactly as its digit twin; every DECLINE row is byte-identical to bad2bdfb's parse.
 */
import { parseIngredientLine } from '../ingredient-line';
import { resolveSizedPackage } from '../sized-package';

describe('FIRE: the line parses as its digit twin (size x fraction, the unit, the food)', () => {
  test.each<[string, string, number, string, string]>([
    ['half a 2 liter of mountain dew', '1 l mountain dew', 1, 'l', 'mountain dew'],
    ['Half a 2 liter of mountain dew', '1 l mountain dew', 1, 'l', 'mountain dew'],
    ['a 2 liter of root beer', '2 l root beer', 2, 'l', 'root beer'],
    ['a 2 liter bottle of water', '2 l water', 2, 'l', 'water'],
    ['a 2-liter of coke', '2 l coke', 2, 'l', 'coke'],
    ['half a 2l of coke', '1 l coke', 1, 'l', 'coke'],
    ['½ a 2 liter of coke', '1 l coke', 1, 'l', 'coke'],
    ['a quarter of a 2 liter of sprite', '0.5 l sprite', 0.5, 'l', 'sprite'],
    ['half a 20 oz bottle of coke', '10 oz coke', 10, 'oz', 'coke'],
    ['three quarters of a 20 oz coke', '15 oz coke', 15, 'oz', 'coke'],
    ['a third of a 12 oz steak', '4 oz steak', 4, 'oz', 'steak'],
    ['1/3 a 12 oz steak', '4 oz steak', 4, 'oz', 'steak'],
    ['a 20 oz bottle of coke', '20 oz coke', 20, 'oz', 'coke'],
    ['a 750 ml bottle of red wine', '750 ml red wine', 750, 'ml', 'red wine'],
    ['one 8-ounce glass of orange juice', '8 oz orange juice', 8, 'oz', 'orange juice'],
    ['a 12 fl oz can of coke', '12 floz coke', 12, 'floz', 'coke'],
    ['an 8 oz steak', '8 oz steak', 8, 'oz', 'steak'],
    ['a 2 lb bag of baby carrots', '2 lb baby carrots', 2, 'lb', 'baby carrots'],
    ['half a 1 gallon jug of milk', '0.5 gallon milk', 0.5, 'gallon', 'milk'],
  ])('%s == %s', (line, twin, qty, unit, name) => {
    expect(parseIngredientLine(line)).toEqual(parseIngredientLine(twin));
    expect(parseIngredientLine(line)).toMatchObject({ qty, multiplier: 1, unit, name });
  });
});

describe('DECLINE: the rewrite returns the line unchanged', () => {
  test.each([
    // no article before the number: already a number then its unit, never a count of packages
    '2 liter coke', '2 l of coke', '20 oz coke', '1 liter of water',
    // a count of packages: not this rule
    '2 2 liter bottles of coke', 'two 2 liters of coke',
    // the size is not first
    'coca cola 2 litros', 'una botella de 1 litro de agua', 'a double ipa 16 oz',
    // the gram family is a nutrient claim, not a package
    'a 30 g protein bar', 'a 20 g protein shake', 'a 500 mg caffeine pill',
    // not a mass or volume after the number
    'a 7 layer dip', 'a 12 pack of coke', 'a 2nd helping of rice', 'a 100 calorie pack of almonds',
    // a non-container word before `of`; a container and no food; a slashed number
    'a 4 oz ramekin of rice pudding', 'a 12 oz can', 'a 1/2 cup of rice',
    // no number at all
    'a gallon of milk', 'half a gallon of milk', 'a can of coke', 'half a bottle of wine',
  ])('%s', (line) => {
    expect(resolveSizedPackage(line)).toBe(line);
  });
});

// Byte-identical to bad2bdfb (parseIngredientLine() output pinned): the 2 liter / 2 l reading never becomes a count.
describe('CONTROLS: the litre and count lines keep their parse', () => {
  test.each<[string, unknown]>([
    ['2 liter coke', { qty: 2, multiplier: 1, unit: 'l', rawUnit: 'liter', name: 'coke', notes: null, unitHint: null }],
    ['2 l of coke', { qty: 2, multiplier: 1, unit: 'l', rawUnit: 'l', name: 'coke', notes: null, unitHint: null }],
    ['two 2 liters of coke', { qty: 2, multiplier: 1, unit: null, rawUnit: null, name: '2 liters of coke', notes: null, unitHint: null }],
    ['a 30 g protein bar', { qty: 1, multiplier: 1, unit: null, rawUnit: null, name: 'a 30 g protein bar', notes: null, unitHint: null }],
    ['half a gallon of milk', { qty: 0.5, multiplier: 1, unit: 'gallon', rawUnit: 'gallon', name: 'milk', notes: null, unitHint: null }],
  ])('%s', (line, expected) => {
    expect(parseIngredientLine(line)).toEqual(expected);
  });
});
