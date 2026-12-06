import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import chipotle, { ADDONS, COPIED, DROPS, GRAMS_PER_OZ, HEADER, TORTILLAS, ZERO_DECLARED, readCalculator } from '../adapters/chipotle-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';

// A small synthetic table in the shape of the Chipotle calculator TSV (never a copy of the real one). The ids of the rows that
// ADDONS, TORTILLAS and DROPS name are real; their numbers are not. Cells after the portion: kcal, kcal from fat, fat,
// sat fat, trans fat, chol (always empty), sodium, carbs, fiber, sugar, protein, then the four % Daily Values and the tags.
const row = (id: string, name: string, filling: string, type: string, portion: string, cells: string): string => {
  const n = cells.split(' ');
  return [id, name, filling, type, portion, n[0], n[1], n[2], n[3], n[4], '', ...n.slice(5), '0', '0', '0', '0', 'vege'].join('\t');
};
const BASE_LINES = [
  HEADER,
  row('T-1', 'Hen Burrito', 'Hen', 'Burrito', '4 oz', '180 60 7 3 0 310 0 0 0 32'),
  row('T-2', 'Hen Bowl', 'Hen', 'Bowl', '4 oz', '180 60 7 3 0 310 0 0 0 32'),
  row('T-3', 'Hen Tacos (3)', 'Hen', 'Tacos', '5 oz', '180 60 7 3 0 310 0 0 0 32'),
  row('T-4', 'Hen Taco', 'Hen', 'Tacos', '1.3 oz', '60 20 2.3 1 0 103.3 0 0 0 10.7'),
  row('T-5', 'Veggie Bowl', 'Veggie', 'Bowl', '2.5 oz', '0 0 0 0 0 0 0 0 0 0'),
  row('T-6', 'Extra Hen', '', 'ExtraProtein', '8 oz', '360 0 0 0 0 0 0 0 0 0'),
  row('T-7', 'Extra Hen', '', 'ExtraPortion', '4 oz', '200 0 10 2 0 680 5 1 3 23'),
  row('T-8', 'Half Hen', '', 'HalfPortion', '0 oz', '90 0 0 0 0 0 0 0 0 0'),
  row('T-9', 'Side of Hen', '', 'SideChicken', '4 oz', '180 60 7 3 0 310 0 0 0 32'),
  row('T-10', 'Hen Kids Build Your Own', 'Hen', 'KidsBYO', '2 oz', '90 30 3 1.5 0 150 0 0 0 15'),
  row('T-11', 'Cheese Only Kids Quesadilla', 'Cheese Only', 'KidsQuesadilla', '1 oz', '110 70 8 5 0 190 1 0 0 6'),
  row('T-12', 'Family Meal - Hen', 'Hen', 'BYOProtein', '24 oz', '1080 0 0 0 0 0 0 0 0 0'),
  row('T-13', 'Side of Fish', '', 'SideChicken', '5 oz', '290 0 9 0 0 0 0 0 0 0'),
  row('T-14', 'Rice', '', 'Rice', '4 oz', '210 35 4 0.5 0 350 40 1 0 4'),
  row('T-15', 'Rice', '', 'Rice', '24 oz', '1260 0 0 0 0 0 0 0 0 0'),
  row('T-16', 'No Rice', '', 'Rice', '0 oz', '0 0 0 0 0 0 0 0 0 0'),
  row('T-17', 'Dip', '', 'Toppings', '2 oz', '120 80 9 6 0 250 4 0 1 5'),
  row('CMG-1034', 'Dip', '', 'Addon', '2 oz', '120 80 9 6 0 250 4 0 1 5'),
  row('T-18', 'Large Side of Dip', '', 'Queso', '8 oz', '480 330 37 23 1.5 980 14 0 5 20'),
  row('T-19', 'Large Dip', '', 'Premium', '8 oz', '480 0 0 0 0 0 0 0 0 0'),
  row('T-20', 'Cheese', '', 'Toppings', '3 oz', '330 210 24 15 0 570 3 0 0 18'),
  row('CMG-4025', 'Tortilla', '', 'Tortilla', '4 oz', '320 80 9 0.5 0 600 50 3 0 8'),
  row('CMG-5401', 'Soft Flour Tortilla', '', 'Tortillas', '1 oz', '80 25 2.5 0 0 160 13 0.5 0 2'),
  row('CMG-5380', 'Large Crisps', '', 'Included', '6 oz', '810 350 38 5 0 590 110 11 2 11'),
  row('T-21', 'Crisps', '', 'Chips', '4 oz', '540 230 25 3.5 0 390 73 7 1 7'),
  row('T-22', 'Crisps & Fizz', '', 'ChipsSalsa', '0 oz', '600 0 0 0 0 0 0 0 0 0'),
  row('T-23', "Kid's Crisps", '', 'Side', '1 oz', '140 60 6 1 0 95 18 2 0 2'),
  row('T-24', 'Fizz', '', 'Jarritos', '370 ml', '140 0 0 0 0 10 35 0 35 0'),
  row('T-25', 'Fizz', '', 'Jarritos', '355 ml', '140 0 0 0 0 10 35 0 35 0'),
  row('T-26', 'Fizz', '', 'Beverage', '8 oz', '110 0 0 0 0 10 27 0 27 0'),
  row('T-27', 'Fizz Water ', '', 'BottledWater', '16.9 fl oz', '0 0 0 0 0 0 0 0 0 0'),
  row('T-28', 'Unknown Can', '', 'Lipton', '0 oz', '0 0 0 0 0 0 0 0 0 0'),
  row('T-29', 'Sparkle', '', 'Spindrift', '355 mL', '15 0 0 2 0 0 4 0 3 0'),
];
const tsv = (lines: string[] = BASE_LINES): string => `${lines.join('\n')}\n`;
const parse = (lines?: string[]) => chipotle.parse({ calculator: tsv(lines) });
const swap = (from: string, to: string): string[] => BASE_LINES.map((l) => (l === from ? to : l));
const at = (id: string): string => BASE_LINES.find((l) => l.startsWith(`${id}\t`)) ?? '';

describe('chipotle-us parse', () => {
  // Parsed inside each test, never at describe time, so a change that breaks the parse reds the tests by name.
  const items = () => parse().items;
  const components = () => parse().components;
  const comp = () => new Map(components().map((c) => [c.key, c]));
  const portion = (key: string, label: string) => comp().get(key)?.portions.find((p) => p.label === label);
  const byKey = () => new Map(items().map((i) => [i.key, i]));

  it('reads each number column into its panel field; cholesterol and added sugar are null; a weight in oz is grams to one decimal', () => {
    expect(portion('chipotle-rice', 'regular')).toEqual({
      label: 'regular', grams: 113.4, sourceId: 'calculator',
      panel: { kcal: 210, fatG: 4, satFatG: 0.5, transFatG: 0, cholesterolMg: null, sodiumMg: 350, carbsG: 40, fiberG: 1, sugarG: 0, proteinG: 4, addedSugarG: null },
    });
    expect(GRAMS_PER_OZ).toBe(28.349523125);
    expect(portion('chipotle-cheese', '3 oz')?.grams).toBe(85);
  });
  it('a row whose cells fail their own Atwater test publishes kcal alone: every other field is null, never 0 (R3)', () => {
    expect(portion('chipotle-hen', 'extra')?.panel).toEqual({
      kcal: 360, proteinG: null, carbsG: null, fatG: null, satFatG: null, transFatG: null, cholesterolMg: null, sodiumMg: null, fiberG: null, sugarG: null, addedSugarG: null,
    });
    expect(portion('chipotle-fish', 'side')?.panel).toMatchObject({ kcal: 290, fatG: null, proteinG: null, sodiumMg: null });
    expect(portion('chipotle-hen', 'family')?.panel).toMatchObject({ kcal: 1080, proteinG: null });
    expect(byKey().get('chipotle-crisps-and-fizz')?.panel).toMatchObject({ kcal: 600, carbsG: null });
  });
  it('a sat fat above the total fat is null (R4)', () => {
    expect(byKey().get('chipotle-sparkle')?.panel).toMatchObject({ kcal: 15, fatG: 0, satFatG: null, carbsG: 4, sugarG: 3 });
  });
  it('drops an all-zero row unless its type declares zero; a bottled water keeps its 0 (R5)', () => {
    expect(ZERO_DECLARED.has('BottledWater')).toBe(true);
    expect(comp().has('chipotle-veggie')).toBe(false);
    expect(comp().get('chipotle-rice')?.portions.map((p) => p.label)).toEqual(['regular', 'family']);
    expect(byKey().has('chipotle-unknown-can')).toBe(false);
    expect(byKey().get('chipotle-fizz-water')).toMatchObject({ name: 'Fizz Water', servingG: null, panel: { kcal: 0, sodiumMg: 0, proteinG: 0 } });
  });
  it('labels each portion by its slot; the five entree rows are the filling\'s regular, a single taco its taco; "Cheese Only" is Cheese (R6)', () => {
    expect(comp().get('chipotle-hen')?.portions.map((p) => [p.label, p.panel.kcal])).toEqual([
      ['regular', 180], ['taco', 60], ['extra', 360], ['half', 90], ['side', 180], ['kids', 90], ['family', 1080],
    ]);
    expect(portion('chipotle-hen', 'taco')).toMatchObject({ grams: null, panel: { fatG: 2.3, sodiumMg: 103.3, proteinG: 10.7 } });
    expect(comp().get('chipotle-dip')?.portions.map((p) => p.label)).toEqual(['regular', 'large']);
    expect(comp().get('chipotle-flour-tortilla')?.portions.map((p) => [p.label, p.panel.kcal])).toEqual([['burrito', 320], ['taco', 80]]);
    expect(comp().get('chipotle-hen')?.removalKeys).toEqual(['hen']);
    expect(Object.keys(ADDONS).sort()).toEqual(['CMG-1034', 'CMG-1207', 'CMG-4134', 'CMG-5414']);
    expect(Object.keys(TORTILLAS)).toHaveLength(8);
  });
  it('labels cheese by the weight its row prints, never "regular"; the family meal\'s stays family; a cheese row with no weight throws (R6)', () => {
    const family = row('T-34', 'Cheese', '', 'Included', '8 oz', '880 0 0 0 0 0 0 0 0 0');
    const cheese = parse([...BASE_LINES, family]).components.find((c) => c.key === 'chipotle-cheese');
    expect(cheese?.portions.map((p) => [p.label, p.grams, p.panel.kcal])).toEqual([['1 oz', 28.3, 110], ['3 oz', 85, 330], ['family', 226.8, 880]]);
    expect(() => parse(swap(at('T-20'), at('T-20').replace('\t3 oz\t', '\t0 oz\t')))).toThrow(/cheese row T-20 prints no weight in oz \("0 oz"\)/);
  });
  it('a row that copies another filling keeps its calories only; once it is no longer a copy the build throws (R12)', () => {
    const from = row('CMG-1134', 'Extra Duck', '', 'ExtraProtein', '4 oz', '380 0 19 3.5 0 1290 10 2 5 43');
    const copy = row('CMG-1140', 'Extra Goose', '', 'ExtraProtein', '8 oz', '350 0 19 3.5 0 1290 10 2 5 43');
    const by = new Map(readCalculator(tsv([...BASE_LINES, copy, from])).map((q) => [q.id, q]));
    expect(COPIED).toEqual({ 'CMG-1140': 'CMG-1134' });
    expect(by.get('CMG-1140')).toMatchObject({ kcalOnly: true, panel: { kcal: 350, proteinG: null, carbsG: null, fatG: null, satFatG: null, transFatG: null, sodiumMg: null, fiberG: null, sugarG: null } });
    expect(by.get('CMG-1134')).toMatchObject({ kcalOnly: false, panel: { kcal: 380, proteinG: 43, sodiumMg: 1290 } });
    const fixed = row('CMG-1140', 'Extra Goose', '', 'ExtraProtein', '8 oz', '350 0 14 6 0 700 6 0 2 58');
    for (const lines of [[fixed, from], [copy], [row('CMG-1140', 'Extra Goose', '', 'ExtraProtein', '8 oz', '350 0 0 0 0 0 0 0 0 0'), from]]) {
      expect(() => parse([...BASE_LINES, ...lines])).toThrow(/row CMG-1140 no longer copies row CMG-1134: take it out of COPIED/);
    }
  });
  it('drops the ExtraPortion table and the DROPS rows (R7)', () => {
    expect(portion('chipotle-hen', 'extra')?.panel.kcal).toBe(360);
    expect(components().flatMap((c) => c.portions).some((p) => p.panel.kcal === 200)).toBe(false);
    expect(Object.keys(DROPS).sort()).toEqual(['CMG-5380', 'CMG-5614', 'CMG-5615']);
    expect(comp().has('chipotle-crisps')).toBe(false);
    expect(items().filter((i) => i.panel.kcal === 810)).toEqual([]);
  });
  it('merges rows of one portion: equal panels are one, a kcal-only row beside a full one is the full one, and weights must agree (R8)', () => {
    expect(portion('chipotle-hen', 'regular')?.grams).toBeNull();
    expect(portion('chipotle-dip', 'regular')).toMatchObject({ grams: 56.7, panel: { kcal: 120, proteinG: 5 } });
    expect(portion('chipotle-dip', 'large')).toMatchObject({ grams: 226.8, panel: { kcal: 480, fatG: 37, proteinG: 20 } });
    expect(() => parse(swap(at('T-2'), row('T-2', 'Hen Bowl', 'Hen', 'Bowl', '4 oz', '190 60 7 3 0 310 0 0 0 32')))).toThrow(/component Hen portion "regular" \(rows T-1, T-2, T-3\) from rows that disagree/);
    expect(() => parse(swap(at('T-19'), row('T-19', 'Large Dip', '', 'Premium', '8 oz', '470 0 0 0 0 0 0 0 0 0')))).toThrow(/rows that disagree on kcal/);
  });
  it('throws when half, regular and extra are out of order (R9)', () => {
    expect(() => parse(swap(at('T-8'), row('T-8', 'Half Hen', '', 'HalfPortion', '0 oz', '180 0 0 0 0 0 0 0 0 0')))).toThrow(/chipotle-hen portions half 180 \/ regular 180 \/ extra 360 are out of order/);
  });
  it('items: the kids meal\'s sides and drinks are menu=kids without "Kid\'s "; drinks carry no grams; one name and panel is one item (R10)', () => {
    expect(byKey().get('chipotle-crisps')).toMatchObject({ name: 'Crisps', variant: null, servingG: 113.4, aliases: [], parts: [], sourceId: 'calculator' });
    expect(byKey().get('chipotle-crisps-kids')).toMatchObject({ name: 'Crisps', variant: 'menu=kids', servingG: 28.3 });
    expect(byKey().get('chipotle-fizz')).toMatchObject({ servingG: null, panel: { kcal: 140, sugarG: 35 } });
    expect(byKey().get('chipotle-fizz-kids')).toMatchObject({ variant: 'menu=kids', servingG: null, panel: { kcal: 110 } });
    expect(items().filter((i) => i.name === 'Fizz')).toHaveLength(2);
    expect(items()).toHaveLength(7);
    expect(items().some((i) => 'availability' in i)).toBe(false);
    expect(() => parse([...BASE_LINES, row('T-30', 'Fizz', '', 'Jarritos', '370 ml', '150 0 0 0 0 10 35 0 35 0')])).toThrow(/item chipotle-fizz comes from two different rows \(T-24, T-30\)/);
  });
  it('throws on a bad header, a short line, a repeated id, a "< 1" cell, a cholesterol figure, an unknown type, and an Addon or tortilla row it has no id for', () => {
    expect(() => parse(BASE_LINES.slice(1))).toThrow(/header/);
    expect(() => parse([...BASE_LINES, 'A\tB'])).toThrow(/2 fields/);
    expect(() => parse([...BASE_LINES, at('T-21')])).toThrow(/itemId T-21 twice/);
    expect(() => parse(swap(at('T-21'), row('T-21', 'Crisps', '', 'Chips', '4 oz', '540 230 25 3.5 0 390 73 <1 1 7')))).toThrow(/row T-21 fibe "<1" is not a plain number/);
    expect(() => parse(swap(at('T-21'), at('T-21').replace('\t0\t\t390\t', '\t0\t5\t390\t')))).toThrow(/chol "5"/);
    expect(() => parse([...BASE_LINES, row('T-31', 'Bun', '', 'Bread', '2 oz', '200 20 2 0 0 300 40 1 2 6')])).toThrow(/unknown itemType "Bread"/);
    expect(() => parse([...BASE_LINES, row('T-32', 'Dip', '', 'Addon', '4 oz', '240 160 18 12 0 500 8 0 2 10')])).toThrow(/Addon row T-32 is not in ADDONS/);
    expect(() => parse([...BASE_LINES, row('T-33', 'Wrap', '', 'Tortillas', '2 oz', '170 45 5 0 0 320 27 1 0 5')])).toThrow(/tortilla row T-33 is not in TORTILLAS/);
    expect(readCalculator(tsv()).filter((r) => r.kcalOnly).map((r) => r.id)).toEqual(['T-6', 'T-8', 'T-12', 'T-13', 'T-15', 'T-19', 'T-22']);
  });
  it('one Chrome-read source, never fetched; no date; seven full-label spot checks, six against the October 2024 PDF', () => {
    expect(chipotle.sources).toEqual([expect.objectContaining({ id: 'calculator', kind: 'chrome', url: 'https://www.chipotle.com/nutrition-calculator', file: 'chipotle-us.tsv' })]);
    expect(chipotle.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(chipotle.route).toBe('chrome');
    expect(chipotle.sourceDate).toBeUndefined();
    expect(chipotle.spotChecks.map((sc) => sc.id)).toEqual(['chicken-burrito-build', 'chips-and-guacamole', 'barbacoa-regular', 'queso-blanco-large', 'flour-tortilla-taco', 'cheese-1-oz', 'extra-chicken']);
    expect(chipotle.spotChecks.filter((sc) => sc.where.endsWith(': a SECOND, older source'))).toHaveLength(6);
    for (const sc of chipotle.spotChecks) expect(sc.observed.cholesterolMg).toBeNull();
  });
});

describe('chipotle-us committed menu (chains/menus/chipotle-us.json)', () => {
  const snap = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'chains', 'menus', 'chipotle-us.json'), 'utf8')) as ChainSnapshot;
  const portions = snap.components.flatMap((c) => c.portions.map((p) => ({ key: c.key, ...p })));
  it('holds 66 items, 30 components with 135 portions and 7 spot checks, read on 2026-12-02 UTC with no printed date', () => {
    expect([snap.items.length, snap.components.length, portions.length, snap.spotChecks.length]).toEqual([66, 30, 135, 7]);
    expect(snap.sources).toEqual([expect.objectContaining({ kind: 'chrome', sourceDate: null, generatedAt: null, fetchedAt: '2026-12-02' })]);
  });
  it('the absent cells are null, never 0: Extra Chicken publishes 360 kcal and nothing else', () => {
    expect(portions.find((p) => p.key === 'chipotle-chicken' && p.label === 'extra')?.panel).toMatchObject({ kcal: 360, proteinG: null, fatG: null, carbsG: null });
    const kcalOnly = [...portions.map((p) => p.panel), ...snap.items.map((i) => i.panel)].filter((p) => p.kcal !== null && p.proteinG === null);
    expect(kcalOnly).toHaveLength(54);
    for (const p of [...portions.map((q) => q.panel), ...snap.items.map((i) => i.panel)]) expect([p.cholesterolMg, p.addedSugarG]).toEqual([null, null]);
  });
  it('stores cheese by weight, not as regular, and Extra Pollo Asado as 350 kcal with every other field null', () => {
    expect(portions.filter((p) => p.key === 'chipotle-cheese').map((p) => [p.label, p.grams, p.panel.kcal])).toEqual([['1 oz', 28.3, 110], ['3 oz', 85, 330], ['family', 226.8, 880]]);
    const panel = portions.find((p) => p.key === 'chipotle-pollo-asado' && p.label === 'extra')?.panel;
    expect(Object.entries(panel ?? {}).filter(([, v]) => v !== null)).toEqual([['kcal', 350]]);
  });
  it('carries no availability mark and no field outside the schema (D3: chain rows show no source mark)', () => {
    expect(snap.items.some((i) => 'availability' in i)).toBe(false);
    for (const i of snap.items) expect(Object.keys(i).sort()).toEqual(['aliases', 'key', 'name', 'panel', 'parts', 'servingG', 'sourceId', 'variant']);
  });
});
