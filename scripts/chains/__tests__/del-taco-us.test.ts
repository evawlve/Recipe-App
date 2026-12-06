import * as fs from 'fs';
import * as path from 'path';
import delTaco, { HEADER_FLOZ, HEADER_GRAMS, SOURCE_ERRORS, readGuide } from '../adapters/del-taco-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';
import type { ChainSnapshot } from '../../../src/lib/chains/snapshot';

// A small synthetic guide in the shape of pdf-text.ts's TSV of Del Taco's nutritional list (never a copy of the real one).
// Cells: serving, kcal, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const LABEL_X = [357.4, 364.9, 375.8, 383.2, 401.2, 411.8, 419.2, 429.8, 437.3, 447.8, 455.3, 470.0, 477.5, 488.0, 495.5, 507.7, 515.1, 527.4, 534.8, 554.5];
const ANCHOR_X = [364.9, 383.2, 401.2, 419.2, 437.3, 455.3, 477.5, 495.5, 515.1, 534.8, 554.5];
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const labels = (page: number, header: string[]): string[] => header.map((t, i) => run(page, 693.9, LABEL_X[i], 20, 1, t));
// The name sits 0.4 pt above its cells; each cell is 8 wide and centred on its column's anchor (plus `shift`).
const row = (page: number, y: number, name: string[], cells: string, shift = 0): string[] => [
  ...name.map((t, i) => run(page, y, 141 + 30 * i, 25, 0, t)),
  ...cells.split(' ').map((v, i) => run(page, y - 0.4, ANCHOR_X[i] - 4 + shift, 8, 0, v)),
];
const title = (page: number, month = 'November 2026'): string => run(page, 757.7, 198.1, 212.6, 0, `DEL TACO MENU ITEMS - NUTRITIONAL LIST (${month})`);
const PAGE1 = [
  title(1), ...labels(1, HEADER_GRAMS), run(1, 709.3, 221.0, 40, 0, 'Menu Item Name'),
  run(1, 687.5, 80.0, 30, 0, 'TACOS'),
  ...row(1, 685.8, ['All-American Burgertaco'], '264g 690 49 18 2 125 970 32 2 4 31'),
  run(1, 604.9, 167.0, 4, 0, '®'),
  ...row(1, 602.0, ['Crunchtada', 'Tostada'], '181g 350 14 4.5 0 15 440 44 9 1 13'),
  run(1, 356.3, 68.0, 50, 0, 'EPIC BURRITOS'),
  ...row(1, 356.9, ['Epic Combo Beef & Bean Burrito'], '493g 880 41 20 0.5 120 2010 79 12 7 42'),
  run(1, 24.7, 292.0, 40, 0, 'Page 1 of 4'),
];
const PAGE2 = [
  title(2), run(2, 728.6, 66.0, 50, 0, 'BURGERS & FRIES'),
  run(2, 646.7, 166.0, 4, 0, '®'),
  ...row(2, 643.8, ['Double Del', 'Cheeseburger'], '266g 690 47 18 2 125 1230 35 1 7 30'),
  ...row(2, 686.4, ['Crinkle Cut Fries (Large)'], '218g 410 25 4 0 0 480 43 5 0 5'),
  run(2, 309.8, 79.0, 30, 0, 'MEALS'),
  run(2, 308.9, 352.0, 30, 0, 'Calorie Range'), run(2, 308.9, 406.0, 30, 0, 'Calorie Range'),
  run(2, 301.5, 221.0, 40, 0, 'Menu Item Name'), run(2, 301.5, 363.0, 20, 0, '(Regular)'), run(2, 301.5, 422.0, 20, 0, '(Large)'),
  run(2, 292.5, 358.0, 8, 0, 'Min'), run(2, 292.5, 375.0, 8, 0, 'Max'), run(2, 292.5, 412.0, 8, 0, 'Min'), run(2, 292.5, 429.0, 8, 0, 'Max'),
  run(2, 284.3, 141.0, 120, 0, '(#1) 2 The Del Tacos Meal'),
  run(2, 284.0, 358.0, 8, 0, '920'), run(2, 284.0, 373.0, 8, 0, '1230'), run(2, 284.0, 409.0, 8, 0, '1010'), run(2, 284.0, 427.0, 8, 0, '1400'),
];
const PAGE3 = [
  title(3),
  run(3, 694.2, 141.0, 120, 0, '(#15) Egg & Cheese Breakfast Burrito Meal'), run(3, 693.8, 358.0, 8, 0, '610'), run(3, 693.8, 376.0, 8, 0, '920'),
];
const PAGE4 = [
  title(4), ...labels(4, HEADER_FLOZ), run(4, 696.1, 141.0, 200, 0, '*Fountain Drinks and Iced Tea vary by location.'),
  run(4, 655.8, 155.0, 4, 0, '®'),
  ...row(4, 653.9, ['Coca-Cola', '(Regular)'], '24_fl_oz 290 0 0 0 0 80 80 0 80 0'),
  ...row(4, 440.8, ['Gold Peak', 'Real Brewed Tea - Sweet Tea (Large)'], '40_fl_oz 400 0 0 0 0 0 121 0 121 0'),
  ...row(4, 432.3, ['Gold Peak', 'Real Brewed Tea - Sweet Tea (Regular)'], '24_fl_oz 250 0 0 0 0 0 73 0 73 0'),
  run(4, 253.9, 141.0, 400, 0, 'We calculated our nutritional information using standard product formulations.'),
  run(4, 246.4, 141.0, 400, 0, 'Prices and participation may vary.'),
];
const ALL = [...PAGE1, ...PAGE2, ...PAGE3, ...PAGE4].map((l) => l.replace(/(\d)_fl_oz/, '$1 fl oz'));
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=4 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = ALL): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => delTaco.parse({ nutrition: tsv(lines) });
const swap = (from: string[], to: string[]): string[] => ALL.flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));

describe('del-taco-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each cell into its panel field by the column under it; the grams column is servingG; the title month is the source date', () => {
    expect(byKey.get('del-taco-all-american-burgertaco')).toMatchObject({
      name: 'All-American Burgertaco', variant: null, servingG: 264, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 690, fatG: 49, satFatG: 18, transFatG: 2, cholesterolMg: 125, sodiumMg: 970, carbsG: 32, fiberG: 2, sugarG: 4, proteinG: 31, addedSugarG: null },
    });
    expect(byKey.get('del-taco-epic-combo-beef-and-bean-burrito')).toMatchObject({ servingG: 493, panel: { transFatG: 0.5, fiberG: 12 } });
    expect(components).toEqual([]);
    expect(delTaco.sourceDate?.('nutrition', tsv())).toBe('2026-11-01');
  });
  it('a name split around a superscript mark joins with one space, the mark left out; a heading in the section column is not part of the name', () => {
    expect(byKey.get('del-taco-crunchtada-tostada')?.name).toBe('Crunchtada Tostada');
    expect(byKey.get('del-taco-double-del-cheeseburger')).toMatchObject({ name: 'Double Del Cheeseburger', servingG: 266, panel: { kcal: 690 } });
    expect(byKey.get('del-taco-epic-combo-beef-and-bean-burrito')?.name).toBe('Epic Combo Beef & Bean Burrito');
  });
  it('a fluid-ounce serving gives servingG null; a size printed in the name stays in the name with no variant', () => {
    expect(byKey.get('del-taco-coca-cola-regular')).toMatchObject({ name: 'Coca-Cola (Regular)', variant: null, servingG: null, panel: { kcal: 290, sodiumMg: 80, sugarG: 80 } });
    expect(byKey.get('del-taco-crinkle-cut-fries-large')).toMatchObject({ name: 'Crinkle Cut Fries (Large)', variant: null, servingG: 218 });
  });
  it('MEAL rows (a calorie range only) are left out and counted; the meal table header rows are skipped', () => {
    const g = readGuide(tsv());
    expect(g.meals).toEqual(['(#1) 2 The Del Tacos Meal', '(#15) Egg & Cheese Breakfast Burrito Meal']);
    expect(items.some((i) => /meal/.test(i.key))).toBe(false);
  });
  it('SOURCE_ERRORS rows are left out, never fixed; a SOURCE_ERRORS key the guide no longer prints throws', () => {
    expect(SOURCE_ERRORS).toEqual(['del-taco-gold-peak-real-brewed-tea-sweet-tea-large', 'del-taco-gold-peak-real-brewed-tea-sweet-tea-regular']);
    expect(readGuide(tsv()).rows.filter((r) => r.name.includes('Sweet Tea'))).toHaveLength(2);
    for (const k of SOURCE_ERRORS) expect(byKey.has(k)).toBe(false);
    expect(items).toHaveLength(6);
    const gone = ALL.filter((l) => !l.startsWith('4\t432.3\t') && !l.startsWith('4\t431.9\t'));
    expect(() => parse(gone)).toThrow(/SOURCE_ERRORS key del-taco-gold-peak-real-brewed-tea-sweet-tea-regular is not in the guide/);
  });
  it('the footnote block, the * note, Menu Item Name and the page numbers are skipped; any other words-only row throws', () => {
    expect(items.map((i) => i.name).filter((n) => /calculated|participation|Fountain|Page|Menu Item/.test(n))).toEqual([]);
    expect(() => parse([...ALL, run(2, 100.0, 141.0, 60, 0, 'Limited Time Only')])).toThrow(/unknown row "Limited Time Only" on page 2/);
    expect(() => parse(ALL.filter((l) => !l.includes('We calculated')))).toThrow(/unknown row "Prices and participation may vary."/);
  });
  it('throws on a body that is not a pdf-text TSV, moved or extra column labels, a short row, two cells in one column, an unknown serving, a non-number, one key from two rows, a missing page and two title months', () => {
    expect(() => delTaco.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(ALL.map((l) => l.replace(/\tProtein \(g\)$/, '\tProteins (g)')))).toThrow(/page 1 column labels are not the guide's/);
    expect(() => parse([...ALL, run(2, 693.9, 554.5, 20, 1, 'Protein (g)')])).toThrow(/page 2 column labels/);
    expect(() => parse(ALL.filter((l) => l !== run(1, 685.4, ANCHOR_X[10] - 4, 8, 0, '31')))).toThrow(/"All-American Burgertaco" \(page 1\) has 10 cells, not 11/);
    expect(() => parse(ALL.map((l) => (l === run(1, 685.4, ANCHOR_X[2] - 4, 8, 0, '49') ? run(1, 685.4, ANCHOR_X[3] - 4, 8, 0, '49') : l)))).toThrow(/"All-American Burgertaco" \(page 1\) has two cells in column 3/);
    expect(() => parse(swap(row(1, 685.8, ['All-American Burgertaco'], '264g 690 49 18 2 125 970 32 2 4 31'), row(1, 685.8, ['All-American Burgertaco'], '1_each 690 49 18 2 125 970 32 2 4 31')))).toThrow(/serving "1_each" is neither grams nor fluid ounces/);
    expect(() => parse(swap(row(1, 685.8, ['All-American Burgertaco'], '264g 690 49 18 2 125 970 32 2 4 31'), row(1, 685.8, ['All-American Burgertaco'], '264g 690 49 18 2 125 970 32 <1 4 31')))).toThrow(/column 9 "<1" is not a plain number/);
    expect(() => parse([...ALL, ...row(1, 500.0, ['All-American Burgertaco'], '264g 700 49 18 2 125 970 32 2 4 31')])).toThrow(/del-taco-all-american-burgertaco comes from two rows/);
    expect(() => parse(ALL.filter((l) => !l.startsWith('3\t')))).toThrow(/3 pages, not 4/);
    expect(() => delTaco.sourceDate?.('nutrition', tsv(ALL.map((l) => (l === title(3) ? title(3, 'October 2026') : l))))).toThrow(/title dates are 2026-11-01, 2026-11-01, 2026-10-01, 2026-11-01/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; six full-label spot checks', () => {
    expect(delTaco.sources).toEqual([{ id: 'nutrition', kind: 'pdf', url: 'https://deltaco.com/files/pdf/2026/nutritional-11-2026.pdf?v=1', landingUrl: 'https://deltaco.com/nutrition.html', file: 'del-taco-us.tsv' }]);
    expect(delTaco.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect([delTaco.route, delTaco.chainName]).toEqual(['pdf', 'Del Taco']);
    expect(delTaco.spotChecks).toHaveLength(6);
    for (const sc of delTaco.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of delTaco.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
  it('the committed menu: 172 items, no availability, 49 fluid-ounce rows with servingG null, the source errors absent', () => {
    const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../chains/menus/del-taco-us.json'), 'utf8')) as ChainSnapshot;
    expect(snap.items).toHaveLength(172);
    expect(snap.items.filter((i) => 'availability' in i)).toEqual([]);
    expect(snap.items.filter((i) => i.servingG === null)).toHaveLength(49);
    expect(snap.items.filter((i) => SOURCE_ERRORS.includes(i.key))).toEqual([]);
    expect(snap.sources.map((s) => s.sourceDate)).toEqual(['2026-11-01']);
  });
});
