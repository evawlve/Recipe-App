import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';
import culvers, { SOURCE_ERRORS } from '../adapters/culvers-us';
import { fdaRound } from '../lib/fda-round';

// A small synthetic file in the Nutritionix INM shape (never a copy of the real one).
type N = Record<string, number>;
const calc = (o: N = {}): N => ({
  calculatedCalories: 513.968, calculatedTotalFat: 24.7, calculatedSaturatedFat: 6.8, calculatedTransFat: 0.3,
  calculatedCholesterol: 26.1, calculatedSodium: 1137.2, calculatedTotalCarb: 56.3, calculatedFiber: 4.2, calculatedSugars: 2.4,
  calculatedAddedSugars: 1.1, calculatedProtein: 15.2, calculatedServingWeight: 235.2, ...o,
});
const link = (id: number, servingWeightGrams = 100, servingSize = 1, quantity = 1) => ({ id, quantity, servingSize, servingWeightGrams });
const item = (id: number, name: string, categoryId: number, nutrition: N, over: Record<string, unknown> = {}) =>
  ({ id, name, categoryId, isActive: 1, zeroNutrition: 0, defaultModifiers: [link(1)], nutrition, ...over });
const mod = (id: number, name: string, n: N = {}) => ({
  id, name, isActive: 1,
  nutrition: { calories: 333.33, totalFat: 21.1, saturatedFat: 3.2, transFat: 0.1, cholesterol: 0, sodium: 1063, totalCarb: 33.5, fiber: 3.1,
    sugars: 0.4, addedSugars: 0, protein: 2.6, servingWeight: 100, ...n },
});
const MODS = [mod(1, 'Crinkle Cut Fries'), mod(2, 'Pickles', { calories: 14, servingWeight: 100 }), mod(3, 'Onion Rings', { calories: 150, servingWeight: 85 }),
  mod(4, 'Chocolate Flavored Cocoa Mix', { calories: 101.8, servingWeight: 24 })];
const cats = [{ id: 1, name: 'Sides', previewOnly: 0 }, { id: 2, name: 'Test and LTOs (Preview Only)', previewOnly: 1 }, { id: 3, name: 'Drinks', previewOnly: 0 }];
// R3d: every SOURCE_ERRORS key must be a kept item in the file, so every synthetic file carries the three.
const errorRows = [['Small', 61], ['Medium', 62], ['Large', 63]].map(([size, id]) =>
  item(id as number, `Frozen Cocoa Concrete Mixer, ${size as string}`, 1, calc(), { defaultModifiers: [link(4, 24)] }));
const file = (items: unknown[], categories: unknown[] = cats, generatedAt = '2026-11-30T14:34:12+00:00', modifiers: unknown[] = MODS) =>
  JSON.stringify({ generatedAt, categories, items: [...items, ...errorRows], modifiers });

const main = file([
  item(1, 'Crinkle Cut Fries, Medium', 1, { ...calc(), calories: 5, totalFat: 1 }),
  item(2, 'Ghost Fries', 1, calc(), { isActive: 0 }),
  item(3, 'Fountain Drink, Large', 3, calc(), { defaultModifiers: [] }),
  item(4, 'Test Fries', 2, calc()),
  item(5, 'Culver&#39;s&reg; Root Beer Float, Small', 3, calc({ calculatedCalories: 650.518, calculatedSugars: 0.7, calculatedCholesterol: 3.2 })),
  item(6, 'Flavor of the Day, 1 Scoop', 1, calc({ calculatedCalories: 0 }), { zeroNutrition: 1 }),
  item(7, 'Onion Rings, Large', 1, calc({ calculatedCalories: 843.8 }), { defaultModifiers: [link(3, 230, 1, 2)] }),
]);

describe('culvers-us parse', () => {
  const { items, components } = culvers.parse({ menu: main });
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads the calculated fields through fdaRound, never the base fields', () => {
    expect(byKey.get('culvers-crinkle-cut-fries-medium')?.panel).toMatchObject({
      kcal: 510, fatG: 25, satFatG: 7, transFatG: 0, cholesterolMg: 25, sodiumMg: 1140, carbsG: 56, fiberG: 4, sugarG: 2, proteinG: 15,
    });
  });
  it('keeps active items with default modifiers outside previewOnly categories, and drops zeroNutrition items and SOURCE_ERRORS', () => {
    expect([...byKey.keys()].sort()).toEqual(['culvers-crinkle-cut-fries-medium', 'culvers-culver-s-root-beer-float-small', 'culvers-onion-rings-large']);
    expect(SOURCE_ERRORS).toHaveLength(3);
  });
  it('an item with a default of quantity other than 1 keeps its panel, has no parts and makes no component (R3c)', () => {
    const rings = byKey.get('culvers-onion-rings-large')!;
    expect(rings.parts).toEqual([]);
    expect(rings.panel.kcal).toBe(840);
    expect(components.map((c) => c.key)).toEqual(['culvers-crinkle-cut-fries']);
  });
  it('a "less than" band is null; addedSugarG and servingG are null on every row', () => {
    const fl = byKey.get('culvers-culver-s-root-beer-float-small')!;
    expect(fl.panel.sugarG).toBeNull();
    expect(fl.panel.cholesterolMg).toBeNull();
    expect(fl.panel.kcal).toBe(650);
    for (const i of items) {
      expect(i.panel.addedSugarG).toBeNull();
      expect(i.servingG).toBeNull();
    }
  });
  it('cleans entities and marks from names; an apostrophe splits the key', () => {
    expect(byKey.get('culvers-culver-s-root-beer-float-small')?.name).toBe("Culver's Root Beer Float, Small");
  });
  it('throws on a bad previewOnly or zeroNutrition, a duplicate key, a missing SOURCE_ERRORS row and a non-JSON body', () => {
    expect(() => culvers.parse({ menu: file([item(1, 'A', 1, calc())], [{ id: 1, name: 'Sides' }]) })).toThrow(/previewOnly/);
    expect(() => culvers.parse({ menu: file([item(1, 'A', 1, calc(), { zeroNutrition: 2 })]) })).toThrow(/zeroNutrition 2/);
    expect(() => culvers.parse({ menu: file([item(1, 'Churro&reg;', 1, calc()), item(2, 'Churro', 1, calc())]) })).toThrow(/appears twice/);
    const noErrors = JSON.stringify({ generatedAt: '2026-11-30T00:00:00Z', categories: cats, items: [item(1, 'A', 1, calc())], modifiers: MODS });
    expect(() => culvers.parse({ menu: noErrors })).toThrow(/SOURCE_ERRORS key culvers-frozen-cocoa-concrete-mixer-small is not a kept item/);
    expect(() => culvers.parse({ menu: '<html>' })).toThrow(/not JSON/);
  });
  it('takes generatedAt from the file, date part, and throws when it is missing', () => {
    expect(culvers.generatedAt?.('menu', main)).toBe('2026-11-30');
    expect(() => culvers.generatedAt?.('menu', JSON.stringify({ items: [], categories: [] }))).toThrow(/not a date/);
  });
});

describe('culvers-us committed menu', () => {
  const snap = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'chains', 'menus', 'culvers-us.json'), 'utf8')) as ChainSnapshot;
  const RULES = { kcal: 'kcal', fatG: 'fat', satFatG: 'fat', transFatG: 'fat', cholesterolMg: 'chol', sodiumMg: 'sodium',
    carbsG: 'gram', fiberG: 'gram', sugarG: 'gram', proteinG: 'gram' } as const;

  it('every item with parts is fdaRound of its default parts summed, and every kcalPublished is fdaRound of its kcal', () => {
    const bad: string[] = [];
    for (const it of snap.items) {
      if (it.parts.length === 0) continue;
      for (const [f, rule] of Object.entries(RULES) as Array<[keyof typeof RULES, (typeof RULES)[keyof typeof RULES]]>) {
        const sum = it.parts.filter((p) => p.isDefault).reduce((a, p) => a + (p.contribution?.[f] ?? NaN), 0);
        if (fdaRound(rule, Math.max(0, sum)) !== it.panel[f]) bad.push(`${it.key} ${f}`);
      }
      for (const p of it.parts) if (p.kcalPublished !== fdaRound('kcal', Math.max(0, p.contribution?.kcal ?? NaN))) bad.push(`${it.key} ${p.componentKey} kcalPublished`);
    }
    expect(bad).toEqual(CLOSURE_EXCEPTIONS);
  });
  it('has 163 items, 100 components, the 9 no-parts items of R3c, and no zeroNutrition or SOURCE_ERRORS row', () => {
    expect([snap.items.length, snap.components.length]).toEqual([163, 100]);
    expect(snap.items.filter((i) => i.parts.length === 0).map((i) => i.key).sort()).toEqual(NO_PARTS);
    expect(snap.items.filter((i) => /^(flavor of the day|coffee$|decaf coffee$|bottled water$|frozen cocoa concrete mixer, (small|medium|large)$)/i.test(i.name))).toEqual([]);
  });
});

const NO_PARTS = [
  'culvers-beef-pot-roast-dinner', 'culvers-butterfly-jumbo-shrimp-dinner-10-piece', 'culvers-butterfly-jumbo-shrimp-dinner-6-piece',
  'culvers-butterfly-jumbo-shrimp-value-basket-3-piece', 'culvers-north-atlantic-cod-dinner-2-piece', 'culvers-onion-rings-family',
  'culvers-onion-rings-large', 'culvers-pretzel-bites-family', 'culvers-pretzel-bites-large',
];
// Inside the closure gate (parts 3.6-4.2% over the panel) but not exact: kept, the published panel is what a log bills (digest §6).
const CLOSURE_EXCEPTIONS = ['large', 'medium', 'small'].flatMap((size) =>
  ['kcal', 'fatG', 'sodiumMg', 'carbsG', 'sugarG'].map((f) => `culvers-sugar-cookie-concrete-mixer-${size} ${f}`));
