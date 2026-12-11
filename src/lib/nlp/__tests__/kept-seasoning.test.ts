/**
 * s490 CON-SEASONING-KEPT: stripKeptSeasoning() cuts a kept seasoning tail off a listed fruit or vegetable, and nothing else.
 * Owner: src/lib/nlp/kept-seasoning.ts.
 */

import { stripKeptSeasoning, KEPT_TAILS, HEAD_NOUNS } from '../kept-seasoning';
import { splitSpanishCon } from '../spanish-con-split';

describe('stripKeptSeasoning', () => {
  test.each([
    ['mango con chile', 'mango', 'chile'],
    ['fruta con chile', 'fruta', 'chile'],
    ['pepino con chile', 'pepino', 'chile'],
    ['una pera con chile', 'una pera', 'chile'],
    ['jícama con chile', 'jícama', 'chile'],
    ['elote con chile', 'elote', 'chile'],
    ['pepinos con chile', 'pepinos', 'chile'],
    ['mango con tajín', 'mango', 'tajín'],
    ['un elote con limón', 'un elote', 'limón'],
    ['dos elotes con sal', 'dos elotes', 'sal'],
    ['piña con chile en polvo', 'piña', 'chile en polvo'],
    ['Mango con Chile.', 'Mango', 'Chile'],
  ])('%s -> head %s', (text, head, seasoning) => {
    expect(stripKeptSeasoning(text)).toEqual({ head, seasoning });
  });

  test.each([
    ['a dish', 'chile con carne'],
    ['a dish, plural', 'chiles con queso'],
    ['not a seasoning', 'rajas con crema'],
    ['not a seasoning (chamoy)', 'fruta con chamoy'],
    ['eggs', 'huevos con chile'],
    ['a meat', 'pollo con chile'],
    ['fish', 'pescado con limón'],
    ['a packaged snack', 'cacahuates con chile'],
    ['chips', 'papas con chile'],
    ['popcorn', 'palomitas con chile'],
    ['a drink', 'agua con limón'],
    ['a cooked head', 'elotes cocidos con sal'],
    ['a cut head', 'fruta picada con chile'],
    ['a list tail', 'mango con chile y limón'],
    ['a brand word in the tail', 'mango con chile mazapan'],
    ['two cons', 'mango con chile con limon'],
    ['no head', 'con chile'],
    ['English', 'mango with chili'],
    ['one word', 'mangonada'],
    ['bare head', 'mango'],
  ])('%s: %s stays as typed', (_name, text) => {
    expect(stripKeptSeasoning(text)).toBeNull();
  });

  test('every kept tail is one the con split keeps attached (so this pass sees the whole item)', () => {
    for (const tail of KEPT_TAILS) {
      const { items, splits } = splitSpanishCon([{ rawText: `mango con ${tail}`, normalizedForm: '' }]);
      expect(splits).toEqual([]);
      expect(items.map(i => i.rawText)).toEqual([`mango con ${tail}`]);
    }
  });

  test('the head list is closed: no dish, meat, snack or drink word', () => {
    for (const w of ['chile', 'chiles', 'pollo', 'huevos', 'pescado', 'cacahuates', 'papas', 'palomitas', 'agua', 'tacos', 'carne']) {
      expect(HEAD_NOUNS.has(w)).toBe(false);
    }
  });
});
