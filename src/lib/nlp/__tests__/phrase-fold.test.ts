import { foldPhraseKey, phraseTokens } from '../phrase-fold';
import ROWS from './fixtures/phrase-fold.json';

/**
 * PARITY WITH THE PHONE. The table was written by running the phone's own `aliasPhraseFor()` and `foldAliasKey()` (mobile
 * `src/lib/food-alias.ts` @ 05d28ca3). Never edit a row by hand: when the phone's fold changes, make the table again from it.
 */
describe('phrase-fold is the phone\'s fold', () => {
  test.each(ROWS)('$text', ({ text, label, key }) => {
    expect(phraseTokens(text).join(' ')).toBe(label);
    expect(foldPhraseKey(text)).toBe(key);
  });
  test('folding a key again changes nothing', () => {
    expect(ROWS.filter(({ key }) => foldPhraseKey(key) !== key).map((r) => r.text)).toEqual([]);
  });
});
