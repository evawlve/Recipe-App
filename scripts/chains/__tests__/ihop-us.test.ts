import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';
import ihop from '../adapters/ihop-us';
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
  ({ id, name, categoryId, isActive: 1, defaultModifiers: [link(1)], nutrition, ...over });
const mod = (id: number, name: string, n: N = {}) => ({
  id, name, isActive: 1,
  nutrition: { calories: 333.33, totalFat: 21.1, saturatedFat: 3.2, transFat: 0.1, cholesterol: 0, sodium: 1063, totalCarb: 33.5, fiber: 3.1,
    sugars: 0.4, addedSugars: 0, protein: 2.6, servingWeight: 100, ...n },
});
const MODS = [mod(1, 'Seasoned Potato Ol&eacute;s&reg;'), mod(2, 'Iceberg Lettuce', { calories: 14, servingWeight: 100 }), mod(3, 'Steak', { calories: 150, servingWeight: 85 })];
const cats = [{ id: 1, name: 'Burritos', previewOnly: 0 }, { id: 2, name: 'Preview Only - Burritos', previewOnly: 1 }, { id: 3, name: 'Drinks', previewOnly: 0 },
  { id: 4, name: 'Family Feasts', previewOnly: 0 }];
const file = (items: unknown[], categories: unknown[] = cats, generatedAt = '2026-11-09T14:23:28+00:00', modifiers: unknown[] = MODS) =>
  JSON.stringify({ generatedAt, categories, items, modifiers });

const main = file([
  item(1, 'Meat &amp; Potato Burrito', 1, { ...calc(), calories: 5, totalFat: 1 }),
  item(2, 'Ghost Burrito', 1, calc(), { isActive: 0 }),
  item(3, 'Empty Build', 1, calc(), { defaultModifiers: [] }),
  item(4, 'Meat &amp; Potato Burrito, Steak', 2, calc()),
  item(5, 'Potato Ol&eacute;s&reg;, Medium', 1, calc({ calculatedCalories: 650.518, calculatedSugars: 0.7, calculatedCholesterol: 3.2 })),
  item(7, 'Pancake Creations Family Feast', 4, calc()),
  item(6, 'Diet Pepsi&reg;, Small', 3, calc({ calculatedCalories: 0, calculatedTotalFat: 0, calculatedSaturatedFat: 0, calculatedTransFat: 0,
    calculatedCholesterol: 0, calculatedSodium: 47.1, calculatedTotalCarb: 0.2, calculatedFiber: 0, calculatedSugars: 0, calculatedProtein: 0 })),
]);

describe('ihop-us parse', () => {
  const { items, components } = ihop.parse({ menu: main });
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads the calculated fields through fdaRound, never the base fields', () => {
    expect(byKey.get('ihop-meat-and-potato-burrito')?.panel).toMatchObject({
      kcal: 510, fatG: 25, satFatG: 7, transFatG: 0, cholesterolMg: 25, sodiumMg: 1140, carbsG: 56, fiberG: 4, sugarG: 2, proteinG: 15,
    });
    expect(components.map((c) => c.key)).toEqual(['ihop-seasoned-potato-oles']);
  });
  it('keeps active items with default modifiers outside previewOnly categories and Family Feasts, drinks included, and drops the rest', () => {
    expect([...byKey.keys()].sort()).toEqual(['ihop-diet-pepsi-small', 'ihop-meat-and-potato-burrito', 'ihop-potato-oles-medium']);
  });
  it('a "less than" band is null, and a 0 kcal drink stays a 0 kcal row', () => {
    const oles = byKey.get('ihop-potato-oles-medium')!;
    expect(oles.panel.sugarG).toBeNull();
    expect(oles.panel.cholesterolMg).toBeNull();
    expect(oles.panel.kcal).toBe(650);
    expect(byKey.get('ihop-diet-pepsi-small')?.panel).toMatchObject({ kcal: 0, sodiumMg: 45, carbsG: 0 });
  });
  it('addedSugarG and servingG are null on every row even when the file carries them', () => {
    for (const i of items) {
      expect(i.panel.addedSugarG).toBeNull();
      expect(i.servingG).toBeNull();
    }
  });
  it('cleans entities and marks from names and keys', () => {
    expect(byKey.get('ihop-potato-oles-medium')?.name).toBe('Potato Olés, Medium');
    expect(byKey.get('ihop-meat-and-potato-burrito')?.name).toBe('Meat & Potato Burrito');
  });
  it('throws on a category without a 0/1 previewOnly, on a duplicate key and on a non-JSON body', () => {
    expect(() => ihop.parse({ menu: file([item(1, 'A', 1, calc())], [{ id: 1, name: 'Burritos' }]) })).toThrow(/previewOnly/);
    expect(() => ihop.parse({ menu: file([item(1, 'Churro&reg;', 1, calc()), item(2, 'Churro', 1, calc())]) })).toThrow(/appears twice/);
    expect(() => ihop.parse({ menu: '<html>' })).toThrow(/not JSON/);
    expect(() => ihop.parse({ menu: file([item(1, 'A', 1, calc())], cats.slice(0, 3)) })).toThrow(/0 categories named "Family Feasts"/);
  });
  it('takes generatedAt from the file, date part, and throws when it is missing', () => {
    expect(ihop.generatedAt?.('menu', main)).toBe('2026-11-09');
    expect(() => ihop.generatedAt?.('menu', JSON.stringify({ items: [], categories: [] }))).toThrow(/not a date/);
  });
});

describe('ihop-us default modifiers (CHAIN-6b)', () => {
  const burrito = item(1, 'Meat &amp; Potato Burrito', 1, calc(), { defaultModifiers: [link(2, 21.2645), link(1, 38.985)] });
  const steak = item(4, 'Meat &amp; Potato Burrito, Steak', 2, calc(), { defaultModifiers: [link(3, 42.5)] });
  const { items, components } = ihop.parse({ menu: file([burrito, steak]) });

  it('makes each default a part in file order through the shared helper, and a preview-only item makes no component', () => {
    const [lettuce, oles] = items[0].parts;
    expect(lettuce).toMatchObject({ componentKey: 'ihop-iceberg-lettuce', grams: 21.2645, kcalPublished: 0, isDefault: true, portionLabel: null, quantity: null, without: null });
    expect(lettuce.contribution?.kcal).toBe(2.977);
    expect(oles).toMatchObject({ componentKey: 'ihop-seasoned-potato-oles', grams: 38.985, kcalPublished: 130 });
    expect(oles.contribution).toMatchObject({ kcal: 129.9487, fatG: 8.2258, sodiumMg: 414.4106, proteinG: 1.0136, addedSugarG: null });
    expect(components).toEqual([
      { key: 'ihop-iceberg-lettuce', name: 'Iceberg Lettuce', removalKeys: ['iceberg lettuce'], portions: [] },
      { key: 'ihop-seasoned-potato-oles', name: 'Seasoned Potato Olés', removalKeys: ['seasoned potato olés'], portions: [] },
    ]);
  });
  it('throws in the ihop-us name on a missing modifier, a modifier twice and no serving factor', () => {
    const one = (links: unknown[]) => () => ihop.parse({ menu: file([item(1, 'A', 1, calc(), { defaultModifiers: links })]) });
    expect(one([link(9)])).toThrow(/^ihop-us: A default modifier 9 is not in modifiers$/);
    expect(one([link(1), link(1)])).toThrow(/^ihop-us: A lists default modifier 1 twice$/);
    expect(one([link(2, 0, 0)])).toThrow(/^ihop-us: A default Iceberg Lettuce has no serving factor$/);
  });
});

describe('ihop-us plates printed without the guest pick (R9, IHOP-PICK-PLATES)', () => {
  const ZERO = { calories: 0, totalFat: 0, saturatedFat: 0, transFat: 0, cholesterol: 0, sodium: 0, totalCarb: 0, fiber: 0, sugars: 0, addedSugars: 0, protein: 0, servingWeight: 0 };
  const modifiers = [...MODS, { ...mod(10, '*Egg Choice', ZERO), zeroNutrition: 1 }, mod(11, 'Scrambled Egg'), mod(12, 'Bacon'), mod(13, 'Grilled Chicken')];
  const pickGroups = [
    { id: 100, displayName: 'Egg Choice', disallowUserChange: 0, modifiers: [{ id: 10 }, { id: 11 }] },
    { id: 101, displayName: 'Meat Choice', disallowUserChange: 0, modifiers: [{ id: 12 }] },
    { id: 102, displayName: 'Side Choice', disallowUserChange: 0, modifiers: [{ id: 2 }] },
    { id: 103, displayName: 'Chicken Choice', disallowUserChange: 0, modifiers: [{ id: 13 }] },
    { id: 104, displayName: 'Pancake Choice (Choose 3)', disallowUserChange: 0, modifiers: [{ id: 10 }] },
  ];
  const templates = [{ id: 200, groups: [{ id: 100 }, { id: 101 }] }, { id: 201, groups: [{ id: 102 }] }, { id: 202, groups: [{ id: 103 }, { id: 102 }] }];
  const withPicks = (items: unknown[], groups: unknown[] = pickGroups) =>
    JSON.stringify({ generatedAt: '2026-11-09T14:23:28+00:00', categories: cats, items, modifiers, groups, templates });
  const plate = (id: number, name: string, defaults: number[], over: Record<string, unknown> = {}) =>
    item(id, name, 1, calc(), { templateId: 200, defaultModifiers: defaults.map((m) => link(m, m === 10 ? 0 : 100)), ...over });
  const parse = (gs: unknown[], mods: unknown[] = modifiers) => () => ihop.parse({ menu: JSON.stringify({
    generatedAt: '2026-11-09T14:23:28+00:00', categories: cats, items: [plate(1, 'A', [1, 11, 12])], modifiers: mods, groups: gs, templates }) });

  it('leaves out a plate whose egg or meat pick is empty or only the placeholder, and keeps the rest', () => {
    const { items } = ihop.parse({ menu: withPicks([
      plate(1, 'Two Egg Plate', [1, 10, 12]),
      plate(2, 'Meatless Plate', [1, 11]),
      plate(3, 'Full Plate', [1, 11, 12]),
      plate(4, 'Avocado Toast', [1, 10, 12], { description: 'Item has the option of adding choice of 2 eggs and 2 pieces of bacon.' }),
      plate(5, 'Side Plate', [1], { templateId: 201 }),
      plate(6, 'Loose Plate', [1], { templateId: undefined }),
    ]) });
    expect(items.map((i) => i.key).sort()).toEqual(['ihop-avocado-toast', 'ihop-full-plate', 'ihop-loose-plate', 'ihop-side-plate']);
  });
  it('throws on an item naming a missing template and on a file with templates but no pick group', () => {
    expect(() => ihop.parse({ menu: withPicks([plate(1, 'A', [1], { templateId: 999 })]) })).toThrow(/^ihop-us: A names template 999, not in templates$/);
    expect(() => ihop.parse({ menu: withPicks([plate(1, 'A', [1])], pickGroups.filter((g) => g.displayName === 'Side Choice')) }))
      .toThrow(/^ihop-us: no user-changeable Egg Choice, Meat Choice, Pancake Choice, Chicken Choice group \(R10: renamed or gone\)$/);
  });
  it('throws naming the one pick group renamed, locked or gone, and on a file with no placeholder (R10, IHOP-PICK-GUARD)', () => {
    const groups = (f: (g: (typeof pickGroups)[number]) => object) => pickGroups.map((g) => ({ ...g, ...f(g) }));
    expect(parse(groups((g) => (g.id === 103 ? { displayName: 'Choice of Chicken' } : {})))).toThrow(/^ihop-us: no user-changeable Chicken Choice group \(R10: renamed or gone\)$/);
    expect(parse(groups((g) => (g.id === 100 ? { disallowUserChange: 1 } : {})))).toThrow(/^ihop-us: no user-changeable Egg Choice group \(R10: renamed or gone\)$/);
    expect(parse(pickGroups.filter((g) => g.id !== 104))).toThrow(/^ihop-us: no user-changeable Pancake Choice group \(R10: renamed or gone\)$/);
    expect(parse(pickGroups, modifiers.map((m) => ({ ...m, zeroNutrition: 0 })))).toThrow(/^ihop-us: no placeholder modifier \(zeroNutrition 1\) in the file \(R10\)$/);
    expect(parse(pickGroups, modifiers.map((m) => ('zeroNutrition' in m ? { ...m, zeroNutrition: true } : m)))).toThrow(/no placeholder modifier/);
    expect(parse([...pickGroups, { id: 105, displayName: 'Meat Choice (Choose 2)', disallowUserChange: 0, modifiers: [{ id: 12 }] }])().items.map((i) => i.key)).toEqual(['ihop-a']);
  });
  it('throws naming a group that holds a placeholder but is no pick group, and a "*<word> Choice" that lost its flag (R10, IHOP-PICK-GUARD-2)', () => {
    const egg2 = { id: 105, displayName: 'Egg Choice', disallowUserChange: 0, modifiers: [{ id: 10 }, { id: 11 }] };
    const pancakeMark = { ...mod(14, '*Pancake Choice', ZERO), zeroNutrition: 1 };
    expect(parse([...pickGroups, egg2], [...modifiers, pancakeMark])().items.map((i) => i.key)).toEqual(['ihop-a']);
    expect(parse([...pickGroups, { ...egg2, displayName: 'Choice of Egg' }])).toThrow(/^ihop-us: group 105 "Choice of Egg" holds a placeholder but is no pick group \(R10\)$/);
    expect(parse([...pickGroups, { ...egg2, disallowUserChange: 1 }])).toThrow(/^ihop-us: group 105 "Egg Choice" holds a placeholder but is no pick group \(R10\)$/);
    expect(parse(pickGroups, [...modifiers, { ...pancakeMark, zeroNutrition: 0 }])).toThrow(/^ihop-us: placeholder "\*Pancake Choice" lost zeroNutrition 1 \(R10\)$/);
    expect(parse(pickGroups, [...modifiers, { ...pancakeMark, zeroNutrition: true }])).toThrow(/^ihop-us: placeholder "\*Pancake Choice" lost zeroNutrition 1 \(R10\)$/);
  });
  it('throws naming a plate kept with a placeholder default (its pick group deleted or dropped from its template, or none), an add-on exempt (R10, IHOP-PICK-GUARD-3)', () => {
    const egg2 = { id: 105, displayName: 'Egg Choice', disallowUserChange: 0, modifiers: [{ id: 10 }, { id: 11 }] };
    const tpl = (groups: number[]) => [...templates, { id: 203, groups: groups.map((id) => ({ id })) }];
    const one = (gs: unknown[], ts: unknown[], over: Record<string, unknown> = {}, defaults = [1, 10, 12]) => () => ihop.parse({ menu: JSON.stringify({
      generatedAt: '2026-11-09T14:23:28+00:00', categories: cats, items: [plate(1, 'Egg Plate', defaults, { templateId: 203, ...over })], modifiers, groups: gs, templates: ts }) });
    const gone = /^ihop-us: kept plate "Egg Plate" defaults to the placeholder "\*Egg Choice" and its template 203 has no group holding it \(R10\)$/;
    expect(one([...pickGroups, egg2], tpl([105, 101]))().items).toEqual([]);
    expect(one(pickGroups, tpl([105, 101]))).toThrow(gone);
    expect(one([...pickGroups, egg2], tpl([101]))).toThrow(gone);
    expect(one(pickGroups, tpl([101]))).toThrow(gone);
    expect(one(pickGroups, templates, { templateId: undefined })).toThrow(/^ihop-us: kept plate "Egg Plate" defaults to the placeholder "\*Egg Choice" and its template none has no group holding it \(R10\)$/);
    expect(one(pickGroups, templates, { templateId: 200 }, [1, 10, 11, 12])).toThrow(/and its template 200 has group 100 holding it \(R10\)$/);
    const addOn = { description: 'Item has the option of adding choice of 2 eggs and 2 pieces of bacon.' };
    expect(one(pickGroups, tpl([101]), addOn)().items.map((i) => i.key)).toEqual(['ihop-egg-plate']);
  });
  it('leaves out a plate whose Chicken Choice pick is empty, and keeps the one whose chicken is a default (IHOP-CHICKEN-PICK)', () => {
    const { items } = ihop.parse({ menu: withPicks([
      plate(1, 'Chickenless Sandwich', [1, 2], { templateId: 202 }),
      plate(2, 'Chicken Sandwich', [1, 13], { templateId: 202 }),
    ]) });
    expect(items.map((i) => i.key)).toEqual(['ihop-chicken-sandwich']);
  });
});

describe('ihop-us committed menu closes exactly', () => {
  const snap = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'chains', 'menus', 'ihop-us.json'), 'utf8')) as ChainSnapshot;
  const RULES = { kcal: 'kcal', fatG: 'fat', satFatG: 'fat', transFatG: 'fat', cholesterolMg: 'chol', sodiumMg: 'sodium',
    carbsG: 'gram', fiberG: 'gram', sugarG: 'gram', proteinG: 'gram' } as const;

  it('every item panel is fdaRound of its default parts summed and every kcalPublished is fdaRound of its kcal', () => {
    const bad: string[] = [];
    for (const it of snap.items) {
      if (it.parts.length === 0) bad.push(`${it.key}: no parts`);
      for (const [f, rule] of Object.entries(RULES) as Array<[keyof typeof RULES, (typeof RULES)[keyof typeof RULES]]>) {
        const sum = it.parts.filter((p) => p.isDefault).reduce((a, p) => a + (p.contribution?.[f] ?? NaN), 0);
        if (fdaRound(rule, Math.max(0, sum)) !== it.panel[f]) bad.push(`${it.key} ${f}`);
      }
      for (const p of it.parts) if (p.kcalPublished !== fdaRound('kcal', Math.max(0, p.contribution?.kcal ?? NaN))) bad.push(`${it.key} ${p.componentKey} kcalPublished`);
    }
    expect(bad).toEqual([]);
  });
  it('has 162 items, 198 components, no Family Feasts row and no plate printed without its egg, meat, pancake or chicken pick', () => {
    expect([snap.items.length, snap.components.length]).toEqual([162, 198]);
    expect(snap.items.filter((i) => /family feast|10 slices/i.test(i.name))).toEqual([]);
    const keys = new Set(snap.items.map((i) => i.key));
    expect(['ihop-quick-2-egg-breakfast', 'ihop-world-famous-pancake-flight', 'ihop-split-decision-breakfast', 'ihop-55-french-toast',
      'ihop-build-your-combo-blueberry-vanilla-stuffed-french-toast', 'ihop-classic-chicken-sandwich', 'ihop-chopped-chicken-salad'].filter((k) => keys.has(k))).toEqual([]);
    expect(snap.items.filter((i) => /^build your combo/i.test(i.name))).toEqual([]);
    expect(snap.items.find((i) => i.key === 'ihop-avocado-toast')?.panel.kcal).toBe(580);
  });
});
