/**
 * stripAbsentAddin() - s483 WITHOUT-ADDIN. An add-in absent from a brewed drink or oats is cut from the MAPPER's input;
 * a product claim, a flavoured / iced / branded head, a Spanish `sin` line and a removed component keep the line as typed.
 * Census and probes behind every row: the s483 seat-without digest (mobile sync-docs report of the lane).
 */

import { stripAbsentAddin } from '../absent-addin';

describe('stripAbsentAddin: the add-in clause is cut', () => {
  test.each([
    ['a latte without sugar', 'a latte', 'without sugar'],
    ['black coffee no sugar', 'black coffee', 'no sugar'],
    ['coffee no sugar', 'coffee', 'no sugar'],
    ['coffee w/o sugar', 'coffee', 'w/o sugar'],
    ['lg coffee w/o sugar', 'lg coffee', 'w/o sugar'],
    ['a coffee hold the sugar', 'a coffee', 'hold the sugar'],
    ['coffee no cream', 'coffee', 'no cream'],
    ['oatmeal without sugar', 'oatmeal', 'without sugar'],
    ['a cappuccino no sugar', 'a cappuccino', 'no sugar'],
    ['hot tea no sugar', 'hot tea', 'no sugar'],
    ['2 cups of coffee without cream or sugar', '2 cups of coffee', 'without cream or sugar'],
    ['decaf coffee no sugar no cream', 'decaf coffee', 'no sugar no cream'],
    ['a large coffee, no sugar', 'a large coffee', 'no sugar'],
    ['coffee with no sugar', 'coffee', 'no sugar'],
    ['green tea without honey', 'green tea', 'without honey'],
    ['coffee minus the sugar', 'coffee', 'minus the sugar'],
    ['a macchiato no sugar', 'a macchiato', 'no sugar'],
    ['a latte no added sugar', 'a latte', 'no added sugar'],
    ['rolled oats without milk', 'rolled oats', 'without milk'],
    ['Coffee No Sugar', 'Coffee', 'No Sugar'],
    ['coffee black no sugar', 'coffee black', 'no sugar'],
  ])('%s -> mapper reads %s', (line, head, clause) => {
    expect(stripAbsentAddin(line)).toEqual({ head, clause });
  });
});

describe('stripAbsentAddin: the line stays as typed (null)', () => {
  test.each([
    // product claims: the head is not a brewed drink or oats (Diego 2026-12-01: no sugar = sugar free)
    ['coke', 'a coke without sugar'],
    ['coke no sugar', 'a coke no sugar'],
    ['creamer', 'coffee mate no sugar'],
    ['almond milk', 'almond milk no sugar'],
    ['yogurt', 'yogurt no sugar'],
    ['peanut butter', 'peanut butter no sugar added'],
    ['greek yogurt', 'no sugar added greek yogurt'],
    // heads whose record can carry the sugar
    ['iced coffee', 'iced coffee no sugar'],
    ['iced tea', 'iced tea no ice'],
    ['vanilla latte', 'vanilla latte no sugar'],
    ['chai latte', 'chai latte no sugar'],
    ['branded latte', 'starbucks latte no sugar'],
    ['mocha', 'mocha no whip'],
    // heads whose own record bills more than the clause line today (s483 refute-without probes)
    ['espresso', 'espresso no sugar'],
    ['americano', 'americano no sugar'],
    ['porridge', 'porridge no sugar'],
    // milk on a drink made of milk
    ['latte no milk', 'latte no milk'],
    ['cappuccino without milk', 'a cappuccino without milk'],
    ['lattes no milk or sugar', 'lattes no milk or sugar'],
    ['instant coffee', 'instant coffee no sugar'],
    // not an add-in, or more than the clause
    ['a removed component', 'a burger no bun'],
    ['a part, not an add-in', 'coffee no lid'],
    ['size after the clause', 'coffee without cream lg'],
    ['another food after the clause', 'coffee no sugar and a bagel'],
    ['a correction', 'a latte no cappuccino'],
    ['clause only', 'no sugar'],
    ['no head noun', 'a large one no sugar'],
    ['empty tail', 'coffee no'],
    // Spanish is out of scope: `sin` is never a negator here
    ['spanish coffee', 'café sin azúcar'],
    ['spanish tea', 'té sin azúcar'],
    ['spanish claim', 'una coca cola sin azúcar'],
    ['spanish dish', 'frijoles sin queso'],
    // names that carry no / a negator-looking word
    ['no-bake', 'no-bake cookies'],
    ['nonni', "nonni's biscotti"],
    ['no cow', 'no cow protein bar'],
    ['nopales', 'nopales'],
  ])('%s: %s', (_name, line) => {
    expect(stripAbsentAddin(line)).toBeNull();
  });

  test('never throws on empty or odd input', () => {
    expect(stripAbsentAddin('')).toBeNull();
    expect(stripAbsentAddin('   ')).toBeNull();
    expect(stripAbsentAddin(undefined as unknown as string)).toBeNull();
  });
});
