/**
 * s483 SEG-ES-AMOUNT: a Spanish amount said after the food folds into the food, through
 * foldTrailingQuantityClauses() (the route's one call site). Items are the segmenter's measured
 * outputs on build 9fjmkzetUTP3PxhkMv9im (2026-12-08) where marked `measured`; the rest are synthetic pins.
 */
import { foldTrailingQuantityClauses } from '../trailing-quantity-fold';
import { foldSpanishTrailingAmounts, parseSpanishAmountClause } from '../spanish-trailing-amount';
import { parseIngredientLine } from '@/lib/parse/ingredient-line';

type In = { rawText: string; normalizedForm?: string; brand?: string };
const it = (r: string, n = ''): In => ({ rawText: r, normalizedForm: n, brand: '' });
const key = (line: string) => line.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '').trim();
const fold = (line: string, items: In[]) => foldTrailingQuantityClauses(key(line), items);
const raws = (items: In[]) => items.map(i => i.rawText);

describe('shape A - the segmenter split the amount off as its own item (measured)', () => {
  test.each([
    ['leche, un vaso', ['leche', 'un vaso'], ['1 vaso de leche']],
    ['leche, como un vaso', ['leche', 'un vaso'], ['1 vaso de leche']],
    ['pan, dos rebanadas', ['pan', 'dos rebanadas'], ['2 rebanadas de pan']],
    ['sopa de fideo, un plato', ['sopa de fideo', 'un plato'], ['1 plato de sopa de fideo']],
    ['un poquito de arroz, una taza', ['un poquito de arroz', 'una taza'], ['1 taza de arroz']],
    ['un poquito de pan, una pieza', ['un poquito de pan', 'una pieza'], ['1 pan']],
  ])('%j', (line, items, want) => {
    const r = fold(line, items.map(x => it(x)));
    expect(raws(r.items)).toEqual(want);
    expect(r.folds.map(f => f.kind)).toEqual(['segment']);
  });
});

describe('shape C - the segmenter dropped the amount (measured)', () => {
  test.each([
    ['arroz, como una taza', ['arroz'], ['1 taza de arroz']],
    ['arroz con pollo, como un plato', ['arroz con pollo'], ['1 plato de arroz con pollo']],
    ['un poquito de arroz, como una taza', ['un poquito de arroz'], ['1 taza de arroz']],
    ['frijoles de la olla, como un plato', ['frijoles de la olla'], ['1 plato de frijoles de la olla']],
    ['un poco de arroz, como 200 gramos', ['un poco de arroz'], ['200 gramos de arroz']],
  ])('%j', (line, items, want) => {
    const r = fold(line, items.map(x => it(x)));
    expect(raws(r.items)).toEqual(want);
    expect(r.folds.map(f => f.kind)).toEqual(['gap']);
  });
});

describe('synthetic folds: amounts, leads, halves, a second item', () => {
  test.each([
    ['frijoles, media taza', ['frijoles'], ['1/2 taza de frijoles']],
    ['avena, una taza y media', ['avena'], ['1.5 taza de avena']],
    ['avena, una y media tazas', ['avena'], ['1.5 tazas de avena']],
    ['caldo de pollo, mas o menos un tazón', ['caldo de pollo'], ['1 tazón de caldo de pollo']],
    ['crema, dos cucharadas', ['crema', 'dos cucharadas'], ['2 cucharadas de crema']],
    ['mi cafe, una taza', ['mi cafe'], ['1 taza de cafe']],
    ['cafe, una taza, y pan', ['cafe', 'pan'], ['1 taza de cafe', 'pan']],
    ['arroz, y frijoles, como una taza', ['arroz', 'frijoles'], ['arroz', '1 taza de frijoles']],
    ['pan dulce, una pieza', ['pan dulce', 'una pieza'], ['1 pan dulce']],
  ])('%j', (line, items, want) => {
    expect(raws(fold(line, items.map(x => it(x))).items)).toEqual(want);
  });

  test('every rewrite parses to the stated amount', () => {
    expect(parseIngredientLine('1 taza de arroz')).toMatchObject({ qty: 1, unit: 'cup' });
    expect(parseIngredientLine('1/2 taza de frijoles')).toMatchObject({ qty: 0.5, unit: 'cup' });
    expect(parseIngredientLine('2 rebanadas de pan')).toMatchObject({ qty: 2, unit: 'slice' });
    expect(parseIngredientLine('1 vaso de leche')).toMatchObject({ qty: 1, unit: 'glass' });
    expect(parseIngredientLine('200 gramos de arroz')).toMatchObject({ qty: 200, unit: 'g' });
  });
});

describe('no fold', () => {
  test.each([
    ['dos tacos, una taza', ['dos tacos', 'una taza']],
    ['arroz y frijoles, como una taza', ['arroz', 'frijoles']],
    ['arroz, una taza de frijoles', ['arroz', 'una taza de frijoles']],
    ['arroz, como una taza grande', ['arroz']],
    ['arroz, como un rato', ['arroz']],
    ['leche, una vez', ['leche']],
    ['pan, dos veces', ['pan']],
    ['una taza de arroz, dos tortillas', ['una taza de arroz', 'dos tortillas']],
    ['1 taza de arroz, una tortilla', ['1 taza de arroz', 'una tortilla']],
    ['media taza de arroz, como un vaso', ['media taza de arroz']],
    ['dos panes, una pieza', ['dos panes', 'una pieza']],
    ['medio pollo, una pieza', ['medio pollo']],
    ['arroz, frijoles', ['arroz', 'frijoles']],
    ['la mitad del arroz, una taza', ['la mitad del arroz']],
    ['un cuarto de pollo, una pieza', ['un cuarto de pollo', 'una pieza']],
    ['una taza de cafe, como un vaso', ['una taza de cafe']],
    ['1 tortilla de harina, una pieza', ['1 tortilla de harina', 'una pieza']],
    ['leche fria, un vaso', ['leche', 'un vaso']],
    ['arroz, una taza', ['arroz', 'agua', 'una taza']],
  ])('%j keeps its items', (line, items) => {
    const r = foldSpanishTrailingAmounts(key(line), items.map(x => it(x)));
    expect(raws(r.items)).toEqual(items);
    expect(r.folds).toEqual([]);
  });

  test.each([
    ['rice, about a cup', ['rice'], ['1 cup of rice']],
    ['milk, a glass', ['milk', 'a glass'], ['1 glass of milk']],
    ['chicken, about 1 kilo', ['chicken'], ['chicken']],
    ['rice, una taza', ['rice', 'una taza'], ['rice', 'una taza']],
  ])('English %j reads exactly as before', (line, items, want) => {
    expect(foldSpanishTrailingAmounts(key(line), items.map(x => it(x))).folds).toEqual([]);
    expect(raws(fold(line, items.map(x => it(x))).items)).toEqual(want);
  });

  test('the input array is never mutated', () => {
    const items = [it('leche'), it('un vaso')];
    const snap = JSON.parse(JSON.stringify(items));
    fold('leche, un vaso', items);
    expect(items).toEqual(snap);
  });
});

describe('refute-es10: a second food keeps its amount, and an English clause on the line still folds', () => {
  test.each([
    ['leche, un vaso de jugo', ['leche', 'un vaso', 'jugo']],
    ['leche, un vaso de jugo', ['leche', 'un vaso']],
    ['arroz, una taza de frijoles', ['arroz', 'una taza', 'frijoles']],
    ['pan, dos rebanadas de queso', ['pan', 'dos rebanadas']],
    ['arroz, sin crema, una taza', ['arroz', 'sin crema', 'una taza']],
    ['arroz, sin crema, una taza', ['arroz', 'sin crema']],
    ['arroz, una taza, no, dos tazas', ['arroz', 'no']],
    ['arroz, una taza, perdon, dos tazas', ['arroz', 'una taza', 'perdon', 'dos tazas']],
    ['arroz, como una taza', ['arroz', 'como 1 taza']],
    ['arroz y frijoles, una taza', ['arroz', 'frijoles', 'una taza']],
  ])('%j %j keeps its items', (line, items) => {
    const r = foldSpanishTrailingAmounts(key(line), items.map(x => it(x)));
    expect(raws(r.items)).toEqual(items);
    expect(r.folds).toEqual([]);
  });

  test.each([
    ['pollo, 200 g, y arroz, una taza', ['pollo', '200 g', 'arroz', 'una taza'], ['200 g of pollo', '1 taza de arroz']],
    ['pan, two slices, y cafe, una taza', ['pan', 'two slices', 'cafe'], ['2 slices of pan', '1 taza de cafe']],
    ['leche, un vaso, y pan, dos rebanadas', ['leche', 'un vaso', 'pan', 'dos rebanadas'], ['1 vaso de leche', '2 rebanadas de pan']],
  ])('%j folds both clauses', (line, items, want) => {
    const r = fold(line, items.map(x => it(x)));
    expect(raws(r.items)).toEqual(want);
    expect(r.folds).toHaveLength(2);
  });
});

describe('parseSpanishAmountClause()', () => {
  test.each([
    ['como una taza', { value: 1, unit: 'taza' }],
    ['dos rebanadas', { value: 2, unit: 'rebanadas' }],
    ['media taza', { value: 0.5, unit: 'taza' }],
    ['una pieza', { value: 1, unit: null }],
    ['200 gramos', { value: 200, unit: 'gramos' }],
  ])('%j', (s, want) => {
    expect(parseSpanishAmountClause(s.split(' '))).toEqual(want);
  });
  test.each(['una taza de arroz', 'una vez', 'como', 'taza', 'cero tazas', 'una taza grande'])('%j is not a clause', (s) => {
    expect(parseSpanishAmountClause(s.split(' '))).toBeNull();
  });
});
