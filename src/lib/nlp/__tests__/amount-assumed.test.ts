/**
 * s481 SERVING-WORDS: amountAssumedFor() (src/lib/nlp/amount-assumed.ts), read through the shipped parser.
 * The Spanish lines are the ones the Spanish build's first user types (`un poco de arroz`, `unos huevos`,
 * `arroz`), plus the number words the parser does not read (`siete`, `once`, `quince`).
 */
import { parseIngredientLine } from '@/lib/parse/ingredient-line';
import { amountAssumedFor } from '../amount-assumed';

describe('amountAssumedFor: true only when the line states no amount anywhere', () => {
  const assumed = (line: string) => amountAssumedFor(line, parseIngredientLine(line));

  test.each([
    'some scrambled eggs', 'hashbrowns', 'some grilled chicken', 'toast', 'egg', 'whole milk', '2% milk',
    'a little rice', 'a bit of broccoli', 'salt to taste',
    'un poco de arroz', 'un poquito de arroz', 'unos huevos', 'arroz', 'huevos revueltos con jamón',
  ])('assumed: %s', (line) => {
    expect(assumed(line)).toBe(true);
  });

  test.each([
    'Half a donut', 'a banana', '1 banana', 'one banana', 'a cup of rice', '2 slices of pizza',
    'large coffee', 'dunkin medium iced coffee', 'raising canes 3 chicken fingers', 'between meetings grabbed a granola bar',
    '250g minced beef', 'a handful of almonds',
    'un plátano', 'un taco', 'media dona', 'una taza de arroz',
  ])('stated: %s', (line) => {
    expect(assumed(line)).toBe(false);
  });

  test.each(['siete huevos', 'cuarto de pollo'])(
    'stated, a Spanish amount word the parser reads as qty 1: %s',
    (line) => {
      expect(parseIngredientLine(line)?.qty).toBe(1);
      expect(assumed(line)).toBe(false);
    },
  );

  test.each([['once huevos', 11], ['quince almendras', 15]] as const)(
    'stated, a Spanish count the parser reads since s481 ES-NUMBERS: %s',
    (line, qty) => {
      expect(parseIngredientLine(line)?.qty).toBe(qty);
      expect(assumed(line)).toBe(false);
    },
  );

  // s483 CHORRITO: a Spanish pour parses as fl oz (loose-measures.ts); its flag is the one its words gave before that rewrite.
  test.each([
    ['un chorrito de leche', true], ['una chorrito de leche', true], ['un splash de leche', true], ['un chorrito de café', true],
    ['dos chorritos de leche', false], ['2 chorritos de leche', false], ['un chorro de leche', false], ['un chorrito de media crema', false],
    ['a splash of milk', false], ['2 splashes of milk', false],
  ] as const)('a pour keeps the flag its words give: %s', (line, flag) => {
    expect(parseIngredientLine(line)?.unit).toBe('floz');
    expect(assumed(line)).toBe(flag);
  });

  test('no parse, no claim', () => {
    expect(amountAssumedFor('', null)).toBe(false);
  });
});
