import * as fs from 'fs';
import * as path from 'path';
import littleCaesars, { HEADER, MARK_AVAILABILITY, NO_NUMBERS, SOURCE_ERRORS, readGuide } from '../adapters/little-caesars-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';

// A small synthetic guide in the shape of pdf-text.ts's TSV of Little Caesars' nutrition guide (never a copy of the real one).
// Numbers: kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const LABEL_X = [232.8, 258.4, 284.0, 307.9, 330.4, 358.8, 385.8, 407.0, 431.0, 460.8, 487.9, 508.8, 527.4, 546.1, 565.2, 583.9];
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const labels = (page: number): string[] => HEADER.map((t, i) => run(page, i < 11 ? 639.0 : 607.3, LABEL_X[i], 20, 1, t));
// Each number is 8 wide and centred on its column label (plus `shift`); three allergen ticks follow.
const row = (page: number, y: number, name: string[], nums: string, shift = 0): string[] => [
  ...name.map((t, i) => run(page, y, 31 + 40 * i, 35, 0, t)),
  ...nums.split(' ').map((v, i) => run(page, y, LABEL_X[i] - 4 + shift, 8, 0, v)),
  run(page, y, 520.0, 4, 0, 'a'), run(page, y, 539.0, 4, 0, 'a'),
];
const heading = (page: number, y: number, text: string): string => run(page, y, 31.0, 120, 0, text);
const PAGE1 = [
  run(1, 760.0, 227.0, 150, 0, 'PRODUCT ALLERGEN INFORMATION'), run(1, 639.0, 31.0, 80, 0, 'MENU OPTIONS'), ...labels(1),
  heading(1, 547.8, 'LARGE SPECIALTY PIZZAS'),
  run(1, 532.7, 63.0, 4, 0, '®'),
  ...row(1, 530.3, ['Veggie'], '2240 740 84 38 2 155 5430 266 20 25 100'),
  ...row(1, 519.5, ['Slices-N-Stix', 'Bacon'], '2980 1020 115 48 3 235 5560 252 13 19 116'),
  ...row(1, 508.7, ['Pretzel Crust Pizza with Pizza Sauce'], '2080 750 85 34 2 170 10500 240 11 14 91'),
  heading(1, 411.5, 'Pretzel Crust Pizza with Pizza Sauce and Cheese'),
  heading(1, 400.7, 'Old World Fanceroni Pepperoni'),
  heading(1, 365.1, 'LARGE CLASSIC PIZZAS'),
  ...row(1, 347.6, ['Pepperoni'], '2300 860 97 42 3 230 5050 250 13 19 109'),
  ...row(1, 336.8, ['Cheese'], '1950 580 65 31 2 150 3740 248 12 17 95'),
];
const PAGE2 = [
  run(2, 760.0, 227.0, 150, 0, 'PRODUCT ALLERGEN INFORMATION'), run(2, 639.0, 33.0, 80, 0, 'MENU OPTIONS'), ...labels(2),
  heading(2, 615.5, 'SIDES'),
  ...row(2, 583.4, ['Crazy Bread', '(8 bread sticks)'], '800 190 22 4.5 0 5 1290 128 5 6 25'),
  ...row(2, 542.0, ['Zesty Cheese Bread (10 bread sticks) —', 'at participating locations'], '1490 630 71 24 1.5 90 2540 158 7 10 55'),
  heading(2, 497.0, 'Cookie Dough Brownie made with M&M’S'),
  ...row(2, 493.0, [], '840 390 44 22 0 40 300 96 4 68 12'),
  heading(2, 489.0, 'MINIS Chocolate Candies (full package)'),
  heading(2, 474.5, 'Cookie Dough Brownie made with TWIX'),
  ...row(2, 470.5, [], '800 390 44 16 0 40 600 120 4 80 8'),
  heading(2, 466.5, 'Cookie Bar Pieces (full package) Little Caesars Cookies (1 pack)'),
  heading(2, 439.8, 'CAESAR WINGS'),
  ...row(2, 422.3, ['Oven Roasted'], '510 310 35 9 0 285 1740 3 0 0 47'),
  run(2, 365.1, 33.0, 60, 0, 'CAESAR DIPS®'), run(2, 365.1, 76.0, 90, 0, '(serving size: 1 container)'),
  ...row(2, 336.8, ['Ranch'], '230 200 23 3.5 0 20 48 4 0 32 2'),
  ...row(2, 304.4, ['Cheddar Cheese Sauce', '—', 'at participating locations'], '110 70 8 2.5 0 10 770 7 0 2 4'),
  heading(2, 226.5, 'MAKE IT STUFFED CRUST'),
  ...row(2, 209.0, ['Add Stuffed Crust to any round pizza'], '560 410 46 23 1.5 130 1610 8 0 1 29'),
  heading(2, 171.0, 'EXTRAS'), heading(2, 153.5, 'Zap Pak!'), heading(2, 141.1, 'Parmesan Cheese Packet'),
];
const PAGE3 = [
  run(3, 639.0, 31.0, 60, 0, 'TOPPINGS'), ...labels(3),
  heading(3, 615.5, 'CUSTOM ROUND PIZZAS (1-2 TOPPINGS). ADD CALORIES TO BASE PIZZA'),
  ...row(3, 594.2, ['Base Pizza'], '1950 580 65 31 2 150 3740 248 12 17 95'),
];
const PROSE = [4, 5, 6, 7].map((p) => run(p, 754.6, 33.0, 80, 0, 'Ingredients'));
const ALL = [...PAGE1, ...PAGE2, ...PAGE3, ...PROSE];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=7 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = ALL): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => littleCaesars.parse({ nutrition: tsv(lines) });
const replaceLine = (from: string, to: string): string[] => ALL.map((l) => (l === from ? to : l));

describe('little-caesars-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number into its panel field by the column label over it; Calories From Fat is not stored; no grams and no printed date', () => {
    expect(byKey.get('little-caesars-classic-pepperoni-pizza')).toMatchObject({
      name: 'Classic Pepperoni Pizza', variant: null, servingG: null, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 2300, fatG: 97, satFatG: 42, transFatG: 3, cholesterolMg: 230, sodiumMg: 5050, carbsG: 250, fiberG: 13, sugarG: 19, proteinG: 109, addedSugarG: null },
    });
    expect(Object.values(byKey.get('little-caesars-classic-pepperoni-pizza')!.panel)).not.toContain(860);
    expect(components).toEqual([]);
    expect(littleCaesars.sourceDate?.('nutrition', tsv())).toBeNull();
  });
  it('names take their section\'s prefix and suffix, never a second "Pizza"; (R) and parentheses as printed', () => {
    expect(items.map((i) => i.name)).toEqual([
      'Veggie Pizza', 'Pretzel Crust Pizza with Pizza Sauce', 'Classic Pepperoni Pizza', 'Classic Cheese Pizza',
      'Crazy Bread (8 bread sticks)', 'Zesty Cheese Bread (10 bread sticks)', 'Oven Roasted Caesar Wings', 'Cheddar Cheese Sauce Caesar Dip',
    ]);
  });
  it('"— at participating locations" is availability regional and leaves the name; the other rows carry none', () => {
    expect(MARK_AVAILABILITY).toBe('regional');
    expect(items.filter((i) => 'availability' in i).map((i) => [i.key, i.availability])).toEqual([
      ['little-caesars-zesty-cheese-bread-10-bread-sticks', 'regional'], ['little-caesars-cheddar-cheese-sauce-caesar-dip', 'regional'],
    ]);
  });
  it('lines printed with no numbers, the two wrapped brownie rows and the stuffed-crust add-ons are left out and counted', () => {
    const g = readGuide(tsv());
    expect(g.noNumbers).toEqual(NO_NUMBERS);
    expect(g.wrapped).toBe(2);
    expect(g.addOns).toEqual(['Add Stuffed Crust to any round pizza']);
    expect(items.some((i) => /brownie|cookie|stuffed-crust|zap|parmesan-cheese-packet|base-pizza/.test(i.key))).toBe(false);
    expect(() => parse([...ALL, ...row(2, 120.0, [], '10 0 0 0 0 0 5 2 0 0 0')])).toThrow(/3 wrapped number rows, not 2/);
    expect(() => parse([...ALL, heading(2, 120.0, 'Crazy Combo')])).toThrow(/unknown row "Crazy Combo" on page 2/);
  });
  it('SOURCE_ERRORS rows are left out, never fixed; a SOURCE_ERRORS key the guide no longer prints throws', () => {
    expect(SOURCE_ERRORS).toEqual(['little-caesars-slices-n-stix-bacon-pizza', 'little-caesars-ranch-caesar-dip']);
    expect(readGuide(tsv()).rows.map((r) => r.name)).toEqual(expect.arrayContaining(['Slices-N-Stix Bacon', 'Ranch']));
    for (const k of SOURCE_ERRORS) expect(byKey.has(k)).toBe(false);
    expect(() => parse(ALL.filter((l) => !l.startsWith('2\t336.8')))).toThrow(/SOURCE_ERRORS key little-caesars-ranch-caesar-dip is not in the guide/);
  });
  it('page 3 (the toppings builder) and pages 4-7 are not read; page 3 must still be the toppings builder', () => {
    expect(byKey.has('little-caesars-base-pizza')).toBe(false);
    expect(() => parse(replaceLine(run(3, 639.0, 31.0, 60, 0, 'TOPPINGS'), run(3, 639.0, 31.0, 60, 0, 'MENU OPTIONS')))).toThrow(/page 3 is not the toppings builder/);
  });
  it('throws on a body that is not a pdf-text TSV, changed or extra labels, a short row, a non-number, two numbers in one column, fat calories above calories, a tick that is not "a", one key from two rows and a missing page', () => {
    expect(() => littleCaesars.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(ALL.map((l) => l.replace(/\tProtein \(g\)$/, '\tProteins (g)')))).toThrow(/page 1 column labels are not the guide's/);
    expect(() => parse([...ALL, run(5, 639.0, 487.9, 20, 1, 'Protein (g)')])).toThrow(/page 5 column labels/);
    expect(() => parse(ALL.filter((l) => l !== run(1, 347.6, LABEL_X[10] - 4, 8, 0, '109')))).toThrow(/"Pepperoni" \(LARGE CLASSIC PIZZAS, page 1\) has 10 numbers, not 11/);
    expect(() => parse(replaceLine(run(1, 347.6, LABEL_X[9] - 4, 8, 0, '19'), run(1, 347.6, LABEL_X[9] - 4, 8, 0, '<1')))).toThrow(/"<1" is not a plain number/);
    expect(() => parse(replaceLine(run(1, 347.6, LABEL_X[9] - 4, 8, 0, '19'), run(1, 347.6, LABEL_X[10] - 4, 8, 0, '19')))).toThrow(/has two numbers in column 10/);
    expect(() => parse(replaceLine(run(1, 347.6, LABEL_X[1] - 4, 8, 0, '860'), run(1, 347.6, LABEL_X[1] - 4, 8, 0, '2400')))).toThrow(/calories from fat above calories/);
    expect(() => parse(replaceLine(run(1, 347.6, 520.0, 4, 0, 'a'), run(1, 347.6, 520.0, 4, 0, 'x')))).toThrow(/tick column run that is not "a"/);
    expect(() => parse([...ALL, ...row(1, 300.0, ['Pepperoni'], '2300 860 97 42 3 230 5050 250 13 19 109')])).toThrow(/little-caesars-classic-pepperoni-pizza comes from two rows/);
    expect(() => parse(ALL.filter((l) => !l.startsWith('7\t')))).toThrow(/6 pages, not 7/);
  });
  it('one PDF source on the chain\'s own host, no landing page a script could see; six full-label spot checks', () => {
    expect(littleCaesars.sources).toEqual([{ id: 'nutrition', kind: 'pdf', url: 'https://littlecaesars.com/static/usnutritionguide.pdf', landingUrl: null, file: 'little-caesars-us.tsv' }]);
    expect(littleCaesars.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect([littleCaesars.route, littleCaesars.chainName]).toEqual(['pdf', 'Little Caesars']);
    expect(littleCaesars.spotChecks).toHaveLength(6);
    for (const sc of littleCaesars.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of littleCaesars.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
  it('the committed menu: 44 items, 2 regional, no weight on any row, no source date, the source errors absent', () => {
    const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../chains/menus/little-caesars-us.json'), 'utf8')) as ChainSnapshot;
    expect(snap.items).toHaveLength(44);
    expect(snap.items.filter((i) => i.availability === 'regional')).toHaveLength(2);
    expect(snap.items.filter((i) => i.servingG !== null)).toEqual([]);
    expect(snap.items.filter((i) => SOURCE_ERRORS.includes(i.key))).toEqual([]);
    expect(snap.sources.map((s) => [s.sourceDate, s.landingUrl])).toEqual([[null, null]]);
  });
});
