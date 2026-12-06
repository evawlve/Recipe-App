import * as fs from 'fs';
import * as path from 'path';
import pizzaHut, { CALC_FIELDS, PER_100G, PIECE_UNITS, PIZZA_CATEGORIES, PLACEHOLDER, SOURCE_ERRORS, WINGS, cleanName, limitedOf, nameAndVariant, pieceName, pizzaRow } from '../adapters/pizza-hut-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';
import { slugify } from '../lib/text';
import { checkSnapshot, newestFetchedAt, reportPasses, spotCheckKcal, type ChainSnapshot } from '../../../src/lib/chains/snapshot';

// A small synthetic file in the shape of the Nutritionix calculator file Pizza Hut's calculator page loads (never a copy of the real one).
type N = Record<string, unknown>;
const panel = (kcal: number, protein: number, carb: number, fat: number, o: N = {}): N => ({
  calories: kcal, protein, total_carb: carb, total_fat: fat, saturated_fat: 1.2, trans_fat: 0, cholesterol: 30, sodium: 400, fibers: 1.4, sugars: 0.6, ...o,
});
const ingredient = (name: string, unit: number, unitName: string, sw: number, p: N): N => ({ name, serving_unit_quantity: unit, serving_unit_name: unitName, serving_weight: sw, ...p });
const ING: Record<string, N> = {
  10: ingredient('Hand Tossed Crust (Medium)', 3.5274, 'oz', 100, panel(270, 9, 50, 3)),
  11: ingredient('Cheese', 3.5274, 'oz', 100, panel(254, 18, 3, 19)),
  12: ingredient('Pepperoni', 3.5274, 'oz', 100, panel(500, 20, 2, 46)),
  13: ingredient('Caulicrust', 3.5274, 'oz', 100, panel(200, 8, 22, 9)),
  14: ingredient('Boneless Wing', 3.5274, 'oz', 100, panel(319, 16, 20, 19)),
  15: ingredient('Pepsi&reg; (20 fl oz)', 1, 'Bottle', 566.99, panel(250, 0, 69, 0, { sodium: 55 })),
  16: ingredient('Ketchup Dip Cup', 3.5274, 'oz', 100, panel(118, 1, 27, 0)),
  17: ingredient('Ranch Dipping Sauce', 1.5, 'oz', 43, panel(211, 0, 2, 22)),
  18: ingredient('Cheese Dipping Sauce (3 oz) (Limited Time)', 3, 'oz', 0, panel(250, 6, 11, 20)),
  19: ingredient('Hoagie Bun', 100, 'Grams', 100, panel(270, 9, 50, 3)),
};
const def = (id: number, swg: number, ss = 1, quantity = 1) => ({ ingredient_id: id, quantity, serving_size: ss, serving_weight_grams: swg });
const defs = (...d: Array<ReturnType<typeof def>>) => Object.fromEntries(d.map((x) => [String(x.ingredient_id), x]));
const DROP = [
  { id: 1, name: 'Pizza - Medium Hand Tossed', preview_only: 0 }, { id: 2, name: 'Pizza - Caulicrust', preview_only: 0 },
  { id: 3, name: 'Pizza - Large Cheesy Bites Crust (Limited Time)', preview_only: 0 }, { id: 4, name: 'Pizza - Express Personal Pan Pizza&reg;', preview_only: 0 },
  { id: 5, name: 'WingStreet&reg; Wings', preview_only: 0 }, { id: 6, name: 'Drinks', preview_only: 0 }, { id: 7, name: 'Dipping Sauce', preview_only: 0 },
  { id: 8, name: 'Sandwiches', preview_only: 0 }, { id: 9, name: 'Buffet Slices', preview_only: 1 },
];
type Item = { id: number; name: string; cat: number; defaults?: N; pick?: number[] };
const BASE: Item[] = [
  { id: 300, name: 'Pepperoni - Medium Hand Tossed Slice', cat: 1, defaults: defs(def(12, 4), def(10, 48.5), def(11, 20.9, 1.000001)) },
  { id: 301, name: 'Backyard BBQ Chicken Pizza - Caulicrust Slice', cat: 2, defaults: defs(def(13, 50), def(11, 15)) },
  { id: 302, name: 'Cheese - Large Cheesy Bites Slice (Limited Time)', cat: 3, defaults: defs(def(10, 70), def(11, 30)) },
  { id: 303, name: 'Pepperoni - Express Personal Pan Pizza&reg;', cat: 4, defaults: defs(def(10, 37), def(12, 3)) },
  { id: 304, name: '*Create your own 1-2 Topping Medium Hand Tossed Slice', cat: 1, defaults: defs(def(10, 48.5), def(11, 20.9)) },
  ...WINGS.map((name, i) => ({ id: 400 + i, name, cat: 5, defaults: defs(def(14, 226, 1, 8)) })),
  { id: 305, name: 'Drinks', cat: 6, pick: [15] },
  { id: 306, name: 'Dipping Sauce', cat: 7, pick: [17, 16, 18] },
  { id: 307, name: 'Buffet Pepperoni Slice', cat: 9, defaults: defs(def(12, 4)) },
  { id: 308, name: 'Honey BBQ Chicken Sandwich', cat: 8, defaults: defs(def(19, 99)) },
  { id: 309, name: 'Cinnamon Sticks', cat: 7, pick: [] },
];
// PER_100G names that the synthetic file must also carry (each must be found once).
const PER100_ITEMS: Item[] = [{ id: 310, name: 'Desserts', cat: 7, pick: [20] }];
const ING2: Record<string, N> = { ...ING, 20: ingredient('Cinnamon Sticks White Icing Dip', 3.5274, 'oz', 100, panel(281, 1, 50, 9)) };
const calculator = (items: Item[] = [...BASE, ...PER100_ITEMS], mainDropdown: unknown[] = DROP, ingredients: Record<string, N> = ING2): string => JSON.stringify({
  calculator: {
    mainDropdown, ingredients,
    items: Object.fromEntries(items.map((i) => [String(i.id), { name: i.name, category_id: i.cat, calories: 0 }])),
    itemIngredients: Object.fromEntries(items.map((i) => [String(i.id), (i.pick ?? []).map((id) => ({ ingredient_id: id }))])),
    itemDefaultIngredients: Object.fromEntries(items.map((i) => [String(i.id), i.defaults ?? []])),
  },
});
const PAGE = '<p class="lastUpdated">\n\t\t<strong>Last Updated:</strong>\n\t\t11/30/2026\t</p><script>const calculatorInitUrl = "https://d2eawub7utcl6.cloudfront.net/calculator/7785-0-1796067313.json.gz";</script>';
const parse = (calc = calculator(), page = PAGE) => pizzaHut.parse({ calculator: calc, page });
const without = (name: string): Item[] => [...BASE, ...PER100_ITEMS].filter((i) => i.name !== name);

describe('pizza-hut-us parse', () => {
  const { items, components } = parse();
  const by = new Map(items.map((i) => [i.key, i]));

  it('a pizza row is ONE SLICE: name = specialty + " Slice", crust / size from the category, key from the printed name; the panel is the unrounded default sum', () => {
    const p = by.get('pizza-hut-pepperoni-medium-hand-tossed-slice')!;
    expect([p.name, p.variant, p.servingG, p.aliases, p.sourceId, p.availability]).toEqual(['Pepperoni Slice', 'crust=hand tossed;serving=1 slice;size=medium', null, [], 'calculator', undefined]);
    expect(p.parts.map((x) => [x.componentKey, x.grams])).toEqual([['pizza-hut-hand-tossed-crust-medium', 48.5], ['pizza-hut-cheese', 20.9], ['pizza-hut-pepperoni', 4]]);
    // 270 x .485 + 254 x .209 + 500 x .04 = 130.95 + 53.086 + 20 = 204.04 -> 200; fat 1.455 + 3.971 + 1.84 = 7.27 -> 7
    expect(p.panel).toMatchObject({ kcal: 200, fatG: 7, addedSugarG: null });
  });
  it('a trailing " Pizza" leaves the specialty; Caulicrust and the Big New Yorker carry no size; Express gets menu=express', () => {
    expect([by.get('pizza-hut-backyard-bbq-chicken-pizza-caulicrust-slice')?.name, by.get('pizza-hut-backyard-bbq-chicken-pizza-caulicrust-slice')?.variant])
      .toEqual(['Backyard BBQ Chicken Slice', 'crust=caulicrust;serving=1 slice']);
    expect(by.get('pizza-hut-pepperoni-express-personal-pan-pizza')?.variant).toBe('crust=pan;menu=express;serving=1 slice;size=personal');
    expect(pizzaRow('Cheese - Big New Yorker Slice', 'Pizza - Big New Yorker')).toEqual({ name: 'Cheese Slice', variant: 'crust=big new yorker;serving=1 slice' });
    expect(() => pizzaRow('Cheese - Detroit Slice', 'Pizza - Detroit')).toThrow(/pizza category "Pizza - Detroit" is not in PIZZA_CATEGORIES/);
    expect(() => pizzaRow('Cheese Slice', 'Pizza - Caulicrust')).toThrow(/has no " - " between the specialty and the crust/);
    expect(Object.keys(PIZZA_CATEGORIES)).toHaveLength(20);
  });
  it('"(Limited Time)" on a category or a picked ingredient marks the row limited and leaves the name', () => {
    expect(by.get('pizza-hut-cheese-large-cheesy-bites-slice-limited-time')).toMatchObject({ name: 'Cheese Slice', variant: 'crust=cheesy bites;serving=1 slice;size=large', availability: 'limited' });
    expect(by.get('pizza-hut-cheese-dipping-sauce-3-oz-limited-time')).toMatchObject({ name: 'Cheese Dipping Sauce (3 oz)', availability: 'limited', parts: [] });
    expect(limitedOf('Cheese Dipping Sauce (3 oz) (Limited Time)')).toEqual({ name: 'Cheese Dipping Sauce (3 oz)', limited: true });
    expect(items.filter((i) => i.availability).map((i) => i.key).sort()).toEqual(['pizza-hut-cheese-dipping-sauce-3-oz-limited-time', 'pizza-hut-cheese-large-cheesy-bites-slice-limited-time']);
  });
  it('"*Create your own" placeholders are left out (their toppings are the guest\'s pick); a file with none throws', () => {
    expect(PLACEHOLDER.test('*Create Your Own 3+ Topping Pizza Hut Melt')).toBe(true);
    expect(items.some((i) => /create-your-own/.test(i.key))).toBe(false);
    expect(() => parse(calculator(without('*Create your own 1-2 Topping Medium Hand Tossed Slice')))).toThrow(/no "\*Create your own" placeholder in the calculator/);
  });
  it('WINGS (a default of quantity other than 1) are left out; an unlisted one and a listed one the file lacks both throw', () => {
    expect(WINGS).toHaveLength(16);
    expect(items.some((i) => /wings/.test(i.key))).toBe(false);
    expect(() => parse(calculator([...BASE, ...PER100_ITEMS, { id: 501, name: 'Party Wings - 96 Count', cat: 5, defaults: defs(def(14, 2712, 1, 96)) }]))).toThrow(/"Party Wings - 96 Count" has a default of quantity other than 1 and is not in WINGS/);
    expect(() => parse(calculator(without('Boneless Wings - 48 Count')))).toThrow(/WINGS entry "Boneless Wings - 48 Count" is not in the calculator/);
  });
  it('a picker gives one item per ingredient; "(N fl oz)" goes to the variant; a 100 g (or 3.5274 oz) recipe row is left out, and unlisted or missing ones throw', () => {
    expect(by.get('pizza-hut-pepsi-20-fl-oz')).toMatchObject({ name: 'Pepsi', variant: 'size=20oz', servingG: null, parts: [], panel: { kcal: 250, sodiumMg: 55 } });
    expect(by.get('pizza-hut-ranch-dipping-sauce')).toMatchObject({ servingG: null, panel: { kcal: 210, fatG: 22 } });
    expect(PER_100G).toEqual(['Ketchup Dip Cup', 'Cinnamon Sticks White Icing Dip']);
    expect(by.has('pizza-hut-ketchup-dip-cup') || by.has('pizza-hut-cinnamon-sticks-white-icing-dip')).toBe(false);
    expect(() => parse(calculator(without('Desserts')))).toThrow(/PER_100G entry "Cinnamon Sticks White Icing Dip" is not in the calculator/);
    const ing = { ...ING2, 21: ingredient('Garlic Dip', 3.5274, 'oz', 100, panel(400, 1, 10, 40)) };
    expect(() => parse(calculator([...BASE.map((i) => (i.id === 306 ? { ...i, pick: [17, 16, 18, 21] } : i)), ...PER100_ITEMS], DROP, ing))).toThrow(/"Garlic Dip" is served per 100 g and is not in PER_100G/);
    expect(nameAndVariant('Starry (20 fl oz)')).toEqual({ name: 'Starry', variant: 'size=20oz' });
  });
  it('preview-only categories are left out; a non-pizza build keeps its printed name; an item outside mainDropdown or a preview flag other than 0/1 throws', () => {
    expect([...by.keys()].sort()).toEqual([
      'pizza-hut-backyard-bbq-chicken-pizza-caulicrust-slice', 'pizza-hut-cheese-dipping-sauce-3-oz-limited-time', 'pizza-hut-cheese-large-cheesy-bites-slice-limited-time',
      'pizza-hut-honey-bbq-chicken-sandwich', 'pizza-hut-pepperoni-express-personal-pan-pizza', 'pizza-hut-pepperoni-medium-hand-tossed-slice', 'pizza-hut-pepsi-20-fl-oz',
      'pizza-hut-ranch-dipping-sauce']);
    expect(by.get('pizza-hut-honey-bbq-chicken-sandwich')).toMatchObject({ name: 'Honey BBQ Chicken Sandwich', variant: null });
    expect(() => parse(calculator([...BASE, ...PER100_ITEMS, { id: 500, name: 'Lost', cat: 99, pick: [17] }]))).toThrow(/item "Lost" has category 99, not in mainDropdown/);
    expect(() => parse(calculator(undefined, [...DROP.slice(0, 8), { id: 9, name: 'Buffet Slices', preview_only: 2 }]))).toThrow(/category "Buffet Slices" has preview_only 2/);
    expect(components.map((c) => c.key).sort()).toEqual(['pizza-hut-caulicrust', 'pizza-hut-cheese', 'pizza-hut-hand-tossed-crust-medium', 'pizza-hut-hoagie-bun', 'pizza-hut-pepperoni']);
  });
  it('the page must load the calculator file and print "Last Updated"; bad bodies, entities and duplicate keys throw', () => {
    expect(() => parse(calculator(), PAGE.replace('7785-0-1796067313', '7785-0-1800000000'))).toThrow(/the calculator page does not load calculator\/7785-0-1796067313\.json\.gz/);
    expect(pizzaHut.sourceDate?.('page', PAGE)).toBe('2026-11-30');
    expect(pizzaHut.sourceDate?.('calculator', calculator())).toBeNull();
    expect(() => pizzaHut.sourceDate?.('page', PAGE.replace('Last Updated:', 'Updated:'))).toThrow(/prints no "Last Updated: MM\/DD\/YYYY"/);
    expect(() => parse('<html>')).toThrow(/calculator body is not JSON/);
    expect(() => cleanName('Jalape&ntild;o')).toThrow(/holds an entity lib\/text.ts does not decode/);
    expect(() => parse(calculator([...BASE, ...PER100_ITEMS, { id: 502, name: 'More Sauce', cat: 7, pick: [17] }]))).toThrow(/item pizza-hut-ranch-dipping-sauce appears twice/);
    expect(CALC_FIELDS.map((f) => f[2])).toEqual(['kcal', 'fatG', 'satFatG', 'transFatG', 'cholesterolMg', 'sodiumMg', 'carbsG', 'fiberG', 'sugarG', 'proteinG']);
    expect(SOURCE_ERRORS).toEqual([]);
  });
  it('two Nutritionix sources; eight full-label spot checks against the 2025 INM file, a SECOND, older source', () => {
    expect(pizzaHut.sources.map((s) => [s.id, s.kind, s.file])).toEqual([['calculator', 'nutritionix', 'calculator.json'], ['page', 'nutritionix', 'page.html']]);
    expect(pizzaHut.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect([pizzaHut.chain, pizzaHut.chainName, pizzaHut.route]).toEqual(['pizza-hut-us', 'Pizza Hut', 'nutritionix']);
    expect(pizzaHut.spotChecks).toHaveLength(8);
    for (const sc of pizzaHut.spotChecks) expect([sc.removeComponentKeys, sc.addParts, /a SECOND, older source/.test(sc.where)]).toEqual([[], [], true]);
  });
  it('PH12: a row served as ONE piece is named for it (a plural of it made singular, else the piece added); a name that names it, prints "(1)" or is no piece is kept', () => {
    expect(PIECE_UNITS).toEqual(['slice', 'square', 'roll', 'stick', 'pie', 'piece']);
    expect(pieceName('The Ultimate Chocolate Chip Cookie', 1, 'Slice')).toBe('The Ultimate Chocolate Chip Cookie Slice');
    expect(pieceName('Triple Chocolate Brownie', 1, 'Square')).toBe('Triple Chocolate Brownie Square');
    expect(pieceName('Cinnabon Mini Rolls', 1, 'Roll')).toBe('Cinnabon Mini Roll');
    expect(pieceName('Garlic Bread with Cheese', 1, 'Slice')).toBe('Garlic Bread with Cheese Slice');
    for (const [n, q, u] of [['Breadstick - Cheese', 1, 'Stick'], ['Cinnamon Stick', 1, 'Stick'], ['Fried Apple Pie', 1, 'Pie'],
      ['Mozzarella Cheese Stick - Baked (1)', 1, 'Piece'], ['Express Bread Bites (8 Pieces)', 8, 'Bites'], ['Pepsi (20 fl oz)', 1, 'Bottle'], ['BLT Salad', 1, 'Salad']] as const) {
      expect(pieceName(n, q, u)).toBe(n);
    }
  });
  it('the committed menu: 292 items (233 slices, 17 limited), 95 components, 1,720 parts, page date 2026-11-30, every gate green, every spot check rebuilt', () => {
    const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../chains/menus/pizza-hut-us.json'), 'utf8')) as ChainSnapshot;
    expect([snap.items.length, snap.components.length, snap.items.reduce((n, i) => n + i.parts.length, 0)]).toEqual([292, 95, 1720]);
    expect([snap.items.filter((i) => /serving=1 slice/.test(i.variant ?? '')).length, snap.items.filter((i) => i.availability === 'limited').length]).toEqual([233, 17]);
    expect(snap.sources.map((s) => [s.id, s.sourceDate])).toEqual([['calculator', null], ['page', '2026-11-30']]);
    expect(reportPasses(checkSnapshot(snap, 'pizza-hut-us', newestFetchedAt(snap)))).toBe(true);
    const out = new Set([...WINGS, ...PER_100G].map((n) => `pizza-hut-${slugify(n)}`));
    expect(snap.items.filter((i) => out.has(i.key) || /create-your-own/.test(i.key))).toEqual([]);
    expect(snap.items.filter((i) => /serving=1 slice/.test(i.variant ?? '') && !/ Slice$/.test(i.name))).toEqual([]);
    expect(snap.items.find((i) => i.key === 'pizza-hut-pepperoni-medium-thin-n-crispy-slice')?.panel.kcal).toBe(190);
    // PH12: the five rows the file serves as one piece of a whole, named for the piece; keys stay the printed names'
    expect(['the-ultimate-chocolate-chip-cookie', 'triple-chocolate-brownie', 'cinnabon-mini-rolls', 'garlic-bread', 'garlic-bread-with-cheese']
      .map((k) => snap.items.find((i) => i.key === `pizza-hut-${k}`)?.name)).toEqual(['The Ultimate Chocolate Chip Cookie Slice',
      'Triple Chocolate Brownie Square', 'Cinnabon Mini Roll', 'Garlic Bread Slice', 'Garlic Bread with Cheese Slice']);
    // the calculator (2026-11-30) against the 2025 INM label: within the gate's 10 kcal, not equal (one slice reads 190 vs 200)
    for (const sc of snap.spotChecks) expect([sc.id, Math.abs((spotCheckKcal(snap, sc) ?? -1e9) - (sc.observed.kcal ?? 1e9)) <= 10]).toEqual([sc.id, true]);
  });
});
