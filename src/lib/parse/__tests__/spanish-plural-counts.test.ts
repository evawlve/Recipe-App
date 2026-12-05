/**
 * s481 ES-PLURALS: after `once` (11) or `quince` (15) the noun is plural, and spanish-detect's lexicon is mostly singular, so
 * s481 ES-NUMBERS still read `once naranjas`, `once alitas`, `once galletitas` and `once huevos.` as qty 1 (23 of 62 Spanish count
 * lines). The word after the count also licenses it when, with a trailing `.`/`!`/`?` dropped, it or its diminutive or its `-s`
 * singular is a Spanish-only noun (SPANISH_STRONG_NOUNS + SPANISH_COUNT_NOUNS), and the line is Spanish counting that word as a
 * STRONG noun. The digit twin is the contract, as in spanish-english-twin-counts.test.ts. Census: 0 movers over 14,125 logged
 * lines and the 83-line ES-NUMBERS adversary set; the mapper's one-argument isSpanishLine() moves on none of them.
 */
import { parseIngredientLine } from '../ingredient-line';
import { isSpanishLine } from '../../mapping/spanish-detect';

const KEYS = ['qty', 'multiplier', 'unit', 'rawUnit', 'name', 'unitHint', 'qualifiers'] as const;
function core(line: string) {
  const r: any = parseIngredientLine(line);
  expect(r).not.toBeNull();
  return Object.fromEntries(KEYS.map((k) => [k, r[k] ?? null]));
}

describe('a plural or diminutive Spanish noun after `once`/`quince` == the digit twin', () => {
  test.each([
    ['once naranjas', 11], ['Once Naranjas', 11], ['quince pepinos', 15], ['once bolillos', 11], ['quince hamburguesas', 15],
    ['once toronjas', 11], ['once pechugas de pollo', 11], ['once jugos de naranja', 11], ['once y media naranjas', 11.5],
  ])('-s singular is a STRONG noun: %s', (line, qty) => {
    const twin = line.replace(/^once y media /i, '11.5 ').replace(/^once /i, '11 ').replace(/^quince /i, '15 ');
    expect(core(line)).toEqual(core(twin));
    expect(core(line).qty).toBe(qty);
  });
  test.each([['once galletitas', 11], ['quince fresitas', 15], ['once papitas', 11], ['quince pollitos', 15]])(
    'diminutive: %s', (line, qty) => {
      expect(core(line)).toEqual(core(line.replace(/^once /, '11 ').replace(/^quince /, '15 ')));
      expect(core(line).qty).toBe(qty);
    },
  );
  test.each([
    ['once alitas', 11], ['once alitas de pollo', 11], ['once mandarinas', 11], ['quince pasas', 15], ['once aceitunas', 11],
    ['once nopales', 11], ['once totopos', 11], ['once claras de huevo', 11], ['quince aceitunas negras', 15],
  ])('SPANISH_COUNT_NOUNS: %s', (line, qty) => {
    expect(core(line)).toEqual(core(line.replace(/^once /, '11 ').replace(/^quince /, '15 ')));
    expect(core(line).qty).toBe(qty);
  });
  test.each([['once huevos.', 11], ['once peras.', 11], ['quince fresas!', 15], ['once huevos?', 11]])(
    'trailing punctuation: %s', (line, qty) => {
      expect(core(line)).toEqual(core(line.replace(/^once /, '11 ').replace(/^quince /, '15 ')));
      expect(core(line).qty).toBe(qty);
    },
  );
});

describe('mixed, English, menu-word, shared-word and brand lines are unchanged: qty 1, the whole line is the name', () => {
  test.each([
    'once naranjas and coffee', 'quince pepinos with ranch', 'once alitas with ranch', 'once mandarinas and a coffee',
    'once upon a farm pouches', 'once upon a farm bites', 'quince pastes', 'quince jams', 'quince preserves', 'quince tarts',
    'once again nut butters', 'quince doritos', 'once fritos', 'quince taquitos', 'once tostitos', 'once margaritas',
    'once tamales', 'quince tostadas', 'once tacos de asada', 'quince chiles', 'once tortillitas', 'quince quesadillas',
    'once burritos', 'quince piezas de sushi', 'once apples', 'once bananas', 'once panes', 'once limones', 'once mangos',
    'siete naranjas', 'siete alitas',
  ])('%s unchanged', (line) => {
    expect(core(line)).toEqual({ qty: 1, multiplier: 1, unit: null, rawUnit: null, name: line, unitHint: null, qualifiers: null });
  });
});

describe('isSpanishLine(line, alsoStrong): the one-argument rule the mapper calls is unchanged', () => {
  test.each([
    ['once naranjas', false, true], ['once alitas', false, true], ['once naranjas and coffee', false, false],
    ['once tamales', false, false], ['huevos', true, true],
  ] as const)('%s: alone %s, with the noun %s', (line, alone, withNoun) => {
    expect(isSpanishLine(line)).toBe(alone);
    expect(isSpanishLine(line, line.split(' ')[1] ?? line)).toBe(withNoun);
  });
});
