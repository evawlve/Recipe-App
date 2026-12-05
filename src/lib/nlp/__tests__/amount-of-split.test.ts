/**
 * amount-of-split.ts - `<measure> of <food>` after another food starts a new item (s481 SPLIT-AMOUNT).
 * Fixtures are the two live segmenter draws (MappingEventLog 2026-12-03 and 2026-12-05) and the one organic
 * SegmentationCache row the census moved; the stays are the shapes the census read and left alone.
 */

import { splitAmountOfBoundaries } from '../amount-of-split';

type It = { rawText: string; mealType: 'snacks'; brand: string; normalizedForm: string };
const it = (rawText: string, normalizedForm = rawText, brand = ''): It => ({ rawText, mealType: 'snacks', brand, normalizedForm });
const view = (items: It[]) => items.map(i => [i.rawText, i.normalizedForm, i.brand]);

const LINE = 'two caramel rice cakes three chocolate rice cakes one oko 000 250 g of mixed berries';
const CAKES = [it('two caramel rice cakes', 'caramel rice cakes'), it('three chocolate rice cakes', 'chocolate rice cakes')];

describe('splitAmountOfBoundaries: the live draws', () => {
  test('merge: one item holding both foods is cut before `250 g of`', () => {
    const res = splitAmountOfBoundaries(LINE, [...CAKES, it('one Oko 000 250 g of mixed berries', 'mixed berries')]);
    expect(view(res.items)).toEqual([
      ['two caramel rice cakes', 'caramel rice cakes', ''],
      ['three chocolate rice cakes', 'chocolate rice cakes', ''],
      ['one Oko 000', '', ''],
      ['250 g of mixed berries', 'mixed berries', ''],
    ]);
    expect(res.splits).toEqual([{ kind: 'merge', index: 2, parts: ['one Oko 000', '250 g of mixed berries'] }]);
  });

  test('shift: the measure the segmenter gave the food before goes to the food after', () => {
    const res = splitAmountOfBoundaries(LINE, [...CAKES, it('one Oko 000 250 g', 'Oko 000', 'Oko'), it('mixed berries')]);
    expect(view(res.items).slice(2)).toEqual([
      ['one Oko 000', 'Oko 000', 'Oko'],
      ['250 g of mixed berries', 'mixed berries', ''],
    ]);
    expect(res.splits).toEqual([{ kind: 'shift', index: 2, parts: ['one Oko 000', '250 g of mixed berries'] }]);
  });

  test('a right split is returned as the same objects', () => {
    const items = [...CAKES, it('one Oko 000', 'Oko 000', 'Oko'), it('250 g of mixed berries', 'mixed berries')];
    const res = splitAmountOfBoundaries(LINE, items);
    expect(res.splits).toEqual([]);
    res.items.forEach((x, i) => expect(x).toBe(items[i]));
  });
});

describe('splitAmountOfBoundaries: the organic SegmentationCache row', () => {
  const line = 'kikkoman stirfry orange sauce, 17.1 ounces of real good chicken tenders 500 g of riced cauliflower. 4 tablespoons of reduce sodium soy sauce. one david protein bar';
  const items = [
    it('Kikkoman Stirfry orange sauce', 'Stirfry orange sauce', 'Kikkoman'),
    it('real good chicken tenders 500 g', 'chicken tenders', 'real good'),
    it('riced cauliflower'),
    it('4 tablespoons of reduce sodium soy sauce', 'reduce sodium soy sauce'),
    it('One David protein bar', 'protein bar', 'David'),
  ];

  test('shift gives 500 g to the cauliflower, restore gives 17.1 ounces back to the tenders', () => {
    const res = splitAmountOfBoundaries(line, items);
    expect(res.items.map(i => i.rawText)).toEqual([
      'Kikkoman Stirfry orange sauce',
      '17.1 ounces of real good chicken tenders',
      '500 g of riced cauliflower',
      '4 tablespoons of reduce sodium soy sauce',
      'One David protein bar',
    ]);
    expect(res.splits.map(s => s.kind)).toEqual(['shift', 'restore']);
    expect(res.items[1].brand).toBe('real good');
  });

  test('the input is not mutated', () => {
    const before = JSON.stringify(items);
    splitAmountOfBoundaries(line, items);
    expect(JSON.stringify(items)).toBe(before);
  });
});

describe('splitAmountOfBoundaries: brand and form stay on the part that holds them', () => {
  test('brand on the head, form on the tail', () => {
    const res = splitAmountOfBoundaries('one oikos 220 g of mixed berries', [it('one oikos 220 g of mixed berries', 'mixed berries', 'oikos')]);
    expect(view(res.items)).toEqual([['one oikos', '', 'oikos'], ['220 g of mixed berries', 'mixed berries', '']]);
  });

  test('KNOWN COST: a head opening with a bare digit that is part of a name still cuts (0 events in every corpus)', () => {
    expect(splitAmountOfBoundaries('x', [it('7 up 12 oz of soda')]).items.map(i => i.rawText)).toEqual(['7 up', '12 oz of soda']);
  });

  test('a glued measure (`200g of`) and a cup are boundaries too', () => {
    expect(splitAmountOfBoundaries('x', [it('two rice cakes 200g of mixed berries')]).items.map(i => i.rawText))
      .toEqual(['two rice cakes', '200g of mixed berries']);
    expect(splitAmountOfBoundaries('x', [it('one david protein bar 1 cup of almond milk')]).items.map(i => i.rawText))
      .toEqual(['one david protein bar', '1 cup of almond milk']);
  });
});

describe('splitAmountOfBoundaries: stays', () => {
  const stays: string[] = [
    '1 1/2 cups of almond milk',
    '6 to 8 oz of grilled salmon',
    '2 x 200 g of flour',
    'about 60 g of mixed berries',
    'just under 100 g of shredded chicken',
    'between 4 and 5 oz of chicken breast',
    '1 and 1/2 tbsp of olive oil',
    '1 pound with .4 ounces of real good chicken tenders',
    "i'm eating 2 cups of hot cheetos",
    'the last 2 slices of pizza',
    'a Chobani 20 g protein mixed berry yogurt',
    'una botella de 600 ml de coca cola',
    'chicken breast 200g',
    'two scoops of whey 2 scoops of casein',
    'rice cakes 200 g',
    'one large 32 oz of diet coke',
    'one venti 24 oz of iced coffee',
    'one bottle 500 ml of water',
    'one can (12 oz) of coke',
    'one quest bar 21 g of protein',
    'one banana about 60 g of mixed berries',
    'one Chobani 20 g protein mixed berry yogurt',
    'a Starbucks 16 oz of cold brew',
    'a double 2 oz of espresso',
    'fage 0 170 g of greek yogurt',
    'chicken breast 8 oz of it',
    'rice cakes 200g of mixed berries',
  ];
  test.each(stays)('%s', (raw) => {
    const items = [it(raw)];
    const res = splitAmountOfBoundaries(raw.toLowerCase(), items);
    expect(res.splits).toEqual([]);
    expect(res.items[0]).toBe(items[0]);
  });

  test('a nutrient ends the item: no cut; a food word after it: a cut', () => {
    expect(splitAmountOfBoundaries('x', [it('one fairlife shake 30 g of protein')]).splits).toEqual([]);
    expect(splitAmountOfBoundaries('x', [it('1 cup almond milk 30 g of protein powder')]).items.map(i => i.rawText))
      .toEqual(['1 cup almond milk', '30 g of protein powder']);
  });

  test('shift needs the line to read `<item> of <next>`', () => {
    const items = [it('chicken tenders 500 g'), it('rice')];
    expect(splitAmountOfBoundaries('chicken tenders 500 g, rice', items).splits).toEqual([]);
  });

  test('merge does not fire when a part repeats another item (the segmenter already split it)', () => {
    const items = [it('one oikos 220 g of mixed berries'), it('220 g of mixed berries')];
    expect(splitAmountOfBoundaries('one oikos 220 g of mixed berries', items).splits).toEqual([]);
  });

  test('restore does not fire when another item holds the measure, or the item occurs twice', () => {
    expect(splitAmountOfBoundaries('rice, 100 g of chicken', [it('rice 100 g of'), it('chicken')]).splits
      .filter(s => s.kind === 'restore')).toEqual([]);
    expect(splitAmountOfBoundaries('100 g of rice and 50 g of rice', [it('rice'), it('rice')]).splits).toEqual([]);
  });
});
