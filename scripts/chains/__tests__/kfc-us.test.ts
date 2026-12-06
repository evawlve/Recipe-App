import * as fs from 'fs';
import * as path from 'path';
import kfc, { BUNDLES, CALC_FIELDS, ONE_PIECE, PER_100G, SOURCE_ERRORS, cleanName, nameAndVariant, singularName } from '../adapters/kfc-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';
import { slugify } from '../lib/text';
import { checkSnapshot, newestFetchedAt, reportPasses, spotCheckKcal, type ChainSnapshot } from '../../../src/lib/chains/snapshot';

// A small synthetic file in the shape of the Nutritionix calculator file KFC's calculator page loads (never a copy of the real one).
type N = Record<string, unknown>;
const panel = (kcal: number, protein: number, carb: number, fat: number, o: N = {}): N => ({
  calories: kcal, protein, total_carb: carb, total_fat: fat, saturated_fat: 1.2, trans_fat: 0, cholesterol: 30, sodium: 400, fibers: 1.4, sugars: 0.6, ...o,
});
const ingredient = (name: string, unit: number, unitName: string, sw: number, p: N): N => ({ name, serving_unit_quantity: unit, serving_unit_name: unitName, serving_weight: sw, ...p });
const ING: Record<string, N> = {
  10: ingredient('Bun', 100, 'Grams', 100, panel(292.2, 11.5, 51.3, 4.55)),
  11: ingredient('NEW! Original Recipe&reg; Tender (each)', 51, 'grams', 51, panel(170, 11, 20, 6)),
  12: ingredient('Vanilla Cr&egrave;me', 1, 'tsp', 5.17, panel(25, 0, 6, 0)),
  13: ingredient('Pepsi&reg; (20 fl oz)', 20, 'Fl. Oz.', 0, panel(250, 0, 69, 0, { sodium: 55 })),
  14: ingredient('Original Recipe&reg; Chicken Breast', 172, 'Grams', 172, panel(390, 39, 11, 21)),
  15: ingredient('Spicy Zinger Mayo', 100, 'grams', 100, panel(687.86, 1.52, 4.39, 75)),
  16: ingredient('Sweet Kernel Corn (Family)', 1, 'Serving', 0, panel(280, 9, 64, 6)),
  17: ingredient('Ketchup', 27, 'Grams', 27, panel(30, 0, 8, 0)),
  19: ingredient('Southern Iced Tea (12 fl oz)', 12, 'Fl. Oz.', 375, panel(211.125, 1.425, 51.375, 0.1875)),
};
const def = (id: number, swg: number, ss = 1, quantity = 1) => ({ ingredient_id: id, quantity, serving_size: ss, serving_weight_grams: swg });
const defs = (...d: Array<ReturnType<typeof def>>) => Object.fromEntries(d.map((x) => [String(x.ingredient_id), x]));
const DROP = [{ id: 1, name: 'Sandwiches', preview_only: 0 }, { id: 2, name: 'Beverages', preview_only: 0 }, { id: 3, name: 'INM Only', preview_only: 1 }];
type Item = { id: number; name: string; cat: number; defaults?: N; pick?: number[] };
const BASE: Item[] = [
  { id: 300, name: 'KFC Snacker', cat: 1, defaults: defs(def(11, 51), def(10, 35.4369, 1.189157)) },
  { id: 301, name: 'Dirty Pepsi&reg; (20 fl oz)', cat: 2, defaults: defs(def(13, 0), def(12, 15, 1)) },
  { id: 302, name: 'Chicken On The Bone', cat: 1, pick: [14, 13] },
  { id: 303, name: 'Dipping Sauce', cat: 1, pick: [17, 15] },
  { id: 304, name: 'Spicy Zinger Mayo', cat: 3, defaults: defs(def(15, 85.05)) },
  { id: 305, name: 'Sweet Kernel Corn (Family)', cat: 1, defaults: defs(def(16, 0)) },
  { id: 306, name: 'Fountain Beverages (12 fl oz)', cat: 2, pick: [19] },
  ...BUNDLES.map((name, i) => ({ id: 400 + i, name, cat: 1, defaults: defs(def(11, 153, 1, 3)) })),
];
const calculator = (items: Item[] = BASE, mainDropdown: unknown[] = DROP, ingredients: Record<string, N> = ING): string => JSON.stringify({
  calculator: {
    mainDropdown, ingredients,
    items: Object.fromEntries(items.map((i) => [String(i.id), { name: i.name, category_id: i.cat, calories: 0 }])),
    itemIngredients: Object.fromEntries(items.map((i) => [String(i.id), (i.pick ?? []).map((id) => ({ ingredient_id: id }))])),
    itemDefaultIngredients: Object.fromEntries(items.map((i) => [String(i.id), i.defaults ?? []])),
  },
});
const PAGE = '<p class="lastUpdated">\n\t\t<strong>Last Updated:</strong>\n\t\t11/30/2026\t</p><script src="https://d2eawub7utcl6.cloudfront.net/calculator/6826-0-1796049662.json.gz"></script>';
const parse = (calc = calculator(), page = PAGE) => kfc.parse({ calculator: calc, page });
const without = (name: string): Item[] => BASE.filter((i) => i.name !== name);

describe('kfc-us parse', () => {
  const { items, components } = parse();
  const by = new Map(items.map((i) => [i.key, i]));

  it('a build is its default ingredients: parts in ingredient-id order through defaultParts(); the panel is the unrounded sum, factor = grams / serving weight, through fdaRound', () => {
    const s = by.get('kfc-kfc-snacker')!;
    expect(s.parts.map((p) => [p.componentKey, p.grams, p.kcalPublished])).toEqual([['kfc-bun', 35.4369, 100], ['kfc-original-recipe-tender-each', 51, 170]]);
    // bun 292.2 x 0.354369 = 103.55 + tender 170 = 273.55 -> 270; carbs 51.3 x 0.354369 + 20 = 38.18 -> 38; fat 1.61 + 6 = 7.61 -> 8.
    expect(s.panel).toMatchObject({ kcal: 270, carbsG: 38, fatG: 8, proteinG: 15, addedSugarG: null });
    expect([s.name, s.variant, s.servingG, s.aliases, s.sourceId]).toEqual(['KFC Snacker', null, null, [], 'calculator']);
    expect(components.find((c) => c.key === 'kfc-original-recipe-tender-each')).toEqual({ key: 'kfc-original-recipe-tender-each', name: 'Original Recipe Tender (each)', removalKeys: ['original recipe tender (each)'], portions: [] });
  });
  it('a drink with no serving weight takes serving_size; "(N fl oz)" leaves the name for the variant; entities decode', () => {
    const d = by.get('kfc-dirty-pepsi-20-fl-oz')!;
    // 250 x 1 + 25 x 15 / 5.17 = 322.53 -> 320
    expect([d.name, d.variant, d.panel.kcal]).toEqual(['Dirty Pepsi', 'size=20oz', 320]);
    expect(components.find((c) => c.key === 'kfc-vanilla-creme')?.name).toBe('Vanilla Crème');
  });
  it('a picker item gives one item per ingredient, its own panel, servingG only when served in grams; a per-100 g ingredient is left out', () => {
    expect(by.get('kfc-original-recipe-chicken-breast')).toMatchObject({ name: 'Original Recipe Chicken Breast', variant: null, servingG: 172, parts: [], panel: { kcal: 390, proteinG: 39, fatG: 21 } });
    expect(by.get('kfc-pepsi-20-fl-oz')).toMatchObject({ name: 'Pepsi', variant: 'size=20oz', servingG: null, panel: { kcal: 250, sodiumMg: 55 } });
    expect(by.get('kfc-ketchup')?.servingG).toBe(27);
    expect(by.get('kfc-southern-iced-tea-12-fl-oz')).toMatchObject({ name: 'Southern Iced Tea', variant: 'size=12oz', servingG: null, panel: { kcal: 210 } });
    expect(PER_100G).toEqual(['Spicy Zinger Mayo']);
    expect(by.has('kfc-spicy-zinger-mayo')).toBe(false);
  });
  it('preview-only categories are left out; a category missing from mainDropdown or a preview flag other than 0/1 throws', () => {
    expect([...by.keys()].sort()).toEqual(['kfc-dirty-pepsi-20-fl-oz', 'kfc-ketchup', 'kfc-kfc-snacker', 'kfc-original-recipe-chicken-breast', 'kfc-pepsi-20-fl-oz', 'kfc-southern-iced-tea-12-fl-oz']);
    expect(() => parse(calculator([...BASE, { id: 500, name: 'Lost', cat: 9, pick: [17] }]))).toThrow(/item "Lost" has category 9, not in mainDropdown/);
    expect(() => parse(calculator(BASE, [...DROP.slice(0, 2), { id: 3, name: 'INM Only', preview_only: 2 }]))).toThrow(/category "INM Only" has preview_only 2/);
  });
  it('BUNDLES (a default of quantity other than 1) are left out; an unlisted one and a listed one the file lacks both throw', () => {
    expect(BUNDLES).toHaveLength(10);
    expect(items.some((i) => /bucket|big-box|combo|meal/.test(i.key))).toBe(false);
    expect(() => parse(calculator([...BASE, { id: 501, name: '8 Piece Bucket', cat: 1, defaults: defs(def(14, 344, 1, 2)) }]))).toThrow(/"8 Piece Bucket" has a default of quantity other than 1 and is not in BUNDLES/);
    expect(() => parse(calculator(without('Wings & Tenders Big Box')))).toThrow(/BUNDLES entry "Wings & Tenders Big Box" is not in the calculator/);
  });
  it('SOURCE_ERRORS builds are left out before their parts are read (no orphan component); a per-100 g row not in PER_100G throws, and so do missing entries', () => {
    expect(SOURCE_ERRORS).toEqual(['kfc-sweet-kernel-corn-family']);
    expect(by.has('kfc-sweet-kernel-corn-family')).toBe(false);
    expect(components.map((c) => c.key).sort()).toEqual(['kfc-bun', 'kfc-original-recipe-tender-each', 'kfc-pepsi-20-fl-oz', 'kfc-vanilla-creme']);
    expect(() => parse(calculator(without('Sweet Kernel Corn (Family)')))).toThrow(/SOURCE_ERRORS entry kfc-sweet-kernel-corn-family is not a build in the calculator/);
    expect(() => parse(calculator(BASE.map((i) => (i.id === 303 ? { ...i, pick: [17] } : i))))).toThrow(/PER_100G entry "Spicy Zinger Mayo" is not in the calculator/);
    const ing = { ...ING, 18: ingredient('Hot Ranch', 100, 'Grams', 100, panel(447.67, 1, 4, 47)) };
    expect(() => parse(calculator(BASE.map((i) => (i.id === 303 ? { ...i, pick: [17, 15, 18] } : i)), DROP, ing))).toThrow(/"Hot Ranch" is served per 100 g and is not in PER_100G/);
  });
  it('the page must load the calculator file (the link proof) and print "Last Updated"; the calculator source carries no date', () => {
    expect(() => parse(calculator(), PAGE.replace('6826-0-1796049662', '6826-0-1800000000'))).toThrow(/the calculator page does not load calculator\/6826-0-1796049662\.json\.gz/);
    expect(kfc.sourceDate?.('page', PAGE)).toBe('2026-11-30');
    expect(kfc.sourceDate?.('calculator', calculator())).toBeNull();
    expect(() => kfc.sourceDate?.('page', PAGE.replace('Last Updated:', 'Updated:'))).toThrow(/prints no "Last Updated: MM\/DD\/YYYY"/);
  });
  it('throws on a body that is not the calculator JSON, an entity it cannot decode, two rows with one key and a field that is not a number', () => {
    expect(() => parse('<html>')).toThrow(/calculator body is not JSON/);
    expect(() => parse(JSON.stringify({ calculator: {} }))).toThrow(/no calculator items, ingredients or mainDropdown/);
    expect(() => cleanName('Cr&ecirc;me')).toThrow(/"Cr&ecirc;me" holds an entity lib\/text.ts does not decode/);
    expect(() => parse(calculator([...BASE, { id: 502, name: 'More Sauce', cat: 1, pick: [17] }]))).toThrow(/item kfc-ketchup appears twice/);
    expect(() => parse(calculator(BASE, DROP, { ...ING, 17: { ...ING[17], sodium: null } }))).toThrow(/ingredient Ketchup sodium is not a number/);
    expect(nameAndVariant('Sweet Tea (64 fl oz)')).toEqual({ name: 'Sweet Tea', variant: 'size=64oz' });
    expect(CALC_FIELDS.map((f) => f[2])).toEqual(['kcal', 'fatG', 'satFatG', 'transFatG', 'cholesterolMg', 'sodiumMg', 'carbsG', 'fiberG', 'sugarG', 'proteinG']);
  });
  it('two Nutritionix sources; six full-label spot checks against the 2025 INM file, a SECOND, older source', () => {
    expect(kfc.sources.map((s) => [s.id, s.kind, s.file])).toEqual([['calculator', 'nutritionix', 'kfc-calculator.json'], ['page', 'nutritionix', 'kfc-nutrition-calculator.html']]);
    expect(kfc.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect([kfc.chain, kfc.chainName, kfc.route]).toEqual(['kfc-us', 'KFC', 'nutritionix']);
    expect(kfc.spotChecks).toHaveLength(6);
    for (const sc of kfc.spotChecks) expect([sc.removeComponentKeys, sc.addParts, /a SECOND, older source/.test(sc.where)]).toEqual([[], [], true]);
  });
  it('K10: a build of ONE ingredient at quantity 1 that the file names as one piece takes the singular name; the key stays the printed one', () => {
    const one = parse(calculator([...BASE, { id: 307, name: 'Original Recipe&reg; Tenders', cat: 1, defaults: defs(def(11, 51)) }])).items;
    expect(one.find((i) => i.key === 'kfc-original-recipe-tenders')).toMatchObject({ name: 'Original Recipe Tender', variant: null, panel: { kcal: 170 } });
    expect(by.get('kfc-kfc-snacker')?.name).toBe('KFC Snacker');
    expect([ONE_PIECE.test('Kentucky Fried Nuggets (1)'), ONE_PIECE.test('Original Recipe Tender (each)'), ONE_PIECE.test('Sweet Kernel Corn (Family)')]).toEqual([true, true, false]);
    expect([singularName('Kentucky Fried Nuggets'), singularName('Biscuit'), singularName('Colonel Buttery Spread Glass')]).toEqual(['Kentucky Fried Nugget', 'Biscuit', 'Colonel Buttery Spread Glass']);
  });
  it('the committed menu: 219 items, 57 components, 83 parts, page date 2026-11-30, every gate green and every spot check rebuilt to its observed kcal', () => {
    const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../chains/menus/kfc-us.json'), 'utf8')) as ChainSnapshot;
    expect([snap.items.length, snap.components.length, snap.items.reduce((n, i) => n + i.parts.length, 0)]).toEqual([219, 57, 83]);
    expect(snap.sources.map((s) => [s.id, s.sourceDate])).toEqual([['calculator', null], ['page', '2026-11-30']]);
    expect(reportPasses(checkSnapshot(snap, 'kfc-us', newestFetchedAt(snap)))).toBe(true);
    const out = new Set([...SOURCE_ERRORS, ...[...BUNDLES, ...PER_100G].map((n) => `kfc-${slugify(n)}`)]);
    expect(snap.items.filter((i) => out.has(i.key))).toEqual([]);
    expect(snap.items.find((i) => i.key === 'kfc-original-recipe-chicken-breast')?.panel.kcal).toBe(390);
    expect(['kfc-kentucky-fried-nuggets', 'kfc-original-recipe-tenders'].map((k) => snap.items.find((i) => i.key === k)?.name)).toEqual(['Kentucky Fried Nugget', 'Original Recipe Tender']);
    for (const sc of snap.spotChecks) expect([sc.id, spotCheckKcal(snap, sc)]).toEqual([sc.id, sc.observed.kcal]);
  });
});
