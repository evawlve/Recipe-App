import popeyes, { HEADER, LEGEND, MARK_AVAILABILITY, readGuide, titleCase } from '../adapters/popeyes-us';
import { CHAIN_FETCH_MAX_SOURCES } from '../lib/polite-fetch';

// A small synthetic guide in the shape of pdf-text.ts's TSV of the Popeyes nutrition PDF (never a copy of the real one).
// Cells after the portion: kcal, kcal from fat, fat, sat fat, trans fat, chol, sodium, carbs, fiber, sugar, protein.
const LABEL_X = [284.5, 333.8, 364.3, 390.0, 410.7, 433.8, 457.3, 484.3, 511.4, 531.2, 549.6, 569.5];
const run = (page: number, y: string, x: number, w: number, r: 0 | 1, text: string): string => [page, y, x.toFixed(1), w.toFixed(1), r, text].join('\t');
const labels = (page: number): string[] => HEADER.map((t, i) => run(page, '551.5', LABEL_X[i], 50, 1, t));
// Each value run is 8 wide and centred 4 pt left of its column label, as in the guide.
const row = (page: number, y: string, name: string, portion: string, cells: string, shift = 0): string[] => [
  run(page, y, 38.5, 60, 0, name),
  ...[portion, ...cells.split(' ')].map((v, i) => run(page, y, LABEL_X[i] - 8 + shift, 8, 0, v)),
];
const furniture = (page: number, month = 'May 2026'): string[] => [
  run(page, '748.9', 303.8, 3.6, 0, String(page)), run(page, '554.4', 39.5, 106.3, 0, 'Nutrition Facts'),
  run(page, '39.2', 246.5, 100, 0, `Popeyes Nutrition Guide ${month}`),
];
const PAGE1 = [
  ...furniture(1), ...labels(1),
  run(1, '539.9', 205.7, 120, 0, 'SIGNATURE CHICKEN - CLASSIC OR SPICY'),
  ...row(1, '527.5', 'DRUMSTICK (EACH)', '1', '200 110 12 6 0.5 70 540 9 1 0 15'),
  run(1, '480.9', 284.0, 30, 0, 'TENDERS'),
  ...row(1, '468.6', 'TENDERS - HOT OR MILD', '3 Pieces', '390 170 19 9 1 100 1700 25 1 0 35'),
  ...row(1, '457.0', 'TENDERS - HOT OR MILD', '5 Pieces', '650 300 32 15 2 170 2840 41 2 1 58'),
  run(1, '241.0', 262.9, 60, 0, 'SIGNATURE SIDES'),
  ...row(1, '215.8', 'GREENS', 'Reg', '270 140 15 7 1 10 620 31 3 0 3'),
  ...row(1, '203.3', 'GREENS', 'Lg', '740 370 41 18 2 35 1720 86 8 1 9'),
];
const PAGE2 = [
  ...furniture(2), ...labels(2),
  run(2, '540.5', 235.8, 90, 0, 'SIGNATURE DIPPING SAUCES'),
  ...row(2, '528.1', 'ZESTY BBQ™', '1', '60 0 0 0 0 0 400 14 0 11 0'),
  run(2, '435.4', 275.0, 40, 0, 'BREAKFAST*'),
  ...row(2, '423.1', 'MORNING BISCUIT', '1', '490 230 26 14 0.5 30 1280 47 1 2 17'),
  run(2, '318.9', 277.0, 40, 0, 'BEVERAGES'),
  ...row(2, '306.5', 'COLA', 'Reg', '240 0 0 0 0 0 60 65 0 65 0'),
];
const PAGE3 = [
  ...furniture(3), ...labels(3),
  run(3, '584.6', 186.3, 40, 0, 'KIDS MEALS'), run(3, '584.6', 246.3, 200, 0, '(SEE REG SIDES AS LISTED)'),
  ...row(3, '572.3', 'TENDER - CLASSIC', '1', '130 50 6 3 0 35 570 8 0 0 12'),
  run(3, '551.9', 38.0, 100, 0, LEGEND),
  run(3, '534.6', 38.0, 400, 0, 'The nutritional information provided is current as of May 2026.'),
];
const HEAD = `# pdf-text v1 sha256=${'0'.repeat(64)} pages=3 pdfjs=6.5.438\npage\ty\tx\tw\tr\ttext`;
const tsv = (lines: string[] = [...PAGE1, ...PAGE2, ...PAGE3]): string => `${HEAD}\n${lines.join('\n')}\n`;
const parse = (lines?: string[]) => popeyes.parse({ nutrition: tsv(lines) });
const swap = (from: string[], to: string[]): string[] => [...PAGE1, ...PAGE2, ...PAGE3].flatMap((l) => (l === from[0] ? to : from.includes(l) ? [] : [l]));

describe('popeyes-us parse', () => {
  const { items, components } = parse();
  const byKey = new Map(items.map((i) => [i.key, i]));

  it('reads each number column into its panel field under its own column label; no grams; the footer date is the source date', () => {
    expect(byKey.get('popeyes-drumstick')).toMatchObject({
      name: 'Drumstick', variant: null, servingG: null, sourceId: 'nutrition', aliases: [], parts: [],
      panel: { kcal: 200, fatG: 12, satFatG: 6, transFatG: 0.5, cholesterolMg: 70, sodiumMg: 540, carbsG: 9, fiberG: 1, sugarG: 0, proteinG: 15, addedSugarG: null },
    });
    expect(components).toEqual([]);
    expect(items).toHaveLength(9);
    expect(popeyes.sourceDate?.('nutrition', tsv())).toBe('2026-05-01');
  });
  it('a piece count joins the name; Reg and Lg are size variants; (EACH), ™ and the capitals leave the name', () => {
    expect(byKey.get('popeyes-tenders-hot-or-mild-3-pcs')).toMatchObject({ name: 'Tenders - Hot Or Mild (3 pcs)', variant: null, panel: { kcal: 390 } });
    expect(byKey.get('popeyes-tenders-hot-or-mild-5-pcs')?.panel.proteinG).toBe(58);
    expect(byKey.get('popeyes-greens-regular')).toMatchObject({ name: 'Greens', variant: 'size=regular', panel: { kcal: 270 } });
    expect(byKey.get('popeyes-greens-large')).toMatchObject({ name: 'Greens', variant: 'size=large', panel: { kcal: 740 } });
    expect(byKey.get('popeyes-cola-regular')).toMatchObject({ variant: 'size=regular', servingG: null });
    expect(byKey.get('popeyes-zesty-bbq')?.name).toBe('Zesty BBQ');
    expect(titleCase('MASHED POTATOES WITH CAJUN GRAVY')).toBe('Mashed Potatoes With Cajun Gravy');
    expect(titleCase('JALAPEÑO')).toBe('Jalapeño');
  });
  it('KIDS MEALS rows are kids portions', () => {
    expect(byKey.get('popeyes-tender-classic-kids')).toMatchObject({ name: 'Tender - Classic', variant: 'menu=kids', panel: { kcal: 130 } });
  });
  it('the guide\'s * mark, on a heading or a name, is availability regional by its own legend; an unmarked row has none (CHAIN-AVAIL)', () => {
    expect(MARK_AVAILABILITY).toBe('regional');
    expect(LEGEND).toBe('* Not available at all locations');
    expect(items.filter((i) => 'availability' in i).map((i) => [i.key, i.availability])).toEqual([['popeyes-morning-biscuit', 'regional']]);
    const named = swap(row(2, '306.5', 'COLA', 'Reg', '240 0 0 0 0 0 60 65 0 65 0'), row(2, '306.5', 'COLA*', 'Reg', '240 0 0 0 0 0 60 65 0 65 0'));
    expect(popeyes.parse({ nutrition: tsv(named) }).items.find((i) => i.key === 'popeyes-cola-regular')?.availability).toBe('regional');
    expect(readGuide(tsv()).rows.filter((r) => r.mark).map((r) => r.name)).toEqual(['MORNING BISCUIT']);
  });
  it('throws on a body that is not a pdf-text TSV, moved column labels, a short row, a run under another label, an unknown row, no legend, a range, an unknown portion, one key from two rows, and two footer dates', () => {
    const all = [...PAGE1, ...PAGE2, ...PAGE3];
    expect(() => popeyes.parse({ nutrition: '%PDF-1.7\n' })).toThrow(/not a pdf-text v1 TSV/);
    expect(() => parse(all.map((l) => l.replace('\tCalories\n', '\tKilocalories\n').replace(/\tCalories$/, '\tKilocalories')))).toThrow(/column labels are not HEADER/);
    expect(() => parse(all.filter((l) => l !== run(1, '527.5', LABEL_X[11] - 8, 8, 0, '15')))).toThrow(/"DRUMSTICK \(EACH\)" \(page 1\) has 12 runs, not 13/);
    expect(() => parse(swap(row(1, '527.5', 'DRUMSTICK (EACH)', '1', '200 110 12 6 0.5 70 540 9 1 0 15'), row(1, '527.5', 'DRUMSTICK (EACH)', '1', '200 110 12 6 0.5 70 540 9 1 0 15', 16)))).toThrow(/run "12" sits under "Saturated Fat \(g\)", not "Total fat \(g\)"/);
    expect(() => parse([...all, run(2, '100.0', 262.0, 40, 0, 'SALADS')])).toThrow(/unknown row "SALADS" on page 2/);
    expect(() => parse(all.filter((l) => !l.endsWith(LEGEND) && !l.includes('current as of')))).toThrow(/legend .* is missing/);
    expect(() => parse(swap(row(2, '306.5', 'COLA', 'Reg', '240 0 0 0 0 0 60 65 0 65 0'), row(2, '306.5', 'COLA', 'Reg', '240-300 0 0 0 0 0 60 65 0 65 0')))).toThrow(/not a plain number/);
    expect(() => parse(swap(row(2, '306.5', 'COLA', 'Reg', '240 0 0 0 0 0 60 65 0 65 0'), row(2, '306.5', 'COLA', '22 fl oz', '240 0 0 0 0 0 60 65 0 65 0')))).toThrow(/portion "22 fl oz"/);
    expect(() => parse([...all, ...row(1, '190.8', 'GREENS', 'Lg', '750 370 41 18 2 35 1720 86 8 1 9')])).toThrow(/popeyes-greens-large comes from two rows/);
    const twoDates = all.map((l) => (l === run(3, '39.2', 246.5, 100, 0, 'Popeyes Nutrition Guide May 2026') ? run(3, '39.2', 246.5, 100, 0, 'Popeyes Nutrition Guide June 2026') : l));
    expect(() => popeyes.sourceDate?.('nutrition', tsv(twoDates))).toThrow(/footer dates are 2026-05-01, 2026-06-01/);
  });
  it('one PDF source, read through pdf-text.ts and never fetched by the harness; six full-label spot checks', () => {
    expect(popeyes.sources).toEqual([expect.objectContaining({ id: 'nutrition', kind: 'pdf', url: 'https://plk-use1-prod.sites.rbictg.com/nutrition/PLK_Nutrition.pdf', file: 'popeyes-us.tsv' })]);
    expect(popeyes.sources.length).toBeLessThanOrEqual(CHAIN_FETCH_MAX_SOURCES);
    expect(popeyes.route).toBe('pdf');
    expect(popeyes.spotChecks).toHaveLength(6);
    for (const sc of popeyes.spotChecks) expect(Object.values(sc.observed).filter((v) => v === null)).toEqual([null]);
    for (const sc of popeyes.spotChecks) expect(sc.where).toMatch(/: a PARSE check, not a second source$/);
  });
});
