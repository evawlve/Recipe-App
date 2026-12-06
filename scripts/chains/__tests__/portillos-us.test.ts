import portillos, { HEADER, NAME_ONLY, NUTRIENTS, PAGES, SOURCE_ERRORS, readGuide } from '../adapters/portillos-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the Portillo's PDF (never a copy of the real one).
// Cells: kcal, fat kcal, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugars, protein, vit A, vit C, calcium, iron.
const LABEL_X = [242.4, 251.5, 266.9, 276.0, 295.9, 315.8, 325.0, 344.9, 364.8, 373.9, 393.8, 418.3, 442.8, 467.3, 491.8, 516.2,
  540.7, 565.2, 589.7, 609.0, 623.2, 637.3, 651.5, 665.6, 679.8, 694.0, 708.1, 722.3, 736.4, 750.6, 764.8];
const run = (page: number, y: number, x: number, w: number, r: 0 | 1, text: string): string => [page, y.toFixed(1), x.toFixed(1), w.toFixed(1), r, text].join('\t');
const block = (page: number, y: number, section: string): string[] => [
  run(page, y + 52.6, 19.8, 33.9, 0, 'MENU ITEMS'), run(page, y + 52.6, 234.0, 29.8, 0, 'NUTRITION'), run(page, y + 52.6, 601.2, 32.0, 0, 'ALLERGENS'),
  run(page, y + 19.4, 20.4, 120, 0, section),
  ...HEADER.map((t, i) => run(page, y, LABEL_X[i], 40, 1, t)),
];
// The name prints 0.7 pt above its numbers; each number is 6.5 wide and centred on its label's x, as in the guide.
const row = (page: number, y: number, name: string, cells: string, shift = 0, marks = 1): string[] => [
  run(page, y + 0.7, 19.8, 80, 0, name),
  ...cells.split(' ').map((v, i) => run(page, y, LABEL_X[NUTRIENTS[i]] - 3.25 + shift, 6.5, 0, v)),
  ...Array.from({ length: marks }, (_, i) => run(page, y, 634.3 + 14.2 * i, 2.8, 0, '•')),
];
const ROWS = {
  beef: row(3, 471.1, 'Italian Beef (Regular Sandwich)', '693 308 34 14 0 81 1237 59 0 2 33 17 0 153 2'),
  dog: row(3, 380.1, 'Plant-Based Garden Dog*', '310 120 13 2 0 0 900 38 4 6 12 0 0 40 2'),
  cheeseA: row(4, 471.1, 'Slice of American Cheese', '70 50 6 3 0 15 270 1 0 1 4 200 0 150 0'),
  cheeseB: row(5, 471.1, 'Slice of American Cheese', '70 50 6 3 0 15 270 1 0 1 4 200 0 150 0'),
  nudie: row(8, 471.1, 'Hot Dog', '150 108 12 5 0 30 480 2 0 1 7 0 0 10 1'),
  kids: row(11, 471.1, 'Kids Fries', '120 63 7 2 0 3 19 15 1 1 1 0 3 5 0'),
  fanta: row(12, 471.1, 'Fanta Orange Soda (Regular)', '167 0 0 0 0 0 50 53 0 53 0 0 0 0 0'),
  lto: row(13, 471.1, 'Hot and Saucy Beef Sandwich', '835 432 48 17 0 94 1563 62 0 4 33 0 0 100 3'),
};
const OTHER_ERRORS = [...SOURCE_ERRORS].filter((n) => n !== 'Fanta Orange Soda (Regular)');
const page = (p: number, section: string, rows: string[][] = []): string[] => [...block(p, 498.8, section), ...rows.flat()];
const GUIDE = (): string[] => [
  ...page(3, 'BEEF & SAUSAGE SANDWICHES', [ROWS.beef]), run(3, 400.0, 20.4, 60, 0, 'HOT DOGS'), ...ROWS.dog,
  run(3, 197.0, 19.8, 60, 0, '*Contains pea protein'), run(3, 196.8, 397.0, 250, 0, '2,000 calories a day is used for general nutrition advice, but calorie needs vary.'),
  ...page(4, 'BURGERS', [ROWS.cheeseA]), ...page(5, 'ADD-ONS & CONDIMENTS', [ROWS.cheeseB]), ...page(6, 'SIDE ORDERS'),
  ...page(7, "BARNELLI'S ENTREES & RIBS"), run(7, 354.8, 19.8, 60, 0, 'Regular Spaghetti'),
  ...page(8, 'NUDIES', [ROWS.nudie]), ...page(9, 'HOMEMADE DESSERTS'), run(9, 470.0, 20.4, 40, 0, '(1 Serving)'),
  ...page(10, 'BREAKFAST DRINKS', OTHER_ERRORS.map((n, i) => row(10, 471.1 - 9 * i, n, '70 0 0 0 0 0 100 22 0 22 1 0 0 0 0'))),
  ...page(11, 'KIDS MEALS', [ROWS.kids]), ...page(12, 'DRINKS', [ROWS.fanta]), ...page(13, 'LIMITED TIME OFFERINGS', [ROWS.lto]),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=13 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = GUIDE()): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => portillos.parse({ nutrition: tsv(lines) });
const swap = (from: string[], to: string[]): string[] => GUIDE().flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));

describe('portillos-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number column into its panel field under its own label (the "(MG)" fat columns are grams); no grams, no added sugars, no date', () => {
    expect(byKey.get('portillos-italian-beef-regular-sandwich')).toMatchObject({
      name: 'Italian Beef (Regular Sandwich)', variant: null, servingG: null, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 693, fatG: 34, satFatG: 14, transFatG: 0, cholesterolMg: 81, sodiumMg: 1237, carbsG: 59, fiberG: 0, sugarG: 2, proteinG: 33, addedSugarG: null },
    });
    expect(components).toEqual([]);
    expect(items).toHaveLength(6);
    expect(portillos.sourceDate?.('nutrition', tsv())).toBeNull();
    expect(PAGES).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });
  it('the "*" pea-protein footnote leaves the name; NUDIES are bunless and named so; KIDS MEALS are kids portions; LIMITED TIME OFFERINGS are limited', () => {
    expect(byKey.get('portillos-plant-based-garden-dog')).toMatchObject({ name: 'Plant-Based Garden Dog', variant: null });
    expect(byKey.get('portillos-plant-based-garden-dog')).not.toHaveProperty('availability');
    expect(byKey.get('portillos-hot-dog-nudie')).toMatchObject({ name: 'Hot Dog Nudie', variant: 'style=nudie', panel: { kcal: 150 } });
    expect(byKey.has('portillos-hot-dog')).toBe(false);
    expect(byKey.get('portillos-kids-fries-kids')).toMatchObject({ name: 'Kids Fries', variant: 'menu=kids', panel: { kcal: 120 } });
    expect(items.filter((i) => 'availability' in i).map((i) => [i.key, i.availability])).toEqual([['portillos-hot-and-saucy-beef-sandwich', 'limited']]);
  });
  it('a reprinted row with the same panel folds; SOURCE_ERRORS rows and the name with no numbers are left out', () => {
    expect(items.filter((i) => i.key === 'portillos-slice-of-american-cheese')).toHaveLength(1);
    expect(byKey.has('portillos-fanta-orange-soda-regular')).toBe(false);
    expect(SOURCE_ERRORS.size).toBe(4);
    expect([...NAME_ONLY]).toEqual(['Regular Spaghetti']);
    expect(readGuide(tsv()).nameOnly).toEqual(['Regular Spaghetti']);
    expect(readGuide(tsv()).rows.map((r) => [r.name, r.section])).toContainEqual(['Plant-Based Garden Dog*', 'HOT DOGS']);
  });
  it('throws on a body that is not a pdf-text TSV, a run outside the guide pages, a moved header, a run under another label, a missing number, an unknown line, more saturated than total fat, two different panels on one key, and a missing SOURCE_ERRORS row', () => {
    const all = GUIDE();
    expect(() => portillos.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse([...all, run(2, 500, 20, 40, 0, 'Portillo\'s')])).toThrow(/a run on page 2, outside the guide's pages/);
    expect(() => parse(all.map((l) => (l === run(4, 498.8, LABEL_X[0], 40, 1, 'TOTAL CALORIES') ? run(4, 498.8, LABEL_X[0], 40, 1, 'CALORIES') : l)))).toThrow(/page 4 header at y 498.8 is not HEADER/);
    expect(() => parse(swap(ROWS.beef, row(3, 471.1, 'Italian Beef (Regular Sandwich)', '693 308 34 14 0 81 1237 59 0 2 33 17 0 153 2', 10)))).toThrow(/"Italian Beef \(Regular Sandwich\)" \(page 3\) has two numbers under/);
    expect(() => parse(all.filter((l) => l !== ROWS.beef[5]))).toThrow(/"Italian Beef \(Regular Sandwich\)" \(page 3\) has no number under "TRANS FAT \(MG\)"/);
    expect(() => parse([...all, run(6, 300, 20.4, 60, 0, 'SOUPS')])).toThrow(/unknown line "SOUPS" on page 6/);
    expect(() => parse(swap(ROWS.kids, row(11, 471.1, 'Kids Fries', '120 63 7 9 0 3 19 15 1 1 1 0 3 5 0')))).toThrow(/more saturated or trans fat than total fat/);
    expect(() => parse(swap(ROWS.cheeseB, row(5, 471.1, 'Slice of American Cheese', '80 50 6 3 0 15 270 1 0 1 4 200 0 150 0')))).toThrow(/portillos-slice-of-american-cheese comes from two rows with different panels/);
    expect(() => parse(all.filter((l) => !ROWS.fanta.includes(l)))).toThrow(/SOURCE_ERRORS row "Fanta Orange Soda \(Regular\)" is not in the guide/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; seven full-label spot checks', () => {
    expect(portillos.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', url: 'https://www.portillos.com/assets/1/6/Nutrition_and_Allergen_Information_9.29.26.pdf', landingUrl: 'https://www.portillos.com/nutrition/', file: 'portillos-us.tsv' })]);
    expect(portillos.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(portillos.route).toBe('pdf');
    expect(portillos.chainName).toBe("Portillo's");
    expect(portillos.spotChecks).toHaveLength(7);
    for (const sc of portillos.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of portillos.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
});
