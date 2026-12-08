/**
 * loose-measures - S202 row 5 (8(g)): a swig / gulp / sip / splash of X is a fl oz measure.
 * Pour rows: R = refuter/seat-measured expectation, S = seat-derived. Controls are compared with
 * the BASE parse recorded before the change (whole parse object).
 */

import { parseIngredientLine } from '../ingredient-line';
import { splitLeadingPour, resolveLoosePourMeasures, LOOSE_POUR_FLOZ, isPourOntoSecondFood, restoreLeadingPour } from '../loose-measures';
import { canonicalizeSegLine } from '../../nlp/seg-line-key';
import { amountAssumedFor } from '../../nlp/amount-assumed';

describe('pour words parse as floz', () => {
  test.each([
    ["a swig of soda", 1.5, "soda"], // R
    ["a gulp of orange juice", 1, "orange juice"], // R
    ["a splash of milk", 0.5, "milk"], // R
    ["a splash of oat milk", 0.5, "oat milk"], // R
    ["a splash of cream", 0.5, "cream"], // R
    ["a sip of wine", 0.5, "wine"], // R
    ["2 swigs of soda", 3, "soda"], // R
    ["two gulps of water", 2, "water"], // R
    ["A Splash of Milk", 0.5, "Milk"], // R
    ["a splash of 2% milk", 0.5, "2% milk"], // S
    ["a sip of 7up", 0.5, "7up"], // S
    ["1/2 splash of milk", 0.25, "milk"], // S
    ["1 1/2 swigs of soda", 2.25, "soda"], // S
    ["a splash of half and half", 0.5, "half and half"], // R
  ])('%s', (line, qty, name) => {
    const p = parseIngredientLine(line);
    expect(p).not.toBeNull();
    expect(p!.qty).toBe(qty);
    expect(p!.unit).toBe('floz');
    expect(p!.name).toBe(name);
  });
});

describe('controls are byte-identical to the base parse', () => {
  // The last three are known gaps (design r2 F5/F7): they stay on the base path.
  const BASE: Record<string, unknown> = {
    "a v8 splash": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "a v8 splash", "notes": null, "unitHint": null},
    "v8 splash": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "v8 splash", "notes": null, "unitHint": null},
    "big gulp": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "big gulp", "notes": null, "unitHint": null},
    "a big gulp": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "a big gulp", "notes": null, "unitHint": null},
    "splash of milk": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "splash of milk", "notes": null, "unitHint": null},
    "a swig sugar cookie": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "a swig sugar cookie", "notes": null, "unitHint": null},
    "a splash": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "a splash", "notes": null, "unitHint": null},
    "a glass of milk": {"qty": 1, "multiplier": 1, "unit": "glass", "rawUnit": "glass", "name": "milk", "notes": null, "unitHint": null}, // s481 GLASS-ARTICLE
    "an ounce of cheese": {"qty": 1, "multiplier": 1, "unit": "oz", "rawUnit": "ounce", "name": "cheese", "notes": null, "unitHint": null},
    "had a swig of soda": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "had a swig of soda", "notes": null, "unitHint": null},
    "half a splash of milk": {"qty": 0.5, "multiplier": 1, "unit": null, "rawUnit": null, "name": "a splash of milk", "notes": null, "unitHint": null},
    "one and a half swigs of soda": {"qty": 1.5, "multiplier": 1, "unit": "swigs", "rawUnit": "swigs", "name": "soda", "notes": null, "unitHint": null},
  };
  test.each(Object.keys(BASE))('%s', line => {
    expect(parseIngredientLine(line)).toEqual(BASE[line]);
  });
});

describe('splitLeadingPour', () => {
  test.each(['a splash', 'an splash of milk', 'a couple swigs of soda'])('null for %s', t => {
    expect(splitLeadingPour(t)).toBeNull();
  });
  test('splits count, singular word and rest', () => {
    expect(splitLeadingPour('Two Splashes of milk')).toEqual({ count: 2, word: 'splash', rest: 'milk' });
  });
  test('resolveLoosePourMeasures keeps leading whitespace and leaves non-pours alone', () => {
    expect(resolveLoosePourMeasures('  a gulp of water')).toBe('  1 floz of water');
    expect(resolveLoosePourMeasures('a glass of milk')).toBe('a glass of milk');
    expect(LOOSE_POUR_FLOZ.swig).toBe(1.5);
  });
});

describe('isPourOntoSecondFood (S202 cloud-35 F9)', () => {
  test.each([
    'a splash of syrup on pancakes',
    'a splash of rum in my coke',
    '2 splashes of hot sauce on eggs',
    'a splash of milk on cereal',
    'a sip of rum into coke',
  ])('TRUE %s', t => {
    expect(isPourOntoSecondFood(t)).toBe(true);
  });
  test.each([
    'a splash of milk in it',
    'a splash of syrup on top',
    'a splash of milk in a glass',
    'a sip of water in the morning',
    'a splash of oat milk',
    'a swig of soda',
    'splash of milk in coffee', // no count
    'heavy cream in coffee',
  ])('FALSE %s', t => {
    expect(isPourOntoSecondFood(t)).toBe(false);
  });
});

describe('the parse is UNCHANGED for a pour onto a second food (r1 refuted)', () => {
  test('a splash of syrup on pancakes still parses as the pour; the fast path no longer serves it', () => {
    // The route now sends this line to the segmenter; the pour rewrite fires on the split segment.
    expect(parseIngredientLine('a splash of syrup on pancakes')).toEqual({ qty: 0.5, multiplier: 1, unit: 'floz', rawUnit: 'floz', name: 'syrup on pancakes', notes: null, unitHint: null });
  });
});

describe('restoreLeadingPour', () => {
  const it = (rawText: string) => ({ rawText, mealType: 'lunch' });
  const run = (line: string, texts: string[]) => {
    const items = texts.map(it);
    const before = JSON.stringify(items);
    const r = restoreLeadingPour(canonicalizeSegLine(line), items);
    expect(JSON.stringify(items)).toBe(before); // input never mutated
    return { r, items, texts: r.items.map(x => x.rawText) };
  };
  test('[pancakes, syrup] -> [pancakes, a splash of syrup]', () => {
    const { r, texts } = run('a splash of syrup on pancakes', ['pancakes', 'syrup']);
    expect(texts).toEqual(['pancakes', 'a splash of syrup']);
    expect(r.restored).toBe(1);
  });
  test('[splash of syrup, pancakes] -> [a splash of syrup, pancakes]', () => {
    const { texts } = run('a splash of syrup on pancakes', ['splash of syrup', 'pancakes']);
    expect(texts).toEqual(['a splash of syrup', 'pancakes']);
  });
  test('already correct: SAME objects, restored 0', () => {
    const { r, items } = run('a splash of syrup on pancakes', ['a splash of syrup', 'pancakes']);
    expect(r.restored).toBe(0);
    expect(r.items).toBe(items);
    r.items.forEach((x, i) => expect(x).toBe(items[i]));
  });
  test('a leading preposition on the second food is stripped', () => {
    expect(run('2 splashes of hot sauce on eggs', ['2 splashes of hot sauce', 'on eggs']).texts).toEqual(['2 splashes of hot sauce', 'eggs']);
    expect(run('a swig of whiskey in my tea', ['a swig of whiskey', 'in my tea']).texts).toEqual(['a swig of whiskey', 'tea']);
  });
  test.each([
    ['chicken in a wrap and rice', ['chicken in a wrap', 'rice']],
    ['a splash of milk and coffee', ['a splash of milk', 'coffee']],
  ])('non-pour / non-vehicle line untouched: %s', (line, texts) => {
    const { r, items } = run(line, texts);
    expect(r.restored).toBe(0);
    expect(r.items).toBe(items);
  });
});

describe('the Spanish pour (s483 CHORRITO)', () => {
  // deploy 80, warm: `un chorrito de leche` 250 g, `dos chorritos de leche` 500 g, `un chorrito de café` 237 g; `a splash of milk` 15 g.
  test.each([
    ['un chorrito de leche', 0.5, 'leche'],
    ['un chorrito de limón', 0.5, 'limón'],
    ['un chorrito de aceite de oliva', 0.5, 'aceite de oliva'],
    ['un chorrito de jugo de naranja', 0.5, 'jugo de naranja'],
    ['una chorrito de leche', 0.5, 'leche'],
    ['Un Chorrito De Leche', 0.5, 'Leche'],
    ['dos chorritos de leche', 1, 'leche'],
    ['2 chorritos de leche', 1, 'leche'],
    ['tres chorritos de salsa', 1.5, 'salsa'],
    ['cinco chorritos de leche', 2.5, 'leche'],
    ['1/2 chorrito de leche', 0.25, 'leche'],
    ['un chorro de leche', 1, 'leche'],
    ['dos chorros de agua', 2, 'agua'],
    ['un splash de leche', 0.5, 'leche'],
    ['un chorrito of leche', 0.5, 'leche'],
  ])('%s', (line, qty, name) => {
    const p = parseIngredientLine(line);
    expect(p).not.toBeNull();
    expect(p!.qty).toBe(qty);
    expect(p!.unit).toBe('floz');
    expect(p!.name).toBe(name);
  });

  // No count, no `de`, an article, an unlisted count, or a rest that goes on past the food: the base parse, recorded at c57f4b11.
  const BASE: Record<string, unknown> = {
    "un chorrito": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "un chorrito", "notes": null, "unitHint": null},
    "chorrito de leche": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "chorrito de leche", "notes": null, "unitHint": null},
    "un chorrito leche": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "un chorrito leche", "notes": null, "unitHint": null},
    "el chorrito de leche": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "el chorrito de leche", "notes": null, "unitHint": null},
    "un chorrito de miel en los hotcakes": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "un chorrito de miel en los hotcakes", "notes": null, "unitHint": null},
    "un chorrito de leche con azucar": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "un chorrito de leche con azucar", "notes": null, "unitHint": null},
    "un chorrito de leche y pan": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "un chorrito de leche y pan", "notes": null, "unitHint": null},
    "un chorrito de leche, about 2 tbsp": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "un chorrito de leche about 2 tbsp", "notes": null, "unitHint": null},
    "seis chorritos de leche": {"qty": 6, "multiplier": 1, "unit": null, "rawUnit": null, "name": "chorritos de leche", "notes": null, "unitHint": null},
    "un chorrito de leche sobre la avena": {"qty": 1, "multiplier": 1, "unit": null, "rawUnit": null, "name": "un chorrito de leche sobre la avena", "notes": null, "unitHint": null},
  };
  test.each(Object.keys(BASE))('keeps %s', line => {
    expect(parseIngredientLine(line)).toEqual(BASE[line]);
  });

  test('splitLeadingPour reads it for the trailing-quantity fold, and declines a clause', () => {
    expect(splitLeadingPour('dos chorritos de leche')).toEqual({ count: 2, word: 'chorrito', rest: 'leche' });
    expect(splitLeadingPour('un chorro de leche')).toEqual({ count: 1, word: 'chorro', rest: 'leche' });
    expect(splitLeadingPour('un chorrito de miel en los hotcakes')).toBeNull();
    expect(resolveLoosePourMeasures('  un chorrito de leche')).toBe('  0.5 floz of leche');
  });

  test('the English five and the routing class are unchanged', () => {
    expect(LOOSE_POUR_FLOZ).toEqual({ swig: 1.5, gulp: 1, sip: 0.5, splash: 0.5, drizzle: 0.5 });
    expect(isPourOntoSecondFood('un chorrito de miel en los hotcakes')).toBe(false);
    expect(isPourOntoSecondFood('un chorrito de leche')).toBe(false);
  });

  test('the wire flag stays what the words gave before the rewrite (refute-es8); the English splash is unchanged', () => {
    expect(amountAssumedFor('a splash of milk', parseIngredientLine('a splash of milk'))).toBe(false);
    expect(amountAssumedFor('un chorrito de leche', parseIngredientLine('un chorrito de leche'))).toBe(true);
    expect(amountAssumedFor('dos chorritos de leche', parseIngredientLine('dos chorritos de leche'))).toBe(false);
  });

  // refute-es8: a dry food is not poured (deploy 80 warm: `un chorrito de sal` 1.3 g; 0.5 fl oz would bill 15 g of salt)
  test.each(['un chorrito de sal', 'un chorrito de azúcar', 'un chorrito de tajín', 'un chorro de canela', 'dos chorritos de chile en polvo'])(
    'keeps today\'s parse for a dry food: %s', (line) => {
      expect(parseIngredientLine(line)?.unit ?? null).toBeNull();
      expect(splitLeadingPour(line)).toBeNull();
    },
  );
  test('`salsa` is not `sal`', () => {
    expect(parseIngredientLine('un chorrito de salsa')?.unit).toBe('floz');
  });
});
