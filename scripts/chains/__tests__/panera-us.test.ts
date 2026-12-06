import panera, { BLANK_CELLS, COLUMNS, HEADER, PAGES, SIZES, leftOut, readGuide, segments, sliceName } from '../adapters/panera-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of Panera's PDF (never a copy of the real one): 36 pages, each with
// the rotated 21-run header and the "Effective" line; a few rows on the first pages, the rest empty.
// Cells: kcal, fat kcal, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugars, protein, caffeine.
const LABEL_X = [269.9, 343.7, 371.8, 380.0, 408.2, 436.3, 444.6, 468.6, 476.9, 500.9, 509.2, 537.4, 565.4, 573.7, 597.7, 606.0,
  634.2, 666.5, 705.7, 714.0, 722.3];
const ANCHOR = COLUMNS.map((i) => LABEL_X[i]);
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const frame = (page: number, date = '11/4/2026'): string[] => [
  ...HEADER.map((t, i) => run(page, 445.9, LABEL_X[i], 30, 1, t)),
  run(page, 575.0, 290.0, 120, 0, 'Panera Bread® Nutrition Guide'), run(page, 560.0, 300.0, 90, 0, `Effective: ${date} Edition: 1`),
  run(page, 592.0, 600.0, 120, 0, '© 2026 Panera Bread. All Rights Reserved.'), run(page, 20.0, 700.0, 20, 0, `Page ${page}`),
];
const heading = (page: number, y: number, text: string): string => run(page, y, 22.6, 80, 0, text);
// The numbers print 1.55 pt above the CENTRE of the name block; names wrap 9 pt apart; each cell is 6 wide, centred on its label.
const row = (page: number, y: number, names: string[], serving: string, cells: string, shift = 0): string[] => [
  ...names.map((n, i) => run(page, y - 1.55 + ((names.length - 1) * 9) / 2 - 9 * i, 22.0, 120, 0, n)),
  run(page, y, 230.0, 40, 0, serving),
  ...cells.split(' ').flatMap((v, i) => (v === '_' ? [] : [run(page, y, ANCHOR[i + 1] - 3 + shift, 6, 0, v)])),
];
const ROWS = {
  bagel: row(1, 400, ['Asiago Cheese Bagel'], '1 Bagel', '350 80 9 4 0 15 660 55 3 5 14 N/A'),
  loaf: row(1, 340, ['Classic White Loaf'], '2.2 oz (about 3/4 inch slice / 62g)', '160 10 1 0 0 0 330 32 1 2 6 N/A'),
  bowl: row(2, 400, ['Broccoli Cheddar - Bowl'], '1 1/2 Cups', '420 280 31 19 2.5 90 1520 25 1 9 12 N/A'),
  cup: row(2, 380, ['Broccoli Cheddar - Cup'], '1 Cup', '280 180 20 13 1.5 60 1010 17 1 6 8 N/A'),
  breadBowl: row(2, 350, ['Broccoli Cheddar Soup -', 'Bread Bowl'], '1 Bread bowl with soup', '930 210 23 13 1.5 60 2350 152 6 10 29 N/A'),
  soupGroup: row(2, 320, ['Broccoli Cheddar Soup - Group'], '1 Container', '990 640 72 44 6 205 3540 58 3 20 28 N/A'),
  bowlAgain: row(3, 400, ['Broccoli Cheddar - Bowl'], '1 1/2 Cups', '420 280 31 19 2.5 90 1520 25 1 9 12 N/A'),
  noNuts: row(4, 400, ['Asian Sesame Chicken- Half (no nuts)'], '1 Salad', '220 110 12 1.5 0 35 950 16 2 4 13 N/A'),
  medley: row(4, 360, ['Harvest Medley Chicken', 'Salad - Half - No', 'Pecans'], '1 Salad', '300 160 18 4 0 40 520 22 4 14 15 N/A'),
  kidsMac: row(5, 400, ['Mac & Cheese- Cup'], '1 Cup', '490 290 32 16 1 85 1150 34 0 7 16 N/A'),
  lemonade: row(6, 400, ['Agave Lemonade - Serves 4 -', 'Group'], '64 fl oz', '520 0 0 0 0 0 40 140 0 132 0 0'),
  tea: row(6, 370, ['Bottled Passionfruit Papaya Naturally', 'Flavored Iced Green Tea'], '16 fl oz', '70 0 0 0 0 0 10 18 _ 17 0 30'),
  oj: row(6, 340, ['Premium OJ 11.5 fl oz'], '11.5 fl oz', '170 0 0 0 0 0 10 40 _ 34 2 N/A'),
  chips: row(7, 400, ['Kettle Cooked Potato Chips'], '1 Bag', '150 80 9 1 0 0 75 17 _ <1 2 N/A'),
  catering: row(8, 400, ['Catering Greek Salad - serves 10'], '1 Bowl', '1500 1100 120 30 0 150 4000 60 15 30 40 N/A'),
};
const GUIDE = (): string[] => [
  ...Array.from({ length: PAGES }, (_, i) => frame(i + 1)).flat(),
  heading(1, 420, 'BAGELS & SPREADS'), ...ROWS.bagel, heading(1, 360, 'BREADS'), ...ROWS.loaf,
  heading(2, 420, 'SOUPS & MAC'), ...ROWS.bowl, ...ROWS.cup, ...ROWS.breadBowl, ...ROWS.soupGroup, ...ROWS.bowlAgain,
  heading(4, 420, 'SALADS & STUFFERS'), ...ROWS.noNuts, ...ROWS.medley, heading(5, 420, 'KIDS'), ...ROWS.kidsMac,
  heading(6, 420, 'DRINKS'), ...ROWS.lemonade, ...ROWS.tea, ...ROWS.oj, heading(7, 420, 'SIDES'), ...ROWS.chips,
  heading(8, 420, 'CATERING'), ...ROWS.catering, heading(9, 420, 'GRAB N GO'),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=36 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = GUIDE()): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => panera.parse({ nutrition: tsv(lines) });
const swap = (from: string[], to: string[]): string[] => GUIDE().flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));
const drop = (rows: string[]): string[] => GUIDE().filter((l) => !rows.includes(l));

describe('panera-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number column into its panel field (fat kcal and caffeine read, not kept); grams only where printed; the Effective date', () => {
    expect(byKey.get('panera-asiago-cheese-bagel')).toMatchObject({
      name: 'Asiago Cheese Bagel', variant: null, servingG: null, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 350, fatG: 9, satFatG: 4, transFatG: 0, cholesterolMg: 15, sodiumMg: 660, carbsG: 55, fiberG: 3, sugarG: 5, proteinG: 14, addedSugarG: null },
    });
    expect(byKey.get('panera-classic-white-loaf')).toMatchObject({ servingG: 62, panel: { kcal: 160 } });
    expect(components).toEqual([]);
    expect(items).toHaveLength(11);
    expect(panera.sourceDate?.('nutrition', tsv())).toBe('2026-11-04');
    expect(items.some((i) => 'availability' in i || 'atwaterExempt' in i)).toBe(false);
  });
  it('Cup / Bowl / Half / Whole leave the name as size=; Bread Bowl stays on the name; a parenthesis stays; wrapped names join; KIDS are kids portions', () => {
    expect(byKey.get('panera-broccoli-cheddar-bowl')).toMatchObject({ name: 'Broccoli Cheddar', variant: 'size=bowl', panel: { kcal: 420 } });
    expect(byKey.get('panera-broccoli-cheddar-cup')).toMatchObject({ name: 'Broccoli Cheddar', variant: 'size=cup', panel: { kcal: 280 } });
    expect(byKey.get('panera-broccoli-cheddar-soup-bread-bowl')).toMatchObject({ name: 'Broccoli Cheddar Soup - Bread Bowl', variant: null, panel: { kcal: 930 } });
    expect(byKey.get('panera-asian-sesame-chicken-no-nuts-half')).toMatchObject({ name: 'Asian Sesame Chicken (no nuts)', variant: 'size=half' });
    expect(byKey.get('panera-harvest-medley-chicken-salad-no-pecans-half')).toMatchObject({ name: 'Harvest Medley Chicken Salad - No Pecans', variant: 'size=half' });
    expect(byKey.get('panera-mac-and-cheese-cup-kids')).toMatchObject({ name: 'Mac & Cheese', variant: 'menu=kids;size=cup', panel: { kcal: 490 } });
    expect(byKey.get('panera-bottled-passionfruit-papaya-naturally-flavored-iced-green-tea')).toMatchObject({ panel: { kcal: 70, fiberG: null } });
    expect(Object.keys(SIZES)).not.toContain('bread bowl');
    expect(segments('Market Bowl -All-In Veggie - Whole')).toEqual(['Market Bowl', 'All-In Veggie', 'Whole']);
  });
  it('"<1" and a BLANK_CELLS cell are null, never 0; an equal reprint folds; CATERING and group rows are left out', () => {
    expect(byKey.get('panera-kettle-cooked-potato-chips')).toMatchObject({ panel: { kcal: 150, fiberG: null, sugarG: null, proteinG: 2 } });
    expect(items.filter((i) => i.key === 'panera-broccoli-cheddar-bowl')).toHaveLength(1);
    const why = readGuide(tsv()).map((r) => [r.name, leftOut(r)]).filter(([, w]) => w !== null);
    expect(why).toEqual([['Broccoli Cheddar Soup - Group', 'group'], ['Agave Lemonade - Serves 4 - Group', 'group'], ['Catering Greek Salad - serves 10', 'catering']]);
    expect(items.some((i) => /group|catering|serves/.test(i.key))).toBe(false);
    expect(Object.keys(BLANK_CELLS)).toHaveLength(3);
  });
  it('N14: a loaf printed per slice is named for the slice (key unchanged); a spoonful of a retail tub is left out', () => {
    expect(byKey.get('panera-classic-white-loaf')).toMatchObject({ name: 'Classic White Loaf Slice', servingG: 62 });
    expect([sliceName('French Baguette', '2 oz (about 2 3/4 inch slice / 57g)'), sliceName('Breakfast Portion - Country Rustic Sourdough', '1 Slice'),
      sliceName('Pastry - Cranberry Orange Loaf Slice', '1 Slice'), sliceName('Asiago Cheese Bagel', '1 Bagel')])
      .toEqual(['French Baguette Slice', 'Breakfast Portion - Country Rustic Sourdough', 'Pastry - Cranberry Orange Loaf Slice', 'Asiago Cheese Bagel']);
    const tub = row(1, 300, ['Plain Cream Cheese Spread - 8 oz'], '2 Tbsp', '80 70 8 5 0 25 100 1 0 1 1 N/A');
    const cup = row(1, 280, ['Plain Cream Cheese Spread - 1.5 oz'], '1 Container', '110 100 11 7 0 35 130 2 0 1 2 N/A');
    const withTub = parse([...GUIDE(), ...tub, ...cup]).items;
    expect(withTub.map((i) => i.key).filter((k) => /cream-cheese/.test(k))).toEqual(['panera-plain-cream-cheese-spread-1-5-oz']);
    expect(readGuide(tsv([...GUIDE(), ...tub])).filter((r) => leftOut(r) === 'tub').map((r) => r.name)).toEqual(['Plain Cream Cheese Spread - 8 oz']);
  });
  it('throws on a body that is not a pdf-text TSV, a run outside the pages, a changed header, a mixed line, numbers with no name, a name with no numbers, a cell under no column, two cells in one column, an odd or blank cell, more saturated than total fat, two panels on one key, a stale rule and two Effective dates', () => {
    const all = GUIDE();
    expect(() => panera.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse([...all, run(37, 500, 20, 40, 0, 'Panera')])).toThrow(/a run on page 37, outside the guide's pages/);
    expect(() => parse(all.map((l) => (l === run(3, 445.9, LABEL_X[1], 30, 1, 'Calories (kcal)') ? run(3, 445.9, LABEL_X[1], 30, 1, 'Calories') : l)))).toThrow(/page 3 header is not HEADER/);
    expect(() => parse([...all, run(1, 400, 22.0, 30, 0, 'Note')])).toThrow(/mixes a name and numbers/);
    expect(() => parse(drop([ROWS.loaf[0]]))).toThrow(/page 1 numbers at y 340 have no name block/);
    expect(() => parse([...all, run(9, 100, 22.0, 60, 0, 'Seasonal Soup')])).toThrow(/page 9 name line "Seasonal Soup" has no numbers/);
    expect(() => parse([...all, run(1, 400, 387.0, 6, 0, '7')])).toThrow(/cell "7" is under no column/);
    expect(() => parse(swap(ROWS.bagel, ROWS.bagel.concat(run(1, 400, ANCHOR[1] - 1, 6, 0, '9'))))).toThrow(/"Asiago Cheese Bagel" has two cells under "kcal"/);
    expect(() => parse(swap(ROWS.bagel, row(1, 400, ['Asiago Cheese Bagel'], '1 Bagel', '350 80 9 4 0 15 660 55 3 5 14 12')))).not.toThrow();
    expect(() => parse(swap(ROWS.bagel, row(1, 400, ['Asiago Cheese Bagel'], '1 Bagel', '350 80 9 4 0 15 N/A 55 3 5 14 N/A')))).toThrow(/"Asiago Cheese Bagel" sodium "N\/A" is not a plain number/);
    expect(() => parse(swap(ROWS.bagel, row(1, 400, ['Asiago Cheese Bagel'], '1 Bagel', '350 80 9 4 0 15 660 55 _ 5 14 N/A')))).toThrow(/"Asiago Cheese Bagel" has no fiber/);
    expect(() => parse(swap(ROWS.bagel, row(1, 400, ['Asiago Cheese Bagel'], '1 Bagel', '350 80 9 12 0 15 660 55 3 5 14 N/A')))).toThrow(/more saturated or trans fat than total fat/);
    expect(() => parse(swap(ROWS.bowlAgain, row(3, 400, ['Broccoli Cheddar - Bowl'], '1 1/2 Cups', '430 280 31 19 2.5 90 1520 25 1 9 12 N/A')))).toThrow(/panera-broccoli-cheddar-bowl comes from two rows with different panels/);
    expect(() => parse(drop(ROWS.catering))).toThrow(/no CATERING rows: the catering rule \(N8a\) is stale/);
    expect(() => parse(drop([...ROWS.soupGroup, ...ROWS.lemonade]))).toThrow(/no group rows: the group rule \(N8b\) is stale/);
    expect(() => parse(drop(ROWS.oj))).toThrow(/BLANK_CELLS row "Premium OJ 11.5 fl oz" is not in the guide/);
    expect(() => panera.sourceDate?.('nutrition', tsv([...all.filter((l) => !l.startsWith('36\t560.0')), ...frame(36, '11/5/2026').filter((l) => l.includes('Effective'))]))).toThrow(/2 different Effective dates/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; chainName "Panera"; eight full-label spot checks', () => {
    expect(panera.sources).toEqual([expect.objectContaining({
      id: 'nutrition', kind: 'pdf', url: 'https://www.panerabread.com/content/dam/panerabread/documents/c10-26-nutrition-guide.pdf',
      landingUrl: 'https://www.panerabread.com/en-us/menu/nutritious-eating/allergen-and-nutrition-information.html', file: 'panera-us.tsv',
    })]);
    expect(panera.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(panera.route).toBe('pdf');
    expect(panera.chainName).toBe('Panera');
    expect(panera.spotChecks).toHaveLength(8);
    for (const sc of panera.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of panera.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
});
