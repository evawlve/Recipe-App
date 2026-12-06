/**
 * THE PHONE'S PHRASE FOLD, copied. The owner is `foldAliasKey()` / `aliasPhraseFor()` in the MOBILE
 * repo's `src/lib/food-alias.ts`: the string a saved pick is stored and looked up under. The server
 * needs the same answer to "is this phrase already covered?", and the two repos share no package.
 *
 * HOW THE TWO CAN DRIFT, AND WHAT CATCHES IT. Someone edits `foldToken()` or the separator set over
 * there. `__tests__/fixtures/phrase-fold.json` is a table made by running the phone's own functions;
 * `phrase-fold.test.ts` holds this copy to it, and the SUGGEST-MOBILE row adds the same file to the
 * mobile repo, so either side's edit reds its own suite. Until then the cost of a drift is small and
 * one-sided: the phone folds every suggestion again before it shows or stores one.
 *
 * Do not improve this here. A better fold belongs in the phone's file first.
 */

/** `aliasPhraseFor()`'s token list: lowercased, apostrophes out, a NAMED separator set to spaces. */
export function phraseTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['\u2018\u2019\u02bc]s(?=$|[^a-z0-9])/g, '')
    .replace(/['\u2018\u2019\u02bc]/g, '')
    .replace(/[-\u2013\u2014_,;:/\\&+()[\]{}"\u201c\u201d!?\s]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export function foldPhraseToken(token: string): string {
  if (token.length >= 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length >= 3 && token.endsWith('ie')) return `${token.slice(0, -2)}y`;
  let stem = token;
  if (stem.length >= 3 && stem.endsWith('s') && !stem.endsWith('ss')) stem = stem.slice(0, -1);
  if (stem.length >= 3 && /(?:ch|sh|ss|x|z|o)e$/.test(stem)) stem = stem.slice(0, -1);
  return stem;
}

/** `foldAliasKey()`: two phrases with one key are one saved pick. */
export function foldPhraseKey(text: string): string {
  return phraseTokens(text).map(foldPhraseToken).join(' ');
}
